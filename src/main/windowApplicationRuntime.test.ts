import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { createConfirmedWrites } from './confirmedWrites'
import type { ApplicationServices } from './windowApplication'
import { IPC_CHANNELS, LIBRARY_CHANNELS } from '../shared/ipc'

const f = vi.hoisted(() => ({
  handles: new Map<string, (...args: unknown[]) => unknown>(),
  events: new Map<string, (...args: unknown[]) => unknown>(),
  owners: new Map<unknown, unknown>(),
  choice: vi.fn(async () => ({ response: 0 })),
  openDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })),
  open: vi.fn()
}))
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => f.owners.get(sender) ?? null },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      f.handles.set(channel, handler),
    on: (channel: string, handler: (...args: unknown[]) => unknown) =>
      f.events.set(channel, handler)
  },
  dialog: { showMessageBox: f.choice, showOpenDialog: f.openDialog },
  shell: { openExternal: f.open },
  ShareMenu: class {}
}))
import {
  WindowApplicationRuntime,
  electronSystemActions,
  isSafeExternalUrl
} from './windowApplicationRuntime'
import { leaveQuestion, systemTexts } from './systemTexts'

const OPTIONS = {
  texts: () => systemTexts('zh'),
  stillWanted: () => () => true,
  language: () => 'zh' as const
}
type Options = ConstructorParameters<typeof WindowApplicationRuntime>[2]

function fixture() {
  const closed: (() => void)[] = []
  const webContents = { id: 7, mainFrame: {}, send: vi.fn() }
  const window = {
    webContents,
    isDestroyed: vi.fn(() => false),
    once: vi.fn((_event: string, listener: () => void) => closed.push(listener))
  } as unknown as BrowserWindow
  f.owners.set(webContents, window)
  const promotion = {
    confirm: vi.fn(async () => ({ status: 'completed' })),
    cancel: vi.fn(async () => ({ status: 'skipped' })),
    disposeOwner: vi.fn(async () => undefined)
  }
  const readerConfig = {
    settings: {
      root: '/tmp/synthetic-reader',
      daily: true,
      weekly: true,
      linkNotes: true,
      obsidian: true,
      format: 'auto' as const,
      dailyDir: null,
      weeklyDir: null,
      notesDir: null,
      enabled: true
    },
    effectiveRoot: '/tmp/synthetic-reader',
    origin: 'reader-custom' as const,
    envOverridePath: null,
    status: 'ready' as const,
    detail: 'Ready.',
    sourceScope: 'src_abcdef0123456789abcdef0123456789'
  }
  const reader = {
    getConfig: vi.fn(async () => readerConfig),
    saveSettings: vi.fn(async () => readerConfig),
    confirmRoot: vi.fn(async () => readerConfig),
    readReport: vi.fn(async () => ({
      sourceScope: readerConfig.sourceScope,
      readerEnabled: true,
      moduleEnabled: true,
      obsidianEnabled: true,
      result: null,
      detail: 'No edition.'
    })),
    openInObsidian: vi.fn(async () => ({ opened: true as const }))
  }
  const services = {
    repository: { getSourceHealth: () => ({ arxiv: { status: 'healthy' } }) },
    library: { withOldWrite: async (write: () => unknown) => write() },
    unified: { canWriteWiki: true, confirmedWrites: createConfirmedWrites() },
    promotion,
    reader,
    wiki: {
      statusBatch: vi.fn(async () => ({ checkedAt: '2026-10-28T12:00:00Z', statuses: {} })),
      open: vi.fn()
    }
  } as unknown as ApplicationServices
  const runtime = new WindowApplicationRuntime(services, false, OPTIONS)
  const session = runtime.bind(window)
  runtime.registerIpc()
  const event = { sender: webContents, senderFrame: webContents.mainFrame }
  return {
    runtime,
    session,
    window,
    webContents,
    promotion,
    reader,
    readerConfig,
    services,
    event,
    closed
  }
}

describe('the window runtime', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    f.handles.clear()
    f.events.clear()
    f.owners.clear()
    f.choice.mockResolvedValue({ response: 0 })
  })
  it('rejects frames without a registered main-frame owner', async () => {
    const x = fixture()
    const read = f.handles.get(IPC_CHANNELS.getSourceHealth)!
    expect(await read(x.event)).toEqual({ arxiv: { status: 'healthy' } })
    await expect(read(x.event, 'more')).rejects.toThrow()
    expect(() => read({ ...x.event, senderFrame: {} })).toThrow('Untrusted')
    expect(() => read({ sender: {}, senderFrame: {} })).toThrow('Untrusted')
    expect(() =>
      f.handles.get(IPC_CHANNELS.previewLlmWikiPromotion)!(x.event, {
        itemId: 'paper',
        extra: true
      })
    ).toThrow()
    expect(() =>
      f.handles.get(IPC_CHANNELS.confirmLlmWikiPromotion)!(x.event, { previewId: 'bad' })
    ).toThrow()
    await x.runtime.shutdown()
  })

  it('asks before a promotion, and the safe answer is the default', async () => {
    const x = fixture()
    const preview = 'a0000000-0000-4000-8000-000000000001'
    await x.session.api.confirmLlmWikiPromotion(preview)
    // A question, not an error: macOS shows the caution icon for 'warning' and 'error'.
    expect(f.choice).toHaveBeenCalledWith(
      x.window,
      expect.objectContaining({ type: 'question', defaultId: 0, cancelId: 0 })
    )
    expect(x.promotion.cancel).toHaveBeenCalledWith(preview, '7', expect.any(Function))
    expect(x.promotion.confirm).not.toHaveBeenCalled()
    f.choice.mockResolvedValue({ response: 1 })
    await x.session.api.confirmLlmWikiPromotion(preview)
    expect(x.promotion.confirm).toHaveBeenCalledWith(preview, '7')
    await x.runtime.shutdown()
  })

  it('forwards commands and releases a closed owner before runtime shutdown completes', async () => {
    const x = fixture()
    expect(x.runtime.bind(x.window)).toBe(x.session)
    x.session.command('show-saved')
    expect(x.webContents.send.mock.calls).toEqual([[IPC_CHANNELS.appCommand, 'show-saved']])
    x.closed.forEach((listener) => listener())
    await x.runtime.shutdown()
    expect(x.promotion.disposeOwner).toHaveBeenCalledWith('7')
    expect(x.runtime.get(x.window)).toBeUndefined()
    expect(() => f.handles.get(IPC_CHANNELS.getSourceHealth)!(x.event)).toThrow('closed')
    expect(() => x.runtime.bind(x.window)).toThrow('shutting down')
    expect(isSafeExternalUrl('broken')).toBe(false)
    expect(isSafeExternalUrl('https://arxiv.org')).toBe(true)
  })

  it('ends the tasks of a window that was left or closed', async () => {
    const analyzeItem = vi.fn(async (..._args: unknown[]) => undefined)
    const base = fixture()
    const services = {
      ...base.services,
      analysis: { analyzeItem }
    } as unknown as ApplicationServices
    const wanted = { value: true }
    const options: Options = { ...OPTIONS, stillWanted: () => () => wanted.value }
    const runtime = new WindowApplicationRuntime(services, true, options)
    await runtime.bind(base.window).api.analyzeItem('item', 'codex')
    const { stillWanted } = analyzeItem.mock.calls[0]![1] as { stillWanted: () => boolean }
    expect(stillWanted()).toBe(true)
    vi.mocked(base.window.isDestroyed).mockReturnValue(true)
    expect(stillWanted()).toBe(false)
    vi.mocked(base.window.isDestroyed).mockReturnValue(false)
    wanted.value = false
    expect(stillWanted()).toBe(false)
  })

  it('gives each analysis the language of its start (LA12)', async () => {
    const analyzeItem = vi.fn(async (..._args: unknown[]) => undefined)
    const base = fixture()
    const services = {
      ...base.services,
      analysis: { analyzeItem }
    } as unknown as ApplicationServices
    const languages = () =>
      analyzeItem.mock.calls.map((call) => (call[1] as { language?: string }).language)
    let language: 'zh' | 'en' = 'zh'
    const options: Options = { ...OPTIONS, language: () => language }
    const { api } = new WindowApplicationRuntime(services, true, options).bind(base.window)
    await api.analyzeItem('item', 'codex')
    language = 'en'
    await api.analyzeItem('item', 'model-provider')
    expect(languages()).toEqual(['zh', 'en'])
  })

  it('reads the words each time that a system window opens (LA1)', async () => {
    const x = fixture()
    let language: 'zh' | 'en' = 'zh'
    const texts = vi.fn(() => systemTexts(language))
    const options: Options = { ...OPTIONS, texts }
    const { api } = new WindowApplicationRuntime(x.services, false, options).bind(x.window)
    await api.chooseReaderFolder!()
    language = 'en'
    await api.chooseReaderFolder!()
    await api.confirmLlmWikiPromotion('a0000000-0000-4000-8000-000000000001')
    expect(f.openDialog.mock.calls.map((call: unknown[]) => call[1])).toMatchObject([
      { title: '选择报告文件夹', message: '选择报告文件夹' },
      { title: 'Choose the report folder', message: 'Choose the report folder' }
    ])
    expect(f.choice.mock.calls.map((call: unknown[]) => call[1])).toMatchObject([
      { title: 'Add to knowledge base' }
    ])
  })

  it('has the Chinese words in the system windows (Z1)', async () => {
    const { session, services } = fixture()
    const texts = systemTexts('zh')
    Object.assign(services, { inboxCapture: services.promotion })
    const preview = 'a0000000-0000-4000-8000-000000000001'
    await session.api.confirmLlmWikiPromotion(preview)
    await session.api.confirmLlmWikiInboxCapture!(preview)
    expect(f.choice.mock.calls.map((call: unknown[]) => call[1])).toMatchObject([
      { ...texts.confirmPromotion, defaultId: 0, cancelId: 0 },
      { ...texts.confirmInboxCapture, defaultId: 0, cancelId: 0 }
    ])
    await session.api.chooseLlmWikiVaultFolder!()
    await session.api.chooseReaderFolder!()
    expect(f.openDialog.mock.calls.map((call: unknown[]) => call[1])).toMatchObject([
      { title: '选择知识库文件夹', message: '选择知识库文件夹' },
      { title: '选择报告文件夹', message: '选择报告文件夹' }
    ])
  })

  it.each([
    ['close', true],
    ['quit', false]
  ] as const)('asks before content is lost: %s, minimized %s (Q1)', async (kind, isMinimized) => {
    const calls: string[] = []
    const window = {
      isDestroyed: () => false,
      isMinimized: () => isMinimized,
      restore: () => calls.push('restore'),
      show: () => calls.push('show'),
      focus: () => calls.push('focus')
    } as unknown as BrowserWindow
    const answer = { requestId: 'request', notes: true, settings: false, saving: true }
    expect(await electronSystemActions.confirmLeave(window, kind, answer, 'zh')).toBe(false)
    expect(f.choice).toHaveBeenCalledExactlyOnceWith(
      window,
      expect.objectContaining({ ...leaveQuestion(kind, answer, 'zh'), defaultId: 0, cancelId: 0 })
    )
    // The question is a sheet of the window, so the window must be seen.
    expect(calls).toEqual([...(isMinimized ? ['restore'] : []), 'show', 'focus'])
    f.choice.mockResolvedValue({ response: 1 })
    expect(await electronSystemActions.confirmLeave(window, kind, answer, 'zh')).toBe(true)
    await electronSystemActions.confirmLeave(window, kind, answer, 'en')
    expect(f.choice).toHaveBeenLastCalledWith(
      window,
      expect.objectContaining(leaveQuestion(kind, answer, 'en'))
    )
  })

  it('registers llm-wiki batch status and read-only folder picker IPC handlers', async () => {
    const x = fixture()
    expect(
      await f.handles.get(IPC_CHANNELS.getLlmWikiStatuses)!(x.event, { arxivIds: ['2610.00001'] })
    ).toEqual({ checkedAt: '2026-10-28T12:00:00Z', statuses: {} })
    f.openDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await f.handles.get(IPC_CHANNELS.chooseLlmWikiVaultFolder)!(x.event)).toEqual({
      canceled: true,
      path: null
    })
    f.openDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/Users/demo/vault'] })
    expect(await f.handles.get(IPC_CHANNELS.chooseLlmWikiVaultFolder)!(x.event)).toEqual({
      canceled: false,
      path: '/Users/demo/vault'
    })
    expect(f.openDialog).toHaveBeenLastCalledWith(
      x.window,
      expect.objectContaining({ properties: ['openDirectory'] })
    )
    expect(() =>
      f.handles.get(IPC_CHANNELS.chooseLlmWikiVaultFolder)!({ ...x.event, senderFrame: {} })
    ).toThrow('Untrusted')
    await x.runtime.shutdown()
  })

  it('registers all six reader IPC channels, rejects non-main frames, validates obsidian open, and suppresses picker in fixture mode', async () => {
    const x = fixture()
    const channels = [
      IPC_CHANNELS.getReaderConfig,
      IPC_CHANNELS.saveReaderSettings,
      IPC_CHANNELS.confirmReaderRoot,
      IPC_CHANNELS.chooseReaderFolder,
      IPC_CHANNELS.readReaderReport,
      IPC_CHANNELS.openReaderInObsidian
    ] as const
    for (const channel of channels) {
      expect(f.handles.has(channel)).toBe(true)
      expect(() => f.handles.get(channel)!({ ...x.event, senderFrame: {} })).toThrow('Untrusted')
    }
    expect(await f.handles.get(IPC_CHANNELS.getReaderConfig)!(x.event)).toEqual(x.readerConfig)
    const confirm = f.handles.get(IPC_CHANNELS.confirmReaderRoot)!
    await expect(confirm(x.event, { allow: true })).rejects.toThrow()
    expect(await confirm(x.event, 'b'.repeat(64))).toEqual(x.readerConfig)
    expect(
      await f.handles.get(IPC_CHANNELS.saveReaderSettings)!(x.event, x.readerConfig.settings)
    ).toEqual(x.readerConfig)
    expect(
      await f.handles.get(IPC_CHANNELS.readReaderReport)!(x.event, {
        kind: 'daily',
        date: '2026-12-20'
      })
    ).toMatchObject({ readerEnabled: true })
    const validToken = 'a'.repeat(64)
    expect(
      await f.handles.get(IPC_CHANNELS.openReaderInObsidian)!(x.event, {
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: x.readerConfig.sourceScope,
        expectedTarget: validToken,
        format: 'json'
      })
    ).toEqual({ opened: true })
    // Invalid scope, missing/invalid expectedTarget, or 'auto' format rejected without invoking openInObsidian.
    x.reader.openInObsidian.mockClear()
    await expect(
      f.handles.get(IPC_CHANNELS.openReaderInObsidian)!(x.event, {
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: '../bad',
        expectedTarget: validToken,
        format: 'json'
      })
    ).rejects.toThrow()
    await expect(
      f.handles.get(IPC_CHANNELS.openReaderInObsidian)!(x.event, {
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: x.readerConfig.sourceScope,
        expectedTarget: validToken,
        format: 'auto'
      })
    ).rejects.toThrow()
    await expect(
      f.handles.get(IPC_CHANNELS.openReaderInObsidian)!(x.event, {
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: x.readerConfig.sourceScope,
        format: 'json'
      })
    ).rejects.toThrow()
    expect(x.reader.openInObsidian).not.toHaveBeenCalled()

    f.openDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/synthetic-folder'] })
    expect(await f.handles.get(IPC_CHANNELS.chooseReaderFolder)!(x.event)).toEqual({
      canceled: false,
      path: '/tmp/synthetic-folder'
    })
    await x.runtime.shutdown()

    // Fixture mode must cancel folder selection without invoking native OS open dialog.
    f.openDialog.mockClear()
    const fixtureRuntime = new WindowApplicationRuntime(x.services, true, OPTIONS)
    const fixtureSession = fixtureRuntime.bind(x.window)
    expect(await fixtureSession.api.chooseReaderFolder!()).toEqual({ canceled: true, path: null })
    expect(f.openDialog).not.toHaveBeenCalled()
    await fixtureRuntime.shutdown()
  })

  it('answers library requests of the main frame only', async () => {
    const x = fixture()
    const calls: unknown[][] = []
    const library = {
      call: async (method: string, args: unknown[]) => {
        calls.push([method, ...args])
        return method
      }
    }
    const services = { ...x.services, library } as unknown as ApplicationServices
    const runtime = new WindowApplicationRuntime(services, false, OPTIONS)
    runtime.bind(x.window)
    runtime.registerIpc()
    for (const [method, channel] of Object.entries(LIBRARY_CHANNELS)) {
      expect(await f.handles.get(channel)!(x.event, 'first', 'second')).toBe(method)
      expect(() => f.handles.get(channel)!({ ...x.event, senderFrame: {} })).toThrow('Untrusted')
    }
    expect(calls).toEqual(
      Object.keys(LIBRARY_CHANNELS).map((method) => [method, 'first', 'second'])
    )
    await runtime.shutdown()
    await x.runtime.shutdown()
  })
})
