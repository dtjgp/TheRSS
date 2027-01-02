import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InterestProfile } from '../interests/interestProfile'
import type { SourceContentSnapshot } from '../../shared/api'
import type { DiscoveryItem } from '../../shared/discovery'
import { ResearchRepository } from '../storage/researchRepository'
import { readStatistics } from '../storage/statisticsRepository'
import { DiscoveryService } from './discoveryService'
import { getConfiguredSourceDefinition } from '../sources/catalog/configuredSources'

const profile: InterestProfile = {
  name: 'Edge intelligence',
  arxiv: {
    categories: ['cs.LG'],
    keywords: ['structured pruning'],
    excludeKeywords: []
  },
  github: {
    keywords: ['model compression'],
    topics: [],
    languages: ['Python']
  }
}

const paper: DiscoveryItem = {
  id: 'arxiv:2608.00001',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2608.00001',
  title: 'Structured pruning for edge deployment',
  summary: 'A resource-aware method.',
  url: 'https://arxiv.org/abs/2608.00001',
  publishedAt: '2026-08-14T00:00:00.000Z',
  updatedAt: '2026-08-14T00:00:00.000Z',
  authors: ['A. Researcher'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
}

/** Written out here, so that a change of the product's own empty profile is seen. */
const emptyProfile: InterestProfile = {
  name: 'Source browsing',
  arxiv: { categories: [], keywords: [], excludeKeywords: [] },
  github: { keywords: [], topics: [], languages: [] }
}

afterEach(() => vi.unstubAllGlobals())

/** Nothing else can be reached: GitHub has no way of its own in this service. */
function watchNetwork() {
  const request = vi.fn(async () => new Response('[]'))
  vi.stubGlobal('fetch', request)
  return request
}

function setup(database = new Database(':memory:')) {
  const repository = new ResearchRepository(database)
  repository.saveInterestProfile(profile, '2026-08-15T08:00:00.000Z')
  return repository
}

describe('DiscoveryService', () => {
  it('includes month-overlapping NCPSD records in the source window without claiming an exact publication day', async () => {
    const repository = setup()
    const monthly = {
      ...paper,
      id: 'folo:611:article:month',
      source: 'folo:611' as const,
      summary: '《研究期刊》2026年8月',
      publishedAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z'
    }
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:611')],
      fetchConfiguredSource: vi.fn(async () => ({ items: [monthly], rejectedCount: 0 }))
    })
    const result = await service.refreshSourceContent('folo:611', {
      now: new Date('2026-09-07T00:00:00Z')
    })
    expect(result.items.map((item) => item.id)).toContain(monthly.id)
    repository.close()
  })

  it('does not record a source failure when every entry was omitted by date policy', async () => {
    const repository = setup()
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:611')],
      fetchConfiguredSource: vi.fn().mockResolvedValue({
        items: [],
        rejectedCount: 6,
        omittedCount: 6,
        rejectionReason: 'issue numbers were not converted to dates'
      })
    })
    const now = new Date('2026-11-12T06:00:00Z')

    await expect(service.refreshSourceContent('folo:611', { now })).resolves.toMatchObject({
      status: 'no_results',
      returnedCount: 0
    })
    expect(repository.getSourceHealth()['folo:611']).toMatchObject({
      ...{ status: 'no_results', context: 'source', errorMessage: expect.any(String) }
    })
    repository.close()
  })

  it('records source-only failures and preserves the last cached records', async () => {
    const database = new Database(':memory:')
    const repository = setup(database)
    const item = { ...paper, id: 'folo:302:article:cached', source: 'folo:302' as const }
    const fetchConfiguredSource = vi
      .fn()
      .mockResolvedValueOnce({ items: [item], rejectedCount: 0 })
      .mockResolvedValueOnce({ items: [], rejectedCount: 20 })
      .mockRejectedValueOnce(new Error('upstream unavailable'))
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:302')],
      fetchConfiguredSource
    })
    const now = new Date('2026-08-19T12:00:00Z')
    await service.refreshSourceContent('folo:302', { now })
    await expect(service.refreshSourceContent('folo:302', { now })).rejects.toThrow(/20.*rejected/i)
    expect(repository.getSourceHealth()['folo:302']?.status).toBe('failed')
    expect(
      repository.getSourceContentSnapshot('folo:302', now).items.map((entry) => entry.id)
    ).toContain(item.id)
    await expect(service.refreshSourceContent('folo:302', { now })).rejects.toThrow(
      'upstream unavailable'
    )
    expect(repository.getSourceHealth()['folo:302']?.errorMessage).toContain('upstream unavailable')
    expect(readStatistics(database, now, 7)).toMatchObject({
      allTime: { searches: 0, results: 0 },
      legacyToday: null
    })
    repository.close()
  })

  it('refreshes one source history without changing Today membership or statistics', async () => {
    const database = new Database(':memory:')
    const repository = setup(database)
    const configuredArticle: DiscoveryItem = {
      ...paper,
      id: 'folo:302:article:recent',
      source: 'folo:302',
      kind: 'article',
      externalId: 'recent',
      title: 'Recent BAAI source signal',
      url: 'https://www.baai.ac.cn/news/recent',
      publishedAt: '2026-08-10T08:00:00.000Z',
      updatedAt: '2026-08-18T08:00:00.000Z'
    }
    const fetchConfiguredSource = vi.fn().mockResolvedValue({
      items: [configuredArticle],
      rejectedCount: 0
    })
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:302')],
      fetchConfiguredSource
    })

    const snapshot = await service.refreshSourceContent('folo:302', {
      now: new Date('2026-08-19T12:00:00.000Z')
    })

    expect(fetchConfiguredSource).toHaveBeenCalledWith(
      getConfiguredSourceDefinition('folo:302'),
      emptyProfile,
      { now: new Date('2026-08-19T12:00:00.000Z') }
    )
    expect(snapshot).toMatchObject({
      source: 'folo:302',
      status: 'fetched',
      returnedCount: 1,
      rejectedCount: 0,
      items: [{ id: configuredArticle.id }]
    })
    expect(repository.listDashboardItems()).toEqual([])
    expect(readStatistics(database, new Date('2026-08-19T12:00:00.000Z'), 7).legacyToday).toBeNull()
    repository.close()
  })

  it('refreshes arXiv source history without the stored interests', async () => {
    const repository = setup()
    const fetchArxivRecent = vi.fn().mockResolvedValue([paper])
    const service = new DiscoveryService(repository, {
      fetchArxivRecent,
      configuredDefinitions: []
    })
    const now = new Date('2026-08-19T12:00:00.000Z')

    const arxiv = await service.refreshSourceContent('arxiv', { now })

    expect(fetchArxivRecent).toHaveBeenCalledWith({ now })
    expect(arxiv.status).toBe('fetched')
    expect(repository.listDashboardItems()).toEqual([])
    repository.close()
  })

  it('can browse a configured public source without a profile and reports an empty result honestly', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const fetchConfiguredSource = vi.fn().mockResolvedValue({ items: [], rejectedCount: 0 })
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:302')],
      fetchConfiguredSource
    })
    const now = new Date('2026-08-19T12:00:00.000Z')

    const snapshot = await service.refreshSourceContent('folo:302', { now })

    expect(fetchConfiguredSource).toHaveBeenCalledWith(
      getConfiguredSourceDefinition('folo:302'),
      {
        name: 'Source browsing',
        arxiv: { categories: [], keywords: [], excludeKeywords: [] },
        github: { keywords: [], topics: [], languages: [] }
      },
      { now }
    )
    expect(snapshot).toMatchObject({ status: 'no_results', returnedCount: 0, rejectedCount: 0 })
    repository.close()
  })

  it('reports partial source-only normalization and forwards an optional Hugging Face token', async () => {
    const repository = setup()
    const fetchConfiguredSource = vi.fn().mockResolvedValue({
      items: [
        {
          ...paper,
          id: 'folo:64:model:recent',
          source: 'folo:64',
          kind: 'model',
          externalId: 'recent',
          url: 'https://huggingface.co/org/recent'
        }
      ],
      rejectedCount: 2
    })
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:64')],
      fetchConfiguredSource
    })
    const now = new Date('2026-08-19T12:00:00.000Z')

    const snapshot = await service.refreshSourceContent('folo:64', {
      now,
      huggingFaceToken: 'hf_example'
    })

    expect(fetchConfiguredSource).toHaveBeenCalledWith(
      getConfiguredSourceDefinition('folo:64'),
      emptyProfile,
      { now, huggingFaceToken: 'hf_example' }
    )
    expect(snapshot).toMatchObject({ status: 'partial', returnedCount: 1, rejectedCount: 2 })
    repository.close()
  })

  it('lets arXiv browse without interests, guards GitHub, and rejects retired sources', async () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    const fetchArxivRecent = vi.fn().mockResolvedValue([])
    const request = watchNetwork()
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [],
      fetchArxivRecent
    })

    await expect(service.refreshSourceContent('arxiv')).resolves.toMatchObject({
      status: 'no_results',
      returnedCount: 0
    })
    expect(fetchArxivRecent).toHaveBeenCalledOnce()
    await expect(service.refreshSourceContent('github')).rejects.toThrow(
      'GitHub does not support a separate refresh'
    )
    expect(request).not.toHaveBeenCalled()
    expect(repository.getSourceHealth().github.status).toBe('idle')
    await expect(service.refreshSourceContent('folo:2')).rejects.toThrow(
      'Unsupported discovery source'
    )
    await expect(service.refreshSourceContent('folo:64')).rejects.toThrow(
      'has no configured retrieval adapter'
    )
    await expect(
      service.refreshSourceContent('folo:999999' as DiscoveryItem['source'])
    ).rejects.toThrow('Unsupported discovery source')
    repository.close()
  })
})

/** U1: what an old version stored about the interests has no effect, and stays as it is. */
describe('the refresh of one source without the old interest profile', () => {
  const now = new Date('2026-08-19T12:00:00.000Z')
  const at = (time: string) => ({ publishedAt: time, updatedAt: time })
  const matching: InterestProfile = {
    name: 'Old interests',
    arxiv: {
      categories: ['cs.LG'],
      keywords: ['structured pruning'],
      excludeKeywords: ['survey']
    },
    github: { keywords: ['edge'], topics: ['pruning'], languages: ['Python'] }
  }
  const PROFILES = {
    'no profile': null,
    'a profile': JSON.stringify(matching),
    'a damaged profile': '{"name":'
  }
  const cases = Object.entries(PROFILES)

  function open(profileJson: string | null) {
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    if (profileJson !== null) {
      database
        .prepare('INSERT INTO interest_profile VALUES (1, ?, ?)')
        .run(profileJson, '2026-08-15T08:00:00.000Z')
    }
    const rows = (table: string) => database.prepare(`SELECT * FROM ${table}`).all()
    return { repository, rows }
  }
  const shown = ({ items }: SourceContentSnapshot) =>
    items.map(({ id, score, reasons }) => [id, score, reasons])

  it.each(cases)('ranks arXiv by date and popularity only, with %s', async (_name, stored) => {
    const { repository, rows } = open(stored)
    const before = rows('interest_profile')
    const early = at('2026-08-18T06:00:00.000Z')
    const items: DiscoveryItem[] = [
      { ...paper, ...early, id: 'arxiv:b', externalId: 'b' },
      { ...paper, ...early, id: 'arxiv:a', externalId: 'a', title: 'Another subject' },
      {
        ...{ ...paper, ...early, id: 'arxiv:c', externalId: 'c', title: 'A survey of pruning' },
        ...{ categories: [], metrics: { likes: 9 } }
      },
      {
        ...{ ...paper, ...at('2026-08-18T09:00:00.000Z'), id: 'arxiv:d', externalId: 'd' },
        title: 'The newest subject'
      }
    ]
    const service = new DiscoveryService(repository, {
      fetchArxivRecent: async () => items,
      configuredDefinitions: []
    })

    expect(shown(await service.refreshSourceContent('arxiv', { now }))).toEqual([
      ['arxiv:d', 14, ['Published 1 day ago']],
      ['arxiv:c', 18, ['Published 1 day ago', '9 likes']],
      ['arxiv:a', 14, ['Published 1 day ago']],
      ['arxiv:b', 14, ['Published 1 day ago']]
    ])
    expect(rows('interest_profile')).toEqual(before)
    repository.close()
  })

  it.each(cases)('ranks a configured source in the same way, with %s', async (_name, stored) => {
    const { repository, rows } = open(stored)
    const before = rows('interest_profile')
    const article = (id: string, time: string, more: Partial<DiscoveryItem> = {}) => ({
      ...{ ...paper, ...at(time), id, externalId: id, url: `https://example.test/${id}` },
      ...{ source: 'folo:302' as const, kind: 'article' as const, ...more }
    })
    const items: DiscoveryItem[] = [
      article('month', '2026-08-01T12:00:00.000Z'),
      article('week', '2026-08-14T12:00:00.000Z', { topics: ['pruning'], language: 'Python' }),
      article('popular', '2026-08-14T12:00:00.000Z', {
        ...{ title: 'A survey for the edge', metrics: { downloads: 99_999 } }
      }),
      article('today', '2026-08-19T06:00:00.000Z', { stars: 1 })
    ]
    const service = new DiscoveryService(repository, {
      configuredDefinitions: [getConfiguredSourceDefinition('folo:302')],
      fetchConfiguredSource: async () => ({ items, rejectedCount: 0 })
    })

    expect(shown(await service.refreshSourceContent('folo:302', { now }))).toEqual([
      ['today', 15, ['Published today', '1 GitHub stars']],
      ['popular', 21, ['Published 5 days ago', '99,999 downloads']],
      ['week', 9, ['Published 5 days ago']],
      ['month', 4, ['Published 18 days ago']]
    ])
    expect(rows('interest_profile')).toEqual(before)
    repository.close()
  })

  it.each(cases)('refuses GitHub before any request or write, with %s', async (_name, stored) => {
    const { repository, rows } = open(stored)
    const tables = ['interest_profile', 'source_run', 'discovery_item']
    const before = tables.map(rows)
    const request = watchNetwork()
    const service = new DiscoveryService(repository, { configuredDefinitions: [] })

    await expect(service.refreshSourceContent('github', { now })).rejects.toThrow(
      'GitHub does not support a separate refresh'
    )
    expect(request).not.toHaveBeenCalled()
    expect(tables.map(rows)).toEqual(before)
    repository.close()
  })
})
