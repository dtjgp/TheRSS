import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import { createConfirmedWrites } from './confirmedWrites'
import { systemTexts } from './systemTexts'
import type { ApplicationServices } from './windowApplication'

const f = vi.hoisted(() => ({
  handles: new Map<string, (...args: unknown[]) => unknown>(),
  owners: new Map<unknown, unknown>(),
  popup: vi.fn(),
  shared: [] as unknown[],
  confirm: vi.fn(async () => ({ response: 1 }))
}))
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => f.owners.get(sender) ?? null },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      f.handles.set(channel, handler),
    on: () => undefined
  },
  ShareMenu: class {
    popup = f.popup
    constructor(item: unknown) {
      f.shared.push(item)
    }
  },
  dialog: { showMessageBox: f.confirm },
  shell: {},
  clipboard: {},
  Menu: {}
}))
import { WindowApplicationRuntime } from './windowApplicationRuntime'

const summary = {
  id: 's1',
  intent: 'Question',
  createdAt: '2026-12-20T10:00:00.000Z',
  resultCount: 1,
  firstItemId: 'arxiv:2612.24109v2'
}
const found = {
  status: 'found' as const,
  itemId: 'arxiv:2612.24109v2',
  externalId: '2612.24109v2',
  title: 'Paper',
  sessionId: null
}
const link = { title: 'Paper', url: 'https://arxiv.org/abs/2612.24109v2' }

function setup() {
  const closed: (() => void)[] = []
  const webContents = { id: 7, mainFrame: {}, send: vi.fn() }
  const destroyed = vi.fn(() => false)
  const window = {
    webContents,
    isDestroyed: destroyed,
    once: (_event: string, listener: () => void) => closed.push(listener)
  } as unknown as BrowserWindow
  f.owners.set(webContents, window)
  const repository = {
    getRecentDiscover: vi.fn((): unknown => [summary]),
    findLocalPaper: vi.fn((): unknown => found)
  }
  const promotion = {
    confirm: vi.fn(async () => ({ status: 'completed' })),
    cancel: vi.fn(async () => ({ status: 'skipped' })),
    disposeOwner: vi.fn(async () => undefined)
  }
  const wiki = { clearCache: vi.fn(), open: vi.fn() }
  const library = { withOldWrite: async (write: () => unknown) => write() }
  const unified = { canWriteWiki: true, confirmedWrites: createConfirmedWrites() }
  const runtime = new WindowApplicationRuntime(
    { repository, promotion, wiki, library, unified } as unknown as ApplicationServices,
    false,
    { texts: () => systemTexts('zh'), stillWanted: () => () => true, language: () => 'zh' }
  )
  runtime.bind(window)
  runtime.registerIpc()
  const event = { sender: webContents, senderFrame: webContents.mainFrame as unknown }
  const invoke = async (channel: keyof typeof IPC_CHANNELS, ...args: unknown[]) =>
    f.handles.get(IPC_CHANNELS[channel])!(event, ...args)
  const invokeFrom = async (
    sender: unknown,
    channel: keyof typeof IPC_CHANNELS,
    ...args: unknown[]
  ) => f.handles.get(IPC_CHANNELS[channel])!(sender, ...args)
  return { repository, promotion, wiki, event, invoke, invokeFrom, destroyed, closed, window }
}

const calls = [
  ['getRecentDiscover', []],
  ['findLocalPaper', ['2612.24109']],
  ['shareLink', [link]]
] as const

describe('interfaces of the unified interface', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    f.handles.clear()
    f.owners.clear()
    f.shared.length = 0
    f.popup.mockReset()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  })

  it('return exactly the agreed fields', async () => {
    const x = setup()
    expect(await x.invoke('getRecentDiscover')).toEqual([summary])
    expect(await x.invoke('findLocalPaper', '2612.24109')).toEqual(found)
    expect(x.repository.findLocalPaper).toHaveBeenCalledExactlyOnceWith('2612.24109')
    expect(await x.invoke('findLocalPaper', '2612.24109v2')).toEqual(found)
    expect(x.repository.findLocalPaper).toHaveBeenLastCalledWith('2612.24109v2')
    x.repository.getRecentDiscover.mockReturnValue([])
    expect(await x.invoke('getRecentDiscover')).toEqual([])
    x.repository.findLocalPaper.mockReturnValue({ status: 'none' })
    expect(await x.invoke('findLocalPaper', '2612.24109')).toEqual({ status: 'none' })
    x.repository.getRecentDiscover.mockReturnValue([{ ...summary, planJson: '{}' }])
    await expect(x.invoke('getRecentDiscover')).rejects.toThrow()
    x.repository.findLocalPaper.mockReturnValue({ ...found, summary: 'text' })
    await expect(x.invoke('findLocalPaper', '2612.24109')).rejects.toThrow()
  })

  it.each(calls)('%s refuses another argument', async (method, args) => {
    const x = setup()
    await expect(x.invoke(method, ...args, 'more')).rejects.toThrow()
    await expect(x.invoke(method, ...args, undefined)).rejects.toThrow()
    if (args.length > 0) await expect(x.invoke(method)).rejects.toThrow()
    expect(x.repository.getRecentDiscover).not.toHaveBeenCalled()
    expect(x.repository.findLocalPaper).not.toHaveBeenCalled()
    expect(f.shared).toEqual([])
  })

  it.each([
    ['findLocalPaper', 'Sparse Memory Routing'],
    ['findLocalPaper', { arxivId: '2612.24109' }],
    ['findLocalPaper', '2612.24109v0'],
    ['shareLink', { ...link, url: 'https://ada:x@arxiv.org/' }],
    ['shareLink', { ...link, url: 'http://arxiv.org/' }],
    ['shareLink', { ...link, path: '/tmp/x' }]
  ] as const)('%s refuses %j', async (method, candidate) => {
    const x = setup()
    await expect(x.invoke(method, candidate)).rejects.toThrow()
    expect(x.repository.findLocalPaper).not.toHaveBeenCalled()
    expect(f.shared).toEqual([])
  })

  it.each(calls)(
    '%s refuses a child frame, an unbound window and a closed window',
    async (method, args) => {
      const x = setup()
      await expect(x.invokeFrom({ ...x.event, senderFrame: {} }, method, ...args)).rejects.toThrow(
        'Untrusted'
      )
      await expect(x.invokeFrom({ sender: {}, senderFrame: {} }, method, ...args)).rejects.toThrow(
        'Untrusted'
      )
      const other = { mainFrame: {} }
      f.owners.set(other, {})
      await expect(
        x.invokeFrom({ sender: other, senderFrame: other.mainFrame }, method, ...args)
      ).rejects.toThrow('closed')
      x.destroyed.mockReturnValue(true)
      await expect(x.invoke(method, ...args)).rejects.toThrow('closed')
      x.closed.forEach((listener) => listener())
      await expect(x.invoke(method, ...args)).rejects.toThrow('closed')
      expect(f.shared).toEqual([])
    }
  )

  it('open the system share menu in the calling window', async () => {
    const x = setup()
    expect(await x.invoke('shareLink', link)).toEqual({ shown: true })
    expect(f.shared).toEqual([{ texts: [link.title], urls: [link.url] }])
    expect(f.popup).toHaveBeenCalledExactlyOnceWith({ window: x.window })
  })

  it('do not claim a share menu on another system or in a window that has gone', async () => {
    const x = setup()
    // Open for both questions before the request, and gone when the menu would open.
    x.destroyed.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true)
    expect(await x.invoke('shareLink', link)).toEqual({ shown: false })
    x.destroyed.mockReturnValue(false)
    f.popup.mockImplementationOnce(() => {
      x.destroyed.mockReturnValue(true)
      throw new Error('Object has been destroyed')
    })
    expect(await x.invoke('shareLink', link)).toEqual({ shown: false })
    x.destroyed.mockReturnValue(false)
    f.popup.mockImplementationOnce(() => {
      throw new Error('Unexpected')
    })
    await expect(x.invoke('shareLink', link)).rejects.toThrow('Unexpected')
    f.shared.length = 0
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    expect(await x.invoke('shareLink', link)).toEqual({ shown: false })
    expect(f.shared).toEqual([])
  })

  it('drops the cached vault state after a confirmed write, also after a failure', async () => {
    const x = setup()
    const previewId = 'a0000000-0000-4000-8000-000000000001'
    x.promotion.confirm.mockImplementationOnce(async () => {
      expect(x.wiki.clearCache).not.toHaveBeenCalled()
      return { status: 'completed' }
    })
    await x.invoke('confirmLlmWikiPromotion', { previewId })
    expect(x.wiki.clearCache).toHaveBeenCalledTimes(1)
    x.promotion.confirm.mockRejectedValueOnce(new Error('failed'))
    await expect(x.invoke('confirmLlmWikiPromotion', { previewId })).rejects.toThrow('failed')
    expect(x.wiki.clearCache).toHaveBeenCalledTimes(2)
  })
})
