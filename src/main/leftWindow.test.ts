import { describe, expect, it } from 'vitest'
import { dailyFile, dailyJson, jsonPaper, put } from '../core/integrations/reportReader.fixtures'
import { work } from '../core/storage/library/lab.testSupport'
import type { LibraryChange, LibrarySearch } from '../shared/library'
import {
  DAY,
  P,
  paperOf,
  repositoryItem,
  twoWindows,
  type StepName
} from './twoWindows.testSupport'

/**
 * Q4: an operation of a window waits, the window is left and opened again, and then the operation
 * goes on. It may not use the database any more, and the same operation of the new window works.
 */
type App = Awaited<ReturnType<typeof twoWindows>>
type Window = App['old']

const KEY = ['made', 'up', 'credential'].join('-')
const model = {
  name: 'Provider',
  protocol: 'openai-compatible',
  baseUrl: 'https://example.net/v1',
  model: 'model'
} as const
const refused = { status: 'rejected' }
const noLongerWanted = { status: 'rejected', reason: { name: 'NoLongerWantedError' } }

const list = { view: 'saved', type: 'all', wiki: 'all', cursor: null } as const

/** A mark from a report whose edition no page has opened, so the main process reads it again. */
async function markFromReport({ wiring }: App, value = true): Promise<LibraryChange> {
  const envelope = await wiring.editions!.readInBackground({ kind: 'daily', date: DAY })
  const ticket = `${wiring.editions!.generation}.${envelope!.result!.editionToken}`
  return {
    ...{ kind: 'mark', key: work(P), mark: 'saved', by: 'user', value },
    origin: { kind: 'report', ticket, arxivId: P, report: 'daily', date: DAY }
  }
}

describe('the key of a window that was left', () => {
  it('is not saved or cleared by what waited behind another write', async () => {
    const app = await twoWindows()
    const { provider, old, reopen } = app
    await provider.save({ ...model, apiKey: KEY })
    const stored = app.lab.repository.getModelProvider()
    const head = app.hold('encrypt')
    const { next, results } = await reopen(
      head,
      provider.save({ ...model, name: 'With a key', apiKey: KEY }, undefined, old.stillWanted),
      provider.save({ ...model, name: 'Without a key' }, undefined, old.stillWanted),
      provider.clearCredential(undefined, old.stillWanted)
    )
    expect(results).toMatchObject([noLongerWanted, noLongerWanted, noLongerWanted])
    expect(app.lab.repository.getModelProvider()).toEqual(stored)

    const { stillWanted } = next
    expect(await provider.save({ ...model, name: 'New' }, undefined, stillWanted)).toMatchObject({
      ...{ name: 'New', hasCredential: true }
    })
    expect(await provider.clearCredential(undefined, stillWanted)).toMatchObject({
      hasCredential: false
    })
  })

  it('is not encrypted again', async () => {
    const app = await twoWindows()
    const { provider, old, reopen, lab } = app
    const before = Buffer.from('from another system key')
    lab.repository.saveModelProvider({ id: 'default', ...model, updatedAt: '2026' }, before)
    app.steps.decrypt = async () => ({ value: KEY, shouldReEncrypt: true })
    const stored = () => lab.repository.getModelProvider()?.secretCiphertext
    const held = app.hold('encrypt')
    const { next, results } = await reopen(held, provider.getExecutionProfile(old.stillWanted))
    expect(results).toMatchObject([{ status: 'fulfilled', value: { apiKey: KEY } }])
    expect(stored()).toEqual(before)
    await provider.getExecutionProfile(next.stillWanted)
    expect(stored()).toEqual(Buffer.from(`encrypted:${KEY}`))
  })
})

describe('the library of a window that was left', () => {
  // An old record that the next read of the library takes over.
  const withOldRecord = async () => {
    const app = await twoWindows()
    app.lab.item('arxiv:2612.00009').triage('arxiv:2612.00009', 'saved')
    return app
  }

  it.each<[string, StepName, (window: Window, app: App) => Promise<unknown>]>([
    ['a list', 'recordedIds', ({ api }) => api.library.list(list)],
    [
      'a change, at the report',
      'readReport',
      async ({ api }, app) => api.library.change(await markFromReport(app))
    ],
    ['the information of a paper', 'fetchPaper', ({ api }) => api.library.fetchPaperInfo(work(P))]
  ])('is not used by %s', async (_, step, operation) => {
    const app = await withOldRecord()
    if (step === 'fetchPaper') {
      const { ticket } = await app.wiring.reader.readReport({ kind: 'daily', date: DAY })
      const change = await markFromReport(app)
      await app.old.api.library.change({
        ...change,
        origin: { ...(change as { origin: object }).origin, ticket }
      } as LibraryChange)
      app.lab.item('arxiv:2612.00010').triage('arxiv:2612.00010', 'saved')
    }
    const prepared = step === 'readReport' ? await markFromReport(app) : null
    const run = (window: Window) =>
      prepared ? window.api.library.change(prepared) : operation(window, app)
    const held = app.hold(step)
    const { next, results } = await app.reopen(held, run(app.old))
    expect(results).toMatchObject([refused])
    expect(await run(next)).toMatchObject({ status: { phase: 'ready' } })
  })

  it('is not used by a change that waited for the open folder', async () => {
    const app = await withOldRecord()
    const change = await markFromReport(app)
    // The settings changed, so nobody knows the open folder now.
    app.wiring.editions!.invalidate()
    const held = app.hold('rootIdentity')
    const { next, results } = await app.reopen(held, app.old.api.library.change(change))
    expect(results).toMatchObject([refused])
    expect(await next.api.library.change(await markFromReport(app))).toMatchObject({
      value: { result: 'done' }
    })
  })

  it('is not used by a search that waited for a report', async () => {
    const first = await twoWindows({ withIndex: true })
    const { root } = first.lab.repository.getReaderSettings()
    const days = Array.from({ length: 9 }, (_, index) => `2026-11-0${index + 1}`)
    for (const [index, day] of days.entries()) {
      const id = index === 0 ? '2611.00001' : '2611.00002'
      const paper = jsonPaper(id, { title: index === 0 ? 'Alpha' : 'Other' })
      await put(root!, dailyFile(day, 'json'), dailyJson(day, [paper]))
    }
    await first.wiring.reader.readReport({ kind: 'daily' })
    await first.wiring.index!.settled()
    // The rows are from an earlier run of the application, so the found one has no ticket yet.
    first.lab.restart()
    const app = await twoWindows({ withIndex: true, given: first.lab })
    await app.wiring.index!.settled()
    const search = ({ api }: Window) => api.library.search('Alpha', 'all')
    const held = app.hold('readReport')
    const { next, results } = await app.reopen(held, search(app.old))
    expect(results).toMatchObject([refused])
    const { groups } = (await search(next)).value as LibrarySearch
    expect(groups.flatMap(({ hits }) => hits)).toHaveLength(1)
  })
})

describe('the reports of a window that was left', () => {
  const daily = { kind: 'daily', date: DAY } as const

  it.each<[string, StepName, (window: Window) => Promise<unknown>]>([
    ['the settings', 'rootIdentity', ({ api }) => api.getReaderConfig()],
    ['a report, at the folder', 'rootIdentity', ({ api }) => api.readReaderReport(daily)],
    ['a report, at the file', 'readReport', ({ api }) => api.readReaderReport(daily)]
  ])('do not use the database after a wait for %s', async (_, step, operation) => {
    for (const withIndex of [false, true]) {
      const app = await twoWindows({ withIndex })
      await app.wiring.index!.settled()
      const held = app.hold(step)
      const { next, results } = await app.reopen(held, operation(app.old))
      expect(results).toMatchObject([refused])
      expect(app.count('reader_paper_state')).toBe(0)
      await operation(next)
    }
  })

  it('keep the settings that were saved before, without reading them again', async () => {
    const app = await twoWindows()
    const save = ({ api }: Window, linkNotes: boolean) =>
      api.saveReaderSettings({ ...app.lab.repository.getReaderSettings(), linkNotes })
    const held = app.hold('rootIdentity')
    const { next, results } = await app.reopen(held, save(app.old, false))
    expect(results).toMatchObject([refused])
    expect(app.lab.repository.getReaderSettings().linkNotes).toBe(false)
    expect(await save(next, true)).toMatchObject({ status: 'ready', settings: { linkNotes: true } })
  })
})

describe('the work of a window that was left', () => {
  const request = { intent: 'pruning', runner: 'codex' as const, sources: ['arxiv' as const] }
  const ID = `arxiv:${P}`
  const store = (app: App) =>
    app.lab.repository.upsertRankedItems(
      [paperOf(P), repositoryItem].map((item) => ({
        item,
        score: 1,
        excluded: false,
        reasons: []
      })),
      '2026-12-30T00:00:00.000Z'
    )

  it.each(['model-provider', 'codex'] as const)('stores no analysis of %s', async (runner) => {
    const app = await twoWindows()
    store(app)
    await app.provider.save(model)
    const analyze = ({ api }: Window) => api.analyzeItem(ID, runner)
    const { next, results } = await app.reopen(app.hold('analyze'), analyze(app.old))
    expect(results).toMatchObject([noLongerWanted])
    expect(app.count('analysis_artifact')).toBe(0)
    await analyze(next)
    expect(app.count('analysis_artifact')).toBe(1)
  })

  it('stores no search and no second try of a source', async () => {
    const app = await twoWindows()
    const search = ({ api }: Window) => api.searchDiscover(request, crypto.randomUUID())
    const first = await app.reopen(app.hold('foundPapers'), search(app.old))
    expect(first.results).toMatchObject([refused])
    expect(app.count('discover_session')).toBe(0)
    app.steps.foundPapers = async () => Promise.reject(new Error('Failed'))
    const { id } = await search(first.next)
    expect(app.count('discover_session')).toBe(1)

    const again = await twoWindows({ given: app.lab })
    const retry = ({ api }: Window) => api.retryDiscover(id, ['arxiv'], crypto.randomUUID())
    const stored = JSON.stringify(app.lab.rows('SELECT * FROM discover_session'))
    const second = await again.reopen(again.hold('foundPapers'), retry(again.old))
    expect(second.results).toMatchObject([refused])
    expect(JSON.stringify(app.lab.rows('SELECT * FROM discover_session'))).toBe(stored)
    await retry(second.next)
  })

  it.each([
    ['an answer', undefined],
    ['an error', new Error('Failed')]
  ])('stores nothing of one source after %s', async (_, error) => {
    const app = await twoWindows()
    const refresh = ({ api }: Window) => api.refreshSourceContent('arxiv')
    const { next, results } = await app.reopen(app.hold('recentPapers', error), refresh(app.old))
    expect(results).toMatchObject([refused])
    expect([app.count('source_run'), app.count('discovery_item')]).toEqual([0, 0])
    await refresh(next)
    expect([app.count('source_run'), app.count('discovery_item')]).toEqual([1, 1])
  })

  describe.each([
    ['a promotion', ID, 'llm_wiki_promotion_receipt'],
    ['an Inbox capture', repositoryItem.id, 'llm_wiki_inbox_receipt']
  ])('and %s', (_, id, table) => {
    const isPaper = id === ID
    const preview = ({ api }: Window) =>
      isPaper ? api.previewLlmWikiPromotion(id) : api.previewLlmWikiInboxCapture(id)
    const cancel = ({ api }: Window, previewId: string) =>
      isPaper ? api.cancelLlmWikiPromotion(previewId) : api.cancelLlmWikiInboxCapture(previewId)
    const confirm = ({ api }: Window, previewId: string) =>
      isPaper ? api.confirmLlmWikiPromotion(previewId) : api.confirmLlmWikiInboxCapture(previewId)

    it.each([
      ['cancels', cancel],
      ['answers no', confirm]
    ])('leaves no receipt when the user %s before', async (how, end) => {
      const app = await twoWindows()
      store(app)
      if (how === 'answers no') app.steps.confirm = async () => false
      const { previewId } = await preview(app.old)
      const held = app.hold('dispose')
      const { next, results } = await app.reopen(held, end(app.old, previewId!))
      expect(results).toMatchObject([noLongerWanted])
      expect(app.count(table)).toBe(0)
      const other = await preview(next)
      expect(await end(next, other.previewId!)).toMatchObject({ status: 'skipped' })
      expect(app.count(table)).toBe(1)
    })

    it('does not read the record for a preview that replaces another one', async () => {
      const app = await twoWindows()
      store(app)
      await preview(app.old)
      const { next, results } = await app.reopen(app.hold('dispose'), preview(app.old))
      expect(results).toMatchObject([noLongerWanted])
      expect(await preview(next)).toMatchObject({ ready: true })
    })
  })
})

describe('a page that is left but not closed yet (R3)', () => {
  it('can start nothing, and the new window can', async () => {
    const app = await twoWindows()
    const save = ({ api }: Window) => api.saveDiscoverPersonalizationPrompt('Synthetic')
    app.old.leave()
    const next = app.open('new')
    await expect(save(app.old)).rejects.toThrow('closed')
    await expect(app.old.api.library.states([work(P)])).rejects.toThrow('closed')
    expect(app.lab.repository.getDiscoverPersonalizationSettings()).toBeNull()
    await save(next)
    expect(app.lab.repository.getDiscoverPersonalizationSettings()).toMatchObject({
      prompt: 'Synthetic'
    })
  })
})
