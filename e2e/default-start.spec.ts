import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { execPath } from 'node:process'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createSyntheticReaderSources } from '../scripts/synthetic-reader-reports.mjs'
import {
  readReaderSettings,
  saveReaderSettings,
  updateReaderState
} from '../src/core/storage/readerStateStore'
import { e2eConfiguredArticle, e2ePaper, e2eRepository } from '../src/main/e2eFixtures'
import type { WorkKey } from '../src/shared/library'
import { endApplications, StillRunning } from './support/endApplications'
import {
  isolatedEnvironment,
  launchDesktop,
  withTemporaryDirectory,
  type RequestedInterface
} from './support/unifiedApp'
import {
  arxivKey,
  libraryMarks,
  libraryNotes,
  oldNotes,
  readDatabase
} from './support/unifiedLibrary'
import {
  addOldItems,
  createOldDatabase,
  setOldTriage,
  writeAsOldVersion
} from './support/unifiedOldData'

/** M5_CONTRACT.md, section 7: one start for each folder. */

const START_LIMIT = 20_000

/** A start by hand: it has no window, so Playwright cannot wait for it. */
function startByHand(
  profile: string,
  ui: RequestedInterface,
  extra: Record<string, string> = {},
  ...args: string[]
) {
  const executable = createRequire(import.meta.url)('electron') as unknown as string
  const child = spawn(executable, [`--user-data-dir=${profile}`, ...(args.length ? args : ['.'])], {
    env: isolatedEnvironment(ui, extra),
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const said = { errors: '', lines: '' }
  child.stderr.setEncoding('utf8').on('data', (text: string) => (said.errors += text))
  child.stdout.setEncoding('utf8').on('data', (text: string) => (said.lines += text))
  // Only this process is stopped, and the folder is removed only after its end.
  const stop = () => void child.kill('SIGKILL')
  const limit = setTimeout(stop, START_LIMIT)
  const ended = new Promise<number | null>((done, failed) => {
    child.once('error', failed)
    child.once('close', done)
  }).finally(() => clearTimeout(limit))
  // A test that fails earlier does not wait for the answer.
  ended.catch(() => undefined)
  return { said, stop, ended }
}
/** Ends with a null code when it had to be stopped, because it became the first start. */
async function secondStart(profile: string, ui: RequestedInterface, ...args: string[]) {
  const { said, ended } = startByHand(profile, ui, {}, ...args)
  return { code: await ended, ...said }
}
async function expectSecondEnds(profile: string, ui: RequestedInterface): Promise<void> {
  const { code, errors } = await secondStart(profile, ui)
  expect(code).toBe(1)
  expect(errors).toContain('TheRSS 已经打开。\n')
}

/** The windows with their page and whether a user could see them. */
const windows = (application: ElectronApplication) =>
  application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      page: new URL(window.webContents.getURL() || 'none:').pathname.split('/').at(-1),
      title: window.getTitle(),
      visible: window.isVisible() && !window.isMinimized()
    }))
  )
const expectOneMain = (application: ElectronApplication) =>
  expect
    .poll(() => windows(application))
    .toEqual([{ page: 'unified.html', title: 'TheRSS', visible: true }])

test('SW4: 第二次启动退出，第一个显示唯一的主窗口', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    const application = await launchDesktop(profile, 'unified')
    try {
      await application.firstWindow()
      await expectOneMain(application)

      await test.step('最小化', async () => {
        await application.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]!.minimize()
        )
        await expect
          .poll(() =>
            application.evaluate(({ BrowserWindow }) =>
              BrowserWindow.getAllWindows()[0]!.isMinimized()
            )
          )
          .toBe(true)
        await expectSecondEnds(profile, 'unified')
        await expectOneMain(application)
      })
      await test.step('没有窗口：第二次启动', async () => {
        await application.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]!.destroy()
        )
        expect(await windows(application)).toEqual([])
        await expectSecondEnds(profile, 'unified')
        await expectOneMain(application)
      })
      await test.step('没有窗口：连续点击 Dock 图标，同时再启动一次', async () => {
        await application.evaluate(({ app, BrowserWindow }) => {
          BrowserWindow.getAllWindows()[0]!.destroy()
          for (let click = 0; click < 3; click += 1) app.emit('activate', {}, false)
        })
        await expectSecondEnds(profile, 'unified')
        await expectOneMain(application)
      })
    } finally {
      await application.close()
    }
  })
})

/** Says each load of the SQLite module: its first database loads it, and nothing else does. */
const WATCH = `const Module = require('node:module')
globalThis.opens = 0
const load = Module._load
Module._load = function (name, ...rest) {
  if (/sqlite|(?:darwin|linux|win32)-[^/]*[.]node$/u.test(name) && name.endsWith('.node')) {
    globalThis.opens += 1
    process.stdout.write('opens a database\\n')
  }
  return load.call(this, name, ...rest)
}`

test('SW4: 第一次启动还在建窗口时，第二次启动退出，没有打开数据库；另一个目录不受影响', async () => {
  await withTemporaryDirectory(async (directory) => {
    const [profile, other] = [join(directory, 'profile'), join(directory, 'other')]
    const watch = join(directory, 'watch.cjs')
    await writeFile(watch, WATCH)
    await mkdir(other, { mode: 0o700 })
    const starting = [launchDesktop(profile, 'unified')]
    const second: ReturnType<typeof secondStart>[] = []
    try {
      // The lock of Chromium. It is a link to nothing, so `existsSync` does not see it.
      await expect
        .poll(async () => (existsSync(profile) ? await readdir(profile) : []), { intervals: [5] })
        .toContain('SingletonLock')
      second.push(secondStart(profile, 'unified', '-r', watch, '.'))
      starting.push(
        electron.launch({
          args: ['-r', watch, `--user-data-dir=${other}`, '.'],
          env: isolatedEnvironment('unified')
        })
      )
      const [application, independent] = await Promise.all(starting)
      const { code, errors, lines } = (await second[0])!
      expect(code).toBe(1)
      expect(errors).toContain('TheRSS 已经打开。')
      await expectOneMain(application!)
      await expectOneMain(independent!)
      // The same watch sees the database of a start that does open one.
      const opens = () => (globalThis as unknown as { opens: number }).opens
      expect(await independent!.evaluate(opens)).toBe(1)
      expect(lines).not.toContain('opens a database')
    } finally {
      // The second start has a time limit, and its result is checked above.
      await Promise.allSettled(second)
      await endApplications(starting)
    }
  })
})

test('SW4: 另一个进程有锁、还没有数据库时，THERSS_UI 为任何值的第二次启动都不建立数据库', async () => {
  await withTemporaryDirectory(async (directory) => {
    const [profile, folder] = [join(directory, 'profile'), join(directory, 'holder')]
    for (const path of [profile, folder]) await mkdir(path, { mode: 0o700 })
    // The first start, stopped between its lock and its database. It has no window.
    await writeFile(join(folder, 'package.json'), '{"name":"holder","main":"main.cjs"}')
    await writeFile(
      join(folder, 'main.cjs'),
      `const { app } = require('electron')
       const say = (text) => process.stdout.write(text + '\\n')
       app.on('second-instance', () => say('asked'))
       say(app.requestSingleInstanceLock() ? 'locked' : 'refused')`
    )
    const holder = startByHand(profile, 'unified', {}, folder)
    try {
      await expect.poll(() => holder.said.lines).toContain('locked')
      const files = async () => (await readdir(profile)).filter((name) => /sqlite/u.test(name))
      for (const [index, ui] of [undefined, 'appkit', 'web', ''].entries()) {
        await expectSecondEnds(profile, ui)
        expect(await files()).toEqual([])
        await expect.poll(() => holder.said.lines.split('asked').length - 1).toBe(index + 1)
      }
    } finally {
      holder.stop()
      await holder.ended
    }
  })
})

/**
 * Runs in the main process, before the application. The page also has a picture whose answer waits,
 * so the load cannot end before the test wants it. All events are the real ones of Electron.
 */
const HOLD = `const { app, BrowserWindow, session } = require('electron')
const { readFile } = require('node:fs/promises')
const { extname } = require('node:path')
const { fileURLToPath } = require('node:url')
const say = (text) => process.stdout.write(text + '\\n')
const pause = (time) => new Promise((done) => setTimeout(done, time))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
let window = null
app.on('browser-window-created', (_event, created) => {
  if (window) return
  window = created
  const { loadFile, webContents } = window
  window.loadFile = (...args) => {
    const load = loadFile.apply(window, args)
    load.then(() => say('load: complete'), (error) => say('load: ' + error.errno))
    return load
  }
  for (const name of ['did-start-navigation', 'did-finish-load', 'did-stop-loading'])
    webContents.on(name, () => say(name))
})
const ACTIONS = {
  reload: () => window.webContents.reload(),
  stop: () => window.webContents.stop(),
  'stop twice': () => window.webContents.stop(),
  // The load never ends itself.
  quit: () => new Promise(() => app.quit()),
  close: () => new Promise(() => window.close()),
  minimize: async () => {
    while (!window.isMinimized()) {
      if (window.isVisible()) window.minimize()
      await pause(20)
    }
    const asked = new Promise((done) => app.once('second-instance', done))
    say('ready')
    await asked
    await pause(200)
  }
}
let isHeld = false
app.whenReady().then(() =>
  session.defaultSession.protocol.handle('file', async ({ url }) => {
    if (url.endsWith('/held.png')) {
      if (!isHeld || process.env.TEST_ACTION === 'stop twice') {
        isHeld = true
        say('held')
        await ACTIONS[process.env.TEST_ACTION]()
      }
      return new Response(null, { status: 404 })
    }
    const path = fileURLToPath(url.split(/[?#]/u)[0])
    let body = await readFile(path)
    // Without the policy of the page, which could stop the picture.
    if (path.endsWith('.html'))
      body = String(body)
        .replace('http-equiv="Content-Security-Policy"', '')
        .replace('</body>', '<img src="held.png" hidden></body>')
    const type = TYPES[extname(path)] ?? 'application/octet-stream'
    return new Response(body, { headers: { 'content-type': type } })
  })
)
let last = ''
setInterval(() => {
  const state = JSON.stringify(
    BrowserWindow.getAllWindows().map((window) => [window.isVisible(), window.isMinimized()])
  )
  if (state !== last) say('windows: ' + (last = state))
}, 20)`

for (const action of ['reload', 'stop', 'stop twice', 'minimize', 'quit', 'close'] as const)
  test(`R4: 加载途中 ${action}`, async () => {
    await withTemporaryDirectory(async (directory) => {
      const [profile, hold] = [join(directory, 'profile'), join(directory, 'hold.cjs')]
      await mkdir(profile, { mode: 0o700 })
      await writeFile(hold, HOLD)
      const first = startByHand(profile, 'unified', { TEST_ACTION: action }, '-r', hold, '.')
      const lines = () => first.said.lines.trim().split('\n')
      const seen = () => lines().findLast((line) => line.startsWith('windows: '))
      try {
        await expect.poll(lines, { timeout: 10_000 }).toContain('held')
        const answers = () => lines().filter((line) => line.startsWith('load: '))
        if (action === 'quit') {
          expect(await first.ended).toBe(0)
          expect(answers()).not.toContain('load: complete')
          expect(first.said.errors).not.toContain('TheRSS')
        } else if (action === 'close') {
          // Electron ends this load with the code of a failure, and before it says "closed".
          await expect.poll(answers).toEqual(['load: -2'])
          await expect.poll(seen).toBe('windows: []')
          // That is no failed start: the next request makes a complete window.
          await expectSecondEnds(profile, 'unified')
          await expect.poll(seen).toBe('windows: [[true,false]]')
          expect(first.said.errors).not.toContain('TheRSS')
        } else if (action === 'stop twice') {
          expect(await first.ended).toBe(1)
          expect(answers()).toEqual(['load: -3', 'load: -3'])
          expect(first.said.errors).toContain('TheRSS 没有完成打开：启动界面')
        } else {
          if (action === 'minimize') {
            await expect.poll(lines).toContain('ready')
            expect(lines()).not.toContain('load: complete')
            await expect.poll(seen).toBe('windows: [[false,true]]')
            await expectSecondEnds(profile, 'unified')
          }
          // The application itself loads the page once again after -3.
          const expected = [...(action === 'minimize' ? [] : ['load: -3']), 'load: complete']
          await expect.poll(answers).toEqual(expected)
          await expect.poll(seen).toBe('windows: [[true,false]]')
          // It stays so: the start did not end, and nothing removed the window.
          await new Promise((done) => setTimeout(done, 300))
          expect(seen()).toBe('windows: [[true,false]]')
          expect(answers()).toEqual(expected)
          expect(first.said.errors).not.toContain('TheRSS')
        }
      } finally {
        await test.info().attach('events', { body: first.said.lines + first.said.errors })
        first.stop()
        await first.ended
      }
    })
  })

test('R10a: 关闭失败会报错；只停止用例自己的进程；不能确认退出就保留目录', async () => {
  const child = spawn(execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const other = spawn(execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const failing = (process: ChildProcess) =>
    Promise.resolve({
      process: () => process,
      close: () => Promise.reject(new Error('close failed'))
    })
  try {
    await expect(endApplications([failing(child)])).rejects.toThrow('close failed')
    expect([child.signalCode, other.signalCode]).toEqual(['SIGKILL', null])

    // A process that does not end, whatever the test sends to it.
    const kills = {
      throws: () => {
        throw new Error('kill failed')
      },
      nothing: () => true,
      emits(this: EventEmitter) {
        return this.emit('error', new Error('kill failed'))
      }
    }
    for (const [name, kill] of Object.entries(kills)) {
      const alive = { pid: 1, exitCode: null, signalCode: null, kill }
      const stuck = Object.assign(new EventEmitter(), alive) as unknown as ChildProcess
      let folder = ''
      const run = withTemporaryDirectory(async (directory) => {
        folder = directory
        await endApplications([failing(stuck)], 100)
      })
      const failure = await run.catch((error: unknown) => error)
      expect(failure, name).toBeInstanceOf(StillRunning)
      const { cause } = failure as StillRunning
      const reasons = cause instanceof AggregateError ? cause.errors.map(String) : [String(cause)]
      const expected = ['Error: close failed', 'Error: kill failed']
      expect(reasons, name).toEqual(name === 'nothing' ? expected.slice(0, 1) : expected)
      expect(existsSync(folder), name).toBe(true)
      expect(stuck.eventNames(), name).toEqual([])
      await rm(folder, { recursive: true })
    }
  } finally {
    child.kill('SIGKILL')
    other.kill('SIGKILL')
  }
})

const openLibrary = (page: Page) =>
  page.evaluate(async () => (await window.therss!.library!.open(false)).status.phase)

test('SW4: 应用打开时，MCP 的独立进程照常读取', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    await createOldDatabase(profile, (database) => addOldItems(database, [e2ePaper]))
    const application = await launchDesktop(profile, 'unified')
    const client = new Client({ name: 'TheRSS test client', version: '0.1.0' })
    try {
      const page = await application.firstWindow()
      await expect.poll(() => page.evaluate(() => 'therss' in window)).toBe(true)
      expect(await openLibrary(page)).toBe('ready')
      await client.connect(
        new StdioClientTransport({
          ...{ command: execPath, args: ['out/mcp/stdio.js'], stderr: 'pipe' },
          env: { PATH: process.env.PATH!, THERSS_DB_PATH: join(profile, 'therss.sqlite') }
        })
      )
      const answer = await client.callTool({
        ...{ name: 'get_item', arguments: { id: 'arxiv:2608.00001' } }
      })
      expect(answer.isError ?? false).toBe(false)
      // The stored content itself, as structured data and as text.
      const { id, source, title, summary, url } = e2ePaper
      const item = { id, source, title, summary, url }
      expect(answer.structuredContent).toMatchObject({ item })
      const [content] = answer.content as { type: string; text: string }[]
      expect(JSON.parse(content!.text)).toMatchObject(item)
      const missing = await client.callTool({
        ...{ name: 'get_item', arguments: { id: 'arxiv:2608.09999' } }
      })
      expect(missing.isError).toBe(true)
    } finally {
      await client.close()
      await application.close()
    }
  })
})

test('SW7: 旧版本写入旧表后再打开新界面：新增带回，取消和删除不带回，离开“已忽略”时结束忽略', async () => {
  const { baseDir, rootA } = await createSyntheticReaderSources()
  const profile = join(baseDir, 'profile')
  const [SAVED, IGNORED, LATER] = [e2ePaper.id, e2eRepository.id, e2eConfiguredArticle.id]
  const PAPER = '2601.00001'
  const KEYS = [SAVED, `item:${IGNORED}`, `item:${LATER}`] as WorkKey[]
  const inUnified = async (run: (page: Page) => Promise<void>): Promise<void> => {
    const application = await launchDesktop(profile, 'unified', {
      THERSS_E2E_READER_ENV_PATH: rootA
    })
    try {
      const page = await application.firstWindow()
      expect(new URL(page.url()).pathname).toMatch(/\/unified\.html$/u)
      await expect.poll(() => page.evaluate(() => 'therss' in window)).toBe(true)
      expect(await openLibrary(page)).toBe('ready')
      await run(page)
    } finally {
      await application.close()
    }
  }
  /** The name of the report folder in the old table, as the application makes it. */
  let scope = ''
  const writeNotes = (notes: string[], expectedNotes: string[]): void =>
    writeAsOldVersion(profile, (database) => {
      const change = { arxivId: PAPER, bookmarked: true, notes, expectedNotes }
      updateReaderState(database, scope, change)
    })
  const texts = () => libraryNotes(profile, arxivKey(PAPER)).map(({ text }) => text)
  /** What the old version stored, before the new interface opens again. */
  const oldState = (id: string) =>
    readDatabase(profile, (database) =>
      database.prepare('SELECT triage_state FROM discovery_item WHERE id = ?').pluck().get(id)
    )
  const settings = join(profile, 'unified-ui.json')
  try {
    await createOldDatabase(profile, (database) => {
      addOldItems(database, [e2ePaper, e2eRepository, e2eConfiguredArticle])
      setOldTriage(database, SAVED, 'saved')
      setOldTriage(database, IGNORED, 'dismissed')
      const old = readReaderSettings(database)
      saveReaderSettings(database, { ...old, enabled: true, root: rootA })
    })
    await inUnified(async (page) => {
      const saved = await page.evaluate(() =>
        window.therss!.unified!.savePreference({ theme: 'dark' })
      )
      expect(saved.status).toBe('saved')
      scope = (await page.evaluate(() => window.therss!.getReaderConfig!())).sourceScope!
    })
    expect(KEYS.map((key) => libraryMarks(profile, key))).toMatchObject([
      { saved: true },
      { dismissed: true },
      { saved: false }
    ])
    const preferences = readFileSync(settings, 'utf8')
    writeAsOldVersion(profile, (database) => {
      setOldTriage(database, SAVED, 'new')
      setOldTriage(database, IGNORED, 'viewed')
      setOldTriage(database, LATER, 'saved')
    })
    writeNotes(['First', 'Second'], [])
    expect([SAVED, IGNORED, LATER].map(oldState)).toEqual(['new', 'viewed', 'saved'])
    expect(oldNotes(profile, PAPER)).toEqual(['First', 'Second'])
    // Until the next start, the library does not know it.
    expect(texts()).toEqual([])
    await inUnified(async () => undefined)
    expect(KEYS.map((key) => libraryMarks(profile, key))).toMatchObject([
      { saved: true },
      { dismissed: false },
      { saved: true }
    ])
    expect(libraryMarks(profile, arxivKey(PAPER)).saved).toBe(true)
    expect(texts()).toEqual(['First', 'Second'])
    writeNotes(['Second'], ['First', 'Second'])
    expect(oldNotes(profile, PAPER)).toEqual(['Second'])
    await inUnified(async () => undefined)
    expect([...texts()].sort()).toEqual(['First', 'Second'])
    expect(readFileSync(settings, 'utf8')).toBe(preferences)

    // The old version changed nothing since, so another start takes nothing back a second time.
    const stored = () => ({
      works: readDatabase(profile, (database) =>
        database.prepare('SELECT * FROM library_work ORDER BY work_key').all()
      ),
      notes: libraryNotes(profile, arxivKey(PAPER)),
      old: [SAVED, IGNORED, LATER].map(oldState),
      oldNotes: oldNotes(profile, PAPER),
      settings: readFileSync(settings, 'utf8')
    })
    const before = stored()
    expect(before.works).not.toEqual([])
    await inUnified(async () => undefined)
    expect(stored()).toEqual(before)
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
})
