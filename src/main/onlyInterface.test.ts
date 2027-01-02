import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResearchRepository } from '../core/storage/researchRepository'
import type { TrialGuard } from './trial/guard'
import { createTrialFolder } from './trial/trialFolder.testSupport'

/**
 * RM3 of M5_CONTRACT.md, section 16: whoever starts the application, no variable, argument or file
 * opens another interface. This runs the real entry with stand-ins for Electron. Only the services
 * of a trial are replaced too, because they change the network functions of this process.
 */
const state = vi.hoisted(() => ({
  base: '',
  isPackaged: false,
  name: '',
  appPath: '',
  paths: {} as Record<string, string>,
  windows: [] as { page: string; emit: (event: string) => void }[],
  menus: [] as MenuItemConstructorOptions[][],
  exits: [] as number[],
  lines: [] as string[],
  listeners: new Map<string, () => void>(),
  repository: null as ResearchRepository | null
}))
vi.mock('./macSystem', async (original) => ({
  ...(await (await import('./macSystem.testSupport')).macSystemOr(original)),
  userTemporaryFolder: () => state.base
}))
vi.mock('node:fs', async (original) => ({
  ...(await original<object>()),
  writeSync: (_file: number, line: string) => state.lines.push(line)
}))
vi.mock('./windowApplicationRuntime', async (original) => ({
  ...(await original<object>()),
  WindowApplicationRuntime: class {
    constructor(services: { repository: ResearchRepository }) {
      state.repository = services.repository
    }
    bind() {}
    registerIpc() {}
  }
}))
vi.mock('./trial/runtime', () => ({
  startTrial: (guard: TrialGuard) => ({
    windowState: {
      read: (bounds: object) => ({ bounds, maximized: false }),
      write: () => undefined
    },
    ...{ windowTitle: 'TheRSS 试用', pageOptions: { query: { trial: '1' } } },
    ...{ system: {}, discover: {}, promotionAdapter: {}, inboxAdapter: {} },
    vaultPath: () => guard.vault,
    createServices: () => ({
      discovery: {},
      provider: { getExecutionProfile: () => null },
      agents: { planDiscovery: () => null, analyze: () => null }
    }),
    guardReader: (wiring: object) => wiring
  })
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class BrowserWindow {
    static getAllWindows = () => []
    readonly own = { page: '', emit: (event: string) => void this.webContents.emit(event, {}) }
    readonly webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: () => undefined
    })
    readonly events = new EventEmitter()
    constructor() {
      state.windows.push(this.own)
    }
    on = (name: string, listener: () => void) => this.events.on(name, listener)
    once = (name: string, listener: () => void) => this.events.once(name, listener)
    removeListener = (name: string, listener: () => void) =>
      this.events.removeListener(name, listener)
    isDestroyed = () => false
    loadFile = async (path: string) => void (this.own.page += path)
    loadURL = async (address: string) => void (this.own.page += address)
  }
  return {
    app: {
      get isPackaged() {
        return state.isPackaged
      },
      getName: () => state.name,
      getAppPath: () => state.appPath,
      getPath: (name: string) => state.paths[name],
      setPath: (name: string, path: string) => (state.paths[name] = path),
      requestSingleInstanceLock: () => true,
      whenReady: async () => undefined,
      on: (event: string, listener: () => void) => state.listeners.set(event, listener),
      exit: (code: number) => state.exits.push(code),
      quit: () => undefined
    },
    BrowserWindow,
    Menu: {
      buildFromTemplate: (template: MenuItemConstructorOptions[]) => template,
      setApplicationMenu: (template: MenuItemConstructorOptions[]) => state.menus.push(template)
    },
    dialog: { showErrorBox: (title: string) => state.lines.push(title) },
    ipcMain: { handle: () => undefined, on: () => undefined },
    nativeTheme: { on: () => undefined },
    ...{ net: {}, safeStorage: {}, shell: {}, systemPreferences: {} },
    screen: { getAllDisplays: () => [] },
    session: { defaultSession: { webRequest: { onBeforeRequest: () => undefined } } }
  }
})

const PAGE = join(import.meta.dirname, '../renderer/unified.html')
/** What `THERSS_UI` can say. An empty value is a value, which the test also checks. */
const VALUES = [undefined, '', 'unified', 'appkit', 'web', 'other'] as const

/** A bundle on the disk, as the start reads it. */
function pack(name: string, manifest: object, identifier: string): void {
  const contents = join(state.base, 'Contents')
  state.appPath = join(contents, 'Resources/app.asar')
  mkdirSync(state.appPath, { recursive: true })
  writeFileSync(join(state.appPath, 'package.json'), JSON.stringify({ name, ...manifest }))
  writeFileSync(
    join(contents, 'Info.plist'),
    `<plist><dict><key>CFBundleIdentifier</key><string>${identifier}</string></dict></plist>`
  )
  const userData = join(state.base, name)
  Object.assign(state, { name, isPackaged: true })
  Object.assign(state.paths, { userData, sessionData: userData })
  state.paths.exe = join(contents, 'MacOS/TheRSS')
}
function takeProfile(profile: string): string {
  mkdirSync(profile, { recursive: true })
  Object.assign(state.paths, { userData: profile, sessionData: profile })
  return `--user-data-dir=${profile}`
}

/** Prepares one identity of a start and returns its arguments. */
const IDENTITIES: Readonly<Record<string, () => Promise<readonly string[]>>> = {
  'the default package': async () => {
    pack('therss', {}, 'dev.dtjgp.therss')
    return []
  },
  'the test package': async () => {
    pack('therss-unified-test', { therssPackage: 'unified-test' }, 'dev.dtjgp.therss.unified-test')
    return []
  },
  'a desktop test': async () => {
    vi.stubEnv('THERSS_E2E_FIXTURES', '1')
    return [takeProfile(join(state.base, 'therss-unified-e2e-1/profile'))]
  },
  'an isolated trial': async () => {
    const { launch, profile, base } = await createTrialFolder()
    for (const [name, value] of Object.entries(launch.env)) vi.stubEnv(name, value)
    vi.stubEnv('TMPDIR', base)
    takeProfile(profile)
    return launch.argv
  },
  'the source': async () => {
    takeProfile(join(state.base, 'therss'))
    return []
  }
}

describe.each(Object.keys(IDENTITIES))('RM3 a start of %s', (identity) => {
  // Every new copy of the modules adds its own listener to this one process.
  let exitListeners: readonly NodeJS.ExitListener[] = []
  beforeEach(() => {
    exitListeners = process.listeners('exit')
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-only-')))
    Object.assign(state, { base, isPackaged: false, name: 'therss', appPath: base })
    Object.assign(state, { windows: [], menus: [], exits: [], lines: [], repository: null })
    state.paths = { appData: base, temp: base, exe: join(base, 'electron') }
    for (const name of Object.keys(process.env))
      if (/^(?:THERSS_|ELECTRON_|MAC_CHROMIUM_)/u.test(name)) vi.stubEnv(name, undefined)
    vi.stubEnv('TMPDIR', base)
    vi.stubEnv('HOME', base)
    vi.resetModules()
  })
  afterEach(() => {
    state.repository?.close()
    for (const listener of process.listeners('exit'))
      if (!exitListeners.includes(listener)) process.removeListener('exit', listener)
    vi.unstubAllEnvs()
    rmSync(state.base, { recursive: true, force: true })
  })

  async function start(more: readonly string[] = [], prepare = () => {}): Promise<void> {
    const before = [...process.argv]
    try {
      process.argv.push(...(await IDENTITIES[identity]!()), ...more)
      prepare()
      await import('./index')
      await vi.waitFor(() => expect(state.windows.map(({ page }) => page)).not.toContain(''))
      await vi.waitFor(() => expect(state.windows.length + state.exits.length).toBeGreaterThan(0))
      // For a window that opens right after the first one. This proves nothing about a later one.
      await new Promise((done) => setTimeout(done, 20))
    } finally {
      // The start reads them also after the import, so they stay until here.
      process.argv.splice(0, process.argv.length, ...before)
    }
  }

  /** All windows, not only the first one, and the whole menu. */
  async function expectOnlyInterface(): Promise<void> {
    expect([state.exits, state.lines]).toEqual([[], []])
    expect(state.windows).toHaveLength(1)
    const { page } = state.windows[0]!
    if (identity === 'the source') {
      const { CLOSED_NOTICE } = await import('./closedInterface')
      expect(page).toMatch(/^data:text\/html/u)
      for (const text of CLOSED_NOTICE) expect(decodeURIComponent(page)).toContain(text)
      expect(state.menus).toEqual([[{ role: 'appMenu' }, { role: 'windowMenu' }]])
      return
    }
    expect(page).toBe(PAGE)
    const { createUnifiedMenuTemplate } = await import('./unifiedMenu')
    const view = { zoom: 1, changeZoom: () => 1, isFrozen: () => false }
    const isMac = process.platform === 'darwin'
    const expected = createUnifiedMenuTemplate(() => undefined, isMac, view, 'zh')
    expect(JSON.stringify(state.menus)).toBe(JSON.stringify([expected]))
  }

  it.each(VALUES)('opens nothing else with THERSS_UI "%s"', async (value) => {
    await start([], () => {
      vi.stubEnv('THERSS_UI', value)
      // Not every way to pass variables keeps an empty one.
      expect([Object.hasOwn(process.env, 'THERSS_UI'), process.env.THERSS_UI]).toEqual([
        value !== undefined,
        value
      ])
    })
    await expectOnlyInterface()
  })

  // The old glass window knew only `pilot` and `full`.
  it.each(['', '0', '1', 'off', 'force', 'pilot', 'full'])(
    'opens nothing else with THERSS_NATIVE_GLASS "%s"',
    async (value) => {
      await start([], () => vi.stubEnv('THERSS_NATIVE_GLASS', value))
      await expectOnlyInterface()
    }
  )

  it.each(['--appkit', '--web', 'THERSS_UI=appkit'])(
    'opens nothing else with the argument %s',
    async (argument) => {
      await start([argument])
      await expectOnlyInterface()
    }
  )

  it('opens nothing else with the files of the old interfaces, and leaves theirs alone', async () => {
    const old = JSON.stringify({ version: 1, ui: 'appkit', sidebar: 224 })
    await start([], () => {
      mkdirSync(state.paths.userData!, { recursive: true })
      writeFileSync(join(state.paths.userData!, 'native-ui.json'), old)
      writeFileSync(
        join(state.paths.userData!, 'unified-ui.json'),
        JSON.stringify({ version: 1, theme: 'system', zoom: 1, language: 'zh', ui: 'appkit' })
      )
    })
    await expectOnlyInterface()
    expect(readFileSync(join(state.paths.userData!, 'native-ui.json'), 'utf8')).toBe(old)
  })

  it('opens nothing else when the process of the page ends', async () => {
    await start()
    state.windows[0]!.emit('render-process-gone')
    await new Promise((done) => setTimeout(done, 20))
    await expectOnlyInterface()
  })
})

it('RM3 loads a page only at two places: the interface and the notice', () => {
  const calls = (readdirSync(import.meta.dirname, { recursive: true }) as string[])
    .filter((file) => file.endsWith('.ts') && !/\.(?:test|testSupport)\.ts$/u.test(file))
    .flatMap((file) => {
      const text = readFileSync(join(import.meta.dirname, file), 'utf8')
      return [...text.matchAll(/\bload(?:URL|File)\b[^\n]*/gu)].map(([call]) => `${file}: ${call}`)
    })
  expect(calls).toEqual([
    expect.stringMatching(/^closedInterface\.ts: loadURL\(`data:text\/html/u),
    expect.stringMatching(/^index\.ts: loadFile\(page, \{ query \}\)/u)
  ])
  const entry = readFileSync(join(import.meta.dirname, 'index.ts'), 'utf8')
  expect(entry).toContain("const page = join(__dirname, '../renderer/unified.html')")
  expect(dirname(PAGE)).toMatch(/renderer$/u)
})
