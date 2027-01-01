import type { InterestProfile } from '../interests/interestProfile'
import type { DiscoveryItem, DiscoverySource } from '../../shared/discovery'
import type { SourceContentSnapshot } from '../../shared/api'
import { isDiscoverySource } from '../../shared/sourceIdentity'
import { rankDiscoveryItem } from '../ranking/rankDiscoveryItem'
import { redactSourceError, STORED_ERROR_LIMIT } from '../security/redactSourceError'
import { fetchArxivRecentItems } from '../sources/arxiv/arxivClient'
import {
  CONFIGURED_SOURCE_DEFINITIONS,
  type ConfiguredSourceDefinition
} from '../sources/catalog/configuredSources'
import {
  fetchConfiguredSourceBatch,
  type FetchConfiguredSourceOptions
} from '../sources/catalog/configuredSourceAdapter'
import type { NormalizedSourceBatch } from '../sources/catalog/sourceNormalizer'
import { classifySourceBatch, sourceRejectionDetail } from '../sources/catalog/sourceBatchStatus'
import type { ResearchRepository, SkippedRows } from '../storage/researchRepository'
import { isWanted, requireWanted, type StillWanted } from '../stillWanted'

/** What a run says besides its status: only counts and fixed words, never a title. */
function runDetail(
  batch: Parameters<typeof sourceRejectionDetail>[0],
  { damaged, other }: SkippedRows
): string | null {
  const parts = [
    ...(batch.rejectedCount > 0 ? [sourceRejectionDetail(batch)] : []),
    ...(damaged > 0 ? [`Stored items left unchanged because they are damaged: ${damaged}`] : []),
    ...(other > 0 ? [`Stored items left unchanged because they are other items: ${other}`] : [])
  ]
  return parts.length > 0 ? parts.join('. ') : null
}

interface DiscoveryDependencies {
  readonly fetchArxivRecent?: (options: { readonly now: Date }) => Promise<DiscoveryItem[]>
  readonly fetchConfiguredSource?: (
    definition: ConfiguredSourceDefinition,
    profile: InterestProfile,
    options: FetchConfiguredSourceOptions
  ) => Promise<NormalizedSourceBatch>
  readonly configuredDefinitions?: readonly ConfiguredSourceDefinition[]
}

/** Everything that reads a source over the network. A desktop test replaces all of them. */
export type DiscoveryFetchers = Required<Omit<DiscoveryDependencies, 'configuredDefinitions'>>

interface SourceRefreshOptions {
  readonly now?: Date
  readonly huggingFaceToken?: string
  /**
   * Changes no record that is saved or has an analysis, and none at all after a failure. Without a
   * library it is refused.
   */
  readonly leavesKept?: boolean
  readonly stillWanted?: StillWanted | undefined
}

/** The refresh of one source ranks by date and popularity only. The stored profile is not read. */
const SOURCE_BROWSE_PROFILE: InterestProfile = {
  name: 'Source browsing',
  arxiv: { categories: [], keywords: [], excludeKeywords: [] },
  github: { keywords: [], topics: [], languages: [] }
}

/** GitHub is only searched. The class lets a window tell this from a failure of a source. */
export class SeparateRefreshUnsupportedError extends Error {
  constructor() {
    super('GitHub does not support a separate refresh')
    this.name = 'SeparateRefreshUnsupportedError'
  }
}

/** What is stored about a failure. It is cut last, so that no half of a credential can be left. */
function storedError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : 'Unknown source error'
  return redactSourceError(message).slice(0, STORED_ERROR_LIMIT)
}

export class DiscoveryService {
  readonly #repository: ResearchRepository
  readonly #fetchArxivRecent: NonNullable<DiscoveryDependencies['fetchArxivRecent']>
  readonly #fetchConfiguredSource: NonNullable<DiscoveryDependencies['fetchConfiguredSource']>
  readonly #configuredDefinitions: readonly ConfiguredSourceDefinition[]

  constructor(repository: ResearchRepository, dependencies: DiscoveryDependencies = {}) {
    this.#repository = repository
    this.#fetchArxivRecent =
      dependencies.fetchArxivRecent ?? ((options) => fetchArxivRecentItems(options))
    this.#fetchConfiguredSource = dependencies.fetchConfiguredSource ?? fetchConfiguredSourceBatch
    this.#configuredDefinitions =
      dependencies.configuredDefinitions ?? CONFIGURED_SOURCE_DEFINITIONS
  }

  async refreshSourceContent(
    source: DiscoverySource,
    options: SourceRefreshOptions = {}
  ): Promise<SourceContentSnapshot> {
    if (!isDiscoverySource(source)) throw new Error(`Unsupported discovery source: ${source}`)
    requireWanted(options.stillWanted)
    if (source === 'github') throw new SeparateRefreshUnsupportedError()
    const now = options.now ?? new Date()
    const { leavesKept = false } = options
    // An empty write asks the library whether it can be used, before anything is requested.
    if (leavesKept)
      this.#repository.upsertSourceHistoryItems([], now.toISOString(), () => undefined)
    try {
      let batch: NormalizedSourceBatch

      if (source === 'arxiv') {
        batch = { items: await this.#fetchArxivRecent({ now }), rejectedCount: 0 }
      } else {
        const definition = this.#configuredDefinitions.find((candidate) => candidate.id === source)
        if (!definition) throw new Error(`Source ${source} has no configured retrieval adapter`)
        batch = await this.#fetchConfiguredSource(definition, SOURCE_BROWSE_PROFILE, {
          now,
          ...(options.huggingFaceToken?.trim()
            ? { huggingFaceToken: options.huggingFaceToken.trim() }
            : {})
        })
      }

      const status = classifySourceBatch(batch)
      if (status === 'failed') {
        throw new Error(
          `All ${batch.rejectedCount} source entries were rejected; cached content was retained${batch.rejectionReason ? `. ${batch.rejectionReason}` : ''}`
        )
      }
      requireWanted(options.stillWanted)
      const ranked = batch.items.map((item) => ({
        ...rankDiscoveryItem(item, SOURCE_BROWSE_PROFILE, now),
        excluded: false
      }))
      const finish = (skipped: SkippedRows): SourceContentSnapshot => {
        this.#repository.recordSourceRun(
          source,
          status === 'partial' ? 'partial' : 'healthy',
          now.toISOString(),
          runDetail(batch, skipped),
          batch.items.length,
          false
        )
        return this.#repository.getSourceContentSnapshot(source, now)
      }
      const cached = leavesKept
        ? this.#repository.upsertSourceHistoryItems(ranked, now.toISOString(), finish)
        : finish(this.#repository.upsertSourceHistoryItems(ranked, now.toISOString()))
      return {
        ...cached,
        status,
        returnedCount: batch.items.length,
        rejectedCount: batch.rejectedCount
      }
    } catch (error) {
      if (!isWanted(options.stillWanted)) throw error
      this.#repository.recordSourceRun(
        source,
        'failed',
        now.toISOString(),
        storedError(error),
        null,
        false
      )
      throw error
    }
  }
}
