import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * R1-a: the desktop tests load only the built pages, and their session has no network. This starts
 * the real `index.ts` with another Electron. A start from the source without the mark of the tests
 * has only the notice page (M5_CONTRACT.md, section 7).
 */
type Filter = (details: { url: string }, callback: (answer: { cancel: boolean }) => void) => void

const harness = vi.hoisted(() => ({
  userData: '',
  exit: vi.fn(),
  setPath: vi.fn(),
  output: vi.fn(),
  windows: 0,
  pages: [] as string[],
  filters: [] as unknown[]
}))
vi.mock('./macSystem', async (original) =>
  (await import('./macSystem.testSupport')).macSystemOr(original)
)
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  const writeSync = (target: number, text: string) =>
    target === 2 ? harness.output(text) : actual.writeSync(target, text)
  return { ...actual, writeSync, default: { ...actual, writeSync } }
})
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class BrowserWindow extends EventEmitter {
    static getAllWindows = () => []
    static getFocusedWindow = () => null
    readonly webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() })
    isDestroyed = () => false
    constructor() {
      super()
      harness.windows += 1
    }
    loadURL = async (url: string) => void harness.pages.push(url)
    loadFile = async (file: string) => void harness.pages.push(file)
  }
  const onBeforeRequest = (filter: unknown) => void harness.filters.push(filter)
  return {
    app: {
      whenReady: () => Promise.resolve(),
      getPath: (name: string) =>
        name === 'appData' ? join(harness.userData, '../../data') : harness.userData,
      ...{ on: vi.fn(), quit: vi.fn(), exit: harness.exit, setPath: harness.setPath },
      requestSingleInstanceLock: () => true
    },
    BrowserWindow,
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    ...{
      clipboard: {},
      dialog: {},
      ipcMain: { handle: vi.fn(), on: vi.fn() },
      net: {},
      safeStorage: {},
      shell: {}
    },
    nativeTheme: { on: vi.fn() },
    screen: { getAllDisplays: () => [] },
    session: { defaultSession: { webRequest: { onBeforeRequest } } },
    systemPreferences: { on: vi.fn() }
  }
})
vi.mock('./windowApplicationRuntime', async (original) => ({
  ...(await original<typeof import('./windowApplicationRuntime')>()),
  WindowApplicationRuntime: class {
    registerIpc() {}
    bind() {}
  }
}))

const DEVELOPMENT = 'https://user:secret@fixture.invalid:5173/private?key=secret'
const database = () => join(harness.userData, 'therss.sqlite')

async function start(environment: Readonly<Record<string, string | undefined>>): Promise<void> {
  for (const [name, value] of Object.entries({
    ...{ THERSS_E2E_FIXTURES: undefined, ELECTRON_RENDERER_URL: undefined },
    ...environment
  }))
    vi.stubEnv(name, value)
  vi.resetModules()
  process.argv.push(`--user-data-dir=${harness.userData}`)
  try {
    await import('./index')
  } finally {
    process.argv.pop()
  }
}

let base: string
beforeEach(() => {
  // The name and the place that a desktop test must have.
  base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-unified-e2e-')))
  harness.userData = join(base, 'profile')
  mkdirSync(harness.userData)
  Object.assign(harness, { windows: 0, pages: [], filters: [] })
  vi.stubEnv('HOME', harness.userData)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  rmSync(base, { recursive: true, force: true })
})

describe('a start with the address of a development server', () => {
  it.each([DEVELOPMENT, ''])(
    'is refused in the desktop tests before any window: "%s"',
    async (url) => {
      await start({ THERSS_E2E_FIXTURES: '1', ELECTRON_RENDERER_URL: url })
      // Nothing else of the start is waited for, because nothing else may happen.
      await new Promise((done) => setTimeout(done, 50))
      expect(harness.exit).toHaveBeenCalledExactlyOnceWith(1)
      expect(harness.output).toHaveBeenCalledExactlyOnceWith(
        `The desktop tests load only the built pages and not those of ${url ? 'fixture.invalid' : 'an unknown host'}\n`
      )
      expect([harness.windows, harness.pages, existsSync(database())]).toEqual([0, [], false])
    }
  )

  it('shows only the notice when it is not a desktop test', async () => {
    await start({ ELECTRON_RENDERER_URL: DEVELOPMENT })
    await vi.waitFor(() => expect(harness.pages).toHaveLength(1))
    expect(harness.pages[0]).toMatch(/^data:text\/html/u)
    expect([harness.windows, harness.exit.mock.calls]).toEqual([1, []])
    expect(harness.setPath).toHaveBeenCalledExactlyOnceWith(
      'sessionData',
      expect.stringContaining('therss-notice-')
    )
    rmdirSync(harness.setPath.mock.calls[0]![1] as string)
    expect([harness.filters, existsSync(database())]).toEqual([[], false])
  })

  it('is refused when the mark of the tests is not 1', async () => {
    await start({ THERSS_E2E_FIXTURES: '0', ELECTRON_RENDERER_URL: DEVELOPMENT })
    await new Promise((done) => setTimeout(done, 50))
    expect(harness.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(harness.output).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('THERSS_E2E_FIXTURES 不是 1')
    )
    expect([harness.windows, harness.pages, existsSync(database())]).toEqual([0, [], false])
  })
})

describe('a start of the desktop tests', () => {
  it('loads the built page, and its session has no network', async () => {
    await start({ THERSS_E2E_FIXTURES: '1' })
    await vi.waitFor(() => expect(harness.pages).toHaveLength(1))
    expect(harness.pages[0]).toMatch(/renderer\/unified\.html$/u)
    await new Promise((done) => setTimeout(done, 50))
    expect([harness.exit.mock.calls, harness.output.mock.calls]).toEqual([[], []])
    expect(harness.filters).toHaveLength(1)
    const isCanceled = (url: string) => {
      const callback = vi.fn()
      ;(harness.filters[0] as Filter)({ url }, callback)
      expect(callback).toHaveBeenCalledOnce()
      return (callback.mock.calls[0]![0] as { cancel: boolean }).cancel
    }
    const addresses = ['http', 'https', 'ws', 'wss', 'ftp'].map((name) => `${name}://a.invalid/`)
    for (const url of [...addresses, 'file://a.invalid/share', 'data:text/plain,x', 'nothing'])
      expect(isCanceled(url), url).toBe(true)
    expect(isCanceled('file:///out/renderer/unified.html')).toBe(false)
  })
})
