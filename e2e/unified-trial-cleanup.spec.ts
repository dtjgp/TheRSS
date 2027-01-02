import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import fileSystem, {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { stderr } from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, test } from '@playwright/test'
import {
  createTrial,
  detachTrial,
  discardTrial,
  fillTrial,
  inspectTrial,
  removeTrial,
  type Trial
} from '../scripts/trial-unified-ui.mjs'
import {
  endTrial,
  idleProcess,
  isAlive,
  readRecord,
  treeDigest,
  trialCommand,
  withSandbox
} from './support/trialHarness'

/** What can be found at the path of a trial that is not that trial. */
const REPLACEMENTS = {
  无关目录: async (path: string) => {
    await mkdir(path)
    await writeFile(join(path, 'marker.txt'), 'must stay unchanged')
  },
  另一个有效编号的试用目录: async (path: string, temporary: string) => {
    const other = await createTrial({ temporary })
    await rename(other.directory, path)
    const record = { ...(await readRecord(path)), directory: path, log: join(path, 'trial.log') }
    await writeFile(join(path, 'trial.json'), JSON.stringify(record))
    expect((await inspectTrial(path, { temporary })).record.id).toBe(other.id)
    await writeFile(join(path, 'marker.txt'), 'must stay unchanged')
  }
} as const

/** Runs `swap` at the last moment before the script moves or deletes the folder at `path`. */
async function beforeDeletion(
  path: string,
  swap: () => Promise<void>,
  action: () => Promise<void>
) {
  const original = { rename: fileSystem.rename, rm: fileSystem.rm }
  let swapped = false
  const once = async (target: unknown) => {
    if (swapped || target !== path) return
    swapped = true
    await swap()
  }
  fileSystem.rename = async (from, to) => {
    await once(from)
    return original.rename(from, to)
  }
  fileSystem.rm = async (target, options) => {
    await once(target)
    return original.rm(target, options)
  }
  syncBuiltinESMExports()
  try {
    await action()
  } finally {
    Object.assign(fileSystem, original)
    syncBuiltinESMExports()
  }
  expect(swapped).toBe(true)
}

/** The place that a failed deletion names. */
const keptAt = (text: string) => /现在位于：(.+?)）?$/mu.exec(text)?.[1] ?? ''

/** What the script tells the user while `action` runs in this process. */
async function messages(action: () => Promise<void>): Promise<string> {
  const write = stderr.write
  let text = ''
  stderr.write = ((chunk: string) => {
    text += chunk
    return true
  }) as typeof stderr.write
  try {
    await action()
  } finally {
    stderr.write = write
  }
  return text
}

/** Stands for a helper of the application: only the complete profile argument identifies it. */
const helperOf = (trial: Trial) =>
  idleProcess('--type=utility', `--user-data-dir=${trial.profile}`, '--lang=zh-CN')

const end = (child: ChildProcess) =>
  new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) done(null)
    else child.once('exit', done).kill('SIGKILL')
  })

test.describe('试用目录只删除一次', () => {
  test.skip(process.platform !== 'darwin', '隔离试用只支持 macOS')

  test('辅助进程晚退出时，先保留完整的目录和记录，全部退出后才删除', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      await fillTrial(trial, { temporary })
      const before = await treeDigest(trial.directory)
      // One helper names the folder of the session instead of the profile.
      const session = join(trial.directory, 'session-Ab12yZ')
      const [first, second] = [
        await helperOf(trial),
        await idleProcess('--type=utility', `--user-data-dir=${session}`, '--lang=zh-CN')
      ]
      // A similar path belongs to another application and must not delay the cleanup.
      const other = await idleProcess(
        `--user-data-dir=${trial.profile}-other`,
        `--user-data-dir=${session}-other`,
        `--user-data-dir=${trial.directory}-other/session-Ab12yZ`
      )
      try {
        const cleanup = messages(() => discardTrial(trial, { temporary }))
        await sleep(700)
        expect(await treeDigest(trial.directory)).toBe(before)
        await end(first)
        await sleep(500)
        expect(await treeDigest(trial.directory)).toBe(before)
        // What the last helper still writes is removed together with the rest.
        await writeFile(join(trial.profile, 'late.txt'), 'late')
        await end(second)
        const text = await cleanup
        expect(text).toContain('试用目录已删除')
        expect(text).not.toContain('其他内容')
        expect(await readdir(temporary)).toEqual([])
        expect(isAlive(other.pid!)).toBe(true)
      } finally {
        for (const child of [first, second, other]) await end(child)
      }
    })
  })

  for (const [name, replace] of Object.entries(REPLACEMENTS)) {
    test(`等待辅助进程时目录被换成${name}，两个目录都不删除`, async () => {
      await withSandbox(async ({ temporary }) => {
        const trial = await createTrial({ temporary })
        const helper = await helperOf(trial)
        const moved = join(temporary, 'moved')
        try {
          const cleanup = messages(() => discardTrial(trial, { temporary }))
          await sleep(500)
          await rename(trial.directory, moved)
          await replace(trial.directory, temporary)
          const before = [await treeDigest(moved), await treeDigest(trial.directory)]
          await end(helper)
          expect(await cleanup).toContain(`试用目录没有删除：${trial.directory}`)
          expect([await treeDigest(moved), await treeDigest(trial.directory)]).toEqual(before)
        } finally {
          await end(helper)
        }
      })
    })

    test(`删除后同一位置出现${name}时不再删除，只作说明`, async () => {
      await withSandbox(async ({ temporary }) => {
        const trial = await createTrial({ temporary })
        const cleanup = messages(() => discardTrial(trial, { temporary }))
        while (existsSync(trial.directory)) await sleep(3)
        await replace(trial.directory, temporary)
        const before = await treeDigest(trial.directory)
        const text = await cleanup
        expect(await treeDigest(trial.directory)).toBe(before)
        expect(text).toContain('试用目录已删除')
        expect(text).toContain(`现在有其他内容，没有删除：${trial.directory}`)
      })
    })
  }

  for (const [name, replace] of Object.entries({
    ...REPLACEMENTS,
    带有同一份记录的副本: async (path: string, temporary: string) => {
      await mkdir(path)
      await copyFile(join(temporary, 'moved', 'trial.json'), join(path, 'trial.json'))
      await writeFile(join(path, 'marker.txt'), 'must stay unchanged')
    },
    指向原目录的符号链接: (path: string, temporary: string) =>
      symlink(join(temporary, 'moved'), path)
  })) {
    test(`最后一次核对后目录被换成${name}，两个目录都不删除，并说明位置`, async () => {
      await withSandbox(async ({ temporary }) => {
        const trial = await createTrial({ temporary })
        await fillTrial(trial, { temporary })
        const moved = join(temporary, 'moved')
        let before: readonly string[] = []
        let text = ''
        await beforeDeletion(
          trial.directory,
          async () => {
            await rename(trial.directory, moved)
            await replace(trial.directory, temporary)
            before = [await treeDigest(moved), await treeDigest(trial.directory)]
          },
          async () => void (text = await messages(() => discardTrial(trial, { temporary })))
        )
        expect(text).toContain(`试用目录没有删除：${trial.directory}`)
        expect(text).not.toContain('试用目录已删除')
        expect(existsSync(trial.directory)).toBe(false)
        expect(keptAt(text)).toContain(temporary)
        expect([await treeDigest(moved), await treeDigest(keptAt(text))]).toEqual(before)
      })
    })
  }

  const STAGES = {
    被换成真实目录: async (stage: string, other: string) => {
      await rename(stage, `${other}-old`)
      await rename(other, stage)
    },
    被换成符号链接: async (stage: string, other: string) => {
      await rename(stage, `${other}-old`)
      await symlink(other, stage)
    },
    被移走: (stage: string, other: string) => rename(stage, `${other}-old`)
  } as const

  for (const [name, replace] of Object.entries(STAGES)) {
    test(`stage ${name}时，退出后保留整个试用目录，并说明位置`, async () => {
      await withSandbox(async ({ temporary, marked }) => {
        const trial = await createTrial({ temporary })
        await fillTrial(trial, { temporary })
        await replace(trial.stage, marked)
        const before = await treeDigest(trial.directory)
        // The target of the link, or null when the folder itself is in the trial now.
        const target = existsSync(marked) ? await treeDigest(marked) : null
        const text = await messages(() => discardTrial(trial, { temporary }))
        expect(text).toContain(`试用目录没有删除：${trial.directory}`)
        expect(text).toContain('stage')
        expect(text).not.toContain('试用目录已删除')
        expect(existsSync(keptAt(text))).toBe(true)
        expect(await treeDigest(keptAt(text))).toBe(before)
        expect(existsSync(marked) ? await treeDigest(marked) : null).toBe(target)
      })
    })

    test(`应用运行时 stage ${name}，--stop 不说已删除`, async () => {
      await withSandbox(async (sandbox) => {
        const { marked, polluted } = sandbox
        let directory: string | undefined
        try {
          const started = await trialCommand(polluted, '--detach', '--no-build')
          expect(started.code, started.stderr).toBe(0)
          directory = (JSON.parse(started.stdout) as { directory: string }).directory
          const { guardPid } = await readRecord(directory)
          await replace(join(directory, 'stage'), marked)
          const stop = await trialCommand(polluted, '--stop', directory)
          expect(stop.code, stop.stderr).toBe(1)
          expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
          expect(stop.stderr).not.toContain('试用目录已删除')
          await expect.poll(() => isAlive(guardPid!)).toBe(false)
          const kept = keptAt(stop.stderr)
          expect((await readRecord(kept)).directory).toBe(directory)
          const other = existsSync(marked) ? marked : join(kept, 'stage')
          expect(await readdir(other)).toEqual(['marker.txt'])
          expect(await readFile(join(other, 'marker.txt'), 'utf8')).toBe('must stay unchanged')
        } finally {
          await endTrial(sandbox, directory)
        }
      })
    })
  }

  test('浏览器数据目录与应用的记录不符时，试用目录留在原处；相符时删除', async () => {
    await withSandbox(async ({ temporary, marked }) => {
      const trial = await createTrial({ temporary })
      const session = join(trial.directory, 'session-Ab12yZ')
      const record = join(trial.stage, 'session.json')
      await mkdir(session)
      const { dev, ino } = await lstat(session, { bigint: true })
      const valid = JSON.stringify({ name: 'session-Ab12yZ', identity: `${dev}:${ino}` })
      const expectKept = async (problem: string) => {
        const before = [await treeDigest(trial.directory), await treeDigest(marked)]
        const text = await messages(() => discardTrial(trial, { temporary }))
        expect(text).toContain(`试用目录没有删除：${trial.directory}（核对失败：${problem}）`)
        expect([await treeDigest(trial.directory), await treeDigest(marked)]).toEqual(before)
      }
      for (const content of ['{', 'null', '{}', valid.replace('session-', '../session-')]) {
        await writeFile(record, content)
        await expectKept('session 的记录已损坏')
      }
      await unlink(record)
      await expectKept('session 没有记录')
      const outside = join(temporary, 'outside.json')
      await writeFile(outside, valid)
      for (const put of [symlink, link]) {
        await put(outside, record)
        await expectKept('session 的记录无法读取')
        await unlink(record)
      }
      await writeFile(record, valid.padEnd(5_000))
      await expectKept('session 的记录无法读取')
      await writeFile(record, valid)
      await rename(session, `${session}.old`)
      await expectKept('session 已被替换或移走')
      await symlink(marked, session)
      await expectKept('session 已被替换或移走')
      await unlink(session)
      await mkdir(session)
      await expectKept('session 已被替换或移走')
      await rmdir(session)
      await rename(`${session}.old`, session)
      expect(await messages(() => discardTrial(trial, { temporary }))).toContain('试用目录已删除')
      expect(existsSync(trial.directory)).toBe(false)
    })
  })

  test('没有 stage 记录的旧试用仍完整删除；多出的 stage 不删除', async () => {
    await withSandbox(async ({ temporary }) => {
      const earlier = async () => {
        const trial = await createTrial({ temporary })
        const { folderIdentities, ...record } = await readRecord(trial.directory)
        expect(Object.keys(folderIdentities!).sort()).toEqual(['profile', 'stage', 'vault'])
        for (const [name, identity] of Object.entries(folderIdentities!)) {
          const { dev, ino } = await lstat(join(trial.directory, name), { bigint: true })
          expect(identity).toBe(`${dev}:${ino}`)
        }
        await writeFile(join(trial.directory, 'trial.json'), JSON.stringify(record))
        return trial
      }
      const old = await earlier()
      await rmdir(old.stage)
      expect((await inspectTrial(old.directory, { temporary })).process).toBe('not-started')
      await removeTrial(old.directory, old.id, { temporary })
      expect(await readdir(temporary)).toEqual([])
      const unknown = await earlier()
      const text = await messages(() => discardTrial(unknown, { temporary }))
      expect(text).toContain('stage')
      expect(existsSync(join(keptAt(text), 'stage'))).toBe(true)
    })
  })

  test('旧脚本的试用可以没有浏览器数据目录的记录', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      const { sessionRecord, ...record } = await readRecord(trial.directory)
      expect(sessionRecord).toBe(true)
      await writeFile(join(trial.directory, 'trial.json'), JSON.stringify(record))
      await mkdir(join(trial.directory, 'session-Ab12yZ'))
      await removeTrial(trial.directory, trial.id, { temporary })
      expect(await readdir(temporary)).toEqual([])
    })
  })

  for (const keep of [false, true])
    test(`应用退出时原位置是另一个有效试用，它的记录逐字不变${keep ? '，--keep' : ''}`, async () => {
      await withSandbox(async (sandbox) => {
        const { temporary, polluted } = sandbox
        const moved = join(temporary, 'moved')
        const flags = keep ? ['--keep'] : []
        const started = await trialCommand(polluted, '--detach', '--no-build', ...flags)
        expect(started.code, started.stderr).toBe(0)
        const { directory } = JSON.parse(started.stdout) as { directory: string }
        const { id, pid, guardPid } = await readRecord(directory)
        try {
          await rename(directory, moved)
          await REPLACEMENTS.另一个有效编号的试用目录(directory, temporary)
          const records = async () => [
            await readFile(join(directory, 'trial.json'), 'utf8'),
            await readFile(join(moved, 'trial.json'), 'utf8')
          ]
          const before = [await records(), await treeDigest(directory)]
          process.kill(guardPid!, 'SIGTERM')
          await expect.poll(() => isAlive(guardPid!), { timeout: 12_000 }).toBe(false)
          expect(isAlive(pid!)).toBe(false)
          expect([await records(), await treeDigest(directory)]).toEqual(before)
          expect((await inspectTrial(directory, { temporary })).record.id).not.toBe(id)
          expect(await readFile(join(moved, 'trial.log'), 'utf8')).toContain('没有写入试用记录')
        } finally {
          // The guard is a process of this test, and it asks its application to quit.
          if (isAlive(guardPid!)) process.kill(guardPid!, 'SIGTERM')
        }
      })
    })

  for (const [field, value] of Object.entries({
    id: '00000000-0000-4000-8000-000000000000',
    pid: 1,
    guardPid: 1,
    state: 'exited'
  }))
    test(`应用运行时记录中的 ${field} 改变，守护进程只报告，不写入`, async () => {
      await withSandbox(async ({ polluted }) => {
        const started = await trialCommand(polluted, '--detach', '--no-build', '--keep')
        expect(started.code, started.stderr).toBe(0)
        const { directory } = JSON.parse(started.stdout) as { directory: string }
        const record = await readRecord(directory)
        const { guardPid, pid, command } = record
        try {
          const path = join(directory, 'trial.json')
          const changed = { ...record, [field]: value }
          if (field === 'id')
            changed.command = [...command!.slice(0, 3), `--therss-trial-id=${changed.id}`]
          await writeFile(path, JSON.stringify(changed))
          process.kill(guardPid!, 'SIGTERM')
          await expect.poll(() => isAlive(guardPid!), { timeout: 12_000 }).toBe(false)
          expect(isAlive(pid!)).toBe(false)
          expect(await readFile(path, 'utf8')).toBe(JSON.stringify(changed))
          expect(await readFile(join(directory, 'trial.log'), 'utf8')).toContain(
            '核对失败：试用记录已改变'
          )
        } finally {
          if (isAlive(guardPid!)) process.kill(guardPid!, 'SIGTERM')
        }
      })
    })

  test('删除中途失败时，说明剩余内容的位置', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      const locked = join(trial.profile, 'locked')
      await mkdir(locked)
      await writeFile(join(locked, 'file.txt'), 'x')
      await chmod(locked, 0o500)
      const text = await messages(() => discardTrial(trial, { temporary }))
      const left = join(keptAt(text) || trial.directory, 'profile', 'locked')
      await chmod(left, 0o700)
      expect(left).toContain('therss-unified-trial-delete-')
      expect(await readdir(left)).toEqual(['file.txt'])
    })
  })

  test('目录被换成带有同一份记录的副本时不删除', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      const moved = join(temporary, 'moved')
      await rename(trial.directory, moved)
      await mkdir(trial.directory)
      await copyFile(join(moved, 'trial.json'), join(trial.directory, 'trial.json'))
      await expect(removeTrial(trial.directory, trial.id, { temporary })).rejects.toThrow('被替换')
      expect(await readdir(trial.directory)).toEqual(['trial.json'])
      expect((await readdir(moved)).sort()).toEqual(['profile', 'stage', 'trial.json', 'vault'])
    })
  })

  test('辅助进程超时未退出，或无法读取进程列表时，保留目录并说明', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      await fillTrial(trial, { temporary })
      const before = await treeDigest(trial.directory)
      const helper = await helperOf(trial)
      try {
        const late = await messages(() => discardTrial(trial, { temporary }))
        expect(late).toContain(`试用目录没有删除：${trial.directory}`)
        expect(late).toContain('辅助进程')
        // The cleanup only waits; it never ends a process.
        expect(isAlive(helper.pid!)).toBe(true)
      } finally {
        await end(helper)
      }
      const findHelpers = () => Promise.reject(new Error('核对失败：无法读取进程列表'))
      const unknown = await messages(() => discardTrial(trial, { temporary, findHelpers }))
      expect(unknown).toContain('无法读取进程列表')
      expect(await treeDigest(trial.directory)).toBe(before)
    })
  })

  test('缓慢的进程查询也受 5 秒上限约束，超过后的结果不算数', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      const before = await treeDigest(trial.directory)
      const limits: number[] = []
      // The second answer says that all helpers have ended, but it comes after the limit.
      const findHelpers = async (_profile: string, timeout: number) => {
        limits.push(timeout)
        await sleep(limits.length === 1 ? 4_250 : 1_300)
        return limits.length === 1 ? ['helper'] : []
      }
      const started = Date.now()
      const text = await messages(() => discardTrial(trial, { temporary, findHelpers }))
      expect(Date.now() - started).toBeLessThan(5_500)
      expect(text).toContain(`试用目录没有删除：${trial.directory}`)
      expect(text).toContain('辅助进程')
      expect(limits).toHaveLength(2)
      expect(limits[0]).toBeLessThanOrEqual(5_000)
      expect(limits[1]).toBeLessThan(1_000)
      expect(await treeDigest(trial.directory)).toBe(before)
    })
  })

  test('最后一次进程查询被时间上限中断时，说明辅助进程没有结束，不说无法读取', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      const before = await treeDigest(trial.directory)
      let queries = 0
      const findHelpers = async (_profile: string, timeout: number) => {
        if (++queries === 1) {
          await sleep(timeout - 150)
          return ['helper']
        }
        // The system ends the query a moment before the timer of the script.
        await sleep(Math.max(0, timeout - 10))
        throw new Error('核对失败：无法读取进程列表', { cause: { killed: true } })
      }
      const text = await messages(() => discardTrial(trial, { temporary, findHelpers }))
      expect(queries).toBe(2)
      expect(text).toContain('辅助进程')
      expect(text).not.toContain('无法读取进程列表')
      expect(await treeDigest(trial.directory)).toBe(before)
    })
  })

  test('等待辅助进程到上限时立即结束，系统时间改变时也一样', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      const now = Date.now
      let late = false
      let timer: NodeJS.Timeout | undefined
      const findHelpers = async (_profile: string, timeout: number) => {
        if (!timer) {
          // Same event loop, so a busy computer delays both timers in the same way.
          timer = setTimeout(() => (late = true), timeout + 60)
          Date.now = () => now() - 3_600_000
          await sleep(timeout - 20)
        }
        return ['helper']
      }
      try {
        const removal = removeTrial(trial.directory, trial.id, { temporary, findHelpers })
        await Promise.race([expect(removal).rejects.toThrow('辅助进程'), sleep(6_000)])
        expect(late).toBe(false)
        expect(existsSync(trial.directory)).toBe(true)
      } finally {
        Date.now = now
        clearTimeout(timer)
      }
    })
  })

  test('启动超时后守护进程保留了目录时，启动命令不再等待和清理', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      let directory: string | undefined
      let helper: ChildProcess | undefined
      let timer: NodeJS.Timeout | undefined
      try {
        const findWindow = async () => {
          if (!helper) {
            const [name] = await readdir(temporary)
            directory = join(temporary, name!)
            helper = await idleProcess(`--user-data-dir=${join(directory, 'profile')}`)
            // After the guard has given up, but early enough for a second cleanup to notice it.
            timer = setTimeout(() => helper!.kill('SIGKILL'), 8_000)
          }
          return null
        }
        let failure = ''
        const text = await messages(() =>
          detachTrial({ temporary, source: { ...polluted }, findWindow, timeout: 1_300 }).then(
            () => undefined,
            (error: Error) => void (failure = error.message)
          )
        )
        expect(failure).toContain('没有出现')
        expect(failure).toContain(`试用目录没有删除：${directory}`)
        expect(text).toContain(`守护进程没有删除：${directory}`)
        expect(text).not.toContain('试用目录已删除')
        // The command has returned before the helper ended, and nothing deletes the trial later.
        expect(isAlive(helper!.pid!)).toBe(true)
        const { pid, guardPid } = await readRecord(directory!)
        expect([isAlive(pid!), isAlive(guardPid!)]).toEqual([false, false])
        await end(helper!)
        await sleep(500)
        expect((await readRecord(directory!)).pid).toBe(pid)
      } finally {
        clearTimeout(timer)
        if (helper) await end(helper)
        await endTrial(sandbox, directory)
      }
    })
  })

  test('--stop 期间试用目录被移走时，不说已删除', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      const moved = join(temporary, 'moved')
      let directory: string | undefined
      let helper: ChildProcess | undefined
      try {
        const started = await trialCommand(polluted, '--detach', '--no-build')
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        const { pid, guardPid, id } = await readRecord(directory)
        helper = await idleProcess(`--user-data-dir=${join(directory, 'profile')}`)
        const stopping = trialCommand(polluted, '--stop', directory)
        await expect.poll(() => isAlive(pid!), { timeout: 12_000 }).toBe(false)
        await rename(directory, moved)
        await REPLACEMENTS.无关目录(directory)
        await end(helper)
        const stop = await stopping
        expect(stop.code, stop.stderr).toBe(1)
        expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
        expect(stop.stderr).toContain('没有确认删除')
        expect(stop.stderr).toContain(directory)
        await expect.poll(() => isAlive(guardPid!)).toBe(false)
        expect((await readRecord(moved)).id).toBe(id)
        expect(await readFile(join(directory, 'marker.txt'), 'utf8')).toBe('must stay unchanged')
      } finally {
        if (helper) await end(helper)
        if (directory && !existsSync(moved)) await endTrial(sandbox, directory)
      }
    })
  })

  test('--stop 期间目录被移走且记录被改写时，不说已删除', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      const moved = join(temporary, 'moved')
      let directory: string | undefined
      let helper: ChildProcess | undefined
      try {
        const started = await trialCommand(polluted, '--detach', '--no-build')
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        const record = await readRecord(directory)
        helper = await idleProcess(`--user-data-dir=${join(directory, 'profile')}`)
        const stopping = trialCommand(polluted, '--stop', directory)
        await expect.poll(() => isAlive(record.pid!), { timeout: 12_000 }).toBe(false)
        await rename(directory, moved)
        // The original record file gets the same link count as after a deletion.
        await writeFile(join(moved, 'next.json'), JSON.stringify(record))
        await rename(join(moved, 'next.json'), join(moved, 'trial.json'))
        await end(helper)
        const stop = await stopping
        expect(stop.code, stop.stderr).toBe(1)
        expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
        expect(stop.stderr).toContain('没有确认删除')
        expect((await readRecord(moved)).id).toBe(record.id)
        expect(existsSync(join(moved, 'profile'))).toBe(true)
        await expect.poll(() => isAlive(record.guardPid!)).toBe(false)
        expect(await readdir(temporary)).toEqual(['moved'])
      } finally {
        if (helper) await end(helper)
        if (directory && !existsSync(moved)) await endTrial(sandbox, directory)
      }
    })
  })

  test('没有守护进程的有效结果时，--stop 仍结束应用，但只报告没有确认删除', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      let directory: string | undefined
      try {
        const started = await trialCommand(polluted, '--detach', '--no-build')
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        const { id, inode, pid, guardPid } = await readRecord(directory)
        // Like a guard of an earlier version, which does not answer.
        process.kill(guardPid!, 'SIGKILL')
        await expect.poll(() => isAlive(guardPid!)).toBe(false)
        const stopping = trialCommand(polluted, '--stop', directory)
        const replies = async () =>
          (await readdir(temporary)).filter((name) => name.startsWith('therss-unified-trial-stop-'))
        await expect.poll(replies).toHaveLength(1)
        // A result for another folder with the same trial ID does not count.
        await writeFile(
          join(temporary, (await replies())[0]!, 'result.json'),
          JSON.stringify({ id, inode: `${inode}0`, removed: true, message: '' })
        )
        const stop = await stopping
        expect(stop.code, stop.stderr).toBe(1)
        expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
        expect(stop.stderr).toContain('没有确认删除')
        expect(isAlive(pid!)).toBe(false)
        expect((await readRecord(directory)).id).toBe(id)
        // This result is not of our guard, so it stays, and the user is told where.
        const [reply] = await replies()
        expect(await readdir(join(temporary, reply!))).toEqual(['result.json'])
        expect(stop.stderr).toContain(`没有删除：${join(temporary, reply!)}`)
      } finally {
        await endTrial(sandbox, directory)
      }
    })
  })

  for (const [name, change] of Object.entries({
    '被换成其他目录时，两个目录都保留，也不采用其中的结果': async (
      reply: string,
      moved: string,
      result: string
    ) => {
      await rename(reply, moved)
      await mkdir(reply)
      await writeFile(join(reply, 'result.json'), result)
      await writeFile(join(reply, 'survivor.txt'), 'must stay unchanged')
    },
    '中出现其他文件时，只删除结果文件': (reply: string) =>
      writeFile(join(reply, 'survivor.txt'), 'must stay unchanged')
  }))
    test(`--stop 等待时回执目录${name}`, async () => {
      await withSandbox(async (sandbox) => {
        const { temporary, polluted } = sandbox
        const moved = join(temporary, 'moved')
        let directory: string | undefined
        let helper: ChildProcess | undefined
        try {
          const started = await trialCommand(polluted, '--detach', '--no-build')
          expect(started.code, started.stderr).toBe(0)
          directory = (JSON.parse(started.stdout) as { directory: string }).directory
          const { id, inode, pid, guardPid } = await readRecord(directory)
          helper = await idleProcess(`--user-data-dir=${join(directory, 'profile')}`)
          const since = performance.now()
          const elapsed = () => `${Math.round(performance.now() - since)} ms`
          let outcome = ''
          const stopping = trialCommand(polluted, '--stop', directory).then((result) => {
            outcome = `--stop 在 ${elapsed()} 后结束：${JSON.stringify(result)}`
            return result
          })
          // The folder exists before the signal is sent. Without it, the message tells why.
          let entry: string | undefined
          await expect
            .poll(
              async () => {
                const entries = await readdir(temporary)
                entry = entries.find((name) => name.startsWith('therss-unified-trial-stop-'))
                return entry ?? (outcome || `--stop 已运行 ${elapsed()}，还没有结束`)
              },
              { timeout: 12_000 }
            )
            .toMatch(/^therss-unified-trial-stop-/u)
          await expect.poll(() => isAlive(pid!), { timeout: 12_000 }).toBe(false)
          const reply = join(temporary, entry!)
          expect(existsSync(reply), outcome || `--stop 已运行 ${elapsed()}`).toBe(true)
          await change(reply, moved, JSON.stringify({ id, inode, removed: true, message: '' }))
          const before = await treeDigest(reply)
          await end(helper)
          const stop = await stopping
          await expect.poll(() => isAlive(guardPid!)).toBe(false)
          expect(await treeDigest(reply)).toBe(before)
          expect(await readFile(join(reply, 'survivor.txt'), 'utf8')).toBe('must stay unchanged')
          expect(stop.stderr).toContain(`没有删除：${reply}`)
          // The guard deleted the trial in both cases, but only one result could be trusted.
          expect(existsSync(directory)).toBe(false)
          expect(existsSync(moved)).toBe(change.length > 1)
          expect(JSON.parse(stop.stdout)).toMatchObject({ removed: !existsSync(moved) })
          expect(stop.code, stop.stderr).toBe(existsSync(moved) ? 1 : 0)
        } finally {
          if (helper) await end(helper)
          await endTrial(sandbox, directory)
        }
      })
    })

  test('--stop 等待真实应用的清理，并说明同一位置出现的其他内容', async () => {
    await withSandbox(async (sandbox) => {
      const { polluted } = sandbox
      let directory: string | undefined
      let helper: ChildProcess | undefined
      try {
        const started = await trialCommand(polluted, '--detach', '--no-build')
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        const { pid, guardPid } = await readRecord(directory)
        helper = await idleProcess(`--user-data-dir=${join(directory, 'profile')}`)
        const stopping = trialCommand(polluted, '--stop', directory)
        await expect.poll(() => isAlive(pid!), { timeout: 12_000 }).toBe(false)
        await sleep(700)
        expect((await readRecord(directory)).pid).toBe(pid)
        await end(helper)
        while (existsSync(directory)) await sleep(3)
        await REPLACEMENTS.无关目录(directory)
        const stop = await stopping
        expect(stop.code, stop.stderr).toBe(0)
        expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: true })
        expect(stop.stderr).toContain(`现在有其他内容，没有删除：${directory}`)
        await expect.poll(() => isAlive(guardPid!)).toBe(false)
        expect(await readdir(directory)).toEqual(['marker.txt'])
      } finally {
        if (helper) await end(helper)
        await endTrial(sandbox, directory)
      }
    })
  })
})
