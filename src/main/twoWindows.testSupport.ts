import type Database from 'better-sqlite3'
import { afterAll, expect, vi } from 'vitest'
import { AnalysisService } from '../core/analysis/analysisService'
import { DiscoverService } from '../core/discover/discoverService'
import { DiscoveryService, type DiscoveryFetchers } from '../core/discovery/discoveryService'
import { LlmWikiInboxService } from '../core/integrations/llmWikiInboxService'
import type { LlmWikiLibrary } from '../core/integrations/llmWikiLibrary'
import { LlmWikiPromotionService } from '../core/integrations/llmWikiPromotionService'
import { confirmReportRootIdentity, readReport } from '../core/integrations/reportReader'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import { ProviderService, type SecretCipher } from '../core/models/providerService'
import { LlmWikiInboxStore } from '../core/storage/llmWikiInboxStore'
import type { fetchGitHubRadarItems } from '../core/sources/github/githubClient'
import { Lab } from '../core/storage/library/lab.testSupport'
import type { TheRSSApi } from '../shared/api'
import type { DiscoverPlan, DiscoverPlannerProvenance } from '../shared/discover'
import type { DiscoveryItem } from '../shared/discovery'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createConfirmedWrites } from './confirmedWrites'
import { createLeaving } from './leaving'
import type { PaperLookup } from './libraryPaperInfo'
import { LibraryService } from './libraryService'
import { createLlmWikiAdapters } from './llmWikiRuntimeWiring'
import { createProtectedRefresh } from './protectedRefresh'
import { createReaderWiring } from './readerWiring'
import {
  WindowApplication,
  type ApplicationServices,
  type UnifiedServices
} from './windowApplication'

/**
 * Two windows after each other on one database, with the real services. An operation of the first
 * window waits, the window is left, the second one opens, and only then the operation goes on.
 * Contract: M4_CONTRACT.md, sections 10 and 12 (Q4).
 */
export const P = '2612.00001'
export const DAY = '2026-12-30'
const T = '2026-12-29T00:00:00.000Z'
afterAll(cleanupRoots)

export const paperOf = (id: string): DiscoveryItem => ({
  ...{ id: `arxiv:${id}`, source: 'arxiv', kind: 'paper', externalId: id, title: `Title ${id}` },
  ...{ summary: 'Structured pruning.', url: `https://arxiv.org/abs/${id}`, language: null },
  ...{ publishedAt: T, updatedAt: T, authors: [], categories: ['cs.LG'], topics: [], stars: null },
  metrics: {}
})
export const repositoryItem: DiscoveryItem = {
  ...paperOf('x'),
  ...{ id: 'github:org/tool', source: 'github', kind: 'repository', externalId: 'org/tool' },
  url: 'https://github.com/org/tool'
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
  createdAt: T
}
const answer = {
  ...{ content: 'Text', inputTokens: null, outputTokens: null },
  ...{ providerId: 'x', providerName: 'X', model: 'x' }
}

type Steps = {
  recordedIds: LlmWikiLibrary['recordedIds']
  rootIdentity: typeof confirmReportRootIdentity
  readReport: typeof readReport
  fetchPaper: PaperLookup
  recentPapers: () => Promise<DiscoveryItem[]>
  foundPapers: () => Promise<DiscoveryItem[]>
  foundRepositories: typeof fetchGitHubRadarItems
  /** Every source but arXiv and GitHub, for a refresh and for a search. */
  configuredSource: DiscoveryFetchers['fetchConfiguredSource']
  analyze: () => Promise<typeof answer>
  encrypt: SecretCipher['encrypt']
  decrypt: SecretCipher['decrypt']
  dispose: () => Promise<void>
  confirm: () => Promise<boolean>
  /** The writes into the wiki, after the user confirmed them. */
  promote: () => Promise<void>
  capture: () => Promise<void>
}
export type StepName = keyof Steps

/** Every wait of the services. `hold` stops the next call of one of them. */
function createSteps() {
  const real: Steps = {
    recordedIds: async () => new Set(),
    rootIdentity: confirmReportRootIdentity,
    readReport,
    fetchPaper: async () => ({ status: 'found', item: paperOf(P) }),
    recentPapers: async () => [paperOf(P)],
    foundPapers: async () => [paperOf(P)],
    foundRepositories: async () => [],
    configuredSource: async () => ({ items: [], rejectedCount: 0 }),
    analyze: async () => answer,
    encrypt: async (value) => Buffer.from(`encrypted:${value}`),
    decrypt: async (value) => ({ value: value.toString().slice(10), shouldReEncrypt: false }),
    dispose: async () => undefined,
    confirm: async () => true,
    promote: async () => undefined,
    capture: async () => undefined
  }
  const held = new Map<StepName, () => Promise<unknown>>()
  const steps = Object.fromEntries(
    Object.keys(real).map((name) => [
      name,
      async (...args: unknown[]) => {
        const wait = held.get(name as StepName)
        held.delete(name as StepName)
        await wait?.()
        return Reflect.apply(real[name as StepName], undefined, args) as unknown
      }
    ])
  ) as unknown as Steps
  /** The next call waits until `release`, and then ends as always or with `error`. */
  const hold = (name: StepName, error?: Error) => {
    let release!: () => void
    let arrive!: () => void
    const arrived = new Promise<void>((done) => (arrive = done))
    held.set(name, () => {
      arrive()
      return new Promise<void>((done, fail) => {
        release = () => (error ? fail(error) : done())
      })
    })
    return { arrived, release: () => release() }
  }
  return { real, steps, hold }
}

/** Counts each use of the database, also those of statements that were prepared before. */
export function watch(database: Database.Database) {
  const statement = Object.getPrototypeOf(database.prepare('SELECT 1')) as Database.Statement
  const spies = [
    ...(['run', 'get', 'all', 'iterate'] as const).map((name) => vi.spyOn(statement, name)),
    ...(['prepare', 'transaction', 'exec', 'pragma'] as const).map((name) =>
      vi.spyOn(database, name)
    )
  ]
  return {
    uses: () => spies.reduce((sum, { mock }) => sum + mock.calls.length, 0),
    stop: () => spies.forEach((spy) => spy.mockRestore())
  }
}

export async function twoWindows({ withIndex = false, given = null as Lab | null } = {}) {
  const lab = given ?? new Lab()
  if (!given) {
    const root = await makeRoot()
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(P)]))
    lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
  }
  const { database, repository } = lab
  const { real, steps, hold } = createSteps()
  const wiring = createReaderWiring({
    repository,
    ...{ getEnvPath: () => undefined, openExternal: () => undefined, diagnoseWiki: vi.fn() },
    withTickets: true,
    confirmRootIdentity: steps.rootIdentity,
    readReport: steps.readReport
  })
  const library = new LibraryService({
    ...{ database, repository, userData: lab.userData, check: () => undefined },
    editions: wiring.editions!,
    ...(withIndex ? { index: wiring.index } : {}),
    recordedIds: steps.recordedIds,
    fetchPaper: steps.fetchPaper
  })
  await library.call('open', [false])
  const { encrypt, decrypt } = steps
  const provider = new ProviderService(repository, {
    ...{ isAvailable: async () => true, encrypt, decrypt }
  })
  const discovery = new DiscoveryService(repository, {
    fetchArxivRecent: steps.recentPapers,
    fetchConfiguredSource: steps.configuredSource
  })
  const adapters = createLlmWikiAdapters({ useE2eFixtures: true, resolveVaultRoot: () => '' })
  const { dispose } = steps
  const promotion = new LlmWikiPromotionService(repository, {
    ...{ ...adapters.promotionAdapter, dispose },
    confirm: async (prepared) => {
      await steps.promote()
      return adapters.promotionAdapter.confirm(prepared)
    }
  })
  const inboxStore = new LlmWikiInboxStore(database)
  const inboxCapture = new LlmWikiInboxService(
    {
      readRecordForUse: (id) => repository.readRecordForUse(id),
      recheckForUse: (id) => repository.recheckForUse(id),
      saveReceipt: (receipt) => inboxStore.saveReceipt(receipt),
      getLatestReceipt: (id) => inboxStore.getLatestReceipt(id)
    },
    {
      ...{ ...adapters.inboxAdapter, dispose },
      confirm: async (prepared) => {
        await steps.capture()
        return adapters.inboxAdapter.confirm(prepared)
      }
    }
  )
  const credentials = vi.fn(() => ({}))
  const confirmedWrites = createConfirmedWrites()
  const unified: UnifiedServices = {
    canWriteWiki: true,
    refreshSource: createProtectedRefresh(discovery).refresh,
    summaryForPage: (summary) => summary,
    confirmedWrites
  }
  const services = {
    unified,
    ...{ repository, discovery, provider, library, credentials, reader: wiring.reader },
    discover: new DiscoverService({
      ...{ repository, planner: { plan: async () => ({ plan, provenance }) } },
      fetchArxiv: steps.foundPapers,
      fetchGitHub: steps.foundRepositories,
      fetchConfiguredSource: steps.configuredSource
    }),
    analysis: new AnalysisService(repository, provider, steps.analyze, steps.analyze),
    ...{ promotion, inboxCapture }
  } as unknown as ApplicationServices

  type Window = { readonly name: string }
  const windows: WindowApplication[] = []
  /** What quitting did at its end. */
  const ended: string[] = []
  const leaving = createLeaving<Window>({
    // The page says at once that nothing is unsaved.
    ask: (window, { requestId }) =>
      leaving.answer(window, { requestId, notes: false, settings: false, saving: false }),
    ...{ confirm: async () => true, close: vi.fn() },
    stopReading: () => wiring.editions!.queue.stop(),
    finish: async () => {
      await Promise.all(windows.map((application) => application.shutdown()))
      await promotion.disposeAll()
      await inboxCapture.disposeAll()
    },
    confirmedWrites: () => confirmedWrites.settled(),
    closeDatabase: () => {
      ended.push('close database')
      database.close()
    },
    quit: () => void ended.push('quit')
  })
  const open = (name: string) => {
    const window = { name }
    const stillWanted = leaving.stillWanted(window)
    const application = new WindowApplication(services, {
      ...{ ownerId: name, isAvailable: () => true, stillWanted },
      ...{ confirmPromotion: steps.confirm, language: () => 'zh' as const }
    })
    windows.push(application)
    const api = application.api as Required<TheRSSApi>
    /** Confirmed, but not closed yet: the page can still send something. */
    const leave = () => leaving.request(window, 'close')
    const quit = () => leaving.request(window, 'quit')
    return { api, application, stillWanted, leave, quit }
  }
  const old = open('old')

  /**
   * Leaves the old window while `held` waits, opens the new one and lets the old operation go on.
   * Returns the new window and how the operation ended. It did not use the database again.
   */
  async function reopen(held: ReturnType<typeof hold>, ...operations: Promise<unknown>[]) {
    const ends = Promise.allSettled(operations)
    const early = ends.then((all) => {
      throw new Error('Nothing waited', { cause: all })
    })
    await Promise.race([held.arrived, early])
    early.catch(() => undefined)
    old.leave()
    const next = open('new')
    const { uses, stop } = watch(database)
    held.release()
    const closed = old.application.shutdown()
    const results = await ends
    await closed
    // Also what nobody waits for.
    await new Promise((done) => setTimeout(done, 0))
    const count = uses()
    stop()
    expect(count).toBe(0)
    return { next, results }
  }
  const count = (table: string) => Number(lab.rows(`SELECT count(*) AS n FROM ${table}`)[0]!.n)
  return {
    steps: real,
    ...{ lab, wiring, library, provider, credentials, hold, old, open, reopen, count, ended }
  }
}
