import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiscoverService } from '../core/discover/discoverService'
import { DiscoveryService } from '../core/discovery/discoveryService'
import type { DiscoverPlan, DiscoverPlannerProvenance } from '../shared/discover'
import type { DiscoverySource } from '../shared/discovery'
import { ResearchRepository } from '../core/storage/researchRepository'
import { createE2eDiscoverFetchers, createE2eDiscoveryFetchers } from './e2eFixtures'
import { MissingStandInError, refuseNetwork } from './e2eNetwork'

type Call = (...args: unknown[]) => unknown
type Fake = Record<string, Call>

const real = vi.fn(() => 'real')
const fakes = () => ({
  globals: { fetch: real, WebSocket: real } as Fake,
  http: { request: real, get: real } as Fake,
  https: { request: real, get: real } as Fake,
  net: { request: real, fetch: real, resolveHost: real } as Fake,
  syncBuiltins: vi.fn()
})

afterEach(() => vi.unstubAllGlobals())

describe('the network in the desktop tests', () => {
  it('refuses every request and names only the host', async () => {
    const targets = fakes()
    refuseNetwork(targets)
    const { globals, http, https, net } = targets
    const url = 'https://export.example.invalid/api?search=private#part'
    const calls: [Call, unknown, string][] = [
      [globals.fetch!, url, 'export.example.invalid'],
      [globals.fetch!, new URL(url), 'export.example.invalid'],
      [globals.fetch!, new Request(url), 'export.example.invalid'],
      [globals.WebSocket!, 'wss://user:secret@socket.example.invalid/x', 'socket.example.invalid'],
      [
        http.request!,
        { hostname: 'plain.example.invalid', path: '/private' },
        'plain.example.invalid'
      ],
      [http.get!, { host: 'plain.example.invalid:80' }, 'plain.example.invalid'],
      [https.request!, url, 'export.example.invalid'],
      [https.get!, {}, 'an unknown host'],
      [net.request!, { url }, 'export.example.invalid'],
      [net.fetch!, url, 'export.example.invalid'],
      [net.resolveHost!, 'name.example.invalid', 'name.example.invalid'],
      [net.fetch!, 'no address with private text', 'an unknown host'],
      [net.fetch!, undefined, 'an unknown host']
    ]
    for (const [call, address, host] of calls) {
      const error: unknown = await (async () => call(address))().then(
        () => null,
        (reason: unknown) => reason
      )
      expect(error).toBeInstanceOf(MissingStandInError)
      expect((error as Error).message).toBe(
        `The desktop tests have no stand-in for a request to ${host}`
      )
    }
    expect(real).not.toHaveBeenCalled()
    expect(targets.syncBuiltins).toHaveBeenCalledOnce()
  })

  it('stops when a function cannot be replaced', () => {
    const http = new Proxy(fakes().http, { defineProperty: () => true })
    expect(() => refuseNetwork({ ...fakes(), http })).toThrow('Cannot replace')
  })
})

describe('the discovery service in the desktop tests', () => {
  const open = () => {
    const repository = new ResearchRepository(new Database(':memory:'))
    repository.saveInterestProfile({
      name: 'Fixture',
      arxiv: { categories: ['cs.LG'], keywords: ['pruning'], excludeKeywords: [] },
      github: { keywords: ['pruning'], topics: [], languages: [] }
    })
    return { repository, service: new DiscoveryService(repository, createE2eDiscoveryFetchers()) }
  }

  it.each<[DiscoverySource, number]>([
    ['arxiv', 1],
    ['folo:302', 1],
    ['folo:64', 0]
  ])('refreshes %s alone without the network', async (source, count) => {
    const fetch = vi.fn(async () => {
      throw new Error('A real request')
    })
    vi.stubGlobal('fetch', fetch)
    const result = await open().service.refreshSourceContent(source)
    expect(result.returnedCount).toBe(count)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('a Discover search in the desktop tests', () => {
  it('gets arXiv and GitHub from the stand-ins, and sends no real request', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('A real request')
    })
    vi.stubGlobal('fetch', fetch)
    const plan: DiscoverPlan = {
      ...{ version: 'discover-plan-v1', intentSummary: 'Pruning', rationale: 'Test' },
      arxiv: { categories: ['cs.LG'], keywords: ['pruning'], excludeKeywords: [] },
      github: { keywords: ['compression'], topics: [], languages: [] }
    }
    const provenance: DiscoverPlannerProvenance = {
      ...{ providerId: 'x', providerName: 'X', model: 'x', promptVersion: 'semantic-discover-v3' },
      ...{ personalizationApplied: false, inputHash: 'a'.repeat(64) },
      createdAt: '2026-08-15T10:00:00.000Z'
    }
    const repository = new ResearchRepository(new Database(':memory:'))
    const standIns = createE2eDiscoverFetchers(false)
    const fetchGitHub = vi.fn(standIns.fetchGitHub)
    const discover = new DiscoverService({
      ...standIns,
      fetchGitHub,
      repository,
      planner: { plan: async () => ({ plan, provenance }) }
    })
    const { items, sourceOutcomes } = await discover.search({
      intent: 'pruning',
      runner: 'codex',
      sources: ['arxiv', 'github']
    })
    expect(fetchGitHub).toHaveBeenCalledOnce()
    expect([sourceOutcomes.arxiv.status, sourceOutcomes.github.status]).toEqual([
      ...['healthy', 'healthy']
    ])
    expect(new Set(items.map(({ source }) => source))).toEqual(new Set(['arxiv', 'github']))
    expect(fetch).not.toHaveBeenCalled()
  })
})
