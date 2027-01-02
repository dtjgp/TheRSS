import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type BetterSqlite from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeOldDatabase } from '../core/storage/library/oldDatabases.testSupport'

/**
 * The real entry of the application with stand-ins for Electron and SQLite. It shows what a start
 * does and in which order: the lock, the database, the services and the files with the settings. The
 * stand-in of the windows ends the start.
 */
const { END, SETTINGS } = vi.hoisted(() => ({
  END: 'The end of the test',
  SETTINGS: ['unified-ui.json', 'window-state.json']
}))
const state = vi.hoisted(() => ({
  steps: [] as string[],
  messages: [] as string[],
  shown: [] as string[],
  isPackaged: true,
  ready: async (): Promise<unknown> => undefined,
  paths: {} as Record<string, string>,
  name: '',
  appPath: '',
  isFirst: true,
  /** Nobody reads the output any more. */
  isClosed: false,
  /** The only folder that a start of this file may use, and the only one that is removed. */
  base: '',
  database: null as BetterSqlite.Database | null,
  /** The files in the folder of the application, without the lock of Chromium. */
  files: (): string => ''
}))

vi.mock('./macSystem', async (original) => ({
  ...(await (await import('./macSystem.testSupport')).macSystemOr(original)),
  userTemporaryFolder: () => state.base
}))
vi.mock('node:fs', async (original) => {
  const files = await original<typeof import('node:fs')>()
  const recorded =
    <A extends unknown[], R>(read: (path: string, ...rest: A) => R) =>
    (path: string, ...rest: A): R => {
      if (SETTINGS.includes(basename(String(path)))) state.steps.push(`read ${basename(path)}`)
      return read(path, ...rest)
    }
  return {
    ...files,
    openSync: recorded(files.openSync as (path: string) => number),
    readFileSync: recorded(files.readFileSync as unknown as (path: string) => string),
    writeSync: (_file: number, line: string) => {
      if (state.isClosed) throw new Error('EPIPE')
      state.messages.push(line)
    }
  }
})
vi.mock('better-sqlite3', async (original) => {
  const { default: Database } = await original<{ default: typeof BetterSqlite }>()
  return {
    default: class extends Database {
      constructor(path: string) {
        state.steps.push(`open ${path} with [${state.files()}]`)
        super(path)
        state.database = this
      }
    }
  }
})
/** The module with a class that also records when the start makes it. */
async function recordedClass(original: () => Promise<object>, name: string): Promise<object> {
  const found = (await original()) as Record<string, new (...given: unknown[]) => object>
  const Recorded = class extends found[name]! {
    constructor(...given: unknown[]) {
      state.steps.push(`make ${name}`)
      super(...given)
    }
  }
  return { ...found, [name]: Recorded }
}
vi.mock('../core/storage/researchRepository', (original) =>
  recordedClass(original, 'ResearchRepository')
)
vi.mock('../core/discovery/discoveryService', (original) =>
  recordedClass(original, 'DiscoveryService')
)
vi.mock('../core/models/providerService', (original) => recordedClass(original, 'ProviderService'))
vi.mock('../core/agents/localAgentService', (original) =>
  recordedClass(original, 'LocalAgentService')
)
vi.mock('./windowApplicationRuntime', async (original) => ({
  ...(await original<object>()),
  WindowApplicationRuntime: class {
    constructor() {
      throw new Error(END)
    }
  }
}))
vi.mock('./closedInterface', () => ({
  showClosedInterface: async () => void state.steps.push('notice')
}))
vi.mock('electron', () => {
  const app = {
    get isPackaged() {
      return state.isPackaged
    },
    getName: () => state.name,
    getAppPath: () => state.appPath,
    getPath: (name: string) => state.paths[name],
    setPath: (name: string, path: string) => {
      state.steps.push(`set ${name}`)
      if (dirname(path) !== state.base) throw new Error(`Outside the folder of the test: ${path}`)
      state.paths[name] = path
    },
    requestSingleInstanceLock: () => {
      state.steps.push(`lock with [${state.files()}]`)
      return state.isFirst
    },
    on: () => undefined,
    exit: (code: number) => state.steps.push(`exit ${code}`),
    // Not a promise, so that the test runs the start and sees its error.
    whenReady: () => ({
      then: (run: () => Promise<unknown>) => {
        state.ready = run
        return { catch: () => undefined }
      }
    })
  }
  class BrowserWindow {
    static getAllWindows = () => []
    constructor() {
      state.steps.push('window')
    }
  }
  const ipcMain = { handle: () => undefined, on: () => undefined }
  const dialog = {
    showErrorBox: (title: string, text: string) => state.shown.push(`${title}\n${text}`)
  }
  return {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    ...{ Menu: {}, nativeTheme: {}, screen: {}, shell: {} }
  }
})

const NAME = 'therss-unified-test'
/** What `THERSS_UI` can say. None of it has an effect, and an empty value is a value. */
const VALUES = [undefined, '', 'unified', 'appkit', 'web', 'other'] as const

describe('the order of a packaged start', () => {
  let base: string
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-order-')))
    Object.assign(state, { steps: [], messages: [], shown: [], isPackaged: true })
    Object.assign(state, { isFirst: true, isClosed: false, base, database: null, files: () => '' })
    // The start finds its temporary folder and the home folder of the user here.
    vi.stubEnv('TMPDIR', base)
    vi.stubEnv('HOME', base)
    for (const name of ['THERSS_E2E_FIXTURES', 'THERSS_UI', 'THERSS_TRIAL_FIXTURES'])
      vi.stubEnv(name, undefined)
    vi.stubEnv('ELECTRON_RENDERER_URL', undefined)
    vi.resetModules()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    state.database?.close()
    rmSync(base, { recursive: true, force: true })
  })

  /** `before` runs after the checks and before Electron is ready. */
  async function start(
    name: string,
    manifest: object,
    identifier: string,
    before = () => {},
    userData = join(base, name)
  ): Promise<void> {
    const contents = join(base, 'Contents')
    state.appPath = join(contents, 'Resources/app.asar')
    mkdirSync(state.appPath, { recursive: true })
    writeFileSync(join(state.appPath, 'package.json'), JSON.stringify({ name, ...manifest }))
    writeFileSync(
      join(contents, 'Info.plist'),
      `<plist><dict><key>CFBundleIdentifier</key><string>${identifier}</string></dict></plist>`
    )
    state.name = name
    state.paths = {
      ...{ userData, sessionData: userData, appData: base, temp: base },
      exe: join(contents, 'MacOS/TheRSS')
    }
    state.files = () => readdirSync(userData).join(' ')
    await import('./index')
    before()
    await state.ready().catch((error: Error) => {
      if (error.message !== END) throw error
    })
  }
  const startTest = (manifest: object = { therssPackage: 'unified-test' }) =>
    start(NAME, manifest, 'dev.dtjgp.therss.unified-test')
  const database = (name: string) => join(base, name, 'therss.sqlite')

  it('takes the lock before the database, the services and the settings', async () => {
    await startTest()
    expect(state.steps).toEqual([
      'lock with []',
      'set temp',
      `open ${database(NAME)} with [therss.sqlite]`,
      'make ResearchRepository',
      'make DiscoveryService',
      'make ProviderService',
      'make LocalAgentService',
      'read unified-ui.json'
    ])
    expect(state.paths.temp).not.toBe(base)
    expect(state.messages).toEqual([])
  })

  it('ends without the lock and does nothing else', async () => {
    state.isFirst = false
    await startTest()
    expect(state.steps).toEqual(['lock with []', 'exit 1'])
    expect(state.messages).toEqual(['测试包已经打开。\n'])
    expect(state.files()).toBe('')
  })

  it('ends when it is refused, and asks for no lock', async () => {
    await startTest({})
    expect(state.steps).toEqual(['exit 1'])
    expect(state.messages).toEqual([expect.stringContaining('测试包没有启动')])
    expect(readdirSync(base)).toEqual(['Contents'])
  })

  const startDefault = (before?: () => void) => start('therss', {}, 'dev.dtjgp.therss', before)
  const folder = () => join(base, 'therss')
  /** A database that every accepted start would change: its structure is old and a capture is open. */
  function writeSentinel(): void {
    const { steps } = state
    state.steps = []
    writeOldDatabase('v0.5.0', folder())
    Object.assign(state, { steps, database: null })
  }
  const content = () =>
    readdirSync(folder()).map((name) => [name, readFileSync(join(folder(), name)).toString('hex')])

  it.each(VALUES)(
    'SW4 takes the lock of the default package before its database with THERSS_UI "%s"',
    async (ui) => {
      vi.stubEnv('THERSS_UI', ui)
      await startDefault()
      const [lock, open, ...rest] = state.steps
      expect([lock, open]).toEqual([
        'lock with []',
        `open ${database('therss')} with [therss.sqlite]`
      ])
      expect(rest).toContain('make ResearchRepository')
      expect(rest).toContain('read unified-ui.json')
      expect(state.paths.temp).toBe(base)
      expect([state.messages, state.shown]).toEqual([[], []])
    }
  )

  it.each(VALUES)(
    'SW4 ends a second start of the default package with THERSS_UI "%s" and leaves the data',
    async (ui) => {
      vi.stubEnv('THERSS_UI', ui)
      writeSentinel()
      const before = content()
      state.isFirst = false
      await startDefault()
      expect(state.steps).toEqual([expect.stringMatching(/^lock with /u), 'exit 1'])
      expect(state.messages).toEqual(['TheRSS 已经打开。\n'])
      expect(state.shown).toEqual([])
      expect(content()).toEqual(before)
    }
  )

  const REFUSED = [
    ['an empty mark of the tests', { THERSS_E2E_FIXTURES: '' }],
    ['another mark of the tests', { THERSS_E2E_FIXTURES: '0' }],
    ['a mark of the trial', { THERSS_TRIAL_FIXTURES: '1' }],
    ['both marks', { THERSS_TRIAL_FIXTURES: '1', THERSS_E2E_FIXTURES: '1' }],
    ['a desktop test without its folder', { THERSS_E2E_FIXTURES: '1' }],
    ['a development server', { ELECTRON_RENDERER_URL: 'http://127.0.0.1:9/' }]
  ] as const
  for (const isPackaged of [true, false])
    for (const ui of VALUES)
      it.each(REFUSED.filter(([name]) => isPackaged || name !== 'a development server'))(
        `SW1 refuses %s with THERSS_UI "${ui}", packaged: ${isPackaged}, and touches nothing`,
        async (_name, variables) => {
          for (const [name, value] of Object.entries({ THERSS_UI: ui, ...variables }))
            vi.stubEnv(name, value)
          writeSentinel()
          const before = content()
          state.isPackaged = isPackaged
          await startDefault()
          expect(state.steps).toEqual(['exit 1'])
          expect(state.messages).toHaveLength(1)
          const isTest = 'THERSS_E2E_FIXTURES' in variables && variables.THERSS_E2E_FIXTURES === '1'
          expect(state.shown).toHaveLength(isPackaged && !isTest ? 1 : 0)
          expect(content()).toEqual(before)
        }
      )

  it.each(VALUES)('SW3 shows only the notice from the source with THERSS_UI "%s"', async (ui) => {
    vi.stubEnv('THERSS_UI', ui)
    writeSentinel()
    const before = content()
    state.isPackaged = false
    for (const address of [undefined, 'http://127.0.0.1:9/']) {
      state.steps = []
      vi.stubEnv('ELECTRON_RENDERER_URL', address)
      vi.resetModules()
      await startDefault()
      expect(state.steps).toEqual(['set sessionData', 'notice'])
    }
    expect(content()).toEqual(before)
  })

  it.each(VALUES)(
    'SW2 refuses a folder that was replaced after the check with THERSS_UI "%s"',
    async (ui) => {
      vi.stubEnv('THERSS_UI', ui)
      writeSentinel()
      let before: unknown
      await startDefault(() => {
        renameSync(folder(), join(base, 'moved'))
        writeSentinel()
        before = content()
      })
      expect(state.steps).toEqual([expect.stringMatching(/^lock with /u), 'exit 1'])
      expect(state.shown).toEqual([expect.stringContaining('你的数据没有改变')])
      expect(content()).toEqual(before)
    }
  )

  it.each(VALUES)(
    'R3 makes no database in a desktop test without the lock with THERSS_UI "%s"',
    async (ui) => {
      const profile = join(base, 'therss-unified-e2e-1', 'profile')
      mkdirSync(profile, { recursive: true })
      vi.stubEnv('THERSS_UI', ui)
      vi.stubEnv('THERSS_E2E_FIXTURES', '1')
      Object.assign(state, { isPackaged: false, isFirst: false })
      process.argv.push(`--user-data-dir=${profile}`)
      try {
        await start('therss', {}, 'dev.dtjgp.therss', undefined, profile)
      } finally {
        process.argv.pop()
      }
      expect(state.steps).toEqual(['lock with []', 'exit 1'])
      expect(state.messages).toEqual(['TheRSS 已经打开。\n'])
      expect(readdirSync(profile)).toEqual([])
    }
  )

  it.each([true, false])('R9 ends without an output, first start: %s', async (isFirst) => {
    Object.assign(state, { isClosed: true, isFirst })
    mkdirSync(folder())
    writeFileSync(database('therss'), 'this is no database, and long enough to be read')
    await startDefault()
    expect(state.steps.at(-1)).toBe('exit 1')
    expect(state.shown).toHaveLength(isFirst ? 1 : 0)
  })

  it('SW6 says in the default package that the database did not open', async () => {
    mkdirSync(folder())
    writeFileSync(database('therss'), 'this is no database, and long enough to be read')
    await startDefault()
    expect(state.steps.at(-1)).toBe('exit 1')
    expect(state.steps.filter((step) => step.startsWith('make'))).toEqual([])
    expect(state.shown).toEqual([expect.stringContaining('没有完成打开')])
    expect(state.shown[0]).not.toContain('没有改变')
  })
})
