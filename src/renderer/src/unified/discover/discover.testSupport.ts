import type { TheRSSApi } from '../../../../shared/api'
import {
  DISCOVER_SOURCE_IDS,
  type DiscoverCancellationReceipt,
  type DiscoverResultItem,
  type DiscoverRunProgress,
  type DiscoverSearchRequest,
  type DiscoverSnapshot,
  type DiscoverSource,
  type DiscoverSourceOutcome,
  type DiscoverSourceStatus,
  type DiscoverStatus
} from '../../../../shared/discover'
import type { DiscoverSessionSummary } from '../../../../shared/discoverHistory'
import type { DiscoverSourcePreference } from '../../../../shared/discoverSourcePreference'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type {
  LlmWikiBatchStatusRequest,
  LlmWikiBatchStatusResponse,
  LlmWikiLibraryStatus
} from '../../../../shared/llmWikiLibrary'
import type { LocalAgentStatus, ModelProviderSummary } from '../../../../shared/models'
import { createServices } from '../app/services'
import { fakeApi } from '../app/services.testSupport'
import { FakeMethod, FakeReader } from '../today/fakeReader.testSupport'

export const CHECKED_AT = '2026-12-27T00:00:00.000Z'
/** What the main process answers when a search is canceled while its plan is made. */
export const CANCELED = new Error(
  "Error invoking remote method 'discover:search': DiscoverCanceledError: Discover search canceled"
)

export function resultItem(
  id: string,
  change: Partial<DiscoverResultItem> = {}
): DiscoverResultItem {
  return {
    id: `arxiv:${id}v1`,
    source: 'arxiv',
    kind: 'paper',
    externalId: `${id}v1`,
    title: `Paper ${id}`,
    summary: 'An abstract',
    url: `https://arxiv.org/abs/${id}v1`,
    publishedAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    authors: [],
    categories: [],
    topics: [],
    language: null,
    stars: null,
    metrics: {},
    score: 50,
    reasons: ['Title matches “edge”'],
    saved: false,
    ...change
  }
}

export const repositoryItem = (name: string, change: Partial<DiscoverResultItem> = {}) =>
  resultItem(name, {
    id: `github:${name}`,
    source: 'github',
    kind: 'repository',
    externalId: name,
    title: `Repository ${name}`,
    url: `https://github.com/example/${name}`,
    ...change
  })

type Outcomes = Partial<Record<DiscoverSource, DiscoverSourceStatus>>

export function snapshotOf(
  id: string,
  intent: string,
  items: readonly DiscoverResultItem[] = [],
  outcomes: Outcomes = { arxiv: items.length ? 'healthy' : 'no_results' },
  change: Partial<DiscoverSnapshot> = {}
): DiscoverSnapshot {
  const statuses = Object.values(outcomes)
  const status: DiscoverStatus = statuses.includes('canceled')
    ? 'canceled'
    : statuses.every((one) => one === 'failed')
      ? 'failed'
      : statuses.some((one) => one === 'failed' || one === 'partial')
        ? 'partial'
        : items.length
          ? 'completed'
          : 'no_results'
  const outcomeOf = (source: DiscoverSource): DiscoverSourceOutcome => {
    const one = outcomes[source] ?? 'not_searched'
    return {
      status: one,
      resultCount: items.filter((item) => item.source === source).length,
      error: one === 'failed' ? `Synthetic error of ${source}` : null
    }
  }
  return {
    id,
    intent,
    runner: 'claude',
    status,
    createdAt: '2026-12-19T12:14:00.000Z',
    plan: {
      version: 'discover-plan-v1',
      intentSummary: 'A synthetic summary',
      arxiv: { categories: ['cs.LG'], keywords: ['edge'], excludeKeywords: ['survey'] },
      github: { keywords: ['pruning'], topics: ['edge-ai'], languages: ['Python'] },
      rationale: 'A synthetic rationale'
    },
    provenance: {
      providerId: 'local-agent:claude',
      providerName: 'Claude Code CLI',
      model: 'synthetic-model',
      promptVersion: 'semantic-discover-v3',
      personalizationApplied: false,
      inputHash: 'synthetic-hash',
      createdAt: '2026-12-19T12:13:00.000Z'
    },
    sourceOutcomes: Object.fromEntries(
      DISCOVER_SOURCE_IDS.map((source) => [source, outcomeOf(source)])
    ) as DiscoverSnapshot['sourceOutcomes'],
    counts: {} as DiscoverSnapshot['counts'],
    items,
    ...change
  }
}

export const summaryOf = (
  { id, intent, createdAt, items }: DiscoverSnapshot,
  change: Partial<DiscoverSessionSummary> = {}
): DiscoverSessionSummary => ({
  id,
  intent,
  createdAt,
  resultCount: items.length,
  firstItemId: items[0]?.id ?? null,
  ...change
})

export const preferenceOf = (sources: readonly DiscoverSource[]): DiscoverSourcePreference => ({
  sources,
  unavailable: [],
  origin: 'user',
  updatedAt: CHECKED_AT
})

export const wikiStatusOf = (
  arxivId: string,
  status: LlmWikiLibraryStatus['status'],
  notePath: string | null = null
): LlmWikiLibraryStatus => ({
  arxivId,
  status,
  checkedAt: CHECKED_AT,
  recordPath: null,
  notePath,
  level: null,
  readStatus: null,
  reason: null
})

const PROVIDER: ModelProviderSummary = {
  id: 'provider',
  name: 'Example service',
  protocol: 'openai-compatible',
  baseUrl: 'https://example.invalid',
  model: 'example-model',
  hasCredential: true,
  updatedAt: CHECKED_AT
}

/** The menu of a row looks for these methods, but nothing on this page may start a write. */
const refuseWrite = (): never => {
  throw new Error('Unexpected write to the wiki')
}

interface Sent {
  readonly runId: string
}

/** The search part of the main process. Every method answers by itself until a test holds it. */
export class FakeDiscover {
  private readonly reader = new FakeReader()
  readonly library = this.reader.library
  private readonly listeners = new Set<(progress: DiscoverRunProgress) => void>()
  readonly latest = new FakeMethod<void, DiscoverSnapshot | null>(() => null)
  readonly recent = new FakeMethod<void, readonly DiscoverSessionSummary[]>(() => [])
  readonly preference = new FakeMethod<void, DiscoverSourcePreference>(() =>
    preferenceOf(['arxiv', 'github'])
  )
  readonly provider = new FakeMethod<void, ModelProviderSummary | null>(() => PROVIDER)
  readonly agents = new FakeMethod<void, readonly LocalAgentStatus[]>(() => [
    { runner: 'claude', label: 'Claude Code', available: true }
  ])
  readonly search = new FakeMethod<
    Sent & { readonly request: DiscoverSearchRequest },
    DiscoverSnapshot
  >(null)
  readonly retry = new FakeMethod<
    Sent & { readonly sessionId: string; readonly sources: readonly DiscoverSource[] },
    DiscoverSnapshot
  >(null)
  readonly cancel = new FakeMethod<string, DiscoverCancellationReceipt>((runId) => ({
    runId,
    canceled: true
  }))
  readonly local = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(() => null)
  readonly wiki = new FakeMethod<LlmWikiBatchStatusRequest, LlmWikiBatchStatusResponse>(
    ({ arxivIds }) => ({
      checkedAt: CHECKED_AT,
      statuses: Object.fromEntries(arxivIds.map((id) => [id, wikiStatusOf(id, 'not-found')]))
    })
  )

  readonly answers: Partial<TheRSSApi> = {
    getLatestDiscover: () => this.latest.invoke(),
    getRecentDiscover: () => this.recent.invoke(),
    getDiscoverSourcePreference: () => this.preference.invoke(),
    getModelProvider: () => this.provider.invoke(),
    getLocalAgentStatuses: () => this.agents.invoke(),
    searchDiscover: (request, runId) => this.search.invoke({ request, runId }),
    retryDiscover: (sessionId, sources, runId) => this.retry.invoke({ sessionId, sources, runId }),
    cancelDiscover: this.cancel.invoke,
    getLocalResearch: this.local.invoke,
    getLlmWikiStatuses: this.wiki.invoke,
    previewLlmWikiInboxCapture: refuseWrite,
    confirmLlmWikiInboxCapture: refuseWrite,
    cancelLlmWikiInboxCapture: refuseWrite,
    onDiscoverProgress: (listener) => {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
      }
    }
  }

  get listening(): number {
    return this.listeners.size
  }

  /** Progress of the newest search, or of another run. */
  progress(change: Partial<DiscoverRunProgress>): void {
    const runId = [...this.search.calls, ...this.retry.calls].at(-1)?.args.runId ?? 'none'
    for (const listener of [...this.listeners])
      listener({
        runId,
        phase: 'searching',
        completedSources: 0,
        totalSources: 2,
        source: null,
        outcome: null,
        ...change
      })
  }

  services() {
    return createServices(fakeApi(this.reader, this.answers))
  }
}
