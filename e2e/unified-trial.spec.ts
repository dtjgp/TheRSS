import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { _electron as electron, expect, test } from '@playwright/test'
import {
  createSyntheticReaderSources,
  writeSyntheticReports
} from '../scripts/synthetic-reader-reports.mjs'
import { writeSyntheticWikiVault } from '../scripts/synthetic-wiki-vault.mjs'
import {
  allowedEnvironment,
  createTrial,
  detachTrial,
  discardTrial,
  electronExecutable,
  fillTrial,
  inspectTrial,
  parseArguments,
  removeTrial,
  startProcess,
  type SpawnFunction,
  type TrialRecord
} from '../scripts/trial-unified-ui.mjs'
import { readReportWith } from '../src/core/integrations/reportReader'
import { reportIoFromBinding } from '../src/core/integrations/reportReaderFiles'
import { parseReaderMarkdownBlocks } from '../src/shared/readerMarkdown'
import type { ReportReaderQuery } from '../src/shared/reportReader'
import {
  endTrial,
  idleProcess,
  isAlive,
  POLLUTED_NAMES,
  processEnvironment,
  processFields,
  readRecord,
  REPOSITORY,
  treeDigest,
  trialCommand,
  withSandbox,
  type Sandbox
} from './support/trialHarness'

const ALLOWED = /^(?:PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_.*|__CF_USER_TEXT_ENCODING)$/u

interface RecordedStart {
  readonly command: string
  readonly args: readonly string[]
  readonly options: Parameters<SpawnFunction>[2]
}

/** Replaces only the operating system call, so that tests see exactly what would be started. */
function recorder(): { starts: RecordedStart[]; spawn: SpawnFunction } {
  const starts: RecordedStart[] = []
  return {
    starts,
    spawn: (command, args, options) => {
      starts.push({ command, args, options })
      return {} as ReturnType<SpawnFunction>
    }
  }
}

const macOnly = () =>
  test.skip(process.platform !== 'darwin', '试用脚本使用 macOS 的窗口列表和进程信息')

/** The real report reader over the native binding that the build step produced. */
function readReport(root: string, query: ReportReaderQuery) {
  const binding: unknown = createRequire(import.meta.url)('../out/native-fsat/therss-fsat.node')
  return readReportWith(reportIoFromBinding(binding), root, query)
}

test.describe('参数和环境变量', () => {
  macOnly()

  test('接受契约中的命令，拒绝其他组合', () => {
    expect(parseArguments([])).toEqual({ command: 'run', keep: false, build: true })
    expect(parseArguments(['--detach', '--keep', '--no-build'])).toEqual({
      command: 'detach',
      keep: true,
      build: false
    })
    expect(parseArguments(['--status', '/x'])).toEqual({ command: 'status', directory: '/x' })
    expect(parseArguments(['--stop', '/x'])).toEqual({ command: 'stop', directory: '/x' })
    for (const args of [
      ['--status'],
      ['--stop'],
      ['--stop', '--keep'],
      ['--stop', '/x', '--keep'],
      ['--status', '/x', '--stop', '/x'],
      ['--detach', '--status', '/x'],
      ['--detach', '--detach'],
      ['--unknown'],
      ['/x']
    ])
      expect(() => parseArguments(args), args.join(' ')).toThrow()
  })

  test('构建、守护进程和应用的变量名恰好等于允许清单', async () => {
    await withSandbox(async ({ temporary, polluted }) => {
      const trial = await createTrial({ temporary })
      const { starts, spawn } = recorder()
      startProcess('build', null, { spawn, source: polluted })
      startProcess('guard', trial, { spawn, source: polluted })
      startProcess('application', trial, { spawn, source: polluted })

      const expected = Object.keys(polluted)
        .filter((name) => ALLOWED.test(name))
        .sort()
      expect(expected).toEqual(expect.arrayContaining(['HOME', 'LC_TRIAL_TEST', 'PATH', 'TMPDIR']))
      const names = starts.map(({ options }) => Object.keys(options.env).sort())
      expect(names).toEqual([
        expected,
        expected,
        [...expected, 'THERSS_LLM_WIKI_PATH', 'THERSS_TRIAL_FIXTURES'].sort()
      ])
      const application = starts[2]!
      expect(application.options.env.THERSS_TRIAL_FIXTURES).toBe('1')
      expect(application.options.env.THERSS_LLM_WIKI_PATH === trial.vault).toBe(true)
      expect(application.args).toEqual([
        `--user-data-dir=${trial.profile}`,
        REPOSITORY,
        `--therss-trial-id=${trial.id}`
      ])
      expect(starts[1]!.options.detached).toBe(true)
      expect(allowedEnvironment({ HOME: '/h', OTHER: 'x' })).toEqual({ HOME: '/h' })
    })
  })

  test('ELECTRON_OVERRIDE_DIST_PATH 不改变使用的 Electron', async () => {
    await withSandbox(async ({ polluted }) => {
      const source = { ...polluted }
      const executable = electronExecutable(source)
      expect(executable.startsWith(`${REPOSITORY}/node_modules/electron/`)).toBe(true)
      expect(source).not.toHaveProperty('ELECTRON_OVERRIDE_DIST_PATH')
    })
  })
})

test.describe('路径安全和清理', () => {
  macOnly()

  test('临时目录经过符号链接时使用真实路径', async () => {
    await withSandbox(async ({ temporary }) => {
      const link = join(temporary, '..', 'link')
      await symlink(temporary, link)
      const trial = await createTrial({ temporary: link })
      expect(trial.directory.startsWith(`${temporary}/therss-unified-trial-`)).toBe(true)
      expect(await realpath(trial.vault)).toBe(trial.vault)
      expect(await readRecord(trial.directory)).toMatchObject({
        directory: trial.directory,
        id: trial.id,
        state: 'prepared',
        log: join(trial.directory, 'trial.log')
      })
      await fillTrial(trial, { temporary: link })
      const files = async (root: string) =>
        (await readdir(root, { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
          .sort()
      const reports = join(temporary, 'reports')
      const wiki = join(temporary, 'wiki')
      for (const root of [reports, wiki]) await mkdir(root)
      await writeSyntheticReports(reports, {
        longEdition: true,
        runStates: true,
        ...{ weeklyHistory: true }
      })
      await writeSyntheticWikiVault(wiki)
      expect(await files(trial.vault)).toEqual(
        ['.therss-trial', ...(await files(reports)), ...(await files(wiki))].sort()
      )
      expect(await readFile(join(trial.vault, '.therss-trial'), 'utf8')).toBe(trial.id)
      expect((await readdir(trial.directory)).sort()).toEqual([
        'profile',
        'stage',
        'trial.json',
        'vault'
      ])
      expect(await readdir(trial.stage)).toEqual([])
      expect((await lstat(trial.stage)).mode & 0o777).toBe(0o700)
      await removeTrial(trial.directory, trial.id, { temporary: link })
      expect(existsSync(trial.directory)).toBe(false)
    })
  })

  for (const child of ['profile', 'vault'] as const) {
    test(`${child} 在写入报告前变成符号链接时拒绝继续`, async () => {
      await withSandbox(async ({ temporary, marked }) => {
        const before = await treeDigest(marked)
        const trial = await createTrial({ temporary })
        await rm(trial[child], { recursive: true })
        await symlink(marked, trial[child])
        await expect(fillTrial(trial, { temporary })).rejects.toThrow(child)
        expect(await treeDigest(marked)).toBe(before)
        if (child === 'profile') expect(await readdir(trial.vault)).toEqual([])
        // Cleaning up removes the link itself and never follows it.
        await removeTrial(trial.directory, trial.id, { temporary })
        expect(await treeDigest(marked)).toBe(before)
      })
    })

    test(`${child} 在启动前变成符号链接时守护进程不启动应用`, async () => {
      await withSandbox(async (sandbox) => {
        const { temporary, marked, polluted } = sandbox
        const before = await treeDigest(marked)
        const trial = await createTrial({ temporary, keep: true })
        await fillTrial(trial, { temporary })
        await rename(trial[child], join(temporary, 'moved'))
        await symlink(marked, trial[child])
        const recordBefore = await readRecord(trial.directory)
        const guard = await trialCommand(polluted, '--guard', trial.directory)
        expect(guard.code).not.toBe(0)
        expect(guard.stderr).toContain(child)
        expect(await readRecord(trial.directory)).toEqual(recordBefore)
        expect(await treeDigest(marked)).toBe(before)
      })
    })
  }

  for (const [name, path] of [
    ['第一层文件夹', 'Literatures'],
    ['嵌套的文件夹', 'Literatures/Digests/ArXiv_Daily'],
    ['嵌套的笔记文件夹', 'Literatures/Notes']
  ] as const)
    test(`${name}已经是符号链接时停止，链接指向的目录不变`, async () => {
      await withSandbox(async ({ temporary, marked }) => {
        const before = await readdir(marked, { recursive: true })
        const digest = await treeDigest(marked)
        const trial = await createTrial({ temporary })
        await mkdir(dirname(join(trial.vault, path)), { recursive: true })
        await symlink(marked, join(trial.vault, path))
        await expect(fillTrial(trial, { temporary })).rejects.toThrow('已有')
        await removeTrial(trial.directory, trial.id, { temporary })
        expect(await readdir(marked, { recursive: true })).toEqual(before)
        expect(await treeDigest(marked)).toBe(digest)
      })
    })

  test('已有的报告文件和文件链接不会被覆盖', async () => {
    const { baseDir, rootA } = await createSyntheticReaderSources()
    try {
      const daily = 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json'
      const before = await treeDigest(rootA)
      await expect(writeSyntheticReports(rootA)).rejects.toThrow('已有')
      expect(await treeDigest(rootA)).toBe(before)

      const outside = join(baseDir, 'outside.json')
      await writeFile(outside, 'must stay unchanged')
      for (const place of [
        (path: string) => writeFile(path, 'existing'),
        (path: string) => symlink(outside, path)
      ]) {
        const root = await mkdtemp(join(baseDir, 'root-'))
        await mkdir(dirname(join(root, daily)), { recursive: true })
        await place(join(root, daily))
        const content = await readFile(join(root, daily), 'utf8')
        await expect(writeSyntheticReports(root)).rejects.toThrow('已有')
        expect(await readFile(join(root, daily), 'utf8')).toBe(content)
      }
      expect(await readFile(outside, 'utf8')).toBe('must stay unchanged')
    } finally {
      await rm(baseDir, { recursive: true, force: true })
    }
  })

  test('编号、名称或位置不符的目录不会被删除', async () => {
    await withSandbox(async ({ temporary }) => {
      const trial = await createTrial({ temporary })
      await expect(removeTrial(trial.directory, 'other-id', { temporary })).rejects.toThrow('编号')
      const renamed = join(temporary, 'therss-other-trial')
      await rename(trial.directory, renamed)
      await expect(removeTrial(renamed, trial.id, { temporary })).rejects.toThrow('名称')
      const elsewhere = join(temporary, 'nested', 'therss-unified-trial-copy')
      await mkdir(join(temporary, 'nested'))
      await rename(renamed, elsewhere)
      await expect(removeTrial(elsewhere, trial.id, { temporary })).rejects.toThrow('临时目录')
      expect(existsSync(join(elsewhere, 'trial.json'))).toBe(true)
    })
  })
})

test.describe('--stop 和 --status 的核对', () => {
  macOnly()

  /** A complete trial record that names a process owned by this test. */
  async function trialNaming(sandbox: Sandbox, pid: number, change: Partial<TrialRecord> = {}) {
    const trial = await createTrial({ temporary: sandbox.temporary })
    const record: TrialRecord = {
      ...(await readRecord(trial.directory)),
      state: 'running',
      pid,
      command: [
        electronExecutable({}),
        `--user-data-dir=${trial.profile}`,
        REPOSITORY,
        `--therss-trial-id=${trial.id}`
      ],
      ...change
    }
    await writeFile(join(trial.directory, 'trial.json'), JSON.stringify(record))
    return { trial, record }
  }

  test('拒绝不是本次试用的目录，不发送信号也不删除', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      const child = await idleProcess()
      try {
        const { trial } = await trialNaming(sandbox, child.pid!)
        const make = async (path: string, record?: string) => {
          await mkdir(path, { recursive: true })
          if (record !== undefined) await writeFile(join(path, 'trial.json'), record)
          return path
        }
        const link = join(temporary, 'therss-unified-trial-link')
        await symlink(trial.directory, link)
        const copied = JSON.stringify(await readRecord(trial.directory))
        const linkedRecord = await make(join(temporary, 'therss-unified-trial-linked'))
        await symlink(join(trial.directory, 'trial.json'), join(linkedRecord, 'trial.json'))
        const targets = [
          await make(join(temporary, 'ordinary')),
          await make(join(temporary, 'nested/therss-unified-trial-a'), copied),
          await make(join(temporary, 'therss-unified-trialx'), copied),
          await make(join(temporary, 'therss-unified-trial-missing')),
          await make(join(temporary, 'therss-unified-trial-broken'), '{broken'),
          await make(join(temporary, 'therss-unified-trial-other'), copied),
          linkedRecord,
          link,
          `${trial.directory}/../${trial.directory.split('/').at(-1)}`,
          'therss-unified-trial-relative'
        ]
        for (const target of targets) {
          for (const command of ['--stop', '--status']) {
            const result = await trialCommand(polluted, command, target)
            expect(result.code, `${command} ${target}`).toBe(2)
            expect(result.stderr.length).toBeGreaterThan(0)
          }
          if (target.startsWith('/')) expect((await lstat(target)).isFile()).toBe(false)
        }
        expect(isAlive(child.pid!)).toBe(true)
        expect(existsSync(trial.directory)).toBe(true)
      } finally {
        child.kill()
      }
    })
  })

  test('拒绝参数只有部分相同的进程', async () => {
    await withSandbox(async (sandbox) => {
      const { trial, record } = await trialNaming(sandbox, 1)
      const child = await idleProcess(...record.command!.slice(1))
      try {
        const path = join(trial.directory, 'trial.json')
        for (const change of [
          { pid: child.pid! },
          { pid: child.pid!, command: [process.execPath, ...record.command!.slice(1)] },
          // Process 1 exists but belongs to root.
          { pid: 1 }
        ]) {
          await writeFile(path, JSON.stringify({ ...record, ...change }))
          for (const command of ['--stop', '--status'])
            expect((await trialCommand(sandbox.polluted, command, trial.directory)).code).toBe(2)
          expect(isAlive(child.pid!)).toBe(true)
          expect(existsSync(trial.directory)).toBe(true)
        }
      } finally {
        child.kill()
      }
    })
  })

  test('进程与记录一致，但不是本仓库的命令时，不发送信号也不删除', async () => {
    await withSandbox(async (sandbox) => {
      const { trial, record } = await trialNaming(sandbox, 1)
      const [, profile, , id] = record.command!
      const child = await idleProcess(profile!, '/another/repository', id!)
      try {
        const shown = await processFields(child.pid!, 'command=')
        const command = [
          shown.slice(0, shown.indexOf(` ${profile}`)),
          profile!,
          '/another/repository',
          id!
        ]
        expect(command.join(' ')).toBe(shown)
        await writeFile(
          join(trial.directory, 'trial.json'),
          JSON.stringify({ ...record, pid: child.pid!, command })
        )
        for (const option of ['--status', '--stop']) {
          const result = await trialCommand(sandbox.polluted, option, trial.directory)
          expect(result.code).toBe(2)
          expect(result.stderr).toContain('命令')
        }
        expect(isAlive(child.pid!)).toBe(true)
        await discardTrial(trial, { temporary: sandbox.temporary })
        expect(existsSync(trial.directory)).toBe(true)
      } finally {
        child.kill()
      }
    })
  })

  test('读不到进程信息时保留目录，已经退出时才清理', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      // The process query refuses this number, which says nothing about the application.
      const { trial } = await trialNaming(sandbox, 999_999_999)
      for (const option of ['--status', '--stop']) {
        const result = await trialCommand(polluted, option, trial.directory)
        expect(result.code).toBe(2)
        expect(result.stderr).toContain('无法读取进程信息')
      }
      await discardTrial(trial, { temporary })
      expect(existsSync(trial.directory)).toBe(true)

      const child = await idleProcess()
      await new Promise((done) => child.once('exit', done).kill())
      const { trial: finished } = await trialNaming(sandbox, child.pid!)
      await discardTrial(finished, { temporary })
      expect(existsSync(finished.directory)).toBe(false)
    })
  })

  test('两次检查之间记录改变时，第二次检查失败', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary } = sandbox
      const child = await idleProcess()
      await new Promise((done) => child.once('exit', done).kill())
      const { trial, record } = await trialNaming(sandbox, child.pid!)
      const same = { temporary, expected: record }
      expect((await inspectTrial(trial.directory, same)).process).toBe('exited')
      for (const change of [{ pid: 1 }, { id: '00000000-0000-4000-8000-000000000000' }])
        await expect(
          inspectTrial(trial.directory, { temporary, expected: { ...record, ...change } })
        ).rejects.toThrow('记录已改变')
    })
  })

  test('主进程已经退出时单独说明，不算核对失败，也不删除目录', async () => {
    await withSandbox(async (sandbox) => {
      const child = await idleProcess()
      await new Promise((done) => child.once('exit', done).kill())
      const { trial } = await trialNaming(sandbox, child.pid!)
      const status = await trialCommand(sandbox.polluted, '--status', trial.directory)
      expect(status.code).toBe(1)
      expect(JSON.parse(status.stdout)).toMatchObject({ state: 'exited', running: false })
      const stop = await trialCommand(sandbox.polluted, '--stop', trial.directory)
      expect(stop.code).toBe(0)
      expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'already-exited' })
      expect(existsSync(trial.directory)).toBe(true)
    })
  })
})

test.describe('真实应用', () => {
  macOnly()

  test('受污染的环境中只使用试用目录，并能读到 12月20日', async () => {
    await withSandbox(async ({ temporary, marked, polluted }) => {
      const before = await treeDigest(marked)
      const trial = await createTrial({ temporary })
      await fillTrial(trial, { temporary })
      const { starts, spawn } = recorder()
      startProcess('application', trial, { spawn, source: polluted })
      const { command, args, options } = starts[0]!
      const app = await electron.launch({
        executablePath: command,
        args: [...args],
        env: options.env,
        cwd: options.cwd
      })
      try {
        const page = await app.firstWindow()
        expect(page.url()).toBe(
          `${pathToFileURL(join(REPOSITORY, 'out/renderer/unified.html')).toString()}?trial=1&lang=zh`
        )
        const main = await app.evaluate(({ app: application }) => ({
          userData: application.getPath('userData'),
          names: Object.keys(process.env)
        }))
        expect(main.userData).toBe(trial.profile)
        expect(main.names.filter((name) => name.startsWith('THERSS_')).sort()).toEqual([
          'THERSS_LLM_WIKI_PATH',
          'THERSS_TRIAL_FIXTURES'
        ])
        for (const name of POLLUTED_NAMES) expect(main.names).not.toContain(name)

        const read = await page.evaluate(async () => {
          const api = window.therss
          const [before, wiki] = await Promise.all([api.getReaderConfig!(), api.unified!.getWiki()])
          const early = await api.readReaderReport!({ kind: 'daily' })
          await api.saveReaderSettings!({ ...before.settings, enabled: true, daily: true })
          return { before, wiki, early, after: await api.readReaderReport!({ kind: 'daily' }) }
        })
        expect(read.before.envOverridePath).toBe(trial.vault)
        expect(JSON.stringify(read.wiki)).toContain(trial.vault)
        expect(JSON.stringify(read)).not.toContain(marked)
        expect(JSON.stringify(read.early)).not.toContain('Sparse Memory Routing')
        expect(JSON.stringify(read.after)).toContain('2026-12-20')
        expect(JSON.stringify(read.after)).toContain('Sparse Memory Routing')
      } finally {
        await app.close()
      }
      expect(await treeDigest(marked)).toBe(before)
      await removeTrial(trial.directory, trial.id, { temporary })
    })
  })

  test('--detach 的窗口不依赖启动进程，--status 和 --stop 正常工作', async () => {
    await withSandbox(async (sandbox) => {
      const { marked, polluted } = sandbox
      const before = await treeDigest(marked)
      let directory: string | undefined
      try {
        const started = await trialCommand(polluted, '--detach', '--no-build')
        expect(started.code, started.stderr).toBe(0)
        expect(started.stderr).toContain('没有重新构建')
        const lines = started.stdout.trim().split('\n')
        expect(lines).toHaveLength(1)
        const visible = JSON.parse(lines[0]!) as Record<string, unknown>
        directory = String(visible.directory)
        expect(Object.keys(visible).sort()).toEqual(
          ['state', 'pid', 'windowId', 'bounds', 'directory', 'log'].sort()
        )
        expect(visible).toMatchObject({
          state: 'window-visible',
          bounds: { width: expect.any(Number), height: expect.any(Number) }
        })

        // The launching process has ended here; the guard and the window have not.
        const record = await readRecord(directory)
        expect(record.pid).toBe(visible.pid)
        expect(await processFields(record.guardPid!, 'pgid=')).toBe(String(record.guardPid))
        expect(await processFields(record.guardPid!, 'tty=')).toBe('??')
        expect(await processFields(record.guardPid!, 'command=')).toContain(directory)
        // Only names are compared; a failure never prints a value.
        for (const owner of [record.guardPid!, record.pid!]) {
          const environment = await processEnvironment(owner)
          expect(environment.includes(' PATH=')).toBe(true)
          for (const name of POLLUTED_NAMES)
            expect(environment.includes(` ${name}=`), name).toBe(false)
        }

        const status = await trialCommand(polluted, '--status', directory)
        expect(status.code, status.stderr).toBe(0)
        expect(JSON.parse(status.stdout)).toMatchObject({
          state: 'window-visible',
          running: true,
          visible: true,
          pid: record.pid,
          windowId: visible.windowId
        })

        const stop = await trialCommand(polluted, '--stop', directory)
        expect(stop.code, stop.stderr).toBe(0)
        expect(isAlive(record.pid!)).toBe(false)
        expect(existsSync(directory)).toBe(false)
        await expect.poll(() => isAlive(record.guardPid!)).toBe(false)
        expect(await treeDigest(marked)).toBe(before)
      } finally {
        await endTrial(sandbox, directory)
      }
    })
  })

  test('--keep 在退出后保留目录，守护进程收到 SIGTERM 时先请求应用退出', async () => {
    await withSandbox(async (sandbox) => {
      let directory: string | undefined
      try {
        const started = await trialCommand(sandbox.polluted, '--detach', '--no-build', '--keep')
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        const { pid, guardPid } = await readRecord(directory)
        process.kill(guardPid!, 'SIGTERM')
        await expect.poll(() => isAlive(guardPid!), { timeout: 12_000 }).toBe(false)
        expect(isAlive(pid!)).toBe(false)
        expect(await readRecord(directory)).toMatchObject({ state: 'exited', keep: true })
        const inspected = await inspectTrial(directory, { temporary: sandbox.temporary })
        expect(inspected.process).toBe('exited')
      } finally {
        await endTrial(sandbox, directory)
      }
    })
  })

  test('应用提前退出或窗口没有出现时返回失败并显示日志末尾，只有被强制结束的试用保留', async () => {
    await withSandbox(async ({ temporary, polluted }) => {
      const seen: number[] = []
      const attempt = (findWindow: (pid: number) => Promise<null>, timeout: number) =>
        detachTrial({ temporary, source: { ...polluted }, findWindow, timeout })

      // The application ends before its window is seen.
      await expect(
        attempt(async (pid) => {
          seen.push(pid)
          process.kill(pid, 'SIGKILL')
          return null
        }, 20_000)
      ).rejects.toThrow('提前退出')
      // The application keeps running, but no window is ever reported.
      await expect(
        attempt(async (pid) => {
          seen.push(pid)
          return null
        }, 1_000)
      ).rejects.toThrow('没有出现')

      expect(new Set(seen).size).toBe(2)
      for (const pid of seen) expect(isAlive(pid)).toBe(false)
      // Nothing is certain after a signal like SIGKILL, so only the other trial is deleted.
      const left = (await readdir(temporary)).filter((name) =>
        name.startsWith('therss-unified-trial-')
      )
      expect(left).toHaveLength(1)
      expect(await readRecord(join(temporary, left[0]!))).toMatchObject({
        pid: seen[0],
        state: 'exited',
        problem: '应用被信号 SIGKILL 结束'
      })
    })
  })

  test('在当前终端运行时，应用退出后清理，并列出遗留目录', async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      const leftover = await createTrial({ temporary })
      const finished = trialCommand(polluted, '--no-build')
      let directory: string | undefined
      try {
        await expect
          .poll(
            async () => {
              for (const name of await readdir(temporary)) {
                const candidate = join(temporary, name)
                if (candidate === leftover.directory || !name.startsWith('therss-')) continue
                const status = await trialCommand(polluted, '--status', candidate)
                if (status.code === 0) directory = candidate
              }
              return directory
            },
            { timeout: 30_000 }
          )
          .toBeDefined()
        const { pid } = await readRecord(directory!)
        process.kill(pid!, 'SIGTERM')
        const result = await finished
        expect(result.code, result.stderr).toBe(0)
        expect(result.stderr).toContain(leftover.directory)
        expect(existsSync(directory!)).toBe(false)
        expect(existsSync(leftover.directory)).toBe(true)
      } finally {
        await endTrial(sandbox, directory)
      }
    })
  })
})

test.describe('合成报告', () => {
  test('除一个虚构的项目名称外，默认内容与旧 Reader 测试原来生成的内容逐字节相同', async () => {
    const { baseDir, rootA, rootB } = await createSyntheticReaderSources()
    try {
      // Taken from the generator of the first window test of the reader. The digest of the first folder
      // was made again when one fictional project name changed, and nothing else.
      expect(await treeDigest(rootA)).toBe(
        'f3c54e5e763abcd6100c963824efb77b4993e01a4bdb7dde58b45160a139dbbd'
      )
      expect(await treeDigest(rootB)).toBe(
        '535630ed019f08ae9f2c3988e4291e5aac36c6da0ad05337c9fe636f6a743884'
      )
    } finally {
      await rm(baseDir, { recursive: true, force: true })
    }
  })

  test('longEdition 只增加 12月17日 的 30 篇论文和一篇完整笔记', async () => {
    const { baseDir, rootA } = await createSyntheticReaderSources({ longEdition: true })
    try {
      const edition = await readReport(rootA, {
        kind: 'daily',
        date: '2026-12-17',
        arxivId: '2601.00101'
      })
      expect(edition.dates).toEqual([
        '2026-12-20',
        '2026-12-19',
        '2026-12-18',
        '2026-12-17',
        '2026-11-10'
      ])
      expect(edition.status).toBe('completed')
      expect(edition.papers).toHaveLength(30)
      expect(new Set(edition.papers.map(({ priority }) => priority)).size).toBe(4)
      expect(edition.papers.some(({ reason }) => reason === null)).toBe(true)
      for (const { title, reason } of edition.papers) {
        expect(title).toMatch(/^Example \d{2}: /u)
        if (reason) expect(reason).toContain('示例')
      }

      expect(edition.note?.status).toBe('available')
      const note = parseReaderMarkdownBlocks(edition.note!.body)
      if (note.kind !== 'blocks') throw new Error('The note must be parsed into blocks')
      const kinds = new Set(note.blocks.map(({ kind }) => kind))
      for (const kind of ['code', 'math', 'table', 'heading', 'ul', 'ol', 'blockquote'] as const)
        expect(kinds).toContain(kind)
      const levels = note.blocks.flatMap((block) => (block.kind === 'heading' ? block.level : []))
      expect(new Set(levels)).toEqual(new Set([1, 2, 3, 4]))
      expect(edition.note!.body).toContain('全部数字都是虚构的')
      expect(edition.note!.body).toMatch(/^```python$/mu)
    } finally {
      await rm(baseDir, { recursive: true, force: true })
    }
  })

  test('试用内容包含完整、损坏、只有 Markdown、部分、无入选和无公告的日期', async () => {
    const { baseDir, rootA } = await createSyntheticReaderSources({
      longEdition: true,
      runStates: true
    })
    try {
      const latest = await readReport(rootA, { kind: 'daily' })
      expect(latest).toMatchObject({ date: '2026-12-20', scanned: 18, selected: 2 })
      expect(latest.dates).toHaveLength(8)
      const status = async (date: string) =>
        (await readReport(rootA, { kind: 'daily', date })).status
      expect(await status('2026-12-19')).toBe('invalid')
      expect(await readReport(rootA, { kind: 'daily', date: '2026-12-18' })).toMatchObject({
        status: 'completed',
        format: 'markdown'
      })
      expect(await status('2026-12-17')).toBe('completed')
      expect(await status('2026-12-16')).toBe('partial')
      expect(await status('2026-12-15')).toBe('no-results')
      expect(await status('2026-12-14')).toBe('no-source')
    } finally {
      await rm(baseDir, { recursive: true, force: true })
    }
  })
})

test('第三方许可原文与已核对的 SHA-256 一致，并随应用打包', async () => {
  const folder = join(REPOSITORY, 'assets/third-party-licenses')
  const readme = await readFile(join(folder, 'README.md'), 'utf8')
  for (const [name, expected] of [
    ['GoogleSans-OFL.txt', '2b75ef20f13d83a7514aee452c4782c20cdc9ff2dee17600f44d37a06d4fb958'],
    [
      'GoogleSans-TRADEMARKS.md',
      '215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1'
    ],
    [
      'MaterialSymbols-LICENSE.txt',
      '58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd'
    ],
    ['Temml-LICENSE.txt', '12b4e5592a12baaf50637881f2cb9d66667b26b8d51a73cd8f0d6bcefe176ab6']
  ] as const) {
    const content = await readFile(join(folder, name))
    expect(createHash('sha256').update(content).digest('hex')).toBe(expected)
    expect(readme).toContain(expected)
  }
  const manifest = JSON.parse(await readFile(join(REPOSITORY, 'package.json'), 'utf8')) as {
    build: { extraResources: unknown }
  }
  expect(manifest.build.extraResources).toEqual([
    { from: 'assets/third-party-licenses', to: 'licenses' }
  ])
})
