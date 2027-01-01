import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put,
  weeklyFile
} from '../core/integrations/reportReader.fixtures'
import { DiscoveryService } from '../core/discovery/discoveryService'
import { B, Lab, day, work } from '../core/storage/library/lab.testSupport'
import { ResearchRepository } from '../core/storage/researchRepository'
import type { LibraryAccess } from './libraryAccess'
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../shared/readerState'
import { LIBRARY_CHANNELS } from '../shared/ipc'
import type {
  ChangeResult,
  LibraryApi,
  LibraryChange,
  LibraryPage,
  WorkOrigin,
  WorkState
} from '../shared/library'
import type { TheRSSApi } from '../shared/api'
import { createConfirmedWrites } from './confirmedWrites'
import { createReaderWiring } from './readerWiring'
import { LibraryService, createLibraryService } from './libraryService'
import { WindowApplication, type ApplicationServices } from './windowApplication'

/** The real reader, storage and window service on a synthetic database and report folder. */
const P = '2612.00001'
const DATE = '2026-12-20'
const PRIVATE_TEXT = 'Private-marker-text'
afterAll(cleanupRoots)

async function reports(title = 'Daily title', dailyDir?: string): Promise<string> {
  const root = await makeRoot()
  await put(root, dailyFile(DATE, 'json', dailyDir), dailyJson(DATE, [jsonPaper(P, { title })]))
  return root
}

async function start(lab = new Lab(), root: string | null = null) {
  const folder = root ?? (await reports())
  lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: folder })
  const readReport = vi.fn(
    (...args: Parameters<typeof import('../core/integrations/reportReader').readReport>) =>
      import('../core/integrations/reportReader').then((reader) => reader.readReport(...args))
  )
  const wiring = createReaderWiring({
    repository: lab.repository,
    getEnvPath: () => undefined,
    openExternal: () => undefined,
    diagnoseWiki: vi.fn(),
    withTickets: true,
    readReport
  })
  if (!wiring.editions) throw new Error('Expected tickets')
  const check = vi.fn()
  const recordedIds = vi.fn(async (): Promise<ReadonlySet<string> | null> => new Set([P]))
  const service = new LibraryService({
    database: lab.database,
    userData: lab.userData,
    repository: lab.repository,
    editions: wiring.editions,
    recordedIds,
    check
  })
  const analyzeItem = vi.fn(async (itemId: string) => {
    lab.analysis(`analysis-${itemId}`, itemId)
    return { id: itemId }
  })
  const preview = vi.fn(async () => ({}))
  const refresh = vi.fn(async (): Promise<void> => undefined)
  /** The real refresh with a synthetic source: the stored paper again. */
  const found = {
    ...{ id: 'v1', externalId: P, source: 'arxiv' as const, kind: 'paper' as const },
    ...{ title: 'Refreshed v1', summary: 'Refreshed', url: 'https://example.test/v1' },
    ...{ publishedAt: day(4), updatedAt: day(4) },
    ...{ authors: [], categories: [], topics: [], language: null, stars: null, metrics: {} }
  }
  const discovery = new DiscoveryService(lab.repository, {
    fetchArxivRecent: async () => [found],
    configuredDefinitions: []
  })
  const services = {
    repository: lab.repository,
    analysis: { analyzeItem },
    promotion: { preview, confirm: preview },
    inboxCapture: { preview, confirm: preview },
    reader: wiring.reader,
    library: service,
    unified: {
      canWriteWiki: true,
      refreshSource: refresh,
      confirmedWrites: createConfirmedWrites()
    }
  } as unknown as ApplicationServices
  const { api } = new WindowApplication(services, {
    ownerId: 'window-1',
    isAvailable: () => true,
    stillWanted: () => true,
    language: () => 'zh',
    confirmPromotion: async () => true
  })
  return {
    lab,
    folder,
    api: api as Required<TheRSSApi>,
    library: api.library,
    editions: wiring.editions,
    reader: wiring.reader,
    service,
    check,
    recordedIds,
    readReport,
    analyzeItem,
    preview,
    refresh,
    discovery
  }
}
type Start = Awaited<ReturnType<typeof start>>

const save = (origin: WorkOrigin, id = P): LibraryChange => ({
  kind: 'mark',
  key: work(id),
  origin,
  mark: 'saved',
  value: true,
  by: 'user'
})
const outcome = async (app: Start, change: LibraryChange): Promise<string> => {
  const { value } = await app.library.change(change)
  const result = value as ChangeResult
  return result.result === 'refused' ? result.reason : result.result
}
const ticketOf = async (app: Start, kind: 'daily' | 'weekly' = 'daily', date = DATE) => {
  const { ticket } = await app.api.readReaderReport({ kind, date })
  if (!ticket) throw new Error('Expected a ticket')
  return ticket
}
const from = (
  ticket: string,
  more: Partial<Extract<WorkOrigin, { kind: 'report' }>> = {}
): WorkOrigin => ({
  kind: 'report',
  ticket,
  arxivId: P,
  report: 'daily',
  date: DATE,
  ...more
})
const marks = async (app: Start, id = P) =>
  ((await app.library.states([work(id)])).value as WorkState[])[0]?.marks

describe('D17: the first call opens the library', () => {
  it('opens once for calls that arrive together', async () => {
    const app = await start(new Lab().item('v1', { externalId: P, triage: 'saved' }))
    expect(app.lab.hasLibrary()).toBe(false)
    const replies = await Promise.all([
      app.library.open(false),
      app.library.states([work(P)]),
      app.library.projects(),
      app.library.list({ view: 'saved', type: 'all', wiki: 'recorded', cursor: null }),
      app.library.work(work(P)),
      app.library.search('Title', 'all'),
      app.library.retryIndex(),
      app.library.fetchPaperInfo(work(P))
    ])
    expect(app.check).toHaveBeenCalledTimes(2)
    expect(new Set(replies.map(({ seq }) => seq)).size).toBe(replies.length)
    expect(replies.every(({ status }) => status.phase === 'ready')).toBe(true)
    expect(replies[3].value).toMatchObject({ total: 1, wikiReadable: true })
    expect(replies[4].value).toMatchObject({ entry: { title: { text: 'Title of v1' } } })
    expect(replies[5].value).toMatchObject({
      groups: [{ group: 'saved', hits: [{ kind: 'work' }] }],
      index: { state: 'none', done: 0, total: 0 }
    })
    // A version with a summary is stored, so nothing is looked up.
    expect(replies[7].value).toBe('done')
    expect((await app.library.work(work('2612.00009'))).value).toBeNull()
  })

  it('takes over each write into the old tables at once', async () => {
    const app = await start(
      new Lab().item('v1', { externalId: P }).session('s1', day(10), [
        { id: 'found', externalId: '2612.00002' },
        { id: 'repo', source: 'github', kind: 'repository' }
      ])
    )
    await app.api.analyzeItem('v1', 'codex')
    await app.api.analyzeDiscoverResult('s1', 'found', 'codex')
    // Each analysis is in the library before anything reads from it again.
    const held = 'SELECT item_id FROM library_item WHERE work_key IN (?, ?) ORDER BY item_id'
    expect(app.lab.rows(held, work(P), work('2612.00002'))).toEqual([
      { item_id: 'found' },
      { item_id: 'v1' }
    ])
    expect((await app.library.states([work(P), work('2612.00002')])).value).toMatchObject([
      { marks: { saved: false }, analysisCount: 1 },
      { marks: { saved: false }, analysisCount: 1 }
    ])
    await app.api.previewLlmWikiPromotion('found', 's1')
    await app.api.previewLlmWikiInboxCapture('repo', 's1')
    expect(app.lab.rows("SELECT obtained_at FROM library_item WHERE item_id = 'repo'")).toEqual([
      { obtained_at: day(10) }
    ])
  })

  it('takes over what an old write changed before it failed', async () => {
    const app = await start(new Lab().item('v1', { externalId: P }))
    app.analyzeItem.mockImplementationOnce(async () => {
      app.lab.triage('v1', 'saved')
      throw new Error('stopped')
    })
    await expect(app.api.analyzeItem('v1', 'codex')).rejects.toThrow('stopped')
    const reply = await app.library.states([work(P)])
    expect(reply.value).toMatchObject([{ marks: { saved: true } }])
  })

  it('refuses every write when it cannot open, and works after a retry', async () => {
    const app = await start(
      new Lab()
        .item('v1', { externalId: P })
        .item('bad', { triage: 'saved', at: PRIVATE_TEXT })
        .session('s1', day(10), [{ id: 'found', externalId: '2612.00002' }])
    )
    const status = {
      phase: 'failed',
      problem: 'old-data',
      fault: { category: 'item-time', count: 1 }
    }
    const first = await app.library.open(false)
    expect(first).toMatchObject({ status, value: null })
    expect((await app.library.change(save({ kind: 'work' }))).value).toBeNull()
    const old = app.lab.oldRows()
    const update = {
      itemId: 'v1',
      sessionId: 's1',
      expectedSourceHash: 'a'.repeat(64),
      sourceHash: 'b'.repeat(64)
    }
    for (const write of [
      () => app.api.analyzeItem('v1', 'codex'),
      () => app.api.analyzeDiscoverResult('s1', 'found', 'codex'),
      () => app.api.previewLlmWikiPromotion('found', 's1'),
      () => app.api.confirmLlmWikiPromotion(randomUUID()),
      () => app.api.previewLlmWikiInboxCapture('found', 's1'),
      () => app.api.confirmLlmWikiInboxCapture(randomUUID()),
      () => app.api.applySavedSourceUpdate(update)
    ])
      await expect(write()).rejects.toThrow('The library is not ready')
    expect(app.lab.oldRows()).toBe(old)
    expect(app.analyzeItem).not.toHaveBeenCalled()
    expect(app.preview).not.toHaveBeenCalled()
    // Reading still works, and only the retry of the user starts again.
    expect(
      (await app.api.readReaderReport({ kind: 'daily', date: DATE })).result?.papers
    ).toHaveLength(1)
    // The library cannot open yet, so the correction comes from outside of it.
    app.lab.sql("UPDATE discovery_item SET triage_updated_at = ? WHERE id = 'bad'", day(20))
    expect((await app.library.open(false)).status).toMatchObject({ phase: 'failed' })
    const ready = await app.library.open(true)
    expect(ready.status).toEqual({ phase: 'ready', outside: 0, skipped: 0 })
    expect(ready.seq).toBeGreaterThan(first.seq)
    expect(await outcome(app, save({ kind: 'work' }))).toBe('done')
    expect(await marks(app)).toMatchObject({ saved: true })
  })

  it('does not retry a library of a newer version', async () => {
    const lab = new Lab()
    lab.open()
    lab.sql('UPDATE library_meta SET version = 2')
    const app = await start(lab)
    expect((await app.library.open(false)).status).toMatchObject({ problem: 'newer' })
    lab.sql('UPDATE library_meta SET version = 1')
    expect((await app.library.open(true)).status).toMatchObject({ problem: 'newer' })
  })

  it('exists only for a start that may open it', async () => {
    const { lab, editions } = await start()
    const options = {
      database: lab.database,
      repository: lab.repository,
      userData: lab.userData,
      recordedIds: async () => null
    }
    const access = (kind: LibraryAccess['kind']) =>
      ({ kind, check: () => undefined, guardReader: (wiring) => wiring }) as LibraryAccess
    expect(createLibraryService(access('closed'), editions, options)).toBeUndefined()
    expect(createLibraryService(access('open'), undefined, options)).toBeUndefined()
    expect(createLibraryService(access('open'), editions, options)).toBeInstanceOf(LibraryService)
    expect(lab.hasLibrary()).toBe(false)
  })
})

describe('D10: the ticket of a report', () => {
  it('gives the title and the source of the main process', async () => {
    const app = await start()
    expect(await outcome(app, save(from(await ticketOf(app))))).toBe('done')
    const { sourceScope } = await app.api.getReaderConfig()
    expect(app.lab.rows('SELECT scope, bookmarked FROM reader_paper_state')).toEqual([
      { scope: sourceScope, bookmarked: 1 }
    ])
    expect((await app.library.work(work(P))).value?.entry.title).toEqual({
      text: 'Daily title',
      from: { report: 'daily', date: DATE }
    })
  })

  it('is refused when the kind, the date or the paper differ', async () => {
    const app = await start()
    await put(app.folder, weeklyFile(DATE, 'json'), 'not a report')
    const ticket = await ticketOf(app)
    expect(await outcome(app, save(from(ticket, { report: 'weekly' })))).toBe('missing')
    expect(await outcome(app, save(from(ticket, { date: '2026-12-19' })))).toBe('missing')
    expect(await outcome(app, save(from(ticket, { arxivId: '2612.00002' }), '2612.00002'))).toBe(
      'missing'
    )
    expect(await outcome(app, save(from(ticket), '2612.00002'))).toBe('missing')
    expect(await outcome(app, save(from(`0.${'f'.repeat(64)}`)))).toBe('missing')
    expect(app.lab.rows('SELECT * FROM library_work')).toEqual([])
    expect(app.lab.rows('SELECT * FROM reader_paper_state')).toEqual([])
  })

  it('separates one paper and day in two folders, also while the old edition is remembered', async () => {
    const app = await start()
    await put(
      app.folder,
      dailyFile(DATE, 'json', 'Other'),
      dailyJson(DATE, [jsonPaper(P, { title: 'Other title' })])
    )
    const settings = lastSettings(app)
    const ticket = await ticketOf(app)
    await app.api.saveReaderSettings({ ...settings, dailyDir: 'Other' })
    expect(await outcome(app, save(from(ticket)))).toBe('missing')
    const other = await ticketOf(app)
    expect(other).not.toBe(ticket)
    expect(await outcome(app, save(from(other)))).toBe('done')
    expect(app.lab.rows('SELECT fallback_title FROM library_work')).toEqual([
      { fallback_title: 'Other title' }
    ])
    await app.api.saveReaderSettings(settings)
    // The first folder is open again, but its ticket belongs to an earlier configuration.
    expect(await outcome(app, save(from(ticket), P))).toBe('missing')
  })

  const lastSettings = (app: Start) => app.lab.repository.getReaderSettings()
  const dates = Array.from({ length: 60 }, (_, index) =>
    new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10)
  )
  const withDates = async (app: Start) =>
    Promise.all(
      dates.map((date) =>
        put(app.folder, dailyFile(date, 'json'), dailyJson(date, [jsonPaper(P, { title: date })]))
      )
    )

  it('stays known for 50 editions, and an older one is read again', async () => {
    const app = await start()
    await withDates(app)
    const ticket = await ticketOf(app)
    // Reading in the background does not push it out.
    for (const date of dates) await app.editions.readInBackground({ kind: 'daily', date })
    app.readReport.mockClear()
    expect(await outcome(app, save(from(ticket)))).toBe('done')
    expect(app.readReport).not.toHaveBeenCalled()
    for (const date of dates.slice(0, 50)) await ticketOf(app, 'daily', date)
    app.readReport.mockClear()
    const queue = { ...save(from(ticket)), mark: 'queued' } as LibraryChange
    expect(await outcome(app, queue)).toBe('done')
    expect(app.readReport).toHaveBeenCalledOnce()
    // Another content of the file is another edition.
    await put(
      app.folder,
      dailyFile(DATE, 'json'),
      dailyJson(DATE, [jsonPaper(P, { title: 'New' })])
    )
    expect(await outcome(app, { ...queue, value: false } as LibraryChange)).toBe('missing')
    await put(app.folder, dailyFile(DATE, 'json'), 'damaged')
    expect(await outcome(app, { ...queue, value: false } as LibraryChange)).toBe('missing')
  })

  it('is refused after another process changed the settings (R08)', async () => {
    const app = await start(new Lab(), await reports('Title of A'))
    const second = await reports('Title of B')
    const other = new Database(app.lab.path)
    const elsewhere = new ResearchRepository(other)
    const saveElsewhere = (change: Partial<ReaderSettings>) =>
      void elsewhere.saveReaderSettings({ ...elsewhere.getReaderSettings(), ...change })
    await app.library.open(false)
    const none = async () => {
      expect(app.lab.rows('SELECT * FROM library_work')).toEqual([])
      expect(await outcome(app, save(from(await ticketOf(app))))).toBe('done')
      app.lab.sql('DELETE FROM library_reader').sql('DELETE FROM reader_paper_state')
      app.lab.sql('DELETE FROM library_work')
    }

    const first = await ticketOf(app)
    saveElsewhere({ root: second })
    expect(await outcome(app, save(from(first)))).toBe('missing')
    await none()
    for (const change of [
      { format: 'json' },
      { dailyDir: 'Elsewhere' },
      { enabled: false }
    ] as const) {
      const ticket = await ticketOf(app)
      const settings = lastSettings(app)
      saveElsewhere(change)
      expect(await outcome(app, save(from(ticket)))).toBe('missing')
      saveElsewhere(settings)
      await none()
    }
    // The folder that the reader inherits from the wiki.
    saveElsewhere({ root: null })
    elsewhere.saveLlmWikiVaultPath(second)
    const inherited = await ticketOf(app)
    elsewhere.saveLlmWikiVaultPath(app.folder)
    expect(await outcome(app, save(from(inherited)))).toBe('missing')

    // After the last check outside the transaction, and before its write lock.
    const ticket = await ticketOf(app)
    const { service } = app
    const find = app.editions.findScope.bind(app.editions)
    const race = vi.spyOn(app.editions, 'findScope').mockImplementation(async () => {
      await find()
      elsewhere.saveLlmWikiVaultPath(second)
    })
    const { value } = await service.call('change', [save(from(ticket))])
    expect(value).toMatchObject({ result: 'refused', reason: 'missing' })
    race.mockRestore()
    await none()
    // Another setting does not matter.
    const kept = await ticketOf(app)
    saveElsewhere({ obsidian: true })
    expect(await outcome(app, save(from(kept)))).toBe('done')
    other.close()
  })

  it('finds the format that the page asked for', async () => {
    const app = await start()
    await withDates(app)
    const { ticket } = await app.api.readReaderReport({ kind: 'daily', date: DATE, format: 'json' })
    for (const date of dates.slice(0, 50)) await ticketOf(app, 'daily', date)
    expect(await outcome(app, save(from(String(ticket))))).toBe('done')
  })

  it('is refused when the settings change while the edition is read again', async () => {
    const app = await start()
    await withDates(app)
    const ticket = await ticketOf(app)
    for (const date of dates.slice(0, 50)) await ticketOf(app, 'daily', date)
    const settings = lastSettings(app)
    const actual = app.readReport.getMockImplementation() as NonNullable<
      ReturnType<typeof app.readReport.getMockImplementation>
    >
    app.readReport.mockImplementationOnce(async (...args) => {
      const result = await actual(...args)
      await app.reader.saveSettings({ ...settings, obsidian: !settings.obsidian })
      return result
    })
    expect(await outcome(app, save(from(ticket)))).toBe('missing')
    expect(app.lab.rows('SELECT * FROM library_work')).toEqual([])
  })

  it('writes the open source for a paper that it already has', async () => {
    const app = await start(new Lab().reader(B, P, { read: true }))
    const { sourceScope } = await app.api.getReaderConfig()
    const note = (text: string): LibraryChange => ({
      kind: 'add-note',
      key: work(P),
      origin: { kind: 'work' },
      noteId: randomUUID(),
      text
    })
    expect(await outcome(app, note('First'))).toBe('done')
    expect(app.lab.rows('SELECT scope, notes_json FROM reader_paper_state')).toEqual([
      { scope: B, notes_json: '[]' }
    ])
    app.lab.reader(String(sourceScope), P, {})
    // The settings changed, so the service asks for the open source again.
    app.reader.notifyExternalSourceChanged()
    expect(await outcome(app, note('Second'))).toBe('done')
    expect(
      app.lab.rows('SELECT notes_json FROM reader_paper_state WHERE scope = ?', String(sourceScope))
    ).toEqual([{ notes_json: '["Second"]' }])
  })
})

describe('the writes into the old tables of the same process', () => {
  it('ends the undo with a refresh that changes a content (R06)', async () => {
    const app = await start(new Lab().item('v1', { externalId: P, triage: 'saved' }))
    const undo = async () => {
      const change = { ...save({ kind: 'work' }), value: false } as LibraryChange
      const { value } = await app.library.change(change)
      return (value as { changeId: string }).changeId
    }
    const item = app.lab.repository.getDiscoveryRecord('v1')!
    const refreshed = (summary: string) => async () => {
      const ranked = { item: { ...item, summary }, score: 1, excluded: false, reasons: [] }
      app.lab.repository.upsertSourceHistoryItems([ranked], day(21))
    }
    app.refresh.mockImplementation(refreshed(item.summary))
    let id = await undo()
    await app.api.refreshSourceContent('arxiv')
    expect((await app.library.undo(id)).value).toMatchObject({ result: 'done' })
    app.refresh.mockImplementation(refreshed('Another text'))
    id = await undo()
    await app.api.refreshSourceContent('arxiv')
    expect((await app.library.undo(id)).value).toMatchObject({ reason: 'stale' })
    expect((await marks(app))?.saved).toBe(false)
  })

  it('writes no row that is damaged or belongs to another work (F04, F05)', async () => {
    const Q = '2612.00002'
    const make = async () => {
      const app = await start(
        new Lab()
          .item('v1', { externalId: P, triage: 'saved', at: day(1), seenAt: day(1) })
          .session('same', day(2), [{ id: 'v1', externalId: P, summary: 'Replacement' }])
          .session('wrong', day(3), [{ id: 'v1', externalId: Q, summary: 'Other work' }])
      )
      await app.library.open(false)
      return app
    }
    const row = (app: Start) => app.lab.rows('SELECT * FROM discovery_item')
    const wrong = await make()
    const stored = row(wrong)
    for (const write of [
      () => wrong.api.analyzeDiscoverResult('wrong', 'v1', 'codex'),
      () => wrong.api.previewLlmWikiPromotion('v1', 'wrong'),
      () => wrong.api.previewLlmWikiInboxCapture('v1', 'wrong')
    ])
      await expect(write()).rejects.toThrow()
    expect([wrong.analyzeItem, wrong.preview].map(({ mock }) => mock.calls)).toEqual([[], []])
    expect(row(wrong)).toEqual(stored)

    const app = await make()
    const other = new Database(app.lab.path)
    other.exec("UPDATE discovery_item SET triage_updated_at = 'bad'")
    other.close()
    const bad = row(app)
    const { discovery } = app
    // A refresh leaves the row and says how many, without any text of it.
    const damaged = 'Stored items left unchanged because they are damaged: 1'
    const runs = () =>
      app.lab.rows('SELECT source, status, error_message AS detail FROM source_run ORDER BY source')
    expect(await discovery.refreshSourceContent('arxiv')).toMatchObject({ status: 'fetched' })
    expect(runs()).toEqual([{ source: 'arxiv', status: 'healthy', detail: damaged }])
    await app.api.analyzeDiscoverResult('same', 'v1', 'codex')
    await app.api.previewLlmWikiPromotion('v1', 'same')
    expect(row(app).filter(({ id }) => id === 'v1')).toEqual(bad)
    expect((await app.library.open(false)).status).toMatchObject({ skipped: 1 })
  })

  it('does not update a skipped row, and shows no stored text in an error (R05, R09)', async () => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved', seenAt: day(1) })
      .session('newer', day(5), [{ id: 'v1', externalId: P, summary: 'Newer' }])
    const app = await start(lab)
    const update = (await app.api.getSavedSourceUpdate('v1'))!
    const request = {
      itemId: 'v1',
      sessionId: 'newer',
      expectedSourceHash: update.currentSourceHash,
      sourceHash: update.sourceHash
    }
    const apply = async () => (await app.api.applySavedSourceUpdate(request)).status
    lab.sql('UPDATE discover_result SET authors_json = ?', PRIVATE_TEXT)
    const answers = [await app.api.getSavedSourceUpdate('v1'), await apply()]
    expect(answers).toEqual([null, 'unavailable'])
    lab.sql("UPDATE discover_result SET authors_json = '[]'")
    lab.sql("UPDATE discovery_item SET triage_updated_at = 'never'")
    expect(await apply()).toBe('unavailable')
    expect(lab.rows('SELECT summary FROM discovery_item')).toEqual([{ summary: 'Summary of v1' }])
    lab.sql('UPDATE discovery_item SET triage_updated_at = ?', day(2))
    expect(await apply()).toBe('updated')
  })
})

describe('D26: the wiki filter', () => {
  it('expires a list when the recorded papers change, and keeps it when they do not', async () => {
    const lab = new Lab()
    for (let index = 1; index <= 60; index += 1)
      lab.reader(B, `2612.${String(index).padStart(5, '0')}`, { bookmarked: true })
    const app = await start(lab)
    const list = async (cursor: string | null) =>
      (await app.library.list({ view: 'saved', type: 'all', wiki: 'other', cursor })).value
    const first = (await list(null)) as LibraryPage
    expect(first.total).toBe(59)
    expect(((await list(first.next)) as LibraryPage).entries).toHaveLength(9)
    app.recordedIds.mockRejectedValueOnce(new Error(PRIVATE_TEXT))
    expect(await list(null)).toMatchObject({ total: 0, wikiReadable: false })
    expect(((await list(first.next)) as LibraryPage).entries).toHaveLength(9)
    app.recordedIds.mockResolvedValue(new Set([P, '2612.00002']))
    expect(await list(first.next)).toBe('expired')
  })
})

/** RM6 of M5_CONTRACT.md: the page can send anything, and only the service checks it. */
describe('a wrong request', () => {
  const origin = { kind: 'work' } as const
  const valid: { readonly [K in keyof LibraryApi]: Parameters<LibraryApi[K]> } = {
    open: [false],
    states: [[work(P)]],
    list: [{ view: 'saved', type: 'all', wiki: 'all', cursor: null }],
    work: [work(P)],
    projects: [],
    search: ['pruning', 'all'],
    retryIndex: [],
    change: [save(origin)],
    undo: [crypto.randomUUID()],
    fetchPaperInfo: [work(P)]
  }
  const wrong = { unknown: true }
  const methods = Object.entries(valid) as [keyof LibraryApi, readonly unknown[]][]

  it('names all ten methods', () =>
    expect(Object.keys(valid).sort()).toEqual(Object.keys(LIBRARY_CHANNELS).sort()))

  it.each(methods)('of %s is refused before the library is opened', async (method, args) => {
    const app = await start()
    const lists = [[wrong], [...args, wrong], ...args.map((_, index) => args.with(index, wrong))]
    for (const list of lists)
      await expect(Reflect.apply(app.library[method], undefined, list)).rejects.toThrow(
        'Invalid library request'
      )
    expect(app.lab.hasLibrary()).toBe(false)
    // The same arguments without the mistake are answered.
    await expect(Reflect.apply(app.library[method], undefined, args)).resolves.toBeDefined()
    expect(app.lab.hasLibrary()).toBe(true)
  })
})

describe('D28: errors', () => {
  it('leave no text of the input or of the database in an answer or a log', async () => {
    const logs = (['log', 'warn', 'error', 'info'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined)
    )
    const app = await start(new Lab().item('v1', { externalId: P, title: PRIVATE_TEXT }))
    await app.library.open(false)
    const errors: string[] = []
    const collect = async (call: Promise<unknown>) => {
      try {
        errors.push(JSON.stringify(await call))
      } catch (error) {
        errors.push(
          String(error),
          JSON.stringify(error),
          String((error as Error).cause),
          String((error as Error).stack)
        )
      }
    }
    await collect(app.library.work(PRIVATE_TEXT as never))
    await collect(app.library.change({ ...save({ kind: 'work' }), [PRIVATE_TEXT]: 1 } as never))
    await collect(
      Reflect.apply(app.library.open, undefined, [true, PRIVATE_TEXT]) as Promise<unknown>
    )
    await collect(app.library.undo(PRIVATE_TEXT))
    app.lab.database.exec(
      `CREATE TEMP TRIGGER fail_save BEFORE UPDATE ON main.library_work
       BEGIN SELECT RAISE(ABORT, '${PRIVATE_TEXT}'); END`
    )
    await collect(app.library.change(save({ kind: 'work' })))
    expect(errors.at(-1)).toContain('"failed","problem":"storage"')
    app.lab.sql('ALTER TABLE library_project RENAME TO library_project_gone')
    await collect(app.library.projects())
    app.lab.database.close()
    await collect(app.library.states([work(P)]))
    await collect(app.library.change(save({ kind: 'work' })))
    expect(errors.filter((text) => text.includes('Error: ')).length).toBeGreaterThanOrEqual(7)
    expect(errors.join('\n')).not.toContain(PRIVATE_TEXT)
    expect(errors.join('\n')).not.toMatch(/SQLITE|no such table|not open/iu)
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled()
      log.mockRestore()
    }
  })

  it('of the old data or a backup are only a category', async () => {
    const app = await start(
      new Lab().sql(
        'INSERT INTO reader_paper_state VALUES (?, ?, 0, 0, ?, ?, ?)',
        B,
        P,
        PRIVATE_TEXT,
        '[]',
        day(1)
      )
    )
    const reply = await app.library.open(false)
    expect(reply.status).toEqual({
      phase: 'failed',
      problem: 'old-data',
      fault: { category: 'reader-json', count: 1 }
    })
    expect(JSON.stringify(reply)).not.toContain(PRIVATE_TEXT)
  })
})
