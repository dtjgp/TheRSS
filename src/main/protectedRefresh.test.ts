import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { hashAnalysisSource } from '../core/analysis/sourceSnapshot'
import { DiscoveryService } from '../core/discovery/discoveryService'
import { readRecord } from '../core/storage/library/entries'
import { Lab, day, work } from '../core/storage/library/lab.testSupport'
import type { DiscoverSnapshot } from '../shared/discover'
import type { DiscoveryItem } from '../shared/discovery'
import { createProtectedRefresh } from './protectedRefresh'

/** S5: the refresh of one source brings the same IDs with another title and another summary. */
const SAVED = '2612.00001'
const DISMISSED = '2612.00002'
const ANALYSED = '2612.00003'
const PLAIN = '2612.00004'
const LATE = '2612.00005'
const NEW = '2612.00006'
const STORED = [SAVED, DISMISSED, ANALYSED, PLAIN, LATE]
const KEPT = [SAVED, DISMISSED, ANALYSED, LATE]
const NOW = new Date(day(22))
const always = () => true

const found = (id: string): DiscoveryItem => ({
  ...{ id, externalId: id, source: 'arxiv', kind: 'paper', title: `Refreshed title of ${id}` },
  ...{ summary: `Refreshed summary of ${id}`, url: `https://example.test/new/${id}` },
  ...{ publishedAt: day(21), updatedAt: day(21), authors: ['N. New'], categories: ['cs.LG'] },
  ...{ topics: ['new'], language: 'en', stars: 3, metrics: {} }
})

/** What happens between the request of the source and its answer. */
function start(during: (lab: Lab) => void = () => undefined, items = [...STORED, NEW]) {
  const lab = new Lab()
  for (const id of STORED) lab.item(id, { published: day(21) })
  lab.open()
  lab.repository.guardOldWrites(lab.library.oldWrite)
  lab.mark(SAVED, 'saved', true)
  lab.mark(DISMISSED, 'saved', true)
  lab.mark(DISMISSED, 'dismissed', true)
  const hash = hashAnalysisSource(lab.repository.getDiscoveryItem(ANALYSED)!)
  const analysis = lab.analysis('current', ANALYSED).analysis('stale', ANALYSED)
  analysis.sql("UPDATE analysis_artifact SET source_hash = ? WHERE id = 'current'", hash)
  const fetchArxivRecent = vi.fn(async () => {
    during(lab)
    return items.map(found)
  })
  const discovery = new DiscoveryService(lab.repository, {
    fetchArxivRecent,
    configuredDefinitions: []
  })
  return { lab, discovery, fetchArxivRecent, refresh: createProtectedRefresh(discovery) }
}
const row = (lab: Lab, id: string) => lab.rows('SELECT * FROM discovery_item WHERE id = ?', id)[0]
const rows = (lab: Lab, ids: readonly string[]) => ids.map((id) => row(lab, id))
/** The marks, the text and every analysis with its "current" or "stale". */
const shown = (lab: Lab, ids: readonly string[]) =>
  ids.map((id) => [
    lab.state(id),
    lab.library.read(() => readRecord(lab.library.tables, work(id))).value
  ])
const obtained = (lab: Lab, id: string) =>
  lab.rows('SELECT * FROM library_item WHERE item_id = ?', id)[0]
const saveLate = (lab: Lab) => void lab.mark(LATE, 'saved', true)

describe('S5: the refresh of one source', () => {
  it('is ready', () => expect(start().refresh.isReady).toBe(true))

  it('leaves saved and analysed records and one that was saved meanwhile as they are', async () => {
    let before: unknown
    const { lab, refresh } = start((now) => {
      saveLate(now)
      before = [rows(now, KEPT), shown(now, KEPT)]
    })
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    const snapshot = await refresh.refresh('arxiv', {}, always).finally(() => vi.useRealTimers())
    expect([rows(lab, KEPT), shown(lab, KEPT)]).toEqual(before)
    expect(JSON.stringify(shown(lab, [ANALYSED]))).toContain('"freshness":"current"')
    expect(JSON.stringify(shown(lab, [ANALYSED]))).toContain('"freshness":"stale"')
    // The other records of the same answer are stored.
    expect(rows(lab, [PLAIN, NEW])).toMatchObject(
      [PLAIN, NEW].map((id) => ({
        ...{ title: `Refreshed title of ${id}`, summary: `Refreshed summary of ${id}` },
        ...{ url: `https://example.test/new/${id}`, authors_json: '["N. New"]', stars: 3 }
      }))
    )
    expect(snapshot).toMatchObject({ status: 'fetched', returnedCount: 6, rejectedCount: 0 })
    expect(new Map(snapshot.items.map(({ id, title }) => [id, title]))).toEqual(
      new Map([
        ...KEPT.map((id) => [id, `Title of ${id}`] as const),
        ...[PLAIN, NEW].map((id) => [id, `Refreshed title of ${id}`] as const)
      ])
    )
    expect(lab.rows('SELECT source, status, error_message, result_count FROM source_run')).toEqual([
      { source: 'arxiv', status: 'healthy', error_message: null, result_count: 6 }
    ])
    // The old Today is another count.
    expect(lab.rows('SELECT * FROM source_search_event')).toEqual([])
  })

  it('gives its time to each version that it writes, and to no other', async () => {
    const { lab } = start()
    // The row of this record is damaged, and the stored one of the other is another paper.
    lab.item('2612.00007', { summary: 'Damaged' }).item('2612.00008', { externalId: '2612.00009' })
    lab.sql(
      "UPDATE discovery_item SET triage_state = 'dismissed', triage_updated_at = 'bad' WHERE id = '2612.00007'"
    )
    const others = [...KEPT, '2612.00007', '2612.00008']
    lab.state(NEW)
    const before = others.filter((id) => id !== LATE).map((id) => obtained(lab, id))
    const again = [...STORED, NEW, '2612.00007', '2612.00008'].map(found)
    const discovery = new DiscoveryService(lab.repository, {
      fetchArxivRecent: async () => {
        saveLate(lab)
        return [...again, { ...found(NEW), title: 'The last one of the same ID' }]
      }
    })
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    await createProtectedRefresh(discovery)
      .refresh('arxiv', {}, always)
      .finally(() => vi.useRealTimers())
    expect(others.filter((id) => id !== LATE).map((id) => obtained(lab, id))).toEqual(before)
    expect(obtained(lab, LATE)).toMatchObject({ obtained_at: null })
    for (const id of [PLAIN, NEW])
      expect(shown(lab, [id])).toMatchObject([
        [{}, { versions: [{ obtainedAt: day(22), about: false }] }]
      ])
    expect(row(lab, NEW)).toMatchObject({ title: 'The last one of the same ID' })
    // The takeover of the next read has nothing to change.
    const stored = lab.newRows()
    lab.state(NEW)
    expect(lab.newRows()).toEqual(stored)
  })

  it('also protects what another program saved or dismissed meanwhile', async () => {
    const { lab, refresh } = start((now) => {
      const other = new Database(now.path)
      const set = other.prepare(
        'UPDATE discovery_item SET triage_state = ?, triage_updated_at = ? WHERE id = ?'
      )
      set.run('saved', day(20), LATE)
      set.run('dismissed', day(20), SAVED)
      other.close()
    })
    await refresh.refresh('arxiv', {}, always)
    expect(rows(lab, [SAVED, LATE])).toMatchObject([
      { title: `Title of ${SAVED}`, triage_state: 'dismissed' },
      { title: `Title of ${LATE}`, triage_state: 'saved' }
    ])
  })

  it('updates a record again when it is neither saved nor analysed any more', async () => {
    const { lab, refresh } = start((now) => {
      now.mark(SAVED, 'saved', false)
      now.mark(PLAIN, 'dismissed', true)
    })
    await refresh.refresh('arxiv', {}, always)
    expect(rows(lab, [SAVED, PLAIN])).toMatchObject([
      { title: `Refreshed title of ${SAVED}` },
      { title: `Refreshed title of ${PLAIN}`, triage_state: 'dismissed' }
    ])
  })

  it('still counts a damaged row, whether it is saved or not', async () => {
    const { lab, refresh } = start((now) =>
      now.sql("UPDATE discovery_item SET triage_updated_at = 'bad' WHERE id = ?", SAVED)
    )
    await refresh.refresh('arxiv', {}, always)
    expect(row(lab, SAVED)).toMatchObject({ title: `Title of ${SAVED}`, triage_updated_at: 'bad' })
    expect(lab.rows('SELECT error_message FROM source_run')).toEqual([
      { error_message: 'Stored items left unchanged because they are damaged: 1' }
    ])
  })

  it('of the old interface still updates every record', async () => {
    const { lab, discovery } = start(saveLate)
    await discovery.refreshSourceContent('arxiv', { now: NOW })
    for (const id of STORED) {
      expect(row(lab, id)).toMatchObject({ title: `Refreshed title of ${id}` })
      expect(obtained(lab, id)).toMatchObject({ obtained_at: null, obtained_hash: null })
    }
    expect(obtained(lab, NEW)).toBeUndefined()
  })

  it('is refused before any request when the library cannot be used', async () => {
    const { lab, refresh, fetchArxivRecent } = start()
    const before = lab.oldRows()
    lab.repository.guardOldWrites(() => {
      throw new Error('The library is not ready. Nothing was saved.')
    })
    await expect(refresh.refresh('arxiv', {}, always)).rejects.toThrow('The library is not ready')
    // Without any library the old refresh works, but nobody knows which records are saved.
    lab.reconnect()
    const discovery = new DiscoveryService(lab.repository, { fetchArxivRecent })
    await expect(createProtectedRefresh(discovery).refresh('arxiv', {}, always)).rejects.toThrow(
      'There is no library'
    )
    expect(fetchArxivRecent).not.toHaveBeenCalled()
    expect(lab.oldRows()).toBe(before)
  })

  it('stores nothing for a window that was closed meanwhile', async () => {
    let isOpen = true
    const { lab, refresh, fetchArxivRecent } = start(() => {
      isOpen = false
    })
    const before = lab.oldRows()
    await expect(refresh.refresh('arxiv', {}, () => isOpen)).rejects.toThrow('Nothing was saved')
    expect(fetchArxivRecent).toHaveBeenCalledOnce()
    expect(lab.oldRows()).toBe(before)
  })

  it('does nothing at all for a window that was closed before', async () => {
    const { lab, refresh, fetchArxivRecent } = start()
    // The takeover of this old mark would be a write too.
    lab.sql("UPDATE discovery_item SET triage_state = 'saved' WHERE id = ?", PLAIN)
    const before = [lab.oldRows(), lab.newRows()]
    const read = vi.spyOn(lab.repository, 'getInterestProfile')
    await expect(refresh.refresh('arxiv', {}, () => false)).rejects.toThrow('Nothing was saved')
    expect(read).not.toHaveBeenCalled()
    expect(fetchArxivRecent).not.toHaveBeenCalled()
    expect([lab.oldRows(), lab.newRows()]).toEqual(before)
  })

  it.each([
    [
      'its status cannot be stored',
      `CREATE TEMP TRIGGER no_status BEFORE INSERT ON source_run WHEN NEW.status = 'healthy'
       BEGIN SELECT RAISE(ABORT, 'Synthetic status failure'); END`,
      'Synthetic status failure'
    ],
    [
      'the list cannot be read',
      `UPDATE discovery_item SET reasons_json = 'broken' WHERE id = '${SAVED}'`,
      'invalid string list'
    ]
  ])('changes no record when %s', async (_name, sql, problem) => {
    const { lab, refresh } = start()
    lab.database.exec(sql)
    const before = lab.rows('SELECT * FROM discovery_item ORDER BY id')
    const times = lab.rows('SELECT * FROM library_item ORDER BY item_id')
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    await expect(
      refresh.refresh('arxiv', {}, always).finally(() => vi.useRealTimers())
    ).rejects.toThrow(problem)
    expect(lab.rows('SELECT * FROM discovery_item ORDER BY id')).toEqual(before)
    expect(lab.rows('SELECT * FROM library_item ORDER BY item_id')).toEqual(times)
    expect(lab.rows('SELECT status, result_count FROM source_run')).toEqual([
      { status: 'failed', result_count: null }
    ])
  })

  describe('at the same time as another one', () => {
    /** Each request waits for its own answer. */
    const startWaiting = () => {
      const { lab } = start()
      const answers: ((title: string) => void)[] = []
      const fetchArxivRecent = vi.fn(
        () =>
          new Promise<DiscoveryItem[]>((resolve) =>
            answers.push((title) => resolve([{ ...found(PLAIN), title }]))
          )
      )
      const discovery = new DiscoveryService(lab.repository, { fetchArxivRecent })
      return { lab, answers, fetchArxivRecent, refresh: createProtectedRefresh(discovery).refresh }
    }

    it('is refused without a request, and works again after the end of the first', async () => {
      const { lab, answers, fetchArxivRecent, refresh } = startWaiting()
      const first = refresh('arxiv', {}, always)
      await expect(refresh('arxiv', {}, always)).rejects.toThrow('Another refresh')
      await expect(refresh('folo:64', {}, always)).rejects.toThrow('Another refresh')
      expect(fetchArxivRecent).toHaveBeenCalledOnce()
      expect(lab.rows('SELECT * FROM source_run')).toEqual([])
      answers[0]!('First')
      await first
      expect(row(lab, PLAIN)).toMatchObject({ title: 'First' })
      const next = refresh('arxiv', {}, always)
      answers[1]!('Next')
      await next
      expect(row(lab, PLAIN)).toMatchObject({ title: 'Next' })
    })

    it('works again after a failure', async () => {
      const { lab, discovery, fetchArxivRecent } = start()
      const { refresh } = createProtectedRefresh(discovery)
      fetchArxivRecent.mockRejectedValueOnce(new Error('Synthetic failure'))
      await expect(refresh('arxiv', {}, always)).rejects.toThrow('Synthetic failure')
      await refresh('arxiv', {}, always)
      expect(row(lab, PLAIN)).toMatchObject({ title: `Refreshed title of ${PLAIN}` })
    })

    it('takes the place of one whose window was closed, which then frees nothing', async () => {
      const { lab, answers, refresh } = startWaiting()
      let isOpen = true
      const old = refresh('arxiv', {}, () => isOpen)
      isOpen = false
      const current = refresh('arxiv', {}, always)
      answers[0]!('Old window')
      await expect(old).rejects.toThrow('Nothing was saved')
      await expect(refresh('arxiv', {}, always)).rejects.toThrow('Another refresh')
      answers[1]!('New window')
      await current
      expect(row(lab, PLAIN)).toMatchObject({ title: 'New window' })
    })
  })

  it('keeps the earlier content after a failure, and says so', async () => {
    const { lab, refresh } = start(() => {
      throw new Error('Synthetic failure')
    })
    const before = rows(lab, STORED)
    await expect(refresh.refresh('arxiv', {}, always)).rejects.toThrow('Synthetic failure')
    expect(rows(lab, STORED)).toEqual(before)
    expect(lab.rows('SELECT status FROM source_run')).toEqual([{ status: 'failed' }])
  })

  it('gives the keys of the sources to the request', async () => {
    const seen = vi.fn(async (..._args: unknown[]) => ({ items: [], rejectedCount: 0 }))
    const { lab } = start()
    const discovery = new DiscoveryService(lab.repository, { fetchConfiguredSource: seen })
    const keys = { huggingFaceToken: 'synthetic-token' }
    await createProtectedRefresh(discovery).refresh('folo:64', keys, always)
    expect(seen.mock.calls[0]![2]).toMatchObject(keys)
  })

  it('and a search after it leave the saved record as it is', async () => {
    const { lab, refresh } = start(saveLate)
    await refresh.refresh('arxiv', {}, always)
    const before = [rows(lab, KEPT), shown(lab, KEPT)]
    const items = KEPT.map((id) => ({
      ...{ ...found(id), title: `Searched ${id}`, score: 9, reasons: ['match'], saved: false }
    }))
    lab.repository.saveDiscoverSnapshot({
      ...{ id: 'search', intent: 'Synthetic', runner: 'codex', status: 'completed' },
      ...{ createdAt: day(23), plan: {}, provenance: {}, sourceOutcomes: {}, items }
    } as unknown as DiscoverSnapshot)
    expect(lab.rows('SELECT title FROM discover_result')).toHaveLength(KEPT.length)
    expect([rows(lab, KEPT), shown(lab, KEPT)]).toEqual(before)
  })
})
