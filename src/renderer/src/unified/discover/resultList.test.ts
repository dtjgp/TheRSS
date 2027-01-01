import { describe, expect, it } from 'vitest'
import type { DiscoverResultItem } from '../../../../shared/discover'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import type { WikiMatch } from '../app/wikiStatus'
import { repositoryItem, resultItem, snapshotOf, wikiStatusOf } from './discover.testSupport'
import {
  isWikiUnreadable,
  listedResults,
  lostResults,
  resultRows,
  searchBlock,
  unfinishedSources,
  type BlockInput
} from './resultList'
import type { DiscoverFilters } from './types'

const ALL: DiscoverFilters = {
  kind: 'all',
  timeRange: 'all',
  sortOrder: 'relevance',
  wiki: 'all'
}
const NOW = Date.parse('2026-12-27T00:00:00.000Z')

describe('rows', () => {
  const early = '2026-12-01T00:00:00.000Z'
  const recorded = resultItem('2612.00001', { publishedAt: early, updatedAt: early })
  const absent = resultItem('2612.00002')
  const unread = resultItem('2612.00003')
  const tool = repositoryItem('tool')
  const items = [recorded, absent, unread, tool]
  const statuses = new Map<string, WikiMatch>([
    ['2612.00001', wikiStatusOf('2612.00001', 'recorded')],
    ['2612.00002', wikiStatusOf('2612.00002', 'not-found')],
    ['2612.00003', wikiStatusOf('2612.00003', 'unavailable')]
  ])
  const rows = (
    filters: Partial<DiscoverFilters>,
    more: { openId?: string; limit?: number; wiki?: ReadonlyMap<string, WikiMatch> } = {}
  ) => {
    const list = resultRows({
      items,
      filters: { ...ALL, ...filters },
      referenceTime: NOW,
      statuses: more.wiki ?? statuses,
      openId: more.openId ?? null,
      limit: more.limit ?? 24
    })
    return [list.rows.map(({ id }) => items.findIndex((item) => item.id === id)), list.matching]
  }

  it('uses all four filters', () => {
    expect(rows({})).toEqual([[0, 1, 2, 3], 4])
    expect(rows({ kind: 'repository' })).toEqual([[3], 1])
    expect(rows({ wiki: 'collected' })).toEqual([[0], 1])
    expect(rows({ wiki: 'uncollected' })).toEqual([[1, 2, 3], 3])
    expect(rows({ sortOrder: 'newest' })).toEqual([[1, 2, 3, 0], 4])
  })

  it('keeps the open result at its place, also behind the first rows', () => {
    expect(rows({ kind: 'repository' }, { openId: absent.id })).toEqual([[1, 3], 2])
    expect(rows({}, { limit: 1 })).toEqual([[0], 4])
    expect(rows({}, { limit: 1, openId: unread.id })).toEqual([[0, 1, 2], 4])
  })

  it('ignores the wiki filter only when no paper of these results can be checked', () => {
    const none = new Map<string, WikiMatch>([
      ['2612.00001', 'failed'],
      ['2612.00002', wikiStatusOf('2612.00002', 'unavailable')],
      ['2612.00003', 'failed'],
      ['2612.99999', wikiStatusOf('2612.99999', 'recorded')]
    ])
    expect(isWikiUnreadable(items, statuses)).toBe(false)
    expect(isWikiUnreadable(items, none)).toBe(true)
    expect(isWikiUnreadable(items, new Map())).toBe(false)
    expect(isWikiUnreadable([tool], none)).toBe(false)
    expect(rows({ wiki: 'collected' }, { wiki: none })).toEqual([[0, 1, 2, 3], 4])
  })
})

describe('listed results', () => {
  const first = resultItem('2612.00001')
  const newer = resultItem('2612.00001', { id: 'arxiv:2612.00001v2', externalId: '2612.00001v2' })
  const other = resultItem('2612.00002')
  const items = [first, newer, other]
  const works = (dismissed: boolean) =>
    new Map([
      [
        arxivKey('2612.00001'),
        {
          key: arxivKey('2612.00001'),
          marks: { saved: true, queued: false, read: false, dismissed },
          projectIds: [],
          noteCount: 0,
          analysisCount: 0,
          isStored: true
        }
      ]
    ])

  it('leave out every version of a dismissed work', () => {
    expect(listedResults(items, works(true))).toEqual([other])
  })
  it('keep what is not known, and are the same list while nothing is dismissed', () => {
    expect(listedResults(items, new Map())).toBe(items)
    expect(listedResults(items, works(false))).toBe(items)
  })
})

describe('results that a retry lost', () => {
  const lost = (
    before: readonly DiscoverResultItem[],
    after: readonly DiscoverResultItem[]
  ): number => lostResults(before, after)
  const title = 'A long title that names one paper'

  it('finds the same result by identifier, address or title', () => {
    const before = resultItem('2612.00001', { title })
    expect(lost([before], [{ ...before, score: 1 }])).toBe(0)
    expect(lost([before], [repositoryItem('x', { url: `${before.url}/?utm_source=a#top` })])).toBe(
      0
    )
    expect(lost([before], [repositoryItem('x', { title: 'a LONG title, that names one paper!' })]))
      // Case and signs do not matter, as in the main process.
      .toBe(0)
    expect(lost([before, repositoryItem('y')], [repositoryItem('x')])).toBe(2)
  })

  it('does not take another short title or a wrong address for the same result', () => {
    const before = resultItem('2612.00001', { title: 'Edge' })
    expect(lost([before], [repositoryItem('x', { title: 'Edge', url: 'not an address' })])).toBe(1)
  })
})

it('names the sources that did not finish, in the order of the registry', () => {
  const snapshot = snapshotOf('x', 'q', [], {
    github: 'failed',
    arxiv: 'canceled',
    'folo:64': 'partial',
    'folo:77': 'no_results'
  })
  expect(unfinishedSources(snapshot)).toEqual(['arxiv', 'github', 'folo:64'])
})

describe('the one reason why a search cannot start', () => {
  const choice = { id: 'claude', name: 'Claude', available: true, detail: '' } as const
  const input = {
    question: 'question',
    sources: { phase: 'ready', selected: ['arxiv'], defaults: [] },
    runners: { phase: 'ready', current: 'claude', runners: [choice] }
  } as const satisfies BlockInput
  it.each<[string | null, Partial<BlockInput>]>([
    [null, {}],
    ['question', { question: ' ', sources: { ...input.sources, phase: 'loading' } }],
    ['sources-loading', { sources: { ...input.sources, phase: 'loading' } }],
    ['sources-failed', { sources: { ...input.sources, phase: 'failed' } }],
    [
      'no-source',
      {
        sources: { ...input.sources, selected: [] },
        runners: { ...input.runners, phase: 'loading' }
      }
    ],
    ['runner-loading', { runners: { ...input.runners, phase: 'loading' } }],
    ['runner-failed', { runners: { ...input.runners, phase: 'failed' } }],
    ['no-runner', { runners: { ...input.runners, current: null } }],
    [
      'runner-unavailable',
      { runners: { ...input.runners, runners: [{ ...choice, available: false }] } }
    ]
  ])('%s', (reason, change) => {
    expect(searchBlock({ ...input, ...change })).toBe(reason)
  })
})
