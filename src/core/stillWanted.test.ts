import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import type { DiscoveryItem } from '../shared/discovery'
import type { DiscoverPlan, DiscoverPlannerProvenance } from '../shared/discover'
import { AnalysisService } from './analysis/analysisService'
import { DiscoverPlannerService } from './discover/discoverPlanner'
import { DiscoverService } from './discover/discoverService'
import { DiscoveryService } from './discovery/discoveryService'
import { ProviderService, type SecretCipher } from './models/providerService'
import { ResearchRepository } from './storage/researchRepository'

/** Each task waits, its window is left, and then the task may not use the database again. */

const KEY = ['made', 'up', 'credential'].join('-')
const provider = {
  name: 'Provider',
  protocol: 'openai-compatible',
  baseUrl: 'https://example.net/v1',
  model: 'model'
} as const
const paper: DiscoveryItem = {
  ...{ id: 'arxiv:2612.00001', source: 'arxiv', kind: 'paper', externalId: '2612.00001' },
  ...{ title: 'Structured pruning', summary: 'A method.', language: null, stars: null },
  url: 'https://arxiv.org/abs/2612.00001',
  ...{ publishedAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z' },
  ...{ authors: [], categories: ['cs.LG'], topics: [], metrics: {} }
}
const plan: DiscoverPlan = {
  version: 'discover-plan-v1',
  intentSummary: 'Pruning',
  arxiv: { categories: ['cs.LG'], keywords: ['structured pruning'], excludeKeywords: [] },
  github: { keywords: [], topics: [], languages: [] },
  rationale: 'Test'
}
const provenance: DiscoverPlannerProvenance = {
  ...{ providerId: 'x', providerName: 'X', model: 'x', promptVersion: 'semantic-discover-v3' },
  ...{ personalizationApplied: false, inputHash: 'a'.repeat(64) },
  createdAt: '2026-12-30T00:00:00.000Z'
}

/** A step that starts, waits and ends when the test says so. */
function step<T>(value: T | Error) {
  let end!: () => void
  let start!: () => void
  const started = new Promise<void>((done) => (start = done))
  const run = vi.fn(
    () =>
      new Promise<T>((resolve, reject) => {
        end = () => (value instanceof Error ? reject(value) : resolve(value))
        start()
      })
  )
  return { run, started, end: () => end() }
}

function setup() {
  const database = new Database(':memory:')
  const repository = new ResearchRepository(database)
  const window = { isOpen: true }
  const count = (table: string) =>
    (database.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
  /** Leaves the window while `waiting` runs, closes the database and lets the task go on. */
  async function leave(task: Promise<unknown>, waiting: ReturnType<typeof step>) {
    await waiting.started
    window.isOpen = false
    // Everything that uses the database from here on fails with another error.
    const uses = vi.spyOn(database, 'prepare')
    const changes = vi.spyOn(database, 'transaction')
    waiting.end()
    const error = await task.then(
      () => null,
      (reason: unknown) => reason
    )
    expect(uses).not.toHaveBeenCalled()
    expect(changes).not.toHaveBeenCalled()
    uses.mockRestore()
    changes.mockRestore()
    return error
  }
  return { database, repository, window, count, leave, stillWanted: () => window.isOpen }
}

const cipher = (replaced: Partial<SecretCipher> = {}): SecretCipher => ({
  isAvailable: async () => true,
  encrypt: async (value) => Buffer.from(`encrypted:${value}`),
  decrypt: async (value) => ({ value: value.toString().slice(10), shouldReEncrypt: false }),
  ...replaced
})

describe('an analysis of a window that was left', () => {
  it.each(['model-provider', 'codex'] as const)('stores nothing of %s', async (runner) => {
    const { repository, count, leave, stillWanted } = setup()
    repository.upsertRankedItems([{ item: paper, score: 1, excluded: false, reasons: [] }], '2026')
    const providers = new ProviderService(repository, cipher())
    await providers.save(provider)
    const answer = { content: 'Text', inputTokens: null, outputTokens: null }
    const gateway = step({ ...answer, providerId: 'x', providerName: 'X', model: 'x' })
    const service = new AnalysisService(repository, providers, gateway.run, gateway.run)
    const task = service.analyzeItem(paper.id, { runner, stillWanted })
    expect(await leave(task, gateway)).toMatchObject({ name: 'NoLongerWantedError' })
    expect(count('analysis_artifact')).toBe(0)
  })

  it('does not start the model when it was left while the key was read', async () => {
    const { repository, leave, stillWanted } = setup()
    repository.upsertRankedItems([{ item: paper, score: 1, excluded: false, reasons: [] }], '2026')
    const decrypt = step({ value: KEY, shouldReEncrypt: false })
    const providers = new ProviderService(repository, cipher({ decrypt: decrypt.run }))
    await providers.save({ ...provider, apiKey: KEY })
    const gateway = vi.fn()
    const task = new AnalysisService(repository, providers, gateway).analyzeItem(paper.id, {
      stillWanted
    })
    expect(await leave(task, decrypt)).toMatchObject({ name: 'NoLongerWantedError' })
    expect(gateway).not.toHaveBeenCalled()
  })
})

describe('a search of a window that was left', () => {
  const request = { intent: 'pruning', runner: 'codex', sources: ['arxiv'] } as const

  it('stores nothing, also when a source is tried again', async () => {
    const { repository, count, leave, stillWanted, window } = setup()
    const results = { run: async (): Promise<DiscoveryItem[]> => [paper] }
    const service = new DiscoverService({
      repository,
      planner: { plan: async () => ({ plan, provenance }) },
      fetchArxiv: () => results.run()
    })
    const first = step([paper])
    results.run = first.run
    const search = service.search({ ...request, sources: ['arxiv'] }, { stillWanted })
    expect(await leave(search, first)).toMatchObject({ name: 'NoLongerWantedError' })
    expect(count('discover_session')).toBe(0)

    window.isOpen = true
    results.run = async () => Promise.reject(new Error('Failed'))
    const previous = await service.search({ ...request, sources: ['arxiv'] }, { stillWanted })
    const second = step([paper])
    results.run = second.run
    const retry = service.retry(previous, ['arxiv'], { stillWanted })
    expect(await leave(retry, second)).toMatchObject({ name: 'NoLongerWantedError' })
    expect(count('discover_session')).toBe(1)
  })

  it('does not encrypt a key again while it plans', async () => {
    const { repository, leave, stillWanted } = setup()
    const encrypt = step(Buffer.from('replacement'))
    const providers = new ProviderService(
      repository,
      cipher({
        encrypt: encrypt.run,
        decrypt: async () => ({ value: KEY, shouldReEncrypt: true })
      })
    )
    const stored = Buffer.from('stored')
    repository.saveModelProvider({ id: 'default', ...provider, updatedAt: '2026' }, stored)
    const planner = new DiscoverPlannerService({
      getModelProfile: (wanted) => providers.getExecutionProfile(wanted),
      planWithModel: async () => Promise.reject(new Error('The plan failed')),
      planWithLocalAgent: async () => Promise.reject(new Error('Not used'))
    })
    const service = new DiscoverService({ repository, planner })
    const search = service.search(
      { ...request, sources: ['arxiv'], runner: 'model-provider' },
      { stillWanted }
    )
    expect(await leave(search, encrypt)).toMatchObject({ message: 'The plan failed' })
    expect(repository.getModelProvider()?.secretCiphertext).toEqual(stored)
  })
})

describe('the refresh of one source of a window that was left', () => {
  it.each([
    ['an answer', { items: [], rejectedCount: 0 }, 'NoLongerWantedError'],
    ['an error', new Error('Failed'), 'Error']
  ])('stores nothing after %s', async (_, answer, name) => {
    const { repository, count, leave, stillWanted } = setup()
    const fetch = step(answer)
    const service = new DiscoveryService(repository, { fetchConfiguredSource: fetch.run })
    const task = service.refreshSourceContent('folo:302', { stillWanted })
    expect(await leave(task, fetch)).toMatchObject({ name })
    expect(count('source_run')).toBe(0)
  })
})

describe('the model service of a window that was left', () => {
  it('stores no key', async () => {
    const { repository, leave, stillWanted } = setup()
    const encrypt = step(Buffer.from('encrypted'))
    const service = new ProviderService(repository, cipher({ encrypt: encrypt.run }))
    const task = service.save({ ...provider, apiKey: KEY }, undefined, stillWanted)
    expect(await leave(task, encrypt)).toMatchObject({ name: 'NoLongerWantedError' })
    expect(repository.getModelProvider()).toBeNull()
  })

  it('does not start a write that waited for another one', async () => {
    const { repository, window, stillWanted } = setup()
    const encrypt = step(Buffer.from('encrypted'))
    const service = new ProviderService(repository, cipher({ encrypt: encrypt.run }))
    const first = service.save({ ...provider, apiKey: KEY })
    const clear = service.clearCredential(undefined, stillWanted)
    await encrypt.started
    window.isOpen = false
    encrypt.end()
    await first
    await expect(clear).rejects.toMatchObject({ name: 'NoLongerWantedError' })
    expect(repository.getModelProvider()?.secretCiphertext).not.toBeNull()
  })
})
