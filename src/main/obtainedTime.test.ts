import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashAnalysisSource } from '../core/analysis/sourceSnapshot'
import { DiscoverService } from '../core/discover/discoverService'
import { day, work } from '../core/storage/library/lab.testSupport'
import type { DiscoverPlannerProvenance, DiscoverSnapshot } from '../shared/discover'
import { P, paperOf, repositoryItem, twoWindows } from './twoWindows.testSupport'

/**
 * Review A of the merged result, A1: a retry copies the results of the sources that it does not ask
 * again. A copy keeps the time at which its source gave it, or an older text replaces a newer one.
 */
const ID = `arxiv:${P}`
const at = (time: string) => vi.setSystemTime(new Date(time))
const paper = (text: string) => ({
  ...{ ...paperOf(P), publishedAt: day(1), updatedAt: day(1) },
  summary: `Structured pruning ${text}`
})
afterEach(() => void vi.useRealTimers())

async function start() {
  const app = await twoWindows()
  const { api } = app.old
  const { repository } = app.lab
  vi.useFakeTimers({ toFake: ['Date'] })
  const fetchArxiv = vi.fn(async () => [paper('FIRST')])
  const fetchGitHub = vi.fn(async () => [repositoryItem])
  const provenance = (now: Date): DiscoverPlannerProvenance => ({
    ...{ providerId: 'x', providerName: 'X', model: 'x', promptVersion: 'semantic-discover-v3' },
    ...{ personalizationApplied: false, inputHash: 'a'.repeat(64), createdAt: now.toISOString() }
  })
  const service = new DiscoverService({
    ...{ repository, fetchArxiv, fetchGitHub },
    planner: {
      plan: async (_request, now = new Date()) => ({
        plan: {
          ...{ version: 'discover-plan-v1', intentSummary: 'Pruning', rationale: 'Test' },
          arxiv: { categories: [], keywords: ['structured pruning'], excludeKeywords: [] },
          github: { keywords: ['pruning'], topics: [], languages: [] }
        },
        provenance: provenance(now)
      })
    }
  })
  const search = (time: string) => {
    at(time)
    const sources = ['arxiv', 'github'] as const
    return service.search({ intent: 'pruning', runner: 'codex', sources: [...sources] })
  }
  /** Both sources can be asked again, as after a partial answer of each. */
  const retry = (time: string, session: DiscoverSnapshot, source: 'arxiv' | 'github') => {
    at(time)
    const previous = repository.getDiscoverSnapshot(session.id)!
    const { arxiv, github } = previous.sourceOutcomes
    const partial = {
      arxiv: { ...arxiv!, status: 'partial' as const },
      github: { ...github!, status: 'partial' as const }
    }
    const sourceOutcomes = { ...previous.sourceOutcomes, ...partial }
    return service.retry({ ...previous, sourceOutcomes }, [source])
  }
  const refresh = async (time: string, text: string) => {
    at(time)
    app.steps.recentPapers = async () => [paper(text)]
    await api.refreshSourceContent('arxiv')
  }
  const save = async ({ id: sessionId }: DiscoverSnapshot) => {
    const origin = { kind: 'session' as const, sessionId, itemId: ID }
    const reply = await api.library.change({
      ...{ kind: 'mark', by: 'user', key: work(P), mark: 'saved', value: true, origin }
    })
    expect(reply.value?.result).toBe('done')
  }
  const version = async () => {
    const found = (await api.library.work(work(P))).value?.versions[0]
    return { text: found?.summary, obtainedAt: found?.obtainedAt, about: found?.about }
  }
  const update = () => api.getSavedSourceUpdate(ID)
  /** As the page confirms it. */
  const confirm = async () => {
    const found = await update()
    if (!found) return null
    const { sessionId, sourceHash, currentSourceHash: expectedSourceHash } = found
    const request = { itemId: ID, sessionId, sourceHash, expectedSourceHash }
    return (await api.applySavedSourceUpdate(request)).status
  }
  /** As the earlier version stored a session: it does not say when its sources were asked. */
  const forget = (id: string) =>
    app.lab.sql(
      `UPDATE discover_session SET provenance_json = json_remove(provenance_json, '$.obtainedAt')
       WHERE id = ?`,
      id
    )
  const uses = { api, lab: app.lab, fetchArxiv, fetchGitHub }
  return { ...uses, search, retry, refresh, save, version, update, confirm, forget }
}
type App = Awaited<ReturnType<typeof start>>
const exact = (text: string, time: string) => ({
  ...{ text: `Structured pruning ${text}`, obtainedAt: time, about: false }
})

describe('the copy of a result in a retry', () => {
  it.each([
    ['', false],
    [', also when no session says when its sources were asked', true]
  ])('does not replace what a later refresh stored%s', async (_, isOld) => {
    const app = await start()
    const first = await app.search(day(2))
    await app.refresh(day(3), 'LATER')
    await app.save(first)
    expect(await app.version()).toEqual(exact('LATER', day(3)))
    let last = first
    if (isOld) app.forget(first.id)
    for (const number of [4, 5, 6]) {
      last = await app.retry(day(number), last, 'github')
      if (isOld) app.forget(last.id)
      expect(last).toMatchObject({ createdAt: day(number), counts: { total: 2, arxiv: 1 } })
      expect(last.items.find(({ id }) => id === ID)?.summary).toContain('FIRST')
      expect(await app.update()).toBeNull()
    }
    expect(app.fetchArxiv).toHaveBeenCalledOnce()
    // Also not for a page that asks for the copy by its session.
    const row = app.lab.rows('SELECT * FROM discovery_item WHERE id = ?', ID)
    const forced = { itemId: ID, sessionId: last.id, sourceHash: 'b'.repeat(64) }
    const stored = app.lab.repository.getDiscoveryItem(ID)!
    const expectedSourceHash = hashAnalysisSource(stored)
    const reply = await app.api.applySavedSourceUpdate({ ...forced, expectedSourceHash })
    expect(reply.status).toBe('unchanged')
    expect(app.lab.rows('SELECT * FROM discovery_item WHERE id = ?', ID)).toEqual(row)
  })

  it('has the time of its search in the library, and the session has its own', async () => {
    const app = await start()
    const again = await app.retry(day(4), await app.search(day(2)), 'github')
    const last = await app.retry(day(5), again, 'github')
    await app.save(last)
    expect(await app.version()).toEqual(exact('FIRST', day(2)))
    const sessions = 'SELECT created_at FROM discover_session ORDER BY created_at'
    expect(app.lab.rows(sessions)).toEqual([2, 4, 5].map((n) => ({ created_at: day(n) })))
    expect(app.lab.rows('SELECT count(*) AS n FROM discover_result')).toEqual([{ n: 6 }])
  })

  it('is no candidate before a later search', async () => {
    const app = await start()
    const first = await app.search(day(2))
    await app.save(first)
    app.fetchArxiv.mockResolvedValue([paper('NEW')])
    const { id: sessionId } = await app.search(day(3))
    await app.retry(day(4), first, 'github')
    expect(await app.update()).toMatchObject({ sessionId, retrievedAt: day(3) })
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('NEW', day(3)))
    expect(await app.update()).toBeNull()
  })
})

describe('a result that a retry asked for', () => {
  it('replaces the saved record, also with a text that was found before', async () => {
    const app = await start()
    const first = await app.search(day(2))
    await app.refresh(day(3), 'LATER')
    await app.save(first)
    const again = await app.retry(day(4), first, 'arxiv')
    await app.retry(day(5), again, 'github')
    expect(await app.update()).toMatchObject({ retrievedAt: day(4) })
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('FIRST', day(4)))
  })

  it('gives its time to the copy of the next retry, when the text is as before', async () => {
    const app = await start()
    const again = await app.retry(day(4), await app.search(day(2)), 'arxiv')
    await app.save(await app.retry(day(6), await app.retry(day(5), again, 'github'), 'github'))
    expect(await app.version()).toEqual(exact('FIRST', day(4)))
  })
})

/** Nothing is guessed: such a result is no update, and its first storage has no exact time. */
describe('a result whose session does not say when its source was asked', () => {
  /** The earlier version stored this search: the source gave `text`. */
  const earlier = async (app: App, time: string, text: string, previous?: DiscoverSnapshot) => {
    app.fetchArxiv.mockResolvedValue([paper(text)])
    const session = previous ? await app.retry(time, previous, 'arxiv') : await app.search(time)
    app.forget(session.id)
    return session
  }

  it('is no update, also when its text is new', async () => {
    const app = await start()
    const first = await app.search(day(2))
    await app.save(first)
    const again = await earlier(app, day(4), 'NEW', first)
    await app.retry(day(5), again, 'github')
    expect(await app.update()).toBeNull()
    // The source is asked again, and gives the same text.
    await app.search(day(6))
    expect(await app.update()).toMatchObject({ retrievedAt: day(6) })
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('NEW', day(6)))
  })

  it.each([
    ['the earlier version saved it', true],
    ['this version saved it', false]
  ])('is not replaced by the text between, when %s', async (_, isOldSave) => {
    const app = await start()
    const first = await earlier(app, day(2), 'A')
    const middle = await earlier(app, day(3), 'B', first)
    const last = await earlier(app, day(4), 'A', middle)
    if (isOldSave) app.lab.repository.saveDiscoverResult(last.id, ID, day(4))
    else await app.save(last)
    expect(await app.version()).toMatchObject({ text: 'Structured pruning A', about: true })
    expect(app.lab.rows('SELECT obtained_at, obtained_hash FROM library_item')).toEqual([
      { obtained_at: null, obtained_hash: null }
    ])
    // Another retry of this version copies it, and knows no more.
    await app.retry(day(5), last, 'github')
    expect(await app.update()).toBeNull()
    app.fetchArxiv.mockResolvedValue([paper('C')])
    await app.search(day(6))
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('C', day(6)))
  })

  it.each([
    ['is complete', ''],
    ['has no such row', 'DELETE FROM discover_result WHERE session_id = ?'],
    [
      'has a damaged provenance',
      "UPDATE discover_session SET provenance_json = 'broken' WHERE id = ?"
    ],
    [
      'has another number there',
      "UPDATE discover_result SET external_id = '2612.09999' WHERE session_id = ?"
    ],
    [
      'has another source there',
      "UPDATE discover_result SET source = 'folo:64' WHERE session_id = ?"
    ]
  ])('replaces nothing as a copy, when its first session %s', async (_, sql) => {
    const app = await start()
    const first = await earlier(app, day(2), 'EARLY')
    await app.refresh(day(3), 'LATER')
    await app.save(first)
    let last = await app.retry(day(4), first, 'github')
    app.forget(last.id)
    last = await app.retry(day(5), last, 'github')
    if (sql) app.lab.sql(sql, first.id)
    await app.retry(day(6), last, 'github')
    expect(await app.update()).toBeNull()
    expect(await app.version()).toEqual(exact('LATER', day(3)))
  })

  it('is a copy of a session that was damaged during the retry, which still ends', async () => {
    const app = await start()
    const first = await app.search(day(2))
    app.fetchGitHub.mockImplementationOnce(async () => {
      const damage = "UPDATE discover_session SET provenance_json = 'broken' WHERE id = ?"
      app.lab.sql(damage, first.id)
      return [repositoryItem]
    })
    await app.save(await app.retry(day(4), first, 'github'))
    expect(await app.version()).toMatchObject({ text: 'Structured pruning FIRST', about: true })
  })

  it('counts for the saved text, so that a known text before it is no update', async () => {
    const app = await start()
    const first = await app.search(day(2))
    await app.save(first)
    app.fetchArxiv.mockResolvedValue([paper('B')])
    await app.search(day(3))
    expect(await app.update()).toMatchObject({ retrievedAt: day(3) })
    await earlier(app, day(4), 'FIRST')
    expect(await app.update()).toBeNull()
    // The estimate is only for the comparison.
    expect(await app.version()).toEqual(exact('FIRST', day(2)))
    app.fetchArxiv.mockResolvedValue([paper('B')])
    await app.search(day(5))
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('B', day(5)))
  })
})

/** A2: a refresh gives its time to every version that it writes. */
describe('a text that the source had before', () => {
  it('has the time of the last refresh that brought it', async () => {
    const app = await start()
    const first = await app.search(day(2))
    const origin = { kind: 'session' as const, sessionId: first.id, itemId: ID }
    const key = work(P)
    await app.api.library.change({
      ...{ kind: 'mark', by: 'user', key, mark: 'queued', value: true, origin }
    })
    app.fetchArxiv.mockResolvedValue([paper('B')])
    await app.search(day(3))
    await app.refresh('2026-12-03T12:00:00.000Z', 'C')
    expect(await app.version()).toEqual(exact('C', '2026-12-03T12:00:00.000Z'))
    await app.refresh(day(4), 'FIRST')
    await app.save(first)
    expect(await app.version()).toEqual(exact('FIRST', day(4)))
    expect(await app.update()).toBeNull()
    // A search after it still replaces the record.
    await app.search(day(5))
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('B', day(5)))
  })
})

/** The copies of retries are the newest sessions, and say nothing about the newest text. */
describe('a result behind more than 500 later sessions', () => {
  it('still counts for the saved text, and a later text is still an update', async () => {
    const app = await start()
    await app.save(await app.search(day(2)))
    app.fetchArxiv.mockResolvedValue([paper('B')])
    const other = await app.search(day(3))
    expect(await app.update()).toMatchObject({ retrievedAt: day(3) })
    app.fetchArxiv.mockResolvedValue([paper('FIRST')])
    const same = await app.search(day(4))
    for (let count = 0; count < 501; count += 1) await app.retry(day(5), other, 'github')
    expect(await app.update()).toBeNull()
    expect(await app.version()).toEqual(exact('FIRST', day(2)))
    app.fetchArxiv.mockResolvedValue([paper('C')])
    const { id: sessionId } = await app.search(day(6))
    for (let count = 0; count < 501; count += 1) await app.retry(day(7), same, 'github')
    expect(await app.update()).toMatchObject({ sessionId, retrievedAt: day(6) })
    expect(await app.confirm()).toBe('updated')
    expect(await app.version()).toEqual(exact('C', day(6)))
  })
})
