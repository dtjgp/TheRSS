import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_UI_PREFERENCES } from '../shared/unifiedSettings'
import type { ConfirmedWrites } from './confirmedWrites'
import type { WindowRuntimeOptions } from './windowApplicationRuntime'

/**
 * R4: the real entry of the application, with stand-ins for Electron, whose windows can fail to
 * load. The database and the services are the real ones of a desktop test.
 */
interface FakeWindow {
  visible: boolean
  minimized: boolean
  readonly calls: string[]
  readonly paint: () => void
  readonly destroyed: boolean
  readonly webContents: object
  destroy(): void
  /** As when the user closes it: the window is gone, and then it says so. */
  close(): void
}
const state = vi.hoisted(() => ({
  base: '',
  profile: '',
  listeners: new Map<string, ((event: object) => void)[]>(),
  windows: [] as FakeWindow[],
  repository: null as ResearchRepository | null,
  options: {} as WindowRuntimeOptions,
  writes: null as ConfirmedWrites | null,
  load: async (_page: string): Promise<void> => undefined,
  pages: [] as string[],
  exits: [] as number[],
  lines: [] as string[],
  loading: false,
  menus: 0,
  /** Runs while the application shows a menu or an error. */
  onMenu: (): void => undefined,
  onReport: (): void => undefined,
  /** What the page says before the application leaves. Null: it does not answer. */
  unsaved: null as boolean | null,
  question: async (): Promise<number> => 0,
  answerLeave: (_event: object, _answer: object): void => undefined,
  quit: (): void => undefined
}))
const emit = (event: string, details: object = {}) =>
  state.listeners.get(event)?.forEach((listener) => listener(details))

vi.mock('./macSystem', async (original) => ({
  ...(await (await import('./macSystem.testSupport')).macSystemOr(original)),
  userTemporaryFolder: () => state.base
}))
vi.mock('node:fs', async (original) => ({
  ...(await original<object>()),
  writeSync: (_file: number, line: string) => {
    state.lines.push(line)
    state.onReport()
  }
}))
vi.mock('./windowApplicationRuntime', async (original) => ({
  ...(await original<object>()),
  WindowApplicationRuntime: class {
    constructor(
      services: { repository: ResearchRepository; unified: { confirmedWrites: ConfirmedWrites } },
      _fixture: boolean,
      options: WindowRuntimeOptions
    ) {
      state.repository = services.repository
      state.writes = services.unified.confirmedWrites
      state.options = options
    }
    bind() {}
    registerIpc() {}
    async shutdown() {}
  }
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  const { UNIFIED_CHANNELS } = await import('../shared/ipc')
  const on = (name: string, listener: (event: object) => void) =>
    state.listeners.set(name, [...(state.listeners.get(name) ?? []), listener])
  class BrowserWindow implements FakeWindow {
    static getAllWindows = () => state.windows.filter(({ destroyed }) => !destroyed)
    static fromWebContents = (sender: object) =>
      state.windows.find(({ webContents }) => webContents === sender) ?? null
    visible = false
    destroyed = false
    minimized = false
    readonly calls: string[] = []
    readonly webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: () => undefined,
      isDestroyed: () => this.destroyed,
      mainFrame: {},
      send: (_channel: string, { kind, requestId }: { kind?: string; requestId?: string } = {}) => {
        if (kind !== 'ask' || state.unsaved === null) return
        const sender = this.webContents
        const answer = { requestId, notes: state.unsaved, settings: false, saving: false }
        state.answerLeave({ sender, senderFrame: sender.mainFrame }, answer)
      },
      stop: () => undefined,
      isLoading: () => state.loading
    })
    readonly events = new EventEmitter()
    constructor() {
      state.windows.push(this)
    }
    isDestroyed = () => this.destroyed
    destroy = () => void (this.destroyed = true)
    close = () => {
      this.destroyed = true
      this.events.emit('closed')
    }
    isMinimized = () => this.minimized
    restore = () => {
      this.minimized = false
      this.calls.push('restore')
    }
    paint = () => void this.events.emit('ready-to-show')
    isVisible = () => this.visible
    show = () => {
      this.visible = true
      this.calls.push('show')
    }
    focus = () => void this.calls.push('focus')
    on = (name: string, listener: () => void) => this.events.on(name, listener)
    once = (name: string, listener: () => void) => this.events.once(name, listener)
    removeListener = (name: string, listener: () => void) =>
      this.events.removeListener(name, listener)
    loadFile = (path: string) => {
      state.pages.push(basename(path))
      return state.load(path)
    }
  }
  return {
    app: {
      isPackaged: false,
      getPath: (name: string) =>
        ['userData', 'sessionData'].includes(name) ? state.profile : join(state.base, name),
      whenReady: async () => undefined,
      requestSingleInstanceLock: () => true,
      exit: (code: number) => state.exits.push(code),
      quit: () => state.quit(),
      on
    },
    BrowserWindow,
    dialog: {
      showErrorBox: () => state.lines.push('A window of the system'),
      showMessageBox: async () => ({ response: await state.question() })
    },
    ipcMain: {
      handle: () => undefined,
      on: (channel: string, listener: typeof state.answerLeave) => {
        if (channel === UNIFIED_CHANNELS.answerLeave) state.answerLeave = listener
      }
    },
    Menu: {
      setApplicationMenu: () => {
        state.onMenu()
        state.menus += 1
      },
      buildFromTemplate: () => ({})
    },
    nativeTheme: { on: () => undefined, removeListener: () => undefined },
    net: {},
    safeStorage: {},
    screen: { getAllDisplays: () => [] },
    session: { defaultSession: { webRequest: { onBeforeRequest: () => undefined } } },
    shell: {},
    systemPreferences: { on: () => undefined }
  }
})

/** The only page of the application. */
const PAGE = 'unified.html'
const FAILURE = async () => {
  throw new Error('ERR_FAILED')
}
const later = () => new Promise((done) => setTimeout(done, 40))

describe('R4 the window', () => {
  // Every new copy of the modules adds its own listener to this one process.
  let exitListeners: readonly NodeJS.ExitListener[] = []
  beforeEach(() => {
    exitListeners = process.listeners('exit')
    vi.resetModules()
    state.base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-window-')))
    state.profile = join(state.base, 'therss-unified-e2e-1', 'profile')
    mkdirSync(state.profile, { recursive: true })
    state.listeners.clear()
    Object.assign(state, { windows: [], pages: [], exits: [], lines: [], menus: 0 })
    Object.assign(state, { loading: false, unsaved: null, quit: () => undefined })
    Object.assign(state, { load: async () => undefined, question: async () => 0 })
    Object.assign(state, { onMenu: () => undefined, onReport: () => undefined })
    vi.stubEnv('TMPDIR', state.base)
    vi.stubEnv('MAC_CHROMIUM_TMPDIR', undefined)
    vi.stubEnv('ELECTRON_RENDERER_URL', undefined)
    vi.stubEnv('THERSS_E2E_FIXTURES', '1')
    // The question of a quit is asked, and `question` answers it.
    vi.stubEnv('THERSS_E2E_NATIVE_DIALOGS', '1')
    vi.stubEnv('THERSS_TRIAL_FIXTURES', undefined)
    vi.stubEnv('THERSS_E2E_READER_ENV_PATH', undefined)
  })
  afterEach(() => {
    state.repository?.close()
    state.repository = null
    for (const listener of process.listeners('exit'))
      if (!exitListeners.includes(listener)) process.removeListener('exit', listener)
    vi.unstubAllEnvs()
    rmSync(state.base, { recursive: true, force: true })
  })
  async function start(): Promise<void> {
    process.argv.push(`--user-data-dir=${state.profile}`)
    try {
      await import('./index')
    } finally {
      process.argv.pop()
    }
    await vi.waitFor(() => expect(state.pages.length + state.exits.length).toBeGreaterThan(0))
    await later()
  }

  it.each(['zh', 'en'] as const)('LA1 gives the analyses the saved language %s', async (saved) => {
    const { UI_PREFERENCES_FILE } = await import('./uiPreferences')
    const preferences = { version: 1, ...DEFAULT_UI_PREFERENCES, language: saved }
    writeFileSync(join(state.profile, UI_PREFERENCES_FILE), JSON.stringify(preferences))
    await start()
    expect(state.options.language?.()).toBe(saved)
    expect(state.options.texts).toBeTypeOf('function')
  })

  it('ends the start when the first window fails, and leaves no empty window', async () => {
    state.load = FAILURE
    await start()
    expect(state.pages).toEqual([PAGE])
    expect(state.windows).toMatchObject([{ destroyed: true, visible: false }])
    expect(state.exits).toEqual([1])
    expect(state.lines).toEqual(['TheRSS 没有完成打开：启动界面：ERR_FAILED\n'])
  })

  it('makes the window again after a failure, and never shows the empty one', async () => {
    await start()
    expect([state.windows.length, state.exits, state.menus]).toEqual([1, [], 1])
    for (const [index, event] of ['activate', 'second-instance'].entries()) {
      state.windows.at(-1)!.destroy()
      const count = state.windows.length
      state.load = FAILURE
      emit(event)
      await later()
      expect(state.windows).toHaveLength(count + 1)
      expect(state.windows.at(-1)).toMatchObject({ destroyed: true, visible: false })
      expect(state.lines).toHaveLength(index + 1)
      expect(state.lines.at(-1)).toBe('TheRSS 没有打开窗口：ERR_FAILED\n')

      state.load = async () => undefined
      emit(event)
      await later()
      // The page is complete now, so a second request brings this window to the front.
      emit(event)
      expect(state.windows).toHaveLength(count + 2)
      expect(state.windows.at(-1)).toMatchObject({ destroyed: false, visible: true })
    }
    expect(state.exits).toEqual([])
    expect(existsSync(join(state.profile, 'therss.sqlite'))).toBe(true)
  })

  it('has its menu at once, also while the page loads', async () => {
    let finish = () => {}
    state.load = () => new Promise<void>((done) => (finish = done))
    await start()
    expect(state.menus).toBe(1)
    finish()
    await later()
    expect([state.menus, state.exits]).toEqual([1, []])
  })

  it('takes a window that is closed while it loads for no failure', async () => {
    state.load = async () => {
      state.windows.at(-1)!.destroy()
      throw new Error('ERR_FAILED')
    }
    await start()
    expect([state.exits, state.lines, state.menus]).toEqual([[], [], 1])
    state.load = async () => undefined
    for (const count of [2, 3]) {
      emit('activate')
      await later()
      expect([state.windows.length, state.menus]).toEqual([count, 1])
      state.windows.at(-1)!.destroy()
    }
  })

  /** Each load of a page waits for its answer. */
  function heldLoads() {
    const answers: { done: () => void; fail: (errno: number) => void }[] = []
    state.load = () =>
      new Promise((done, failed) => {
        const fail = (errno: number) =>
          failed(Object.assign(new Error(`(${errno})`), { errno, code: '' }))
        answers.push({ done, fail })
      })
    return answers
  }

  /** As the final quit of Electron: it asks once more, and then it closes the windows. */
  const askToQuit = (): boolean => {
    let isPrevented = false
    const event = { preventDefault: () => (isPrevented = true) }
    emit('before-quit', event)
    return !isPrevented
  }

  /** The user has something that is not saved and quits. Returns the answer that stays. */
  async function openQuestion(): Promise<(leaves?: boolean) => void> {
    state.unsaved = true
    let isAsked = false
    let reply = (_response: number) => {}
    state.question = () => {
      isAsked = true
      return new Promise((done) => (reply = done))
    }
    expect(askToQuit()).toBe(false)
    await vi.waitFor(() => expect(isAsked).toBe(true))
    return (leaves = false) => reply(leaves ? 1 : 0)
  }

  it('R4a loads the page once again, and answers the requests of that time once', async () => {
    const answers = heldLoads()
    await start()
    emit('activate')
    answers[0]!.fail(-3)
    await later()
    expect(state.pages).toEqual([PAGE, PAGE])
    emit('second-instance')
    await later()
    expect([state.windows[0]!.calls, state.windows.length]).toEqual([[], 1])
    answers[1]!.done()
    await later()
    expect(state.windows).toMatchObject([{ destroyed: false, visible: true }])
    expect(state.windows[0]!.calls).toEqual(['show', 'focus'])
    expect([state.menus, state.exits, state.lines]).toEqual([1, [], []])
  })

  it.each([-3, -6])('R4a ends the start when the second load fails with %d', async (errno) => {
    const answers = heldLoads()
    await start()
    answers[0]!.fail(-3)
    await later()
    emit('activate')
    answers[1]!.fail(errno)
    await vi.waitFor(() => expect(state.exits).toEqual([1]))
    expect(state.windows).toMatchObject([{ destroyed: true, calls: [] }])
    expect(state.lines).toEqual([`TheRSS 没有完成打开：启动界面：(${errno})\n`])
    expect(state.pages).toHaveLength(2)
  })

  it('R4a says how to try again when the second load of a new window fails', async () => {
    await start()
    state.windows[0]!.destroy()
    const answers = heldLoads()
    emit('activate')
    await later()
    answers[0]!.fail(-3)
    await later()
    answers[1]!.fail(-3)
    await later()
    expect(state.windows.at(-1)).toMatchObject({ destroyed: true, calls: [] })
    expect([state.exits, state.lines]).toEqual([[], ['TheRSS 没有打开窗口：(-3)\n']])
    state.load = async () => undefined
    emit('activate')
    await later()
    expect(state.windows.map(({ destroyed }) => destroyed)).toEqual([true, true, false])
  })

  it.each([1, 2])(
    'R4a makes a new window when load %d has no answer at the close',
    async (count) => {
      const answers = heldLoads()
      await start()
      if (count === 2) answers[0]!.fail(-3)
      await later()
      state.windows[0]!.close()
      await later()
      state.load = async () => undefined
      emit('activate')
      await later()
      expect(state.windows.map(({ destroyed }) => destroyed)).toEqual([true, false])
      answers.at(-1)!.fail(-3)
      await later()
      expect([state.windows.length, state.pages.length]).toEqual([2, count + 1])
      expect([state.exits, state.lines]).toEqual([[], []])
    }
  )

  it.each([1, 2])('R4a loads nothing more when the user quits during load %d', async (count) => {
    const answers = heldLoads()
    await start()
    if (count === 2) answers[0]!.fail(-3)
    await later()
    // Without a page nothing can answer, and the quit waits two seconds for it.
    vi.useFakeTimers()
    try {
      expect(askToQuit()).toBe(false)
      await vi.advanceTimersByTimeAsync(2_000)
    } finally {
      vi.useRealTimers()
    }
    answers.at(-1)!.fail(-3)
    await later()
    expect([state.pages.length, state.exits, state.lines]).toEqual([count, [], []])
  })

  it('R4a answers a second start that comes while the first load stops, once', async () => {
    const answers = heldLoads()
    await start()
    state.loading = true
    answers[0]!.fail(-3)
    await later()
    emit('second-instance')
    emit('activate')
    await later()
    expect([state.pages.length, state.windows.length, state.windows[0]!.calls]).toEqual([1, 1, []])
    state.loading = false
    await later()
    answers[1]!.done()
    await later()
    expect(state.windows[0]!.calls).toEqual(['show', 'focus'])
    expect([state.pages.length, state.windows.length, state.exits]).toEqual([2, 1, []])
  })

  it.each(['first', 'new'])('R4a gives up a %s window whose load does not stop', async (which) => {
    if (which === 'new') {
      await start()
      state.windows[0]!.destroy()
    }
    const answers = heldLoads()
    if (which === 'new') emit('activate')
    else await start()
    await later()
    const { length } = state.pages
    state.loading = true
    vi.useFakeTimers()
    try {
      answers[0]!.fail(-3)
      await vi.advanceTimersByTimeAsync(4_900)
      emit('activate')
      expect([state.exits, state.lines]).toEqual([[], []])
      await vi.advanceTimersByTimeAsync(200)
    } finally {
      vi.useRealTimers()
    }
    await later()
    const reason = 'The page did not stop within 5 seconds\n'
    expect([state.exits, state.lines]).toEqual(
      which === 'first'
        ? [[1], [`TheRSS 没有完成打开：启动界面：${reason}`]]
        : [[], [`TheRSS 没有打开窗口：${reason}`]]
    )
    expect(state.windows.at(-1)).toMatchObject({ destroyed: true, calls: [] })
    expect(state.pages).toHaveLength(length)
  })

  describe.each([1, 2])('Q1 the user quits during load %d', (count) => {
    async function startLoad() {
      const answers = heldLoads()
      await start()
      if (count === 2) answers[0]!.fail(-3)
      await later()
      expect(answers).toHaveLength(count)
      return { window: state.windows[0]!, answer: answers.at(-1)! }
    }

    it.each(['done', -3, -6] as const)('and the load ends late with %s', async (end) => {
      const { window, answer } = await startLoad()
      emit('activate')
      state.unsaved = false
      expect(askToQuit()).toBe(false)
      await later()
      if (end === 'done') answer.done()
      else answer.fail(end)
      await later()
      // Also a request of this time gets no window that is not complete.
      emit('second-instance')
      await later()
      // The page can be drawn after the decision, and the window still stays away.
      window.paint()
      expect([window.calls, window.visible]).toEqual([[], false])
      expect([state.pages.length, state.windows.length]).toEqual([count, 1])
      expect([state.menus, state.exits, state.lines]).toEqual([1, [], []])
    })

    it('and the load never ends: the quit closes the window', async () => {
      const { window } = await startLoad()
      state.unsaved = false
      const quits: boolean[] = []
      state.quit = () => {
        quits.push(askToQuit())
        if (quits.at(-1)) window.close()
      }
      expect(askToQuit()).toBe(false)
      await vi.waitFor(() => expect(quits).toEqual([true]))
      await later()
      expect([window.destroyed, window.calls]).toEqual([true, []])
      expect([state.pages.length, state.exits, state.lines]).toEqual([count, [], []])
    })

    it.each(['while the question is open', 'after the user stayed'])(
      'but a real failure %s is reported once, and ends the start',
      async (when) => {
        const { window, answer } = await startLoad()
        const stay = await openQuestion()
        // The question brought the window to the front.
        window.calls.length = 0
        if (when === 'after the user stayed') {
          stay()
          await later()
        }
        answer.fail(-6)
        await vi.waitFor(() => expect(state.exits).toEqual([1]))
        stay()
        await later()
        expect(state.lines).toEqual(['TheRSS 没有完成打开：启动界面：(-6)\n'])
        expect([state.exits, state.pages.length]).toEqual([[1], count])
        expect([window.destroyed, window.calls]).toEqual([true, []])
      }
    )

    it.each(['before', 'after'])(
      'but does not leave, and the load ends %s that answer',
      async (order) => {
        const { window, answer } = await startLoad()
        const stay = await openQuestion()
        // The question brought the window to the front.
        window.calls.length = 0
        emit('activate')
        for (const step of order === 'before' ? [answer.done, stay] : [stay, answer.done]) {
          step()
          await later()
        }
        expect(window.calls).toEqual(['show', 'focus'])
        expect(state.menus).toBe(1)
        expect([window.destroyed, state.pages.length]).toEqual([false, count])
        expect([state.exits, state.lines]).toEqual([[], []])
      }
    )
  })

  /** A page can be used before its load ends, so a confirmed write can run when the load fails. */
  describe.each([1, 2])('R1 load %d fails while a confirmed write runs', (count) => {
    async function failWith(when: string) {
      const answers = heldLoads()
      await start()
      if (count === 2) answers[0]!.fail(-3)
      await later()
      const close = vi.spyOn(state.repository!, 'close')
      let end = () => {}
      const write = state.writes!.run(() => new Promise<void>((done) => (end = done)))
      const quit = vi.fn()
      state.quit = quit
      let answer: (leaves?: boolean) => void = () => {}
      if (when === 'decided') {
        state.unsaved = false
        expect(askToQuit()).toBe(false)
      } else if (when !== 'no question') {
        answer = await openQuestion()
        if (when === 'returned') answer()
      }
      await later()
      answers.at(-1)!.fail(count === 1 ? -6 : -3)
      await later()
      const seen = () => [state.exits, close.mock.calls.length, quit.mock.calls.length]
      return { seen, answer, end, write }
    }
    const LINE = `TheRSS 没有完成打开：启动界面：(${count === 1 ? -6 : -3})\n`

    it.each(['no question', 'open', 'open, and leaves late', 'returned'])(
      'with the question of a quit: %s. It ends with 1 after the write',
      async (when) => {
        const { seen, answer, end, write } = await failWith(when)
        // Reported before the end, and nothing that comes now changes the result.
        expect([seen(), state.lines]).toEqual([[[], 0, 0], [LINE]])
        emit('activate')
        emit('second-instance')
        answer(when === 'open, and leaves late')
        expect(askToQuit()).toBe(false)
        await later()
        expect([seen(), state.windows.length, state.pages.length]).toEqual([[[], 0, 0], 1, count])
        end()
        await write
        await vi.waitFor(() => expect(state.exits).toEqual([1]))
        await later()
        expect([seen(), state.lines]).toEqual([[[1], 1, 0], [LINE]])
        expect([state.windows.length, state.pages.length]).toEqual([1, count])
      }
    )

    it('with a decided quit. It stays a quit without an error', async () => {
      const { seen, end, write } = await failWith('decided')
      expect([seen(), state.lines]).toEqual([[[], 0, 0], []])
      end()
      await write
      await vi.waitFor(() => expect(seen()).toEqual([[], 1, 1]))
      await later()
      expect([seen(), state.lines]).toEqual([[[], 1, 1], []])
    })
  })

  // A window of the system shows the report, so the user can quit or start once more meanwhile.
  it.each([
    ['the menu', 0, 'No menu'],
    ['the page', 1, 'ERR_FAILED']
  ])(
    'M1 keeps the end with 1 when %s fails and a quit comes meanwhile',
    async (what, windows, text) => {
      if (what === 'the page') state.load = FAILURE
      else
        state.onMenu = () => {
          throw new Error('No menu')
        }
      const quit = vi.fn()
      state.quit = quit
      const seen: unknown[] = []
      let close = { mock: { calls: [] as unknown[] } }
      state.onReport = () => {
        close = vi.spyOn(state.repository!, 'close')
        const left = askToQuit()
        emit('activate')
        emit('second-instance')
        seen.push([left, state.windows.length, state.exits.length, close.mock.calls.length])
      }
      await start()
      await vi.waitFor(() => expect(state.exits).toEqual([1]))
      await later()
      // The quit was prevented while the report was there, and nothing had ended by then.
      expect(seen).toEqual([[false, windows, 0, 0]])
      expect(state.lines).toEqual([`TheRSS 没有完成打开：启动界面：${text}\n`])
      expect([state.exits, close.mock.calls.length, quit.mock.calls.length]).toEqual([[1], 1, 0])
      expect(state.windows).toHaveLength(windows)
      expect(state.listeners.get('before-quit')).toHaveLength(1)
    }
  )

  it('R4b answers the requests that come while the window loads, once', async () => {
    let finish = () => {}
    state.load = () => new Promise<void>((done) => (finish = done))
    await start()
    const window = state.windows[0]!
    window.paint()
    window.minimized = true
    emit('activate')
    emit('second-instance')
    await later()
    expect(window.calls).toEqual(['show'])
    finish()
    await later()
    expect(window).toMatchObject({ visible: true, minimized: false })
    expect(window.calls).toEqual(['show', 'restore', 'show', 'focus'])
    expect([state.windows.length, state.exits, state.lines]).toEqual([1, [], []])
  })
})
