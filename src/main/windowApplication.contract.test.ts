import { describe, expect, it, vi } from 'vitest'
import { createConfirmedWrites } from './confirmedWrites'
import {
  WindowApplication,
  type ApplicationServices,
  type WindowContext
} from './windowApplication'

function fixture() {
  const item = 'arxiv:2609.00001',
    session = 'session-1',
    preview = 'a0000000-0000-4000-8000-000000000001'
  const snapshot = { id: session }
  const repository = {
    getSourceHealth: vi.fn(() => ({ arxiv: { status: 'healthy' } })),
    getSourceContentSnapshot: vi.fn(() => ({ source: 'arxiv' })),
    getDiscoveryItem: vi.fn(),
    getDiscoverSnapshot: vi.fn(),
    getLatestDiscoverSnapshot: vi.fn(() => snapshot),
    getDiscoverPersonalizationSettings: vi.fn(() => null),
    getDiscoverSourcePreference: vi.fn(() => ({ sources: ['arxiv'], unavailable: [] })),
    saveDiscoverSourcePreference: vi.fn((sources) => ({ sources, unavailable: [] })),
    saveDiscoverPersonalizationPrompt: vi.fn((prompt) => ({ prompt })),
    getLatestAnalysis: vi.fn(() => null)
  }
  const provider = {
    getSummary: vi.fn(() => ({ name: 'Provider', hasCredential: true }))
  }
  const library = {
    call: vi.fn(),
    useSessionItem: vi.fn(),
    withOldWrite: vi.fn(async (write: () => unknown) => write())
  }
  const unified = {
    canWriteWiki: true,
    refreshSource: vi.fn(async () => ({ source: 'arxiv' })),
    summaryForPage: vi.fn(({ name }: { name: string }) => ({ name })),
    confirmedWrites: createConfirmedWrites()
  }
  const discover = { search: vi.fn(async () => snapshot), retry: vi.fn(async () => snapshot) }
  const analysis = {
    analyzeItem: vi.fn(async (itemId) => ({ itemId, content: 'Analysis' })),
    getAnalysisArtifact: vi.fn(() => ({ freshness: 'current' }))
  }
  const agents = { getStatuses: vi.fn(async () => [{ runner: 'codex', available: true }]) }
  const promotion = {
    preview: vi.fn(async () => ({ previewId: preview })),
    confirm: vi.fn(async () => ({ status: 'completed' })),
    cancel: vi.fn(async () => ({ status: 'skipped' })),
    getLatest: vi.fn(() => null),
    disposeOwner: vi.fn(async () => undefined)
  }
  const context: WindowContext = {
    ownerId: 'window-owner',
    isAvailable: vi.fn(() => true),
    stillWanted: () => true,
    language: () => 'zh',
    confirmPromotion: vi.fn(async () => true)
  }
  const services = {
    repository,
    provider,
    discover,
    analysis,
    agents,
    promotion,
    library,
    unified,
    credentials: vi.fn(() => ({ githubToken: 'fixture-token', huggingFaceToken: 'fixture-hf' }))
  } as unknown as ApplicationServices
  const app = new WindowApplication(services, context)
  return {
    app,
    api: app.api,
    services,
    context,
    repository,
    provider,
    discover,
    analysis,
    agents,
    promotion,
    library,
    unified,
    item,
    session,
    preview
  }
}

describe('the contract of the window application', () => {
  it('reads and saves the shared default sources with main-process validation', async () => {
    const f = fixture()
    await expect(f.api.getDiscoverSourcePreference()).resolves.toMatchObject({
      sources: ['arxiv']
    })
    await f.api.saveDiscoverSourcePreference(['github', 'arxiv'])
    expect(f.repository.saveDiscoverSourcePreference).toHaveBeenCalledExactlyOnceWith([
      'github',
      'arxiv'
    ])
    for (const invalid of [[], ['arxiv', 'arxiv'], ['folo:999999'], 'arxiv', null, [7]])
      await expect(f.api.saveDiscoverSourcePreference(invalid as never)).rejects.toThrow()
    expect(f.repository.saveDiscoverSourcePreference).toHaveBeenCalledTimes(1)
    await f.app.shutdown()
  })
  it('opens a note of the wiki only by its arXiv number', async () => {
    const f = fixture()
    const wiki = { open: vi.fn(async () => ({ opened: true as const })) }
    const app = new WindowApplication({ ...f.services, wiki }, f.context)
    await app.api.openLlmWikiNote('2610.11302')
    expect(wiki.open).toHaveBeenCalledWith('2610.11302')
    for (const invalid of ['obsidian://new?content=bad', 'Life/private.md', '', null])
      await expect(app.api.openLlmWikiNote(invalid as never)).rejects.toThrow()
    expect(wiki.open).toHaveBeenCalledOnce()
    expect(f.library.useSessionItem).not.toHaveBeenCalled()
    await app.shutdown()
  })
  it('validates batch llm-wiki status and folder picker requests fail-closed', async () => {
    const f = fixture()
    const batchStatus = {
      arxivId: '2610.11302',
      status: 'recorded' as const,
      checkedAt: '2026-10-28T12:00:00Z',
      recordPath: 'raw/paper_records/Paper.md',
      notePath: null,
      level: 'L2' as const,
      readStatus: 'unread' as const,
      reason: null
    }
    const batchResponse = {
      checkedAt: '2026-10-28T12:00:00Z',
      statuses: { '2610.11302': batchStatus }
    }
    const wiki = {
      statusBatch: vi.fn(async () => batchResponse),
      open: vi.fn(async () => ({ opened: true as const }))
    }
    const chooseLlmWikiVaultFolder = vi.fn(async () => ({
      canceled: false,
      path: '/Users/demo/llm-wiki/'
    }))
    const app = new WindowApplication(
      { ...f.services, wiki },
      { ...f.context, chooseLlmWikiVaultFolder }
    )
    expect(await app.api.getLlmWikiStatuses!({ arxivIds: ['2610.11302v2', '2610.11302'] })).toEqual(
      batchResponse
    )
    expect(wiki.statusBatch).toHaveBeenCalledWith({ arxivIds: ['2610.11302'] })
    await expect(app.api.getLlmWikiStatuses!({ arxivIds: [] })).rejects.toThrow()
    await expect(
      app.api.getLlmWikiStatuses!({ arxivIds: ['2610.11302'], extra: true } as never)
    ).rejects.toThrow()
    expect(await app.api.chooseLlmWikiVaultFolder!()).toEqual({
      canceled: false,
      path: '/Users/demo/llm-wiki'
    })
    await app.shutdown()
  })

  it('resolves exact local targets read-only, rejects foreign fields and preserves missing outcomes', async () => {
    const f = fixture()
    f.repository.getDiscoveryItem.mockReturnValue({ id: f.item, triageState: 'saved' })
    expect(await f.api.getLocalResearch({ kind: 'saved', itemId: f.item })).toEqual({
      kind: 'saved',
      item: { id: f.item, triageState: 'saved' }
    })
    f.repository.getDiscoveryItem.mockReturnValue({ id: f.item, triageState: 'viewed' })
    expect(await f.api.getLocalResearch({ kind: 'saved', itemId: f.item })).toBeNull()
    const historical = { id: 'older-session', items: [{ id: f.item }] }
    f.repository.getDiscoverSnapshot.mockReturnValue(historical)
    expect(
      await f.api.getLocalResearch({ kind: 'discover', sessionId: 'older-session', itemId: f.item })
    ).toEqual({ kind: 'discover', snapshot: historical, itemId: f.item })
    expect(f.repository.getDiscoverSnapshot).toHaveBeenCalledWith('older-session')
    expect(
      await f.api.getLocalResearch({
        kind: 'discover',
        sessionId: 'older-session',
        itemId: 'missing'
      })
    ).toBeNull()
    await expect(
      f.api.getLocalResearch({
        kind: 'saved',
        itemId: '',
        url: 'https://untrusted.invalid'
      } as never)
    ).rejects.toThrow()
    expect(f.discover.search).not.toHaveBeenCalled()
    await f.app.shutdown()
  })
  it('reads the sources and refreshes one with the credentials', async () => {
    const f = fixture(),
      api = f.api
    expect(await api.getSourceHealth()).toEqual({ arxiv: { status: 'healthy' } })
    const read = api.getSourceHealth as (...args: unknown[]) => Promise<unknown>
    for (const more of ['arxiv', undefined, {}]) await expect(read(more)).rejects.toThrow()
    expect(f.repository.getSourceHealth).toHaveBeenCalledOnce()
    await api.getSourceContent('arxiv')
    await api.refreshSourceContent('arxiv')
    expect(f.unified.refreshSource).toHaveBeenCalledWith(
      'arxiv',
      { githubToken: 'fixture-token', huggingFaceToken: 'fixture-hf' },
      expect.any(Function)
    )
    for (const invalid of ['unknown', 'folo:2', '', null])
      for (const method of [api.getSourceContent, api.refreshSourceContent])
        await expect(method(invalid as 'arxiv')).rejects.toThrow()
    expect(f.repository.getSourceContentSnapshot).toHaveBeenCalledOnce()
    expect(f.unified.refreshSource).toHaveBeenCalledOnce()
    await f.app.shutdown()
  })

  it('shows only the summary for the page, and keeps the personal prompt bounded', async () => {
    const f = fixture(),
      api = f.api
    expect(await api.getModelProvider()).toEqual({ name: 'Provider' })
    expect(await api.getDiscoverPersonalizationSettings()).toBeNull()
    await api.saveDiscoverPersonalizationPrompt('  Focus on edge AI  ')
    expect(f.repository.saveDiscoverPersonalizationPrompt).toHaveBeenCalledWith('Focus on edge AI')
    await expect(api.saveDiscoverPersonalizationPrompt('bad\u0000')).rejects.toThrow()
    expect(await api.getLocalAgentStatuses()).toEqual([{ runner: 'codex', available: true }])
    await f.app.shutdown()
  })

  it('materializes Discover records with the correct purpose and owner before analysis or promotion', async () => {
    const f = fixture(),
      api = f.api
    await api.getLatestDiscover()
    const { stillWanted } = f.context
    const start = { stillWanted, language: 'zh' }
    await api.analyzeItem(f.item, 'claude')
    expect(f.analysis.analyzeItem).toHaveBeenLastCalledWith(f.item, { runner: 'claude', ...start })
    expect(f.library.useSessionItem).not.toHaveBeenCalled()
    await api.analyzeDiscoverResult(f.session, f.item, 'codex')
    expect(f.library.useSessionItem).toHaveBeenLastCalledWith('analysis', f.session, f.item)
    expect(f.analysis.analyzeItem).toHaveBeenLastCalledWith(f.item, { runner: 'codex', ...start })
    await api.getLatestAnalysis(f.item)
    await api.getAnalysisArtifact('analysis-1')
    expect(f.analysis.getAnalysisArtifact).toHaveBeenCalledWith('analysis-1')
    await api.previewLlmWikiPromotion(f.item, f.session)
    expect(f.library.useSessionItem).toHaveBeenLastCalledWith('promotion', f.session, f.item)
    expect(f.promotion.preview).toHaveBeenCalledWith(f.item, 'window-owner', stillWanted)
    await api.confirmLlmWikiPromotion(f.preview)
    expect(f.context.confirmPromotion).toHaveBeenCalledOnce()
    expect(f.promotion.confirm).toHaveBeenCalledWith(f.preview, 'window-owner')
    await api.cancelLlmWikiPromotion(f.preview)
    await api.getLatestLlmWikiPromotion(f.item)
    expect(f.promotion.cancel).toHaveBeenCalledWith(f.preview, 'window-owner', stillWanted)
    // Each of them is a write into the old tables, which the library takes over.
    expect(f.library.withOldWrite).toHaveBeenCalledTimes(4)
    await expect(api.analyzeDiscoverResult(f.session, '', 'codex')).rejects.toThrow()
    await f.app.shutdown()
    expect(f.promotion.disposeOwner).toHaveBeenCalledWith('window-owner')
  })

  it('allows retry only for the current persisted session and scopes subscriptions to a live window', async () => {
    const f = fixture(),
      api = f.api
    await expect(api.retryDiscover('old', ['arxiv'], 'run-1')).rejects.toThrow('latest')
    await api.retryDiscover(f.session, ['arxiv'], 'run-1')
    expect(f.discover.retry).toHaveBeenCalledWith(
      { id: f.session },
      ['arxiv'],
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    const commands = vi.fn()
    const offCommand = api.onAppCommand(commands)
    f.app.command('show-saved')
    expect(commands).toHaveBeenCalledWith('show-saved')
    offCommand()
    f.app.command('show-discover')
    expect(commands).toHaveBeenCalledOnce()
    await f.app.shutdown()
    api.onAppCommand(commands)
    f.app.command('show-saved')
    expect(commands).toHaveBeenCalledOnce()
  })

  it('validates reader config, settings, report, folder picker, and obsidian requests fail-closed', async () => {
    const f = fixture()
    const config = {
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
    const envelope = {
      sourceScope: config.sourceScope,
      readerEnabled: true,
      moduleEnabled: true,
      obsidianEnabled: true,
      result: null,
      detail: 'No edition.'
    }
    const reader = {
      getConfig: vi.fn(async () => config),
      saveSettings: vi.fn(async () => config),
      confirmRoot: vi.fn(async (_token: unknown) => config),
      readReport: vi.fn(async () => envelope),
      openInObsidian: vi.fn(async () => ({ opened: true as const })),
      notifyExternalSourceChanged: vi.fn()
    }
    const chooseReaderFolder = vi.fn(async () => ({
      canceled: false,
      path: '/tmp/synthetic-reader/'
    }))
    const app = new WindowApplication({ ...f.services, reader } as unknown as ApplicationServices, {
      ...f.context,
      chooseReaderFolder
    })
    expect(await app.api.getReaderConfig!()).toEqual(config)
    const token = 'b'.repeat(64)
    for (const invalid of [
      true,
      '/tmp/other',
      { token },
      token.slice(1),
      token + '0',
      token.toUpperCase()
    ]) {
      await expect(app.api.confirmReaderRoot!(invalid as never)).rejects.toThrow()
    }
    expect(reader.confirmRoot).not.toHaveBeenCalled()
    expect(await app.api.confirmReaderRoot!(token)).toEqual(config)
    expect(reader.confirmRoot).toHaveBeenCalledWith(token, f.context.stillWanted)
    reader.confirmRoot.mockResolvedValueOnce({
      ...config,
      rootConfirmationToken: token
    } as typeof config)
    await expect(app.api.confirmReaderRoot!(token)).rejects.toThrow()
    expect(await app.api.saveReaderSettings!(config.settings)).toEqual(config)
    await expect(
      app.api.saveReaderSettings!({ ...config.settings, dailyDir: '.hidden/dir' })
    ).rejects.toThrow()
    expect(await app.api.chooseReaderFolder!()).toEqual({
      canceled: false,
      path: '/tmp/synthetic-reader'
    })
    expect(await app.api.readReaderReport!({ kind: 'daily', date: '2026-12-20' })).toEqual(envelope)
    await expect(
      app.api.readReaderReport!({ kind: 'daily', root: '/tmp/evil' } as never)
    ).rejects.toThrow()
    const validToken = 'a'.repeat(64)
    expect(
      await app.api.openReaderInObsidian!({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: config.sourceScope,
        expectedTarget: validToken,
        format: 'json'
      })
    ).toEqual({ opened: true })
    await expect(
      app.api.openReaderInObsidian!({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: config.sourceScope,
        expectedTarget: validToken,
        format: 'auto'
      } as never)
    ).rejects.toThrow()
    await expect(
      app.api.openReaderInObsidian!({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: config.sourceScope,
        format: 'json'
      } as never)
    ).rejects.toThrow()
    await app.shutdown()
  })
})
