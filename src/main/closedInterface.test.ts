import { beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  options: undefined as unknown,
  listeners: new Map<string, (event: { preventDefault: () => void }) => void>(),
  openHandler: undefined as (() => unknown) | undefined,
  loadURL: vi.fn(async (address: string) => void address),
  quit: vi.fn(),
  menu: vi.fn(),
  isPageGone: false
}))
const problem = (errno: number, code: string) =>
  Object.assign(new Error(`${code} (${errno})`), { errno, code })
const close = () => f.listeners.get('closed')?.({ preventDefault: vi.fn() })
vi.mock('electron', () => ({
  app: { quit: f.quit },
  Menu: { setApplicationMenu: f.menu, buildFromTemplate: (template: unknown) => template },
  BrowserWindow: class {
    webContents = {
      setWindowOpenHandler: (handler: () => unknown) => (f.openHandler = handler),
      on: (name: string, listener: () => void) => f.listeners.set(name, listener),
      isDestroyed: () => f.isPageGone
    }
    loadURL = f.loadURL
    constructor(options: unknown) {
      f.options = options
    }
    once(name: string, listener: () => void) {
      f.listeners.set(name, listener)
    }
  }
}))
import { CLOSED_NOTICE, showClosedInterface } from './closedInterface'
import { runStart, type StartLaunch } from './defaultStart'

describe('D9 notice page', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    f.isPageGone = false
    await showClosedInterface()
  })

  it('shows the fixed text without a script, a preload script or an address', () => {
    expect(f.options).toMatchObject({
      webPreferences: {
        partition: 'therss-closed',
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    expect((f.options as { webPreferences: object }).webPreferences).not.toHaveProperty('preload')
    const address = f.loadURL.mock.calls[0]![0]
    expect(address).toMatch(/^data:text\/html;charset=utf-8,/u)
    const page = decodeURIComponent(address)
    for (const text of CLOSED_NOTICE) expect(page).toContain(text)
    expect(page).not.toMatch(/<script|https?:/u)
  })

  it('takes a load that the user ended for no failure, also before the event of the close', async () => {
    for (const isFirst of [true, false]) {
      f.loadURL.mockImplementationOnce(async () => {
        if (isFirst) close()
        else setImmediate(close)
        throw problem(-3, 'ERR_ABORTED')
      })
      await expect(showClosedInterface()).resolves.toBeUndefined()
      expect(f.quit).toHaveBeenCalledOnce()
      f.quit.mockClear()
    }
  })

  it('leaves a failure before the close to the start, which reports it', async () => {
    f.loadURL.mockRejectedValueOnce(new Error('ERR_FAILED'))
    await expect(showClosedInterface()).rejects.toThrow('ERR_FAILED')
    expect(f.quit).not.toHaveBeenCalled()
  })

  // So does Electron 45 when the user closes the window: -2, with the page gone, before the event.
  it.each([false, true])(
    'takes the code of a failure for the close when the page is gone: %s',
    async (isLate) => {
      f.loadURL.mockImplementationOnce(async () => {
        f.isPageGone = true
        if (isLate) setTimeout(close, 20)
        else setImmediate(close)
        throw problem(-2, 'ERR_FAILED')
      })
      await expect(showClosedInterface()).resolves.toBeUndefined()
      await vi.waitFor(() => expect(f.quit).toHaveBeenCalledOnce())
    }
  )

  it('reports any other code, also when the page is gone', async () => {
    f.loadURL.mockImplementationOnce(async () => {
      f.isPageGone = true
      throw problem(-6, 'ERR_FILE_NOT_FOUND')
    })
    await expect(showClosedInterface()).rejects.toThrow('ERR_FILE_NOT_FOUND')
    close()
    expect(f.quit).not.toHaveBeenCalled()
  })

  it.each([
    [-2, 'ERR_FAILED'],
    [-6, 'ERR_FILE_NOT_FOUND'],
    [-3, 'ERR_ABORTED']
  ])('ends a real failure %d with 1, also when the window closes next', async (errno, code) => {
    const exits: (number | 'quit')[] = []
    f.quit.mockImplementation(() => void exits.push('quit'))
    f.loadURL.mockRejectedValueOnce(problem(errno, code))
    const out = { write: vi.fn(), showError: vi.fn(), exit: (end: number) => void exits.push(end) }
    const launch = { env: {}, userData: '/folder', packaged: false } as unknown as StartLaunch
    runStart({ whenReady: async () => undefined }, showClosedInterface, () => false, launch, out)
    // The abort without a close is no failure of the user either, but it waits one turn for it.
    if (errno !== -3) setImmediate(close)
    await vi.waitFor(() => expect(exits).not.toHaveLength(0))
    close()
    await new Promise((done) => setTimeout(done, 20))
    expect(exits).toEqual([1])
    expect(out.write).toHaveBeenCalledExactlyOnceWith(
      `TheRSS 没有完成打开：启动界面：${code} (${errno})\n`
    )
  })

  it('opens and follows nothing, and ends with its window', () => {
    expect(f.openHandler?.()).toEqual({ action: 'deny' })
    const preventDefault = vi.fn()
    f.listeners.get('will-navigate')?.({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    close()
    expect(f.quit).toHaveBeenCalledOnce()
  })
})
