import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { OLD_METHODS } from '../../scripts/old-interfaces.mjs'
import type { TheRSSApi } from '../shared/api'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { IPC_CHANNELS, LIBRARY_CHANNELS, UNIFIED_CHANNELS } from '../shared/ipc'
import type { ApplicationServices } from './windowApplication'

/**
 * RM6 of docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md, section 16: everything that the page can
 * call or receive, as a list that is written here. It is compared with the real preload script and
 * with what the main process really registers, so that no old method comes back unnoticed.
 */

type Listener = (...args: unknown[]) => unknown
const f = vi.hoisted(() => ({
  handles: new Map<string, (...args: unknown[]) => unknown>(),
  messages: new Map<string, (...args: unknown[]) => unknown>(),
  owners: new Map<unknown, unknown>(),
  exposed: [] as [string, unknown][],
  invoked: [] as string[],
  posted: [] as string[],
  subscribed: [] as [string, unknown][],
  released: [] as [string, unknown][]
}))
vi.mock('electron', () => ({
  app: { getSystemLocale: () => 'en-US', quit: () => undefined },
  BrowserWindow: { fromWebContents: (sender: unknown) => f.owners.get(sender) ?? null },
  ipcMain: {
    handle: (channel: string, handler: Listener) => f.handles.set(channel, handler),
    on: (channel: string, listener: Listener) => f.messages.set(channel, listener)
  },
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => f.exposed.push([name, api])
  },
  ipcRenderer: {
    invoke: async (channel: string) => void f.invoked.push(channel),
    send: (channel: string) => void f.posted.push(channel),
    on: (channel: string, listener: unknown) => void f.subscribed.push([channel, listener]),
    removeListener: (channel: string, listener: unknown) =>
      void f.released.push([channel, listener])
  },
  nativeTheme: {},
  systemPreferences: { getUserDefault: () => false },
  // The answer of the user is yes.
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  shell: {},
  ShareMenu: class {}
}))
import { systemTexts } from './systemTexts'
import { UnifiedRuntime } from './unifiedRuntime'
import { WindowApplicationRuntime } from './windowApplicationRuntime'

/** The requests directly on `window.therss`. */
const REQUESTS = {
  getSourceHealth: 'sources:get-health',
  getSourceContent: 'sources:get-content',
  refreshSourceContent: 'sources:refresh-content',
  getLocalResearch: 'search:get-local-research',
  findLocalPaper: 'search:find-paper',
  searchDiscover: 'discover:search',
  retryDiscover: 'discover:retry',
  cancelDiscover: 'discover:cancel',
  getLatestDiscover: 'discover:get-latest',
  getRecentDiscover: 'discover:get-recent',
  getDiscoverSourcePreference: 'discover:get-source-preference',
  saveDiscoverSourcePreference: 'discover:save-source-preference',
  getSavedSourceUpdate: 'saved:get-source-update',
  applySavedSourceUpdate: 'saved:apply-source-update',
  shareLink: 'menu:share-link',
  getModelProvider: 'models:get-provider',
  getDiscoverPersonalizationSettings: 'models:get-discover-personalization',
  saveDiscoverPersonalizationPrompt: 'models:save-discover-personalization',
  getLocalAgentStatuses: 'agents:get-statuses',
  analyzeItem: 'analysis:run',
  analyzeDiscoverResult: 'analysis:run-discover-result',
  getLatestAnalysis: 'analysis:get-latest',
  getAnalysisArtifact: 'analysis:get-artifact',
  previewLlmWikiPromotion: 'llm-wiki-promotion:preview',
  confirmLlmWikiPromotion: 'llm-wiki-promotion:confirm',
  cancelLlmWikiPromotion: 'llm-wiki-promotion:cancel',
  getLatestLlmWikiPromotion: 'llm-wiki-promotion:get-latest',
  previewLlmWikiInboxCapture: 'llm-wiki-inbox:preview',
  confirmLlmWikiInboxCapture: 'llm-wiki-inbox:confirm',
  cancelLlmWikiInboxCapture: 'llm-wiki-inbox:cancel',
  getLatestLlmWikiInboxCapture: 'llm-wiki-inbox:get-latest',
  getLlmWikiStatuses: 'llm-wiki-library:status-batch',
  openLlmWikiNote: 'llm-wiki-library:open',
  chooseLlmWikiVaultFolder: 'llm-wiki-settings:choose-folder',
  getReaderConfig: 'reader:get-config',
  saveReaderSettings: 'reader:save-settings',
  confirmReaderRoot: 'reader:confirm-root',
  chooseReaderFolder: 'reader:choose-folder',
  readReaderReport: 'reader:read-report',
  openReaderInObsidian: 'reader:open-in-obsidian'
}
const LIBRARY_REQUESTS = {
  open: 'library:open',
  states: 'library:states',
  list: 'library:list',
  work: 'library:work',
  projects: 'library:projects',
  search: 'library:search',
  retryIndex: 'library:retry-index',
  change: 'library:change',
  undo: 'library:undo',
  fetchPaperInfo: 'library:fetch-paper-info'
}
const UNIFIED_REQUESTS = {
  getEnvironment: 'unified:get-environment',
  savePreference: 'unified:save-preference',
  getStatistics: 'unified:get-statistics',
  saveProvider: 'unified:save-provider',
  testProvider: 'unified:test-provider',
  clearProviderKey: 'unified:clear-provider-key',
  getWiki: 'unified:get-wiki',
  saveWikiPath: 'unified:save-wiki-path'
}
/** The methods by which the page listens, each with the channel of its event. */
const EVENTS = { onAppCommand: 'app:command', onDiscoverProgress: 'discover:progress' }
const UNIFIED_EVENTS = { onLeave: 'unified:leave' }
/** The only message of the page that gets no reply. */
const MESSAGES = { answerLeave: 'unified:answer-leave' }

/** These take nothing from the page, so there is nothing to check. */
const WITHOUT_ARGUMENTS = [
  ...['getLatestDiscover', 'getModelProvider', 'getDiscoverPersonalizationSettings'],
  ...['getDiscoverSourcePreference', 'getLocalAgentStatuses', 'chooseLlmWikiVaultFolder'],
  ...['getReaderConfig', 'chooseReaderFolder']
]
const RUN = '6f1c1b5e-7a35-4e0e-9f1d-000000000001'
const ID = 'example-1'
const HASH = 'a'.repeat(64)
/**
 * What the page sends with each request, as the main process gets it and accepts it. A refusal of
 * the same request from another sender can then have only one reason: the sender.
 */
const VALID: Readonly<Record<string, readonly unknown[]>> = {
  ...Object.fromEntries(WITHOUT_ARGUMENTS.map((name) => [name, []])),
  ...{ getSourceHealth: [], getRecentDiscover: [] },
  ...{ getSourceContent: ['arxiv'], refreshSourceContent: ['arxiv'] },
  getLocalResearch: [{ kind: 'saved', itemId: ID }],
  findLocalPaper: ['2612.00001'],
  searchDiscover: [{ intent: 'edge', sources: ['arxiv'], runner: 'model-provider' }, RUN],
  ...{ retryDiscover: [ID, ['arxiv'], RUN], cancelDiscover: [RUN] },
  saveDiscoverSourcePreference: [['arxiv']],
  getSavedSourceUpdate: [ID],
  applySavedSourceUpdate: [
    { itemId: ID, sessionId: ID, expectedSourceHash: HASH, sourceHash: HASH }
  ],
  shareLink: [{ title: 'Example', url: 'https://example.org/' }],
  saveDiscoverPersonalizationPrompt: ['Text'],
  ...{ analyzeItem: [ID, 'codex'], analyzeDiscoverResult: [ID, ID, 'codex'] },
  ...{ getLatestAnalysis: [ID], getAnalysisArtifact: [ID] },
  previewLlmWikiPromotion: [{ itemId: ID }],
  ...{
    confirmLlmWikiPromotion: [{ previewId: RUN }],
    cancelLlmWikiPromotion: [{ previewId: RUN }]
  },
  getLatestLlmWikiPromotion: [ID],
  previewLlmWikiInboxCapture: [{ itemId: ID }],
  confirmLlmWikiInboxCapture: [{ previewId: RUN }],
  cancelLlmWikiInboxCapture: [{ previewId: RUN }],
  getLatestLlmWikiInboxCapture: [ID],
  ...{ getLlmWikiStatuses: [{ arxivIds: ['2612.00001'] }], openLlmWikiNote: ['2612.00001'] },
  ...{ saveReaderSettings: [DEFAULT_READER_SETTINGS], confirmReaderRoot: [HASH] },
  readReaderReport: [{ kind: 'daily' }],
  openReaderInObsidian: [
    { kind: 'daily', date: '2026-12-20', format: 'json', expectedScope: HASH, expectedTarget: HASH }
  ],
  // The library gets any list and checks it itself: see `libraryService.test.ts`.
  ...Object.fromEntries(Object.keys(LIBRARY_REQUESTS).map((name) => [name, []])),
  ...{ getEnvironment: [], testProvider: [], clearProviderKey: [], getWiki: [] },
  savePreference: [{ theme: 'dark' }],
  getStatistics: [{ days: 7 }],
  saveProvider: [
    { name: 'Service', protocol: 'openai-compatible', baseUrl: 'https://example.org', model: 'm' }
  ],
  saveWikiPath: ['/vaults/example']
}
const sorted = (...groups: readonly Readonly<Record<string, string>>[]) =>
  groups.flatMap((group) => Object.values(group)).sort()
const ALL_REQUESTS = sorted(REQUESTS, LIBRARY_REQUESTS, UNIFIED_REQUESTS)

let folder: string
beforeAll(() => (folder = mkdtempSync(join(tmpdir(), 'therss-page-interface-'))))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
beforeEach(() => {
  for (const known of [f.handles, f.messages, f.owners]) known.clear()
  for (const list of [f.exposed, f.invoked, f.posted, f.subscribed, f.released]) list.length = 0
})

/** Both registrations of the main process, as `index.ts` makes them, with services that count. */
function start() {
  const used: string[] = []
  const counted = (group: string) =>
    new Proxy<Record<string, Listener>>(
      {},
      { get: (_, name) => () => void used.push(`${group}.${String(name)}`) }
    )
  const progress = {
    ...{ runId: RUN, phase: 'planning', completedSources: 0, totalSources: 1 },
    ...{ source: null, outcome: null }
  }
  const unified = new UnifiedRuntime({
    userData: folder,
    checkFolder: () => undefined,
    environment: { mode: 'normal', canWriteWiki: true, canRefreshSources: true },
    getStatistics: counted('statistics').read as never,
    provider: { provider: counted('provider') as never, test: counted('provider').test as never },
    wiki: counted('wiki') as never,
    confirmedWrites: counted('writes') as never,
    confirmLeave: async () => true,
    stopReading: () => undefined,
    finish: async () => undefined,
    closeDatabase: () => undefined
  })
  const services = {
    ...Object.fromEntries(
      ['repository', 'provider', 'analysis', 'agents', 'promotion', 'inboxCapture'].map((name) => [
        name,
        counted(name)
      ])
    ),
    ...{ wiki: counted('wiki'), reader: counted('reader'), library: counted('library') },
    discover: {
      search: async (_: unknown, options: { onProgress: (value: unknown) => void }) => {
        used.push('discover.search')
        options.onProgress(progress)
      },
      retry: counted('discover').retry
    },
    unified: {
      canWriteWiki: true,
      ...{ refreshSource: counted('unified').refresh, summaryForPage: counted('unified').summary },
      confirmedWrites: counted('writes')
    }
  } as unknown as ApplicationServices
  const windows = new WindowApplicationRuntime(
    services,
    false,
    { texts: () => systemTexts('zh'), ...unified.windowOptions },
    counted('system') as never
  )
  windows.registerIpc()

  const listeners = new Map<string, Listener>()
  const webContents = { id: 1, mainFrame: {}, send: vi.fn(), on: vi.fn(), setZoomFactor: vi.fn() }
  const add = (name: string, listener: Listener) => listeners.set(name, listener)
  const window = {
    ...{ webContents, on: add, once: add, isDestroyed: () => false }
  } as unknown as BrowserWindow
  f.owners.set(webContents, window)
  unified.attach(window)
  const session = windows.bind(window)
  const event = { sender: webContents, senderFrame: webContents.mainFrame }
  /** What the page gets. A refusal is an error, or the answer that the unified interface has. */
  const invoke = async (channel: string, sender: unknown, ...args: unknown[]) =>
    (await ask(channel, sender, ...args)) === 'answered' ? 'answered' : 'refused'
  /** The same, with the words or the status of a refusal. */
  const ask = async (channel: string, sender: unknown, ...args: unknown[]): Promise<string> => {
    try {
      const reply = (await f.handles.get(channel)!(sender, ...args)) as { status?: string }
      const status = reply?.status ?? ''
      return ['failed', 'not-saved'].includes(status) ? status : 'answered'
    } catch (error) {
      return (error as Error).message
    }
  }
  return { used, session, webContents, event, listeners, invoke, ask }
}

async function loadPage(): Promise<TheRSSApi> {
  vi.resetModules()
  await import('../preload/index')
  expect(f.exposed.map(([name]) => name)).toEqual(['therss'])
  return f.exposed[0]![1] as TheRSSApi
}

describe('RM6 the interface of the page', () => {
  it('has exactly these members, and none of the old ones', async () => {
    const api = await loadPage()
    const members = Object.keys(api)
    expect(members.sort()).toEqual(
      ['library', 'unified', ...Object.keys(REQUESTS), ...Object.keys(EVENTS)].sort()
    )
    expect(members).toHaveLength(44)
    expect(Object.keys(api.library).sort()).toEqual(Object.keys(LIBRARY_REQUESTS).sort())
    expect(Object.keys(api.library)).toHaveLength(10)
    const unified = [UNIFIED_REQUESTS, UNIFIED_EVENTS, MESSAGES].flatMap((one) => Object.keys(one))
    expect(Object.keys(api.unified).sort()).toEqual(unified.sort())
    expect(Object.keys(api.unified)).toHaveLength(10)

    expect(OLD_METHODS).toHaveLength(24)
    const all = [...members, ...Object.keys(api.library), ...unified]
    expect(all.filter((name) => OLD_METHODS.includes(name))).toEqual([])
  })

  it('has exactly these channels', () => {
    const channels = sorted(IPC_CHANNELS, LIBRARY_CHANNELS, UNIFIED_CHANNELS)
    expect(channels).toEqual(
      sorted(REQUESTS, LIBRARY_REQUESTS, UNIFIED_REQUESTS, EVENTS, UNIFIED_EVENTS, MESSAGES)
    )
    expect(new Set(channels).size).toBe(62)
  })

  it('sends each request on its own channel, and one message without a reply', async () => {
    const api = await loadPage()
    const groups = [
      [api, REQUESTS],
      [api.library, LIBRARY_REQUESTS],
      [api.unified, UNIFIED_REQUESTS]
    ] as const
    for (const [methods, requests] of groups)
      for (const [name, channel] of Object.entries(requests)) {
        f.invoked.length = 0
        await (methods as unknown as Record<string, Listener>)[name]!(RUN, RUN, RUN)
        expect([name, f.invoked]).toEqual([name, [channel]])
      }
    expect([f.posted, f.subscribed]).toEqual([[], []])
    api.unified.answerLeave({ requestId: '1', notes: false, settings: false, saving: false })
    expect(f.posted).toEqual(Object.values(MESSAGES))
  })

  it('listens to three events, and each end takes its own listener away', async () => {
    const api = await loadPage()
    // Nothing is listened to before the page asks for it.
    expect(f.subscribed).toEqual([])
    const ends = [
      api.onAppCommand(() => undefined),
      api.onDiscoverProgress(() => undefined),
      api.unified.onLeave(() => undefined)
    ]
    expect(f.subscribed.map(([channel]) => channel)).toEqual([
      ...Object.values(EVENTS),
      ...Object.values(UNIFIED_EVENTS)
    ])
    for (const end of ends) end()
    expect(f.released).toEqual(f.subscribed)
  })
})

describe('RM6 the main process', () => {
  it('answers exactly these requests, and listens to one message', () => {
    start()
    expect([...f.handles.keys()].sort()).toEqual(ALL_REQUESTS)
    expect(f.handles.size).toBe(58)
    expect([...f.messages.keys()]).toEqual(Object.values(MESSAGES))
  })

  it('sends exactly three events to the page', async () => {
    const { session, webContents, event, listeners, invoke } = start()
    session.command('show-today')
    const request = { intent: 'edge', sources: ['arxiv'], runner: 'model-provider' }
    expect(await invoke(REQUESTS.searchDiscover, event, request, RUN)).toBe('answered')
    listeners.get('close')!({ preventDefault: () => undefined })
    expect(webContents.send.mock.calls.map(([channel]) => channel as string)).toEqual([
      ...Object.values(EVENTS),
      ...Object.values(UNIFIED_EVENTS)
    ])
  })

  it('has a valid example of each request', () => {
    const names = [REQUESTS, LIBRARY_REQUESTS, UNIFIED_REQUESTS].flatMap((one) => Object.keys(one))
    expect(Object.keys(VALID).sort()).toEqual(names.sort())
  })

  it.each(Object.entries({ ...REQUESTS, ...LIBRARY_REQUESTS, ...UNIFIED_REQUESTS }))(
    'answers %s only for the main frame of a window',
    async (name, channel) => {
      const { used, event, ask } = start()
      const args = VALID[name]!
      // The unified interface says it with a status, and never why.
      const untrusted = !(name in UNIFIED_REQUESTS)
        ? 'Untrusted application frame'
        : name === 'getEnvironment'
          ? 'The request was refused'
          : /^(?:save|clear)/u.test(name)
            ? 'not-saved'
            : 'failed'
      const others = [
        { ...event, senderFrame: {} },
        { ...event, senderFrame: null },
        { sender: {}, senderFrame: {} }
      ]
      for (const other of others) expect(await ask(channel, other, ...args)).toBe(untrusted)
      expect(used).toEqual([])
      // The same request of the main frame is accepted: it reaches a service, or has its answer.
      const own = await ask(channel, event, ...args)
      if (used.length === 0) expect(own).toBe('answered')
    }
  )

  it.each(
    Object.entries({ ...REQUESTS, ...UNIFIED_REQUESTS }).filter(
      ([name]) => !WITHOUT_ARGUMENTS.includes(name)
    )
  )('checks what the page sends with %s before any service runs', async (_, channel) => {
    const { used, event, invoke } = start()
    const wrong = { unknown: true }
    expect(await invoke(channel, event, wrong, wrong, wrong, wrong)).toBe('refused')
    expect(used).toEqual([])
  })

  it('gives every argument of a library request to its service, which checks the list', async () => {
    for (const channel of Object.values(LIBRARY_REQUESTS)) {
      const { used, event, invoke } = start()
      expect(await invoke(channel, event, { unknown: true })).toBe('answered')
      expect(used).toEqual(['library.call'])
    }
  })
})
