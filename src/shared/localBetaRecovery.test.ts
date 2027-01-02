import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execPath } from 'node:process'
import { describe, expect, it, vi } from 'vitest'
import {
  bundleFingerprint,
  installLocalBeta,
  type LocalBetaInstallOptions
} from '../../scripts/local-beta-installer.mjs'
import {
  copyFixture,
  makeApp,
  makeDatabase,
  makeRelease,
  makeRoot
} from './localBetaInstaller.testSupport'

vi.mock('../main/macSystem', async (original) =>
  (await import('../main/macSystem.testSupport')).macSystemOr(original)
)

const project = resolve(import.meta.dirname, '../..')
const timestamp = '2027-01-01T08-00-00-000Z'

/** The commands of docs/LOCAL_UPDATE.md for what an interrupted installation leaves. */
const section = readFileSync(join(project, 'docs/LOCAL_UPDATE.md'), 'utf8')
  .split('### 残留的 `install.lock` 或没有回执')[1]!
  .split('### 数据库损坏')[0]!
const command = (name: string) => {
  const found = [...section.matchAll(/```bash\n([\s\S]*?)```/gu)]
    .map(([, text]) => text!)
    .filter((text) => text.includes(`echo "完成：${name}"`))
  expect(found).toHaveLength(1)
  return found[0]!
}

async function setup(hasOld = true) {
  const home = await makeRoot()
  const elsewhere = join(home, 'elsewhere')
  const applications = join(home, 'Applications')
  const support = join(home, 'Library/Application Support/therss')
  const sourceApp = join(home, 'release/TheRSS.app')
  const target = join(applications, 'TheRSS Dev.app')
  const kept = join(applications, `TheRSS Dev.backup-${timestamp}.app`)
  const aside = join(applications, `kept-unconfirmed-${timestamp}`, 'TheRSS Dev.app')
  const lock = join(support, 'install.lock')
  const receipt = join(support, 'install-receipts', `install-${timestamp}.json`)
  for (const folder of [elsewhere, applications, support]) await mkdir(folder, { recursive: true })
  await makeRelease(sourceApp, 'new')
  makeDatabase(join(support, 'therss.sqlite'))
  if (hasOld) await makeApp(target, 'old')
  const old = hasOld ? await bundleFingerprint(target) : null
  const fresh = await bundleFingerprint(sourceApp)
  const options = {
    ...{ applicationsDirectory: applications, applicationVersion: '0.6.0', processId: 120 },
    ...{ databasePath: join(support, 'therss.sqlite'), sourceApp, timestamp }
  }
  const install = (changes: Partial<LocalBetaInstallOptions> = {}) =>
    installLocalBeta({
      ...{ ...options, copyApp: copyFixture, isAppRunning: () => false },
      ...changes
    })

  /** Kills the process of a real installation before a move (0), or after the first or second. */
  const killAfter = (moves: number) => {
    // `vi.mock` does not reach another process, so that one replaces the answers of macOS itself.
    const code = `
      import { cp, rename } from 'node:fs/promises'
      import { registerHooks } from 'node:module'
      const answers = \`
        import { macSystemOr } from './macSystem.testSupport.ts'
        import * as original from './macSystem.ts?original'
        export const { bundleIdentifier, userTemporaryFolder } = await macSystemOr(() => original)\`
      registerHooks({
        load: (url, context, next) =>
          url.endsWith('/src/main/macSystem.ts')
            ? { format: 'module', source: answers, shortCircuit: true }
            : next(url, context)
      })
      const { installLocalBeta } = await import('./scripts/local-beta-installer.mjs')
      let moves = 0
      const stop = () => moves === ${moves} && process.kill(process.pid, 'SIGKILL')
      await installLocalBeta({
        ...${JSON.stringify(options)},
        copyApp: (from, to) => cp(from, to, { recursive: true, verbatimSymlinks: true }),
        isAppRunning: () => false,
        renameApp: async (from, to) => {
          stop()
          await rename(from, to)
          moves += 1
          stop()
        }
      })`
    const given = ['--input-type=module', '-e', code]
    const ended = spawnSync(execPath, given, { cwd: project, encoding: 'utf8', timeout: 60_000 })
    expect([ended.signal, ended.stderr]).toEqual(['SIGKILL', ''])
  }

  /** Runs one group of the document in another folder. True when it says that it is complete. */
  const run = (name: string, values: Record<string, string> = {}) => {
    const all = { startedAt: timestamp, 项目文件夹: project, 旧指纹: old ?? '', ...values }
    let text = command(name)
    for (const [key, value] of Object.entries(all)) text = text.replaceAll(`<${key}>`, value)
    expect(text).not.toMatch(/<[^>]+>/u)
    const ended = spawnSync('/bin/bash', ['--noprofile', '--norc', '-c', text], {
      ...{ cwd: elsewhere, encoding: 'utf8', env: { HOME: home, PATH: process.env.PATH } }
    })
    expect(ended.stdout).toBe(ended.status === 0 ? `完成：${name}\n` : '')
    return ended.status === 0
  }
  const isSame = (app: string, fingerprint: string) =>
    run('指纹相同', { 应用的完整路径: app, 应有的指纹: fingerprint })
  const readLock = async () => JSON.parse(await readFile(lock, 'utf8'))
  const putLock = (content: object) =>
    writeFile(lock, JSON.stringify({ pid: 120, startedAt: timestamp, ...content }), { flag: 'wx' })
  /** Nothing of the scene may be lost by moving the lock. */
  const moveLock = async () => {
    const before = await readFile(lock, 'utf8')
    expect(run('已移走锁')).toBe(true)
    const moved = join(support, `kept-install-lock-${timestamp}`, 'install.lock')
    expect([existsSync(lock), await readFile(moved, 'utf8')]).toEqual([false, before])
  }
  return {
    ...{ applications, aside, fresh, home, install, isSame, kept, killAfter, lock, moveLock, old },
    ...{ putLock, readLock, receipt, run, support, target }
  }
}

describe('the rows of the recovery table', () => {
  it.each([true, false])(
    'a valid receipt: both applications agree (an old one: %s), so only the lock goes',
    async (hasOld) => {
      const all = await setup(hasOld)
      const receipt = await all.install()
      await all.putLock({ previousBundleSha256: all.old })
      expect(receipt).toMatchObject({
        ...{ status: 'completed', completedAt: timestamp, previousBundleSha256: all.old },
        ...{ previousApp: hasOld ? all.kept : null, installedBundleSha256: all.fresh }
      })
      expect(all.isSame(all.target, all.fresh)).toBe(true)
      if (hasOld) expect(all.isSame(all.kept, all.old!)).toBe(true)
      await all.moveLock()
    }
  )

  it('no application in its place: the old one comes back', async () => {
    const all = await setup()
    all.killAfter(1)
    expect([existsSync(all.target), existsSync(all.receipt)]).toEqual([false, false])
    expect(all.isSame(all.kept, (await all.readLock()).previousBundleSha256)).toBe(true)
    expect(all.run('已改回')).toBe(true)
    expect(await bundleFingerprint(all.target)).toBe(all.old)
    await all.moveLock()
  })

  /** Both names are in use, and the unconfirmed application has the usual one. */
  const recoverBoth = async (all: Awaited<ReturnType<typeof setup>>) => {
    expect(existsSync(all.receipt)).toBe(false)
    expect(await all.readLock()).toMatchObject({ startedAt: timestamp })
    expect(all.isSame(all.target, all.old!)).toBe(false)
    expect(all.isSame(all.kept, (await all.readLock()).previousBundleSha256)).toBe(true)
    // The old application never goes over another one.
    expect(all.run('已改回')).toBe(false)
    expect([all.run('已移存'), all.run('已改回')]).toEqual([true, true])
    expect(await bundleFingerprint(all.aside)).toBe(all.fresh)
    expect(await bundleFingerprint(all.target)).toBe(all.old)
    await all.moveLock()
  }

  it('both applications, after the process was killed', async () => {
    const all = await setup()
    all.killAfter(2)
    await recoverBoth(all)
  })

  it('both applications, after the new one could not be moved away', async () => {
    const all = await setup()
    const blocked = join(all.support, 'install-receipts')
    await writeFile(blocked, 'not a folder')
    const renameApp = async (from: string, to: string) => {
      if (to.includes('.failed-')) throw new Error('Injected')
      await rename(from, to)
    }
    await expect(all.install({ renameApp })).rejects.toThrow('not confirmed to be back')
    await rename(blocked, join(all.home, 'blocked'))
    await recoverBoth(all)
    expect((await all.install({ timestamp: 'later' })).previousBundleSha256).toBe(all.old)
  })

  it('only the old application, before the first move', async () => {
    const all = await setup()
    all.killAfter(0)
    expect(existsSync(all.kept)).toBe(false)
    expect(all.isSame(all.target, (await all.readLock()).previousBundleSha256)).toBe(true)
    await all.moveLock()
  })

  it('a lock without the fingerprint, before the installation looked at the application', async () => {
    const all = await setup()
    await all.putLock({})
    await all.moveLock()
    expect(await bundleFingerprint(all.target)).toBe(all.old)
  })

  it.each([1, 0])(
    'a first installation, killed after %s moves, and installed again',
    async (moves) => {
      const all = await setup(false)
      all.killAfter(moves)
      expect((await all.readLock()).previousBundleSha256).toBeNull()
      expect(existsSync(all.target)).toBe(moves === 1)
      if (moves === 1) expect(all.run('已移存')).toBe(true)
      await all.moveLock()
      await rm(join(all.applications, '.TheRSS Dev.installing-120'), { recursive: true })
      expect((await all.install({ timestamp: 'later' })).previousApp).toBeNull()
    }
  )

  it('any other layout: a group that does not fit changes nothing', async () => {
    const all = await setup()
    await all.install()
    await all.putLock({ previousBundleSha256: all.old })
    await writeFile(join(all.kept, 'added'), '')
    await mkdir(join(all.applications, `kept-unconfirmed-${timestamp}`))
    const before = await bundleFingerprint(all.home)
    expect(all.isSame(all.kept, all.old!)).toBe(false)
    expect(all.isSame(join(all.applications, 'absent.app'), all.old!)).toBe(false)
    expect([all.run('已移存'), all.run('已改回')]).toEqual([false, false])
    expect(await bundleFingerprint(all.home)).toBe(before)
  })
})

describe('the old application during an installation', () => {
  it('is named in the lock before the first move, and in the receipt', async () => {
    const all = await setup()
    const locks: unknown[] = []
    const renameApp = async (from: string, to: string) => {
      locks.push((await all.readLock()).previousBundleSha256)
      await rename(from, to)
    }
    const receipt = await all.install({ renameApp })
    expect(locks).toEqual([all.old, all.old])
    expect(JSON.parse(await readFile(receipt.receiptPath, 'utf8'))).toEqual(receipt)
    expect(receipt).toMatchObject({ previousApp: all.kept, previousBundleSha256: all.old })
  })

  it.each(['changes', 'goes away', 'arrives'])(
    'stops before the first move when it %s',
    async (how) => {
      const all = await setup(how !== 'arrives')
      const moved = join(all.home, 'moved.app')
      const copyApp = async (from: string, to: string) => {
        await copyFixture(from, to)
        if (how === 'changes') await writeFile(join(all.target, 'added'), '')
        if (how === 'goes away') await rename(all.target, moved)
        if (how === 'arrives') await makeApp(all.target, 'other')
      }
      const moves: string[] = []
      const renameApp = async (from: string) => void moves.push(from)
      await expect(all.install({ copyApp, renameApp })).rejects.toThrow(
        'changed during installation'
      )
      expect(moves).toEqual([])
      expect(await readdir(all.applications)).toEqual(how === 'goes away' ? [] : ['TheRSS Dev.app'])
      expect([existsSync(all.lock), existsSync(all.receipt)]).toEqual([false, false])
    }
  )

  it.each(['changed', 'missing'])(
    'leaves everything in place when the retained one is %s',
    async (how) => {
      const all = await setup()
      const renameApp = async (from: string, to: string) => {
        await rename(from, to)
        if (to !== all.target) return
        if (how === 'changed') await writeFile(join(all.kept, 'added'), '')
        else await rename(all.kept, join(all.home, 'moved.app'))
      }
      await expect(all.install({ renameApp })).rejects.toThrow('not confirmed to be back')
      expect(await bundleFingerprint(all.target)).toBe(all.fresh)
      expect(existsSync(all.kept)).toBe(how === 'changed')
      expect((await all.readLock()).previousBundleSha256).toBe(all.old)
      expect(existsSync(all.receipt)).toBe(false)
    }
  )

  it('has one printed fingerprint for the lock, the receipt and the document', async () => {
    const all = await setup()
    const print = (...given: string[]) =>
      spawnSync(execPath, [join(project, 'scripts/print-app-fingerprint.mjs'), ...given], {
        encoding: 'utf8'
      })
    expect(print(all.target)).toMatchObject({ status: 0, stdout: `${all.old}\n` })
    for (const given of [[], [all.target, all.target], [join(all.home, 'absent.app')]])
      expect(print(...given)).toMatchObject({ status: 1, stdout: '' })
  })
})
