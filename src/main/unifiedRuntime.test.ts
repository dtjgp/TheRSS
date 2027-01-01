import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { UNIFIED_CHANNELS } from '../shared/ipc'

const f = vi.hoisted(() => ({
  handles: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => void>(),
  owners: new Map<unknown, unknown>(),
  theme: { themeSource: 'system' },
  quit: vi.fn(),
  region: 'en-US',
  defaults: {} as Record<string, boolean>
}))
vi.mock('electron', () => ({
  app: { getSystemLocale: () => f.region, quit: f.quit },
  BrowserWindow: { fromWebContents: (sender: unknown) => f.owners.get(sender) ?? null },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      f.handles.set(channel, handler),
    on: (channel: string, listener: (...args: unknown[]) => void) =>
      f.listeners.set(channel, listener)
  },
  nativeTheme: f.theme,
  systemPreferences: { getUserDefault: (name: string) => f.defaults[name] ?? false }
}))
/** Its own stand-in, so that these tests say nothing about what the model service answers. */
const model = vi.hoisted(() => ({
  windows: [] as { stillWanted: () => boolean }[],
  calls: [] as string[]
}))
vi.mock('./providerHandler', () => ({
  createProviderHandlers: (options: { stillWanted: () => boolean }) => {
    model.windows.push(options)
    const answer = (name: string) => async () => {
      model.calls.push(name)
      return { status: 'unknown' }
    }
    return {
      saveProvider: answer('save'),
      testProvider: answer('test'),
      clearProviderKey: answer('clear')
    }
  }
}))
/** While it is set, a finished file of preferences waits for its place. */
const disk = vi.hoisted(() => ({ waits: null as Promise<void> | null, started: () => {} }))
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>()
  return {
    ...fs,
    rename: async (...args: Parameters<typeof fs.rename>) => {
      disk.started()
      await disk.waits
      return fs.rename(...args)
    }
  }
})
import { UI_PREFERENCES_FILE } from './uiPreferences'
import { UnifiedRuntime, systemLocale } from './unifiedRuntime'

let folder: string
const file = () => join(folder, UI_PREFERENCES_FILE)
const stored = () => JSON.parse(readFileSync(file(), 'utf8')) as unknown
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'therss-unified-runtime-'))
  f.theme.themeSource = 'system'
  f.quit.mockClear()
  Object.assign(model, { windows: [], calls: [] })
  Object.assign(f, { region: 'en-US', defaults: {} })
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const NOTHING = { notes: false, settings: false, saving: false }

/** `unsaved` is what its page answers before the window closes. */
function createWindow(unsaved: typeof NOTHING | null = NOTHING) {
  const listeners = new Map<string, (event: { preventDefault(): void }) => void>()
  let isDestroyed = false
  const webContents = {
    mainFrame: {},
    send: vi.fn((channel: string, message: { kind: string; requestId: string }) => {
      if (channel !== UNIFIED_CHANNELS.leave || message.kind !== 'ask' || !unsaved) return
      f.listeners.get(UNIFIED_CHANNELS.answerLeave)!(event, {
        requestId: message.requestId,
        ...unsaved
      })
    }),
    setZoomFactor: vi.fn(),
    on: (name: string, listener: () => void) => listeners.set(`page:${name}`, listener)
  }
  const add = (name: string, listener: () => void) => listeners.set(name, listener)
  /** True when the window closed. */
  const close = (): boolean => {
    let isPrevented = false
    listeners.get('close')!({ preventDefault: () => (isPrevented = true) })
    if (isPrevented) return false
    isDestroyed = true
    listeners.get('closed')!({ preventDefault: () => undefined })
    return true
  }
  const window = { webContents, on: add, once: add, isDestroyed: () => isDestroyed, close }
  f.owners.set(webContents, window)
  const load = () => listeners.get('page:did-navigate')!({ preventDefault: () => undefined })
  const event = { sender: webContents, senderFrame: webContents.mainFrame }
  return { window: window as unknown as BrowserWindow, webContents, close, load, event }
}

function start(confirmLeave = vi.fn(async () => true)) {
  const done: string[] = []
  const runtime = new UnifiedRuntime({
    userData: folder,
    checkFolder: () => undefined,
    environment: { mode: 'normal', canWriteWiki: true, canRefreshSources: false },
    getStatistics: async () => ({ status: 'failed' }),
    provider: { provider: {} as never, test: vi.fn() },
    wiki: { state: async () => ({ status: 'unselected' }) } as never,
    confirmedWrites: { run: (write) => write(), settled: async () => void done.push('writes') },
    confirmLeave,
    stopReading: () => done.push('stop'),
    finish: async () => done.push('finish'),
    closeDatabase: () => done.push('close database')
  })
  const call = (method: keyof typeof UNIFIED_CHANNELS, event: unknown, ...args: unknown[]) =>
    f.handles.get(UNIFIED_CHANNELS[method])!(event, ...args) as Promise<Record<string, unknown>>
  return { runtime, done, call, confirmLeave }
}

describe('the look of the windows (A1)', () => {
  it('has the saved theme before a window exists, and the saved zoom after every load', () => {
    writeFileSync(
      file(),
      JSON.stringify({ version: 1, theme: 'dark', zoom: 1.5, defaultRunner: 'auto' })
    )
    const { runtime } = start()
    expect(f.theme.themeSource).toBe('dark')
    expect(runtime.zoom).toBe(1.5)
    const { window, webContents, load } = createWindow()
    runtime.attach(window)
    load()
    load()
    expect(webContents.setZoomFactor.mock.calls).toEqual([[1.5], [1.5]])
  })

  it('changes the zoom of every window at once and then saves it', async () => {
    const { runtime, call } = start()
    const [a, b] = [createWindow(), createWindow()]
    for (const { window } of [a, b]) runtime.attach(window)
    expect(runtime.changeZoom('in')).toBe(1.1)
    expect(runtime.changeZoom('in')).toBe(1.2)
    expect(a.webContents.setZoomFactor.mock.calls).toEqual([[1.1], [1.2]])
    expect(b.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.2)
    // The theme is saved in between and keeps the zoom.
    await call('savePreference', a.event, { theme: 'light' })
    expect(stored()).toEqual({
      ...{ version: 1, theme: 'light', zoom: 1.2, defaultRunner: 'auto', language: 'zh' }
    })
  })

  it('takes a theme over only when it was saved', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    expect(await call('savePreference', event, { theme: 'dark' })).toMatchObject({
      ...{ status: 'saved', preferences: { theme: 'dark' } }
    })
    expect(f.theme.themeSource).toBe('dark')
    rmSync(folder, { recursive: true })
    expect(await call('savePreference', event, { theme: 'light' })).toEqual({ status: 'not-saved' })
    expect(f.theme.themeSource).toBe('dark')
    expect(await call('getEnvironment', event)).toMatchObject({ preferences: { theme: 'dark' } })
  })
})

describe('the language (LA1, LA3)', () => {
  const save = (language: string) =>
    writeFileSync(
      file(),
      JSON.stringify({ version: 1, theme: 'dark', zoom: 1, defaultRunner: 'auto', language })
    )

  it('is Chinese for a new folder, whatever the system speaks, and the saved one later', () => {
    f.region = 'en-US'
    expect(start().runtime.language).toBe('zh')
    save('en')
    expect(start().runtime.language).toBe('en')
  })

  it('is the saved one for every new task of a window, also after a failed save (LA12)', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    const { language, stillWanted } = runtime.windowOptions
    expect([language(), stillWanted(window)()]).toEqual(['zh', true])
    let release = () => {}
    disk.waits = new Promise((resolve) => (release = resolve))
    const started = new Promise<void>((resolve) => (disk.started = resolve))
    try {
      const saving = call('savePreference', event, { language: 'en' })
      await started
      expect(language()).toBe('zh')
      release()
      await saving
      expect(language()).toBe('en')
    } finally {
      release()
      Object.assign(disk, { waits: null, started: () => {} })
    }
    rmSync(folder, { recursive: true })
    expect(await call('savePreference', event, { language: 'zh' })).toEqual({ status: 'not-saved' })
    expect(language()).toBe('en')
  })

  it('names itself in the address of the page, beside what a trial adds', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    expect(runtime.pageQuery()).toEqual({ lang: 'zh' })
    await call('savePreference', event, { language: 'en' })
    expect(runtime.pageQuery({ trial: '1' })).toEqual({ trial: '1', lang: 'en' })
  })

  it('changes the file, then the words of the system and the menu, and then answers', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    const order: unknown[] = []
    save('zh')
    runtime.showMenu((language) =>
      order.push([language, runtime.language, (stored() as { language: string }).language])
    )
    order.push(await call('savePreference', event, { language: 'en' }))
    expect(order).toEqual([
      ['zh', 'zh', 'zh'],
      ['en', 'en', 'en'],
      expect.objectContaining({ status: 'saved' })
    ])
    // Another preference does not build the menu again.
    await call('savePreference', event, { theme: 'dark' })
    expect(order).toHaveLength(3)
  })

  it('reaches a window that opened while it was still being saved (R1-01)', async () => {
    const { runtime, call, confirmLeave } = start()
    const old = createWindow({ ...NOTHING, saving: true })
    runtime.attach(old.window)
    const menu: string[] = []
    runtime.showMenu((language) => menu.push(language))
    let release = () => {}
    disk.waits = new Promise((resolve) => (release = resolve))
    const started = new Promise<void>((resolve) => (disk.started = resolve))
    try {
      const saving = call('savePreference', old.event, { language: 'en' })
      await started
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setImmediate'] })
      old.close()
      await vi.advanceTimersByTimeAsync(2_100)
      vi.useRealTimers()
      expect(confirmLeave).toHaveBeenCalledOnce()
      expect(old.window.isDestroyed()).toBe(true)

      const reopened = createWindow()
      runtime.attach(reopened.window)
      const reading = call('getEnvironment', reopened.event)
      await new Promise((resolve) => setImmediate(resolve))
      release()
      expect(await saving).toMatchObject({ status: 'saved' })
      expect(await reading).toMatchObject({ preferences: { language: 'en' } })
      expect([stored(), runtime.language, menu]).toEqual([
        expect.objectContaining({ language: 'en' }),
        ...['en', ['zh', 'en']]
      ])
    } finally {
      vi.useRealTimers()
      Object.assign(disk, { waits: null, started: () => {} })
    }
  })

  it('stays as it is in all places when nothing was saved', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    const build = vi.fn()
    runtime.showMenu(build)
    build.mockClear()
    rmSync(folder, { recursive: true })
    expect(await call('savePreference', event, { language: 'en' })).toEqual({ status: 'not-saved' })
    expect([runtime.language, build.mock.calls.length]).toEqual(['zh', 0])
    expect(await call('getEnvironment', event)).toMatchObject({ preferences: { language: 'zh' } })
  })

  it('is saved although the menu could not be built, which the next window repairs', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    const shown: string[] = []
    let isBroken = false
    runtime.showMenu((language) => {
      if (isBroken) throw new Error('menu')
      shown.push(language)
    })
    isBroken = true
    expect(await call('savePreference', event, { language: 'en' })).toMatchObject({
      ...{ status: 'saved', preferences: { language: 'en' } }
    })
    expect([runtime.language, shown]).toEqual(['en', ['zh']])
    // Still broken, and a window opens all the same.
    runtime.attach(createWindow().window)
    expect(shown).toEqual(['zh'])
    isBroken = false
    runtime.attach(createWindow().window)
    runtime.attach(createWindow().window)
    expect(shown).toEqual(['zh', 'en'])
  })

  it('goes back in the menu too, after a menu that could not be built', async () => {
    const { runtime, call } = start()
    const { window, event } = createWindow()
    runtime.attach(window)
    const shown: string[] = []
    let isBroken = false
    runtime.showMenu((language) => {
      if (isBroken) throw new Error('menu')
      shown.push(language)
    })
    isBroken = true
    await call('savePreference', event, { language: 'en' })
    isBroken = false
    await call('savePreference', event, { defaultRunner: 'codex' })
    expect(shown).toEqual(['zh', 'en'])
  })
})

describe('the sender of a request', () => {
  it('is the main frame of a window of this interface', async () => {
    const { runtime, call } = start()
    const known = createWindow()
    const other = createWindow()
    runtime.attach(known.window)
    expect(await call('getWiki', known.event)).toEqual({ status: 'unselected' })
    expect(await call('getWiki', { ...known.event, senderFrame: {} })).toEqual({ status: 'failed' })
    expect(await call('getWiki', other.event)).toEqual({ status: 'failed' })
  })

  it('has one model service for each window, until the window is left', async () => {
    const { runtime, call } = start()
    const [first, second] = [createWindow(), createWindow()]
    for (const { window, event } of [first, second]) {
      runtime.attach(window)
      await call('testProvider', event)
      await call('clearProviderKey', event)
    }
    expect(model.calls).toEqual(['test', 'clear', 'test', 'clear'])
    expect(model.windows.map(({ stillWanted }) => stillWanted())).toEqual([true, true])
    first.close()
    expect(model.windows.map(({ stillWanted }) => stillWanted())).toEqual([false, true])
  })
})

describe('closing and quitting', () => {
  it('closes a window without a question when its page has nothing unsaved', async () => {
    const { runtime, confirmLeave } = start()
    const { window, close } = createWindow()
    runtime.attach(window)
    const wanted = runtime.stillWanted(window)
    expect(close()).toBe(false)
    expect(wanted()).toBe(false)
    await vi.waitFor(() => expect(window.isDestroyed()).toBe(true))
    expect(runtime.isQuitting).toBe(false)
    // A window that was left never comes back.
    expect(runtime.isFrozen(window)).toBe(true)
    expect(confirmLeave).not.toHaveBeenCalled()
  })

  it.each(['close', 'quit'] as const)('asks before a %s that loses something', async (kind) => {
    const confirm = vi.fn(async () => false)
    const { runtime, done } = start(confirm)
    const { window, webContents, close } = createWindow({ ...NOTHING, notes: true })
    runtime.attach(window)
    const wanted = runtime.stillWanted(window)
    expect(kind === 'close' ? close() : runtime.quit()).toBe(false)
    expect(runtime.isFrozen(window)).toBe(true)
    await vi.waitFor(() =>
      expect(webContents.send).toHaveBeenLastCalledWith(
        UNIFIED_CHANNELS.leave,
        expect.objectContaining({ kind: 'resume' })
      )
    )
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      window,
      kind,
      expect.objectContaining({ notes: true, settings: false, saving: false })
    )
    expect([runtime.isFrozen(window), runtime.isQuitting, wanted()]).toEqual([false, false, true])
    expect(window.isDestroyed()).toBe(false)
    expect(done).toEqual([])
  })

  it.each(['no window yet', 'a closed window'])('quits at once with %s', async (which) => {
    const { runtime, done, confirmLeave } = start()
    if (which === 'a closed window') {
      const { window, close } = createWindow()
      runtime.attach(window)
      close()
      await vi.waitFor(() => expect(window.isDestroyed()).toBe(true))
    }
    // Two seconds are the time of an answer that never comes.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      expect(runtime.quit()).toBe(false)
      expect(runtime.isQuitting).toBe(true)
      expect(vi.getTimerCount()).toBeLessThanOrEqual(1)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => expect(f.quit).toHaveBeenCalledOnce())
    expect(done).toEqual(['stop', 'finish', 'writes', 'close database'])
    expect(confirmLeave).not.toHaveBeenCalled()
  })

  it('quits once, after the last preference was written, and lets a window close meanwhile', async () => {
    const { runtime, done } = start()
    const { window, close } = createWindow()
    runtime.attach(window)
    runtime.changeZoom('out')
    expect(() => runtime.beforeWindow()).not.toThrow()
    expect(runtime.quit()).toBe(false)
    expect(runtime.quit()).toBe(false)
    expect(runtime.isQuitting).toBe(true)
    expect(close()).toBe(true)
    // Also for a window that waited for its place when the quit began (R6).
    expect(() => runtime.beforeWindow()).toThrow('quitting')
    await vi.waitFor(() => expect(f.quit).toHaveBeenCalledOnce())
    expect(done).toEqual(['stop', 'finish', 'writes', 'close database'])
    expect(stored()).toMatchObject({ zoom: 0.9 })
    expect(runtime.quit()).toBe(true)
  })
})

describe('the clock of the system', () => {
  const hours = (locale: string) =>
    new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12

  it('follows the region when the system has no other choice', () => {
    expect(hours(systemLocale())).toBe(true)
    f.region = 'it-IT'
    expect(hours(systemLocale())).toBe(false)
  })

  // macOS only: the setting for the clock exists only there.
  it.runIf(process.platform === 'darwin')('follows the choice of the user on macOS', () => {
    f.defaults = { AppleICUForce24HourTime: true }
    expect(hours(systemLocale())).toBe(false)
    f.region = 'it-IT'
    f.defaults = { AppleICUForce12HourTime: true }
    expect(hours(systemLocale())).toBe(true)
  })

  it('has a value also for a region that no one knows', () => {
    f.region = ''
    expect(systemLocale()).toBe('zh-CN')
  })
})
