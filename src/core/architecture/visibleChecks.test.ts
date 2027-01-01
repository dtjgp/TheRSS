import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  packageCheckArguments,
  packageVariant,
  unpackedBinding,
  withUnchangedPackage
} from '../../../scripts/checked-package.mjs'
import { bundleFingerprint } from '../../../scripts/local-beta-installer.mjs'
import {
  checkEnvironment,
  runCheck,
  runVisibleChecks,
  visibleChecks,
  withLock
} from '../../../scripts/run-visible-checks.mjs'

const project = resolve(import.meta.dirname, '../../..')
const folders: string[] = []
const makeFolder = async () => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'therss-visible-test-'))
  folders.push(folder)
  return folder
}
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

/** Files with the layout of a package. Nothing here can start. */
async function makeBundle() {
  const folder = await makeFolder()
  const bundle = join(folder, 'TheRSS.app')
  await mkdir(dirname(unpackedBinding(bundle)), { recursive: true })
  await writeFile(unpackedBinding(bundle), 'binding')
  return { bundle, folder, expected: await bundleFingerprint(bundle) }
}

describe('the check of a finished package', () => {
  const fingerprint = 'a'.repeat(64)

  it('needs the package and its fingerprint together', () => {
    const parse = (...given: string[]) => packageCheckArguments(given, '/project')
    expect(parse('--package=/made/TheRSS.app', `--expect=${fingerprint}`)).toEqual({
      ...{ bundle: '/made/TheRSS.app', expected: fingerprint, keep: false }
    })
    expect(parse('--keep')).toEqual({
      ...{ input: '/project', fsat: '/project/out/native-fsat/therss-fsat.node', keep: true }
    })
    for (const given of [
      ['--package=/made/TheRSS.app'],
      [`--expect=${fingerprint}`],
      ['--package=', `--expect=${fingerprint}`],
      ['--package=/made/TheRSS.app', '--expect=ABC'],
      ['--package=/made/TheRSS.app', `--expect=${fingerprint}`, '--input=/other'],
      ['--package=/made/TheRSS.app', `--expect=${fingerprint}`, '--fsat=/other'],
      ['--unknown']
    ])
      expect(() => parse(...given)).toThrow()
  })

  it('starts nothing for another package', async () => {
    const { bundle } = await makeBundle()
    const run = vi.fn(async () => 'result')
    const check = withUnchangedPackage({ bundle, expected: fingerprint }, run)
    await expect(check).rejects.toThrow('another fingerprint')
    expect(run).not.toHaveBeenCalled()
  })

  it('finds a change during the check, also after a failure', async () => {
    const { bundle, expected } = await makeBundle()
    expect(await withUnchangedPackage({ bundle, expected }, async () => 'result')).toBe('result')
    const fail = () => Promise.reject(new Error('The check failed'))
    await expect(withUnchangedPackage({ bundle, expected }, fail)).rejects.toThrow(/^The check/u)
    const change = async () => {
      await writeFile(unpackedBinding(bundle), 'changed')
      return fail()
    }
    const check = withUnchangedPackage({ bundle, expected }, change)
    await expect(check).rejects.toThrow(/The check failed[\s\S]*changed during the check/u)
  })

  // macOS only: the script copies the package with `/usr/bin/ditto`.
  it.runIf(process.platform === 'darwin')('changes the binding of a copy only', async () => {
    const { bundle, expected, folder } = await makeBundle()
    const given = { bundle, folder: join(folder, 'damaged'), change: vi.fn() }
    const copy = packageVariant(given)
    expect(copy).toBe(join(folder, 'damaged/TheRSS.app'))
    expect(given.change).toHaveBeenCalledWith(unpackedBinding(copy))
    await writeFile(unpackedBinding(copy), 'damaged')
    expect(await bundleFingerprint(bundle)).toBe(expected)
    expect(() => packageVariant(given)).toThrow('already exists')
    // A copy can never take the place of the package itself.
    expect(() => packageVariant({ ...given, folder })).toThrow('already exists')
  })
})

describe('the run of the visible checks', () => {
  const checks = visibleChecks({ bundle: '/a/TheRSS.app', expected: 'f' })
  /** `onReport` is called after each check, and the run goes on meanwhile. */
  const runWith = async (
    codes: number[],
    stopping = new AbortController(),
    onReport = () => {}
  ) => {
    const { bundle, expected, folder } = await makeBundle()
    const lock = join(folder, 'lock')
    const lines: string[] = []
    const run = vi.fn(async () => codes[run.mock.calls.length - 1]!)
    const report = (line: string) => {
      lines.push(line)
      onReport()
    }
    const { signal } = stopping
    const code = await runVisibleChecks({
      ...{ lock, bundle, expected, checks, run, report, signal }
    })
    expect(existsSync(lock)).toBe(false)
    return { code, lines, starts: run.mock.calls.length }
  }

  it('runs the three scripts, two of them before an installation', () => {
    expect(checks.map(({ required }) => required)).toEqual([true, true, false])
    for (const { args } of checks) expect(existsSync(args[0]!)).toBe(true)
    expect(checks[1]!.args.slice(1)).toEqual(['--package=/a/TheRSS.app', '--expect=f'])
  })

  it('ends with the code of a required check, and only reports a recommended one', async () => {
    expect(await runWith([5])).toMatchObject({
      code: 5,
      lines: [expect.stringContaining('exit 5')]
    })
    expect(await runWith([0, 3])).toMatchObject({ code: 3, lines: { length: 2 } })
    const { code, lines } = await runWith([0, 0, 1])
    expect([code, lines.map((line) => line.slice(0, 6))]).toEqual([
      0,
      ['exit 0', 'exit 0', 'exit 1']
    ])
    expect(lines[2]).toContain('recommended')
  })

  it('starts nothing when the user stops it while the package is looked at first', async () => {
    const stopping = new AbortController()
    setImmediate(() => stopping.abort())
    expect(await runWith([0], stopping)).toEqual({
      ...{ code: 130, lines: ['Stopped by the user'], starts: 0 }
    })
    await expect(runCheck({ args: ['-e', ''], signal: stopping.signal }, {})).rejects.toThrow()
  })

  it('starts nothing more after a stop, and sees one during the last look', async () => {
    const first = new AbortController()
    expect(await runWith([0], first, () => first.abort())).toMatchObject({ code: 130, starts: 1 })
    const last = new AbortController()
    let reports = 0
    const stopLater = () => {
      // The checks are over, and the package is looked at again.
      if (++reports === checks.length) setImmediate(() => last.abort())
    }
    expect(await runWith([0, 0, 0], last, stopLater)).toMatchObject({ code: 130, starts: 3 })
  })

  it('returns only the lock that it took', async () => {
    const lock = join(await makeFolder(), 'lock')
    const run = vi.fn(async () => existsSync(lock))
    expect(await withLock(lock, run)).toBe(true)
    await expect(withLock(lock, () => Promise.reject(new Error('Failed')))).rejects.toThrow(
      'Failed'
    )
    expect(existsSync(lock)).toBe(false)
    await mkdir(lock)
    await expect(withLock(lock, run)).rejects.toThrow('nothing was started')
    expect([run.mock.calls.length, existsSync(lock)]).toEqual([1, true])
  })

  it('leaves the lock of another run that took its place', async () => {
    const lock = join(await makeFolder(), 'lock')
    const replace = async () => {
      // The first folder stays, so that the second one cannot get its inode.
      await rename(lock, `${lock}-moved`)
      await mkdir(lock)
    }
    await expect(withLock(lock, replace)).rejects.toThrow('not the one of this run')
    expect(existsSync(lock)).toBe(true)
    await rm(lock, { recursive: true })
    const replaceAndFail = async () => {
      await rm(`${lock}-moved`, { recursive: true })
      await replace()
      throw new Error('The check failed')
    }
    const failure = withLock(lock, replaceAndFail)
    await expect(failure).rejects.toThrow(/The check failed[\s\S]*not the one of this run/u)
    expect(existsSync(lock)).toBe(true)
  })

  it('passes on no setting that could choose another program', () => {
    const given = {
      ...{ HOME: '/home', PATH: '/bin', PWD: '/here', THERSS_TEST_WINDOWS: 'visible' },
      ...{
        THERSS_NATIVE_APP_EXECUTABLE: '/x',
        THERSS_E2E_EXECUTABLE: '/x',
        THERSS_E2E_FIXTURES: '1'
      },
      ...{ ELECTRON_OVERRIDE_DIST_PATH: '/x', NODE_OPTIONS: '-r x', PWDEBUG: '1' }
    }
    const { variables, removed } = checkEnvironment(given, () => '/system')
    expect(variables).toEqual({
      ...{ HOME: '/home', PATH: '/bin', PWD: '/here', THERSS_TEST_WINDOWS: 'visible' },
      TMPDIR: '/system'
    })
    expect(removed).toHaveLength(6)
  })

  it('makes folders only where the system says, or does not start', async () => {
    const [system, inherited] = [await makeFolder(), await makeFolder()]
    const given = {
      ...{ PATH: process.env.PATH, TMPDIR: inherited, TMP: inherited, TEMP: inherited },
      MAC_CHROMIUM_TMPDIR: inherited
    }
    const { variables } = checkEnvironment(given, () => system)
    const program = "require('fs').mkdtempSync(require('os').tmpdir() + '/made-')"
    expect(await runCheck({ args: ['-e', program] }, variables)).toBe(0)
    expect([(await readdir(system)).length, await readdir(inherited)]).toEqual([1, []])
    expect(Object.values(variables)).not.toContain(inherited)
    const noAnswer = () => {
      throw new Error('No answer')
    }
    expect(() => checkEnvironment(given, noAnswer)).toThrow('No answer')
  })

  it('gives the exit code of a check, and ends it on request', async () => {
    const env = { PATH: process.env.PATH }
    expect(await runCheck({ args: ['-e', 'process.exit(4)'] }, env)).toBe(4)
    const stopping = new AbortController()
    const file = join(await makeFolder(), 'up')
    const program = `require('fs').writeFileSync(${JSON.stringify(file)}, 'up'); setInterval(() => 0, 1000)`
    const ended = runCheck({ args: ['-e', program], signal: stopping.signal }, env)
    await vi.waitFor(async () => expect(await readFile(file, 'utf8')).toBe('up'), 5000)
    stopping.abort()
    expect(await ended).toBe(1)
  })

  /** The real script in a copy of the project: own lock, and checks that only leave a mark. */
  async function copyOfScript() {
    const folder = await makeFolder()
    const bundle = join(folder, 'release', process.arch === 'arm64' ? 'mac-arm64' : 'mac')
    for (const path of ['scripts', 'src/main']) await mkdir(join(folder, path), { recursive: true })
    await mkdir(join(bundle, 'TheRSS.app'), { recursive: true })
    await writeFile(join(bundle, 'TheRSS.app/file'), 'content')
    const text = await readFile(join(project, 'scripts/run-visible-checks.mjs'), 'utf8')
    const lock = '/private/tmp/therss-m2-e2e.lock'
    expect(text.split(lock)).toHaveLength(2)
    const script = join(folder, 'scripts/run-visible-checks.mjs')
    await writeFile(script, text.replace(lock, join(folder, 'lock')))
    await writeFile(join(folder, 'scripts/visible-tests-only.mjs'), '')
    for (const file of ['src/main/macSystem.ts', 'scripts/checked-package.mjs'])
      await writeFile(join(folder, file), `export * from ${JSON.stringify(join(project, file))}`)
    const marks = join(folder, 'marks')
    const mark = `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(marks)}, 'x')`
    for (const { args } of checks)
      await writeFile(join(folder, 'scripts', basename(args[0]!)), mark)
    const expected = await bundleFingerprint(join(bundle, 'TheRSS.app'))
    const starts = async () => (existsSync(marks) ? (await readFile(marks, 'utf8')).length : 0)
    return { command: [process.execPath, script, `--expect=${expected}`], starts }
  }

  // macOS only: the script asks macOS for the temporary folder of the user before it starts.
  it.runIf(process.platform === 'darwin').each([
    ['an ordinary environment', {}, [], 0, 3],
    ['NODE_DEBUG', { NODE_DEBUG: 'child_process' }, [], 1, 0],
    ['an empty NODE_DEBUG', { NODE_DEBUG: '' }, [], 1, 0],
    ['NODE_DEBUG_NATIVE', { NODE_DEBUG_NATIVE: 'none-such' }, [], 1, 0],
    [
      'both names removed by the command of the report',
      { NODE_DEBUG: 'child_process', NODE_DEBUG_NATIVE: 'none-such' },
      ['-u', 'NODE_DEBUG', '-u', 'NODE_DEBUG_NATIVE'],
      0,
      3
    ]
  ] as const)(
    'shows no value of a variable with %s',
    async (_, debugging, unset, status, count) => {
      const { command, starts } = await copyOfScript()
      const values = { THERSS_GITHUB_TOKEN: randomUUID(), UNRELATED: randomUUID() }
      const ended = spawnSync('/usr/bin/env', [...unset, ...command], {
        encoding: 'utf8',
        env: { ...values, ...debugging }
      })
      // Only true or false here, so that a failure shows no value either.
      const shown = Object.values(values).some((value) =>
        `${ended.stdout}${ended.stderr}`.includes(value)
      )
      expect([shown, ended.status, await starts()]).toEqual([false, status, count])
      if (status === 0) return
      expect(ended.stdout).toBe('')
      expect(ended.stderr).toBe(
        `Nothing was started. Remove these variables first: ${Object.keys(debugging).join(', ')}\n`
      )
    }
  )

  it('is started by the report only without the debugging of Node', async () => {
    const report = 'docs/audits/2026-12-27-unified-ui/M5_REPORT.md'
    for (const file of [report, 'scripts/run-visible-checks.mjs']) {
      const lines = (await readFile(join(project, file), 'utf8')).split('\n')
      const commands = lines.filter((line) => line.includes('node scripts/run-visible-checks.mjs'))
      expect(commands).toHaveLength(1)
      expect(commands[0]).toContain(
        '/usr/bin/env -u NODE_DEBUG -u NODE_DEBUG_NATIVE THERSS_TEST_WINDOWS=visible node '
      )
    }
  })

  it('does not start without the agreement of the user', () => {
    const script = join(project, 'scripts/run-visible-checks.mjs')
    const env = { PATH: process.env.PATH, HOME: process.env.HOME }
    const ended = spawnSync(process.execPath, [script], { encoding: 'utf8', env })
    expect(ended).toMatchObject({ status: 3, stdout: '' })
  })
})
