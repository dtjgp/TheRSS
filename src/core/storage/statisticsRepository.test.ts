import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiscoverPlannerProvenance, DiscoverPlan } from '../../shared/discover'
import type { DiscoveryItem } from '../../shared/discovery'
import { statisticsResultSchema, type StatisticsQuery } from '../../shared/unifiedSettings'
import { DiscoverService } from '../discover/discoverService'
import { Lab } from './library/lab.testSupport'
import { readStatistics } from './statisticsRepository'

/** T1 and T2: the numbers of the statistics page, counted from synthetic rows. */
const NOW = new Date('2026-12-30T12:00:00.000Z')
const at = (day: string, time = '12:00:00') => `2026-12-${day}T${time}.000Z`
const items = (...ids: string[]) => ids.map((id) => ({ id }))

function read(lab: Lab, days: StatisticsQuery['days'] = 7, now = NOW) {
  const statistics = readStatistics(lab.database, now, days)
  // The main process and the page refuse a reply that does not fit.
  expect(statisticsResultSchema.safeParse({ status: 'ready', statistics }).success).toBe(true)
  // Every total is the sum of its days, and the sources add up to the results.
  const sum = (field: 'searches' | 'results' | 'analyses' | 'legacyToday') =>
    statistics.days.reduce((total, day) => total + day[field], 0)
  expect(statistics.days).toHaveLength(days)
  expect(statistics.inRange).toEqual({
    ...{ searches: sum('searches'), results: sum('results'), analyses: sum('analyses') }
  })
  expect(statistics.sources.reduce((total, { results }) => total + results, 0)).toBe(
    statistics.inRange.results
  )
  if (statistics.legacyToday) expect(statistics.legacyToday.inRange).toBe(sum('legacyToday'))
  else expect(sum('legacyToday')).toBe(0)
  return statistics
}
type Read = ReturnType<typeof read>
/** The days that have anything, as `day searches/results/analyses/legacy`. */
const busy = ({ days }: Read) =>
  days
    .filter((day) => day.searches + day.results + day.analyses + day.legacyToday > 0)
    .map((day) => `${day.date} ${day.searches}/${day.results}/${day.analyses}/${day.legacyToday}`)

const legacy = (lab: Lab, completedAt: string, count: number, status = 'healthy') =>
  lab.sql(
    `INSERT INTO source_search_event(source, status, completed_at, result_count)
     VALUES ('arxiv', ?, ?, ?)`,
    ...[status, completedAt, count]
  )
const analysed = (lab: Lab, id: string, itemId: string, createdAt: string) =>
  lab
    .analysis(id, itemId)
    .sql('UPDATE analysis_artifact SET created_at = ? WHERE id = ?', createdAt, id)

afterEach(() => vi.unstubAllEnvs())

describe('T2: the counts', () => {
  it('of an empty database are zero, and every day is there', () => {
    const statistics = read(new Lab())
    expect(statistics).toEqual({
      ...{ generatedAt: NOW.toISOString(), sources: [], legacyToday: null },
      days: ['24', '25', '26', '27', '28', '29', '30'].map((day) => ({
        ...{ date: `2026-12-${day}`, searches: 0, results: 0, analyses: 0, legacyToday: 0 }
      })),
      inRange: { searches: 0, results: 0, analyses: 0 },
      allTime: { searches: 0, results: 0, analyses: 0, analyzedPapers: 0 }
    })
  })

  it('add up in the range and count all other days only in the total of all time', () => {
    const lab = new Lab()
      .item('p1')
      .item('g1', { source: 'github', kind: 'repository' })
      .session('old', at('23'), items('p1', 'p2'))
      .session('first', at('24'), items('p1'))
      .session('last', at('30'), items('p1', 'p2', 'p3'))
    // The same paper counts in each search, and each analysis of the same paper counts.
    analysed(lab, 'a1', 'p1', at('23'))
    analysed(lab, 'a2', 'p1', at('30'))
    analysed(lab, 'a3', 'p1', at('30'))
    analysed(lab, 'a4', 'g1', at('29'))
    expect(busy(read(lab))).toEqual([
      '2026-12-24 1/1/0/0',
      '2026-12-29 0/0/1/0',
      '2026-12-30 1/3/2/0'
    ])
    expect(read(lab)).toMatchObject({
      inRange: { searches: 2, results: 4, analyses: 3 },
      allTime: { searches: 3, results: 6, analyses: 4, analyzedPapers: 1 }
    })
    expect(read(lab, 30).inRange).toEqual({ searches: 3, results: 6, analyses: 4 })
    expect(read(lab, 90).days[0]!.date).toBe('2026-10-02')
  })

  it('leave out an analysis whose item is gone', () => {
    const lab = analysed(new Lab().item('p1'), 'a1', 'p1', at('30'))
    lab.database.pragma('foreign_keys = OFF')
    lab.sql("DELETE FROM discovery_item WHERE id = 'p1'")
    expect(read(lab).allTime).toMatchObject({ analyses: 0, analyzedPapers: 0 })
  })

  it('of the sources go from many to few, then in the fixed order, unknown ones last', () => {
    const from = (source: string, ...ids: string[]) =>
      ids.map((id) => ({ id: `${source}-${id}`, source, kind: 'article' }))
    const lab = new Lab()
      .session('before', at('20'), from('folo:79', 'a', 'b', 'c', 'd', 'e'))
      .session('one', at('29'), [
        ...from('zz-gone', 'a'),
        ...from('aa-gone', 'a'),
        ...from('folo:64', 'a'),
        ...from('github', 'a')
      ])
      .session('two', at('30'), [...from('arxiv', 'a'), ...from('folo:182', 'a', 'b')])
    expect(read(lab).sources).toEqual([
      { source: 'folo:182', results: 2 },
      { source: 'arxiv', results: 1 },
      { source: 'github', results: 1 },
      { source: 'folo:64', results: 1 },
      { source: 'aa-gone', results: 1 },
      { source: 'zz-gone', results: 1 }
    ])
    expect(read(lab, 30).sources[0]).toEqual({ source: 'folo:79', results: 5 })
  })
})

describe('T2: what is a search', () => {
  const plan: DiscoverPlan = {
    version: 'discover-plan-v1',
    intentSummary: 'Synthetic',
    arxiv: { categories: ['cs.LG'], keywords: ['pruning'], excludeKeywords: [] },
    github: { keywords: ['pruning'], topics: [], languages: [] },
    rationale: 'Synthetic'
  }
  const provenance: DiscoverPlannerProvenance = {
    ...{ providerId: 'local-agent:codex', providerName: 'Codex CLI', model: 'codex-cli' },
    ...{ promptVersion: 'semantic-discover-v3', personalizationApplied: false },
    ...{ inputHash: 'a'.repeat(64), createdAt: at('30') }
  }
  const found = (id: string, source: 'arxiv' | 'github'): DiscoveryItem => ({
    ...{ id, source, kind: source === 'arxiv' ? 'paper' : 'repository', externalId: id },
    ...{ title: 'Structured pruning', summary: 'pruning', url: `https://example.test/${id}` },
    ...{ publishedAt: at('20'), updatedAt: at('20'), authors: [], categories: ['cs.LG'] },
    ...{ topics: [], language: null, stars: null, metrics: {} }
  })
  const request = {
    ...{
      intent: 'pruning',
      runner: 'codex' as const,
      sources: ['arxiv' as const, 'github' as const]
    }
  }

  it('counts stored failures, cancellations and retries, but no failed or canceled plan', async () => {
    const lab = new Lab()
    const makePlan = vi.fn(async () => ({ plan, provenance }))
    const fetchArxiv = vi.fn(async () => [found('p1', 'arxiv'), found('p2', 'arxiv')])
    const fetchGitHub = vi.fn(async () => [found('g1', 'github')])
    let sessions = 0
    const discover = new DiscoverService({
      ...{ planner: { plan: makePlan }, repository: lab.repository, fetchArxiv, fetchGitHub },
      createSessionId: () => `session-${(sessions += 1)}`
    })
    const options = { now: NOW }

    makePlan.mockRejectedValueOnce(new Error('No plan'))
    await expect(discover.search(request, options)).rejects.toThrow('No plan')
    const planning = new AbortController()
    makePlan.mockImplementationOnce(async () => {
      planning.abort()
      return { plan, provenance }
    })
    await expect(
      discover.search(request, { ...options, signal: planning.signal })
    ).rejects.toThrow()
    expect(read(lab).allTime).toMatchObject({ searches: 0, results: 0 })

    fetchGitHub.mockRejectedValueOnce(new Error('Synthetic failure'))
    const partial = await discover.search(request, options)
    expect(partial.status).toBe('partial')
    expect(read(lab).inRange).toMatchObject({ searches: 1, results: 2 })

    // The new session has the two earlier results together with the new one.
    expect((await discover.retry(partial, ['github'], options)).items).toHaveLength(3)
    expect(read(lab).inRange).toMatchObject({ searches: 2, results: 5 })

    fetchArxiv.mockRejectedValueOnce(new Error('Synthetic failure'))
    fetchGitHub.mockRejectedValueOnce(new Error('Synthetic failure'))
    expect((await discover.search(request, options)).status).toBe('failed')
    const searching = new AbortController()
    fetchArxiv.mockImplementationOnce(async () => {
      searching.abort()
      return []
    })
    const canceled = await discover.search(request, { ...options, signal: searching.signal })
    expect(canceled.status).toBe('canceled')
    expect(read(lab)).toMatchObject({
      inRange: { searches: 4, results: 5, analyses: 0 },
      sources: [
        { source: 'arxiv', results: 4 },
        { source: 'github', results: 1 }
      ]
    })
  })
})

describe('T2: the days', () => {
  const inZone = (zone: string) => vi.stubEnv('TZ', zone)

  it('begin at midnight of this computer', () => {
    inZone('Asia/Shanghai')
    const lab = new Lab()
      .session('before', '2026-12-29T15:59:59.999Z', items('a'))
      .session('after', '2026-12-29T16:00:00.000Z', items('a', 'b'))
    expect(busy(read(lab))).toEqual(['2026-12-29 1/1/0/0', '2026-12-30 1/2/0/0'])
    // The first moment of the range, and the last one before it.
    const edges = new Lab()
      .session('outside', '2026-12-23T15:59:59.999Z', items('a'))
      .session('inside', '2026-12-23T16:00:00.000Z', items('a'))
    expect(busy(read(edges))).toEqual(['2026-12-24 1/1/0/0'])
  })

  it.each([
    [
      'of 23 hours',
      '2026-03-30T10:00:00.000Z',
      '2026-03-28T23:00:00.000Z',
      '2026-03-29T21:59:59.999Z',
      '2026-03-29'
    ],
    [
      'of 25 hours',
      '2026-10-26T10:00:00.000Z',
      '2026-10-24T22:00:00.000Z',
      '2026-10-25T22:59:59.999Z',
      '2026-10-25'
    ]
  ])('are whole when the clock changes, on a day %s', (_name, now, first, last, date) => {
    inZone('Europe/Rome')
    const lab = new Lab().session('first', first, items('a')).session('last', last, items('a'))
    const statistics = read(lab, 30, new Date(now))
    expect(busy(statistics)).toEqual([`${date} 2/2/0/0`])
    expect(new Set(statistics.days.map((day) => day.date)).size).toBe(30)
  })

  it('exist also where a day has no midnight', () => {
    // On 2018-11-04 the clock went from 23:59 to 01:00.
    inZone('America/Sao_Paulo')
    const lab = new Lab().session('one', '2018-11-04T03:00:00.000Z', items('a'))
    const statistics = read(lab, 7, new Date('2018-11-06T12:00:00.000Z'))
    expect(busy(statistics)).toEqual(['2018-11-04 1/1/0/0'])
    expect(statistics.days.map(({ date }) => date.slice(5))).toEqual([
      ...['10-31', '11-01', '11-02', '11-03', '11-04', '11-05', '11-06']
    ])
  })

  it('go on over New Year', () => {
    inZone('Europe/Rome')
    const lab = new Lab()
      .session('old', '2026-12-31T22:59:59.999Z', items('a'))
      .session('new', '2026-12-31T23:00:00.000Z', items('a'))
    expect(busy(read(lab, 7, new Date('2027-01-02T10:00:00.000Z')))).toEqual([
      ...['2026-12-31 1/1/0/0', '2027-01-01 1/1/0/0']
    ])
  })
})

describe('T1: the old Today', () => {
  it('is apart from the numbers, the days and the sources of the searches', () => {
    const lab = new Lab().session('one', at('30'), items('a'))
    const before = read(lab)
    expect(before.legacyToday).toBeNull()
    legacy(lab, at('02'), 40)
    legacy(lab, at('29'), 5)
    legacy(lab, at('29', '13:00:00'), 7)
    legacy(lab, at('30'), 0, 'failed')
    const after = read(lab)
    expect(after.legacyToday).toEqual({
      ...{ inRange: 12, allTime: 52, firstDate: '2026-12-02', lastDate: '2026-12-30' }
    })
    expect(busy(after)).toEqual(['2026-12-29 0/0/0/12', '2026-12-30 1/1/0/0'])
    const withoutLegacy = (statistics: Read) => ({
      ...statistics,
      legacyToday: null,
      days: statistics.days.map((day) => ({ ...day, legacyToday: 0 }))
    })
    expect(withoutLegacy(after)).toEqual(before)
  })
})
