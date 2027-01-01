import type { DiscoverPersonalizationSettings } from './personalization'
import type { DiscoverSourcePreference } from './discoverSourcePreference'
import type {
  AnalysisArtifact,
  AnalysisArtifactState,
  AnalysisRunner,
  LocalAgentStatus,
  ModelProviderSummary
} from './models'
import type {
  DiscoverCancellationReceipt,
  DiscoverRunProgress,
  DiscoverSearchRequest,
  DiscoverSnapshot,
  DiscoverSource
} from './discover'
import type { AppCommand } from './ipc'
import type { DiscoveryItemKind, DiscoverySource } from './discovery'
import type { LlmWikiPromotionPreview, LlmWikiPromotionReceipt } from './llmWikiPromotion'
import type { LlmWikiInboxPreview, LlmWikiInboxReceipt } from './llmWikiInbox'
import type { DiscoverSessionSummary, LocalPaperLookup } from './discoverHistory'
import type { ShareLinkRequest } from './shareLink'
import type { LocalResearchRecord, LocalResearchTarget } from './localResearch'
import type { LlmWikiBatchStatusRequest, LlmWikiBatchStatusResponse } from './llmWikiLibrary'
import type { LibraryApi } from './library'
import type { LlmWikiFolderChoice } from './llmWikiSettings'
import type {
  ReaderConfigSnapshot,
  ReaderObsidianOpenRequest,
  ReaderReportEnvelope,
  ReaderReportRequest,
  ReaderSettings
} from './readerWorkspace'
import type {
  SavedSourceUpdateCandidate,
  SavedSourceUpdateRequest,
  SavedSourceUpdateResult
} from './savedSourceUpdate'
import type { UnifiedApi } from './unifiedSettings'

export type SourceHealth = 'idle' | 'refreshing' | 'healthy' | 'no_results' | 'partial' | 'failed'
export type TriageState = 'new' | 'viewed' | 'saved' | 'dismissed'

export interface SourceHealthDetail {
  readonly status: SourceHealth
  readonly observedAt: string | null
  readonly errorMessage: string | null
  readonly context?: 'discover' | 'source'
}

/** The last known state of every source. Each error text is redacted and at most 300 characters. */
export type SourceHealthDetails = Readonly<
  Record<'arxiv' | 'github', SourceHealthDetail> &
    Partial<Record<DiscoverySource, SourceHealthDetail>>
>

export interface DashboardItem {
  readonly id: string
  readonly source: DiscoverySource
  readonly kind?: DiscoveryItemKind
  readonly title: string
  readonly summary: string
  readonly url: string
  readonly publishedAt: string
  readonly score: number
  readonly triageState: TriageState
  readonly reasons: readonly string[]
}

export interface SourceContentItem extends DashboardItem {
  readonly updatedAt: string
}

export type SourceContentStatus = 'cached' | 'fetched' | 'partial' | 'no_results'

export interface SourceContentSnapshot {
  readonly source: DiscoverySource
  readonly status: SourceContentStatus
  readonly windowDays: 1 | 30
  readonly windowStart: string
  readonly windowEnd: string
  readonly lastIndexedAt: string | null
  readonly returnedCount: number
  readonly rejectedCount: number
  readonly items: readonly SourceContentItem[]
}

/** What earlier versions showed. Only the storage and its tests read it. */
export interface DashboardSnapshot {
  readonly date: string
  readonly profileName: string | null
  readonly lastRefreshAt: string | null
  readonly sourceHealth: Readonly<
    Record<'arxiv' | 'github', SourceHealth> & Partial<Record<DiscoverySource, SourceHealth>>
  >
  readonly sourceHealthDetails: SourceHealthDetails
  readonly counts: {
    readonly total: number
    readonly arxiv: number
    readonly github: number
    readonly other?: number
    readonly bySource?: Readonly<Partial<Record<DiscoverySource, number>>>
    readonly unread: number
  }
  readonly items: readonly DashboardItem[]
  readonly savedItems: readonly DashboardItem[]
}

export interface TheRSSApi {
  readonly library: LibraryApi
  readonly unified: UnifiedApi
  onAppCommand(listener: (command: AppCommand) => void): () => void
  getSourceHealth(): Promise<SourceHealthDetails>
  getSourceContent(source: DiscoverySource): Promise<SourceContentSnapshot>
  refreshSourceContent(source: DiscoverySource): Promise<SourceContentSnapshot>
  getLocalResearch(target: LocalResearchTarget): Promise<LocalResearchRecord | null>
  onDiscoverProgress(listener: (progress: DiscoverRunProgress) => void): () => void
  searchDiscover(request: DiscoverSearchRequest, runId: string): Promise<DiscoverSnapshot>
  retryDiscover(
    sessionId: string,
    sources: readonly DiscoverSource[],
    runId: string
  ): Promise<DiscoverSnapshot>
  cancelDiscover(runId: string): Promise<DiscoverCancellationReceipt>
  getLatestDiscover(): Promise<DiscoverSnapshot | null>
  getSavedSourceUpdate(id: string): Promise<SavedSourceUpdateCandidate | null>
  applySavedSourceUpdate(request: SavedSourceUpdateRequest): Promise<SavedSourceUpdateResult>
  getModelProvider(): Promise<ModelProviderSummary | null>
  getDiscoverPersonalizationSettings(): Promise<DiscoverPersonalizationSettings | null>
  saveDiscoverPersonalizationPrompt(prompt: string): Promise<DiscoverPersonalizationSettings>
  /** The default sources new Discover searches start from (local SQLite). */
  getDiscoverSourcePreference(): Promise<DiscoverSourcePreference>
  /** Saves 1–22 unique current sources; it starts no search. */
  saveDiscoverSourcePreference(
    sources: readonly DiscoverSource[]
  ): Promise<DiscoverSourcePreference>
  getLocalAgentStatuses(): Promise<readonly LocalAgentStatus[]>
  analyzeItem(id: string, runner: AnalysisRunner): Promise<AnalysisArtifact>
  analyzeDiscoverResult(
    sessionId: string,
    itemId: string,
    runner: AnalysisRunner
  ): Promise<AnalysisArtifact>
  getLatestAnalysis(id: string): Promise<AnalysisArtifact | null>
  getAnalysisArtifact(analysisId: string): Promise<AnalysisArtifactState | null>
  previewLlmWikiPromotion(itemId: string, sessionId?: string): Promise<LlmWikiPromotionPreview>
  confirmLlmWikiPromotion(previewId: string): Promise<LlmWikiPromotionReceipt>
  cancelLlmWikiPromotion(previewId: string): Promise<LlmWikiPromotionReceipt>
  getLatestLlmWikiPromotion(itemId: string): Promise<LlmWikiPromotionReceipt | null>
  /** The latest session of each of the last five questions, newest first. */
  getRecentDiscover?(): Promise<readonly DiscoverSessionSummary[]>
  /** Finds an arXiv paper by identifier among stored items and Discover results. */
  findLocalPaper?(arxivId: string): Promise<LocalPaperLookup>
  /** Opens the system share menu. `shown` does not mean that the link was shared. */
  shareLink?(request: ShareLinkRequest): Promise<{ readonly shown: boolean }>
  previewLlmWikiInboxCapture?(itemId: string, sessionId?: string): Promise<LlmWikiInboxPreview>
  confirmLlmWikiInboxCapture?(previewId: string): Promise<LlmWikiInboxReceipt>
  cancelLlmWikiInboxCapture?(previewId: string): Promise<LlmWikiInboxReceipt>
  getLatestLlmWikiInboxCapture?(itemId: string): Promise<LlmWikiInboxReceipt | null>
  getLlmWikiStatuses?(request: LlmWikiBatchStatusRequest): Promise<LlmWikiBatchStatusResponse>
  openLlmWikiNote(arxivId: string): Promise<{ opened: true }>
  chooseLlmWikiVaultFolder?(): Promise<LlmWikiFolderChoice>
  getReaderConfig?(): Promise<ReaderConfigSnapshot>
  saveReaderSettings?(settings: ReaderSettings): Promise<ReaderConfigSnapshot>
  confirmReaderRoot?(token: string): Promise<ReaderConfigSnapshot>
  chooseReaderFolder?(): Promise<LlmWikiFolderChoice>
  readReaderReport?(request: ReaderReportRequest): Promise<ReaderReportEnvelope>
  openReaderInObsidian?(request: ReaderObsidianOpenRequest): Promise<{ opened: true }>
}
