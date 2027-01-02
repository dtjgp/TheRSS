import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getuid } from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import {
  expectRefused,
  listing,
  startAndWait,
  startTrial,
  withPrepared,
  withHeldLibrary,
  type OpenTrial,
  type PreparedTrial
} from './support/unifiedTrial'
import { withTemporaryDirectory } from './support/unifiedApp'
import { endTrial, isAlive, readRecord, trialCommand, withSandbox } from './support/trialHarness'

const run = promisify(execFile)

/** Another folder takes the place of the profile while a trial starts or runs. */

/** Files that the application or Chromium would write in a profile. */
async function makeSentinel(trial: Pick<PreparedTrial, 'base'>): Promise<string> {
  const sentinel = join(trial.base, 'sentinel')
  await mkdir(join(sentinel, 'Local Storage'), { recursive: true })
  for (const name of [
    'window-state.json',
    'DIPS',
    'Local State',
    'Local Storage/data',
    'Preferences'
  ])
    await writeFile(join(sentinel, name), 'untouched')
  return sentinel
}

/** Changes the size of the window and waits until everything had the time to be saved. */
async function resizeWindow(application: OpenTrial['application']): Promise<void> {
  const size = await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!
    const { width, height } = window.getBounds()
    window.setSize(width - 40, height - 20)
    return [width - 40, height - 20]
  })
  await expect
    .poll(() =>
      application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())
    )
    .toEqual(size)
  // The application saves the state 200 ms after the last change.
  await new Promise((done) => setTimeout(done, 1_500))
}

test('试用的窗口状态和浏览器数据不写入用户数据目录，换入的目录不变', async () => {
  await withHeldLibrary(async ({ trial, application, page, releaseLibrary }) => {
    const sentinel = await makeSentinel(trial)
    const before = await listing(sentinel)
    await resizeWindow(application)
    // Only the database of the application is in the profile.
    const database = ['therss.sqlite', 'therss.sqlite-shm', 'therss.sqlite-wal']
    expect((await readdir(trial.profile)).sort()).toEqual(database)
    // The first opening of the library adds the folder of its backup.
    await releaseLibrary()
    await page.evaluate(() => window.therss!.library!.open(false))
    expect((await readdir(trial.profile)).sort()).toEqual(['backups', ...database])
    expect((await readdir(join(trial.profile, 'backups'))).sort()).toEqual([
      expect.stringMatching(/^therss-before-library-\d{8}T\d{6}Z-[0-9a-f]{8}\.sqlite$/u)
    ])
    // The preferences of the unified interface are the only other file, and only after a change.
    const savePreference = (theme: 'light' | 'dark') =>
      page.evaluate((value) => window.therss!.unified!.savePreference({ theme: value }), theme)
    expect(await savePreference('dark')).toMatchObject({ status: 'saved' })
    expect((await readdir(trial.profile)).sort()).toEqual([
      'backups',
      ...database,
      'unified-ui.json'
    ])
    const [session, ...others] = (await readdir(trial.directory)).filter(
      (name) => !['profile', 'stage', 'trial.json', 'vault'].includes(name)
    )
    expect(others).toEqual([])
    expect(session).toMatch(/^session-[A-Za-z0-9]{6}$/u)
    expect((await lstat(join(trial.directory, session!))).mode & 0o777).toBe(0o700)
    expect(await readdir(join(trial.directory, session!))).not.toEqual([])
    // The cleanup of the trial script finds the helpers by this argument.
    const { stdout } = await run('/bin/ps', ['-ww', '-U', String(getuid!()), '-o', 'command='])
    const helpers = stdout
      .split('\n')
      .filter((line) => line.includes('--type=') && line.includes(trial.directory))
    expect(helpers).not.toEqual([])
    const folders = [trial.profile, join(trial.directory, session!)]
    for (const line of helpers)
      expect(
        folders.some((folder) => `${line} `.includes(` --user-data-dir=${folder} `)),
        line
      ).toBe(true)
    const moved = join(trial.base, 'moved')
    await rename(trial.profile, moved)
    await symlink(sentinel, trial.profile)
    try {
      await resizeWindow(application)
      expect(await savePreference('light')).toEqual({ status: 'not-saved' })
      expect(await listing(sentinel)).toEqual(before)
    } finally {
      await rm(trial.profile)
      await rename(moved, trial.profile)
    }
  })
})

/**
 * Replaces the profile inside the starting application. `whenReady` is the first call after the
 * launch check, and the first `ipcMain.handle` comes after the database was opened and before the
 * window is made. The replacement is a link, or the sentinel itself.
 */
async function swapDuringStart(
  trial: PreparedTrial,
  sentinel: string,
  moment: 'app.whenReady' | 'ipcMain.handle',
  how: '链接' | '真实目录'
): Promise<PreparedTrial> {
  const script = join(trial.base, 'swap.cjs')
  const paths = [trial.profile, join(trial.base, 'moved'), sentinel].map((path) =>
    JSON.stringify(path)
  )
  const [object, method] = moment.split('.')
  await writeFile(
    script,
    `const fs = require('node:fs')
const { ${object} } = require('electron')
const original = ${moment}
${moment} = function (...args) {
  ${object}.${method} = original
  fs.renameSync(${paths[0]}, ${paths[1]})
  ${how === '链接' ? `fs.symlinkSync(${paths[2]}, ${paths[0]})` : `fs.renameSync(${paths[2]}, ${paths[0]})`}
  return original.apply(this, args)
}
`
  )
  return { ...trial, args: ['-r', script, ...trial.args] }
}

for (const how of ['链接', '真实目录'] as const) {
  test(`核对通过后、就绪之前用户数据目录换成${how}：拒绝启动，换入的目录不变`, async () => {
    await withPrepared(async (trial) => {
      const sentinel = await makeSentinel(trial)
      const before = await listing(sentinel)
      expectRefused(
        await startAndWait(await swapDuringStart(trial, sentinel, 'app.whenReady', how))
      )
      expect(existsSync(join(trial.base, 'moved'))).toBe(true)
      expect(await listing(how === '链接' ? sentinel : trial.profile)).toEqual(before)
    })
  })

  test(`打开数据库后、创建窗口前用户数据目录换成${how}：换入的目录不变`, async () => {
    await withPrepared(async (trial) => {
      const sentinel = await makeSentinel(trial)
      const before = await listing(sentinel)
      const open = await startTrial(await swapDuringStart(trial, sentinel, 'ipcMain.handle', how))
      const place = how === '链接' ? sentinel : trial.profile
      const moved = join(trial.base, 'moved')
      try {
        await resizeWindow(open.application)
        expect(existsSync(moved)).toBe(true)
        expect(await listing(place)).toEqual(before)
      } finally {
        // SQLite removes its own files by their path when it closes.
        if (existsSync(moved)) {
          await rename(trial.profile, join(trial.base, 'swapped'))
          await rename(moved, trial.profile)
        }
        await open.application.close()
      }
    })
  })
}

/** A link to the sentinel takes the place of the folder for the data of Chromium. */
async function replaceSession(directory: string, sentinel: string): Promise<string> {
  const names = await readdir(directory)
  const session = join(
    directory,
    names.find((name) => /^session-[A-Za-z0-9]{6}$/u.test(name))!
  )
  await rename(session, `${session}.old`)
  await symlink(sentinel, session)
  return session
}

/** Chromium has ended completely: no process names this trial any more. */
const waitForProcesses = (directory: string) =>
  expect
    .poll(async () => {
      const { stdout } = await run('/bin/ps', ['-ww', '-U', String(getuid!()), '-o', 'command='])
      return stdout.split('\n').filter((line) => line.includes(`--user-data-dir=${directory}/`))
    })
    .toEqual([])

const QUITS: Readonly<Record<string, (application: OpenTrial['application']) => Promise<void>>> = {
  'application.close': (application) => application.close(),
  // The native action of the quit item; the item itself has no action in JavaScript.
  菜单退出: (application) =>
    application.evaluate(({ Menu }) => {
      // The answer to this call must leave before the process ends.
      setTimeout(() => Menu.sendActionToFirstResponder('terminate:'), 50)
    }),
  关闭窗口: (application) =>
    application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!
      setTimeout(() => window.close(), 50)
    })
}

for (const [name, quit] of Object.entries(QUITS))
  test(`窗口稳定后浏览器数据目录换成链接：${name}不写入外部目录`, async () => {
    await withPrepared(async (trial) => {
      const sentinel = await makeSentinel(trial)
      const { application } = await startTrial(trial)
      const child = application.process()
      try {
        await sleep(1_500)
        const session = await replaceSession(trial.directory, sentinel)
        const before = await listing(sentinel)
        await quit(application)
        await expect.poll(() => child.signalCode ?? child.exitCode).not.toBeNull()
        await waitForProcesses(trial.directory)
        expect(await listing(sentinel)).toEqual(before)
        expect(child.signalCode).toBe('SIGKILL')
        expect(existsSync(`${session}.old`)).toBe(true)
      } finally {
        if (child.exitCode === null && child.signalCode === null) await application.close()
      }
    })
  })

test('窗口稳定后浏览器数据目录换成链接：--stop 不写入外部目录，也不说已删除', async () => {
  await withSandbox(async (sandbox) => {
    const { temporary, polluted } = sandbox
    let directory: string | undefined
    try {
      const sentinel = await makeSentinel({ base: temporary })
      const started = await trialCommand(polluted, '--detach', '--no-build')
      expect(started.code, started.stderr).toBe(0)
      directory = (JSON.parse(started.stdout) as { directory: string }).directory
      const { id, pid, guardPid } = await readRecord(directory)
      await sleep(1_500)
      const session = await replaceSession(directory, sentinel)
      const before = await listing(sentinel)
      const stop = await trialCommand(polluted, '--stop', directory)
      await expect.poll(() => isAlive(guardPid!)).toBe(false)
      await waitForProcesses(directory)
      expect(await listing(sentinel)).toEqual(before)
      expect(stop.code, stop.stderr).toBe(1)
      expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
      expect(stop.stderr).toContain('session 已被替换或移走')
      expect(isAlive(pid!)).toBe(false)
      // Everything stays in its place.
      expect((await readRecord(directory)).id).toBe(id)
      expect(existsSync(`${session}.old`)).toBe(true)
    } finally {
      await endTrial(sandbox, directory)
    }
  })
})

const CHROMIUM_TEMPORARY =
  /^\/\.com\.github\.Electron\.Network Persistent State\.[A-Za-z0-9]{6} file [0-9a-f]{64}$/u

/**
 * Chromium still runs when the folder takes the place of its own, and its forced end can leave the
 * temporary file of an unfinished save there, empty or with any part of its text. The name and the
 * place of that file are fixed. Everything else must be exactly as it was.
 */
function expectNothingLost(after: readonly string[], before: readonly string[]): void {
  const isAllowed = (line: string) => !before.includes(line) && CHROMIUM_TEMPORARY.test(line)
  expect(after.filter((line) => !isAllowed(line))).toEqual(before)
}

test('换入的目录中只允许多出 Chromium 没有保存完的临时文件，其他任何差别都算失败', async () => {
  await withTemporaryDirectory(async (base) => {
    const path = await makeSentinel({ base })
    const before = await listing(path)
    const temporary = '.com.github.Electron.Network Persistent State.aB3dE9'
    const check = async () => expectNothingLost(await listing(path), before)
    await check()
    for (const content of ['', '{"net":{"http_server_pro'] as const) {
      await writeFile(join(path, temporary), content)
      await check()
    }

    const outside = join(base, 'outside')
    await writeFile(outside, 'outside')
    const other = (name: string) => async () => {
      await writeFile(join(path, name), 'text')
      return () => rm(join(path, name))
    }
    const changes: Readonly<Record<string, () => Promise<() => Promise<unknown>>>> = {
      'another name': other('Network Persistent State'),
      'a longer end': other(`${temporary}x`),
      'another application': other('.com.example.Other.Network Persistent State.aB3dE9'),
      'the temporary file of another file': other('.com.github.Electron.Preferences.aB3dE9'),
      'not in the root': other(join('Local Storage', temporary)),
      'a folder with this name': async () => {
        await rm(join(path, temporary))
        await mkdir(join(path, temporary))
        return () => rm(join(path, temporary), { recursive: true })
      },
      'a link with this name': async () => {
        await symlink(outside, join(path, temporary))
        return () => rm(join(path, temporary))
      },
      'a changed file': async () => {
        await writeFile(join(path, 'DIPS'), 'changed')
        return () => writeFile(join(path, 'DIPS'), 'untouched')
      },
      'a removed file': async () => {
        await rm(join(path, 'Preferences'))
        return () => writeFile(join(path, 'Preferences'), 'untouched')
      }
    }
    for (const [name, change] of Object.entries(changes)) {
      const restore = await change()
      await expect(check(), name).rejects.toThrow()
      await restore()
      await check()
    }
  })
})

/** What happens to the record after another real folder took the place of the session folder. */
const RECORDS: Readonly<
  Record<string, (paths: { stage: string; record: string; other: string }) => Promise<void>>
> = {
  被删除: ({ record }) => rm(record),
  改写成换入目录的身份: async ({ record, other }) => writeFile(record, other),
  换成指向外部文件的链接: async ({ stage, record, other }) => {
    const outside = join(dirname(dirname(stage)), 'outside.json')
    await writeFile(outside, other)
    await rm(record)
    await symlink(outside, record)
  },
  '所在的 stage 换成链接': async ({ stage, other }) => {
    const outside = join(dirname(dirname(stage)), 'outside-stage')
    await rename(stage, `${stage}.old`)
    await mkdir(outside)
    await writeFile(join(outside, 'session.json'), other)
    await symlink(outside, stage)
  }
}

for (const [name, change, keep] of [
  ...Object.entries(RECORDS).map(([key, value]) => [key, value, false] as const),
  ['被删除', RECORDS['被删除']!, true] as const
])
  test(`浏览器数据目录换成真实目录，记录${name}${keep ? '，--keep' : ''}：--stop 报告失败，不删除`, async () => {
    await withSandbox(async (sandbox) => {
      const { temporary, polluted } = sandbox
      let directory: string | undefined
      try {
        const flags = keep ? ['--keep'] : []
        const started = await trialCommand(polluted, '--detach', '--no-build', ...flags)
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        const { pid, guardPid } = await readRecord(directory)
        await sleep(1_100)
        const other = await makeSentinel({ base: temporary })
        const stage = join(directory, 'stage')
        const record = join(stage, 'session.json')
        const session = (JSON.parse(await readFile(record, 'utf8')) as { name: string }).name
        const path = join(directory, session)
        await rename(path, `${path}.old`)
        await rename(other, path)
        const { dev, ino } = await lstat(path, { bigint: true })
        await change({
          stage,
          record,
          other: JSON.stringify({ name: session, identity: `${dev}:${ino}` })
        })
        const before = await listing(path)
        const oldBefore = await listing(`${path}.old`)
        const expectBothKept = async () => {
          expectNothingLost(await listing(path), before)
          expect(await listing(`${path}.old`)).toEqual(oldBefore)
        }
        const stop = await trialCommand(polluted, '--stop', directory)
        await expect.poll(() => isAlive(guardPid!)).toBe(false)
        await waitForProcesses(directory)
        expect(stop.code, stop.stderr).toBe(1)
        expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
        expect(isAlive(pid!)).toBe(false)
        await expectBothKept()
        expect(await readRecord(directory)).toMatchObject({
          state: 'exited',
          problem: '应用被信号 SIGKILL 结束'
        })
        // Asking again does not turn the failure into a success.
        const again = await trialCommand(polluted, '--stop', directory)
        expect(again.code, again.stderr).toBe(1)
        expect(JSON.parse(again.stdout)).toMatchObject({ state: 'already-exited' })
        await expectBothKept()
      } finally {
        await endTrial(sandbox, directory)
      }
    })
  })

for (const [name, keep, deleted] of [
  ['记录被删除时', false, true],
  ['--keep 时记录被删除时', true, true],
  ['--keep 时记录完整时', true, false]
] as const)
  test(`应用正常退出，${name}：--stop ${deleted ? '报告失败，不删除' : '成功并保留'}`, async () => {
    await withSandbox(async (sandbox) => {
      const { polluted } = sandbox
      let directory: string | undefined
      try {
        const flags = keep ? ['--keep'] : []
        const started = await trialCommand(polluted, '--detach', '--no-build', ...flags)
        expect(started.code, started.stderr).toBe(0)
        directory = (JSON.parse(started.stdout) as { directory: string }).directory
        // The guard has read the record by then, as in the tests above.
        await sleep(1_100)
        // The folder stays in its place, so the application has no reason to end at once.
        if (deleted) await rm(join(directory, 'stage', 'session.json'))
        const stop = await trialCommand(polluted, '--stop', directory)
        expect(stop.code, stop.stderr).toBe(deleted ? 1 : 0)
        expect(JSON.parse(stop.stdout)).toMatchObject({ state: 'stopped', removed: false })
        const { state, problem } = await readRecord(directory)
        expect([state, problem]).toEqual(['exited', deleted ? 'session 的记录不见了' : undefined])
      } finally {
        await endTrial(sandbox, directory)
      }
    })
  })
