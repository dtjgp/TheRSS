import type {
  DiscoverResultItem,
  DiscoverRunner,
  DiscoverSearchRequest,
  DiscoverSnapshot,
  DiscoverSortOrder,
  DiscoverSource,
  DiscoverTimeRange
} from '../../../../shared/discover'
import type { DiscoverSessionSummary } from '../../../../shared/discoverHistory'
import type { DiscoverKindFilter } from '../../../../shared/discoverViewFilter'
import type { LlmWikiListFilter } from '../../../../shared/llmWikiLibrary'
import type { Observable } from '../app/observable'
import type { ShownWorks } from '../today/lastConfirmed'

/** The question in the field. Only the user, a recent search, the search field and a paper set it. */
export interface Draft {
  readonly text: string
  /** Grows with every change, so that an old undo or reply cannot replace newer text. */
  readonly revision: number
}

export interface SourceChoice {
  readonly phase: 'loading' | 'ready' | 'failed'
  /** Only for the next search; the stored default never changes here. */
  readonly selected: readonly DiscoverSource[]
  readonly defaults: readonly DiscoverSource[]
}

/** What was sent. It stays the same until the run ends, whatever the user changes meanwhile. */
export interface DiscoverRun {
  readonly id: string
  readonly kind: 'search' | 'retry'
  readonly intent: string
  readonly runner: DiscoverRunner
  readonly sources: readonly DiscoverSource[]
  readonly phase: 'planning' | 'searching'
  readonly completed: number
  /** The user asked for the end; only the end of the search call itself decides how it ended. */
  readonly canceling: boolean
}

export interface ShownSession {
  readonly snapshot: DiscoverSnapshot
  /** Read from the history, so the page says when the search was made. */
  readonly isStored: boolean
  /** Results of the session before a retry that the new session does not have. */
  readonly lost: number
}

export interface DiscoverFilters {
  readonly kind: DiscoverKindFilter
  readonly timeRange: DiscoverTimeRange
  readonly sortOrder: DiscoverSortOrder
  readonly wiki: LlmWikiListFilter
}

export interface OpenResult {
  readonly item: DiscoverResultItem
  readonly sessionId: string
}

export interface HistoryRead {
  readonly summary: DiscoverSessionSummary
  readonly phase: 'reading' | 'missing' | 'failed'
}

export interface DiscoverState {
  /** Null while the sources have not been read. */
  readonly selectedSources: number | null
  readonly draft: Draft
  readonly sources: SourceChoice
  readonly run: DiscoverRun | null
  /** Just after a run. The button was “cancel” until now, so it does not search yet. */
  readonly settling: boolean
  readonly session: ShownSession | null
  /** Which works of this session are dismissed; also while the library cannot be read again. */
  readonly works: ShownWorks
  /** The newest stored session. The main process accepts a retry only for this one. */
  readonly latestId: string | null
  readonly latest: 'idle' | 'reading' | 'ready' | 'failed'
  /** `key`: the stored key of the model service could not be read, so nothing was planned. */
  readonly problem: 'plan' | 'search' | 'retry' | 'busy' | 'key' | null
  /** What the failed search had sent. It is offered again only while the input is still the same. */
  readonly failed: DiscoverSearchRequest | null
  readonly history: HistoryRead | null
  /** The revision of a question that a stored search without results only filled in. */
  readonly filled: number | null
  readonly recent: readonly DiscoverSessionSummary[]
  readonly filters: DiscoverFilters
  /** The time from which “the last 7 days” count. */
  readonly referenceTime: number
  /** How many rows are shown at most. */
  readonly limit: number
  readonly open: OpenResult | null
}

export interface DiscoverController extends Observable<DiscoverState> {
  /** Fills in the question. Searches at once when `run` is true and nothing blocks it; never later. */
  readonly open: (intent: string, run: boolean) => void
  /** Reads the last search and the recent ones. Called when the page is first shown. */
  readonly start: () => void
  /** The end of a search is announced only while the page is not in front. */
  readonly setActive: (active: boolean) => void
  readonly setQuestion: (text: string) => void
  /** Searches for the question in the field, if nothing blocks it. */
  readonly submit: () => void
  /** Sends a failed search again, and nothing when the input is not the same any more. */
  readonly searchAgain: () => void
  readonly cancel: () => void
  /** Sends only the unfinished sources of the newest session, without a new plan. */
  readonly retry: () => void
  readonly toggleSource: (source: DiscoverSource) => void
  readonly selectAllSources: () => void
  readonly restoreDefaultSources: () => void
  readonly retrySources: () => void
  /**
   * The settings stored other default sources. The choice for the next search follows them, unless
   * the user changed it.
   */
  readonly defaultsSaved: (sources: readonly DiscoverSource[]) => void
  readonly openRecent: (summary: DiscoverSessionSummary) => void
  readonly retryLatest: () => void
  readonly setFilters: (change: Partial<DiscoverFilters>) => void
  readonly clearFilters: () => void
  readonly showMore: () => void
  /** Raises the number of rows, if this result would otherwise not be shown any more. */
  readonly keepShown: (itemId: string) => void
  readonly openResult: (itemId: string) => void
  readonly closeResult: () => void
}
