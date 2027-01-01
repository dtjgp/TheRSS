import { describe, expect, it, vi } from 'vitest'
import {
  e2eConfiguredArticle,
  e2eRecentConfiguredArticle,
  createE2eDiscoverFetchers,
  createE2eDiscoveryFetchers,
  createE2ePlanner,
  e2eDiscoverResultsAt,
  e2eDiscoverConfiguredArticle
} from './e2eFixtures'

describe('E2E configured-source fixture', () => {
  it('publishes the refreshed source item inside the rolling window of the run clock', () => {
    const now = new Date('2031-02-10T12:00:00.000Z')
    const item = e2eRecentConfiguredArticle(now)
    const age = now.getTime() - Date.parse(item.publishedAt!)

    expect(age).toBeGreaterThan(0)
    expect(age).toBeLessThan(30 * 24 * 60 * 60 * 1000)
    expect(item.updatedAt).toBe(item.publishedAt)
    expect(item).toMatchObject({
      id: e2eConfiguredArticle.id,
      source: 'folo:302',
      title: e2eConfiguredArticle.title
    })
  })

  it('keeps the shared fixed-date fixture unchanged for other fixtures', () => {
    e2eRecentConfiguredArticle(new Date('2031-02-10T12:00:00.000Z'))
    expect(e2eConfiguredArticle.publishedAt).toBe('2026-08-14T00:00:00.000Z')
  })

  it('dates every Discover result inside the Sources window and keeps their order', async () => {
    const now = new Date('2031-02-10T12:00:00.000Z')
    const results = e2eDiscoverResultsAt(now)
    for (const item of Object.values(results)) {
      const age = now.getTime() - Date.parse(item.publishedAt)
      expect(age).toBeGreaterThan(0)
      expect(age).toBeLessThan(30 * 24 * 60 * 60 * 1000)
    }
    // Same order as the fixed dates: paper and article tie, the repository is a day older.
    expect(results.paper.publishedAt).toBe(results.article.publishedAt)
    expect(Date.parse(results.paper.publishedAt) - Date.parse(results.repository.publishedAt)).toBe(
      24 * 60 * 60 * 1000
    )
    expect(results.article.title).toBe(e2eDiscoverConfiguredArticle.title)
    const { items } = await createE2eDiscoverFetchers(false).fetchConfiguredSource({
      id: 'folo:302'
    })
    expect(Date.now() - Date.parse(items[0]!.publishedAt)).toBeLessThan(30 * 24 * 60 * 60 * 1000)
  })

  it('fails only for the source that a test names', async () => {
    const { fetchConfiguredSource: read } = createE2eDiscoveryFetchers('folo:302')
    const definition = (id: string) => ({ id }) as Parameters<typeof read>[0]
    await expect(read(definition('folo:302'))).rejects.toThrow('status 503')
    await expect(read(definition('folo:1543'))).resolves.toEqual({ items: [], rejectedCount: 0 })
    const working = createE2eDiscoveryFetchers().fetchConfiguredSource
    expect((await working(definition('folo:302'))).items).toHaveLength(1)
  })
})

describe('E2E planner fixture', () => {
  const provider = (hasCredential: boolean, read: () => Promise<never>) => ({
    getSummary: () => ({ hasCredential }) as never,
    getExecutionProfile: vi.fn(read)
  })
  const refuse = async () => {
    throw new Error('The key is refused')
  }

  it('reads a stored key first, so a refused one ends the search before its plan', async () => {
    const service = provider(true, refuse)
    const isWanted = () => true
    await expect(createE2ePlanner(false, service).getModelProfile(isWanted)).rejects.toThrow(
      'The key is refused'
    )
    expect(service.getExecutionProfile).toHaveBeenCalledExactlyOnceWith(isWanted)
  })

  it('needs no service and no key for its fixed profile', async () => {
    const service = provider(false, refuse)
    const fixed = await createE2ePlanner(false).getModelProfile()
    expect(fixed).toMatchObject({ id: 'fixture-provider', apiKey: null })
    await expect(createE2ePlanner(false, service).getModelProfile()).resolves.toEqual(fixed)
    expect(service.getExecutionProfile).not.toHaveBeenCalled()
  })
})
