import { z } from 'zod'
import { savedSourceUpdateRequestSchema } from '../shared/savedSourceUpdate'
import type { ResearchRepository } from '../core/storage/researchRepository'
import type { DiscoverService } from '../core/discover/discoverService'
import { SeparateRefreshUnsupportedError } from '../core/discovery/discoveryService'
import type { ProviderService } from '../core/models/providerService'
import type { AnalysisService } from '../core/analysis/analysisService'
import type { LocalAgentService } from '../core/agents/localAgentService'
import type { LlmWikiPromotionService } from '../core/integrations/llmWikiPromotionService'
import type { LlmWikiInboxService } from '../core/integrations/llmWikiInboxService'
import type { TheRSSApi } from '../shared/api'
import type { AppCommand } from '../shared/ipc'
import { NoLongerWantedError, isWanted, type StillWanted } from '../core/stillWanted'
import {
  discoverRunIdSchema,
  discoverSearchRequestSchema,
  discoverSourceSchema,
  type DiscoverRunProgress
} from '../shared/discover'
import type { DiscoverySource } from '../shared/discovery'
import { isDiscoverySource } from '../shared/sourceIdentity'
import { localResearchTargetSchema } from '../shared/localResearch'
import {
  discoverSessionSummariesSchema,
  localPaperIdSchema,
  localPaperLookupSchema
} from '../shared/discoverHistory'
import {
  shareLinkRequestSchema,
  shareLinkResultSchema,
  type ShareLinkRequest
} from '../shared/shareLink'
import { discoverPersonalizationPromptSchema } from '../shared/personalization'
import { discoverSourcePreferenceInputSchema } from '../shared/discoverSourcePreference'
import {
  llmWikiPromotionConfirmRequestSchema,
  llmWikiPromotionPreviewRequestSchema
} from '../shared/llmWikiPromotion'
import {
  llmWikiInboxConfirmRequestSchema,
  llmWikiInboxPreviewRequestSchema
} from '../shared/llmWikiInbox'
import type { ModelProviderSummary } from '../shared/models'
import type { LlmWikiLibrary } from '../core/integrations/llmWikiLibrary'
import {
  llmWikiArxivIdSchema,
  llmWikiBatchStatusRequestSchema,
  llmWikiBatchStatusResponseSchema
} from '../shared/llmWikiLibrary'
import { llmWikiFolderChoiceSchema, type LlmWikiFolderChoice } from '../shared/llmWikiSettings'
import {
  parseStrictReaderSettings,
  readerConfigSnapshotSchema,
  readerObsidianOpenRequestSchema,
  readerRootConfirmationTokenSchema,
  readerReportEnvelopeSchema,
  readerReportRequestSchema
} from '../shared/readerWorkspace'
import type { LibraryApi } from '../shared/library'
import type { UiLanguage } from '../shared/unifiedSettings'
import { LIBRARY_CHANNELS } from '../shared/ipc'
import type { LibraryService } from './libraryService'
import type { ConfirmedWrites } from './confirmedWrites'
import { NotInTrialError } from './notInTrial'
import type { ProtectedRefresh } from './protectedRefresh'
import type { ReaderService } from './readerService'

const itemId = z.string().trim().min(1).max(300)
const source = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isDiscoverySource, 'Unknown or inactive source')
  .transform((value) => value as DiscoverySource)
const runner = z.enum(['model-provider', 'codex', 'claude']).default('model-provider')
const resultInput = z.object({ sessionId: itemId, itemId }).strict()
const noArguments = z.tuple([])

/**
 * A failed refresh, for the page. The words of a source can have a path of this computer or a key in
 * them, so they do not leave this process, also not as the cause.
 */
function refreshErrorForPage(error: unknown, stillWanted: StillWanted): Error {
  if (error instanceof NotInTrialError) return error
  if (!isWanted(stillWanted)) return new NoLongerWantedError()
  // A new one, so that only its fixed words leave.
  if (error instanceof SeparateRefreshUnsupportedError) return new SeparateRefreshUnsupportedError()
  return new Error('The source could not be refreshed')
}

/** What the services of a window need besides the shared ones. */
export interface UnifiedServices {
  /** False in the test package. Then no preview, write or receipt of the wiki exists. */
  readonly canWriteWiki: boolean
  readonly refreshSource: ProtectedRefresh['refresh']
  readonly summaryForPage: (summary: ModelProviderSummary) => ModelProviderSummary
  readonly confirmedWrites: Pick<ConfirmedWrites, 'run'>
}

export interface ApplicationServices {
  readonly repository: ResearchRepository
  readonly discover: DiscoverService
  readonly provider: ProviderService
  readonly analysis: AnalysisService
  readonly agents: LocalAgentService
  readonly promotion: LlmWikiPromotionService
  readonly inboxCapture?: LlmWikiInboxService
  readonly wiki: Pick<LlmWikiLibrary, 'open'> &
    Partial<Pick<LlmWikiLibrary, 'statusBatch' | 'clearCache'>>
  readonly reader?: ReaderService
  /** It owns every write of its data, also into the old tables. */
  readonly library: LibraryService
  readonly unified: UnifiedServices
  readonly credentials?: () => { githubToken?: string; huggingFaceToken?: string }
}

export interface WindowContext {
  readonly ownerId: string
  isAvailable(): boolean
  /** False for ever after this window was left. */
  readonly stillWanted: StillWanted
  /** The saved language of the interface. No page sends it. */
  readonly language: () => UiLanguage
  confirmPromotion(): Promise<boolean>
  confirmInboxCapture?(): Promise<boolean>
  chooseLlmWikiVaultFolder?(): Promise<LlmWikiFolderChoice>
  chooseReaderFolder?(): Promise<LlmWikiFolderChoice>
  /** Opens the share menu; false when this system or window cannot show it. */
  shareLink?(request: ShareLinkRequest): Promise<boolean>
}

/** What the page gets, except `unified`, whose channels `unifiedHandlers.ts` answers. */
export type WindowApi = Omit<TheRSSApi, 'unified'>

/** One validated service session per owning window. */
export class WindowApplication {
  readonly api: WindowApi
  private closed = false
  private readonly pending = new Set<Promise<unknown>>()
  private activeRun: { runId: string; controller: AbortController } | null = null
  private readonly progressListeners = new Set<(value: DiscoverRunProgress) => void>()
  private readonly commandListeners = new Set<(value: AppCommand) => void>()

  constructor(
    private readonly services: ApplicationServices,
    private readonly context: WindowContext
  ) {
    const { repository, discover, provider, analysis, agents, promotion } = services
    const { stillWanted } = context
    const task = <T>(operation: () => T | Promise<T>): Promise<T> => this.task(operation)
    /** What an analysis takes along when it starts. The language is read only here. */
    const taskStart = () => ({ stillWanted, language: context.language() })
    this.api = {
      library: this.libraryApi(),
      onAppCommand: (listener) => this.subscribe(this.commandListeners, listener),
      onDiscoverProgress: (listener) => this.subscribe(this.progressListeners, listener),
      // The state of each source, without the old profile and the old inbox.
      getSourceHealth: (...args) =>
        task(() => {
          noArguments.parse(args)
          return repository.getSourceHealth()
        }),
      getSourceContent: (candidate) =>
        task(() => repository.getSourceContentSnapshot(source.parse(candidate))),
      refreshSourceContent: (candidate) =>
        task(async () => {
          const id = source.parse(candidate)
          try {
            return await services.unified.refreshSource(id, this.credentials(), () =>
              isWanted(stillWanted)
            )
          } catch (error) {
            throw refreshErrorForPage(error, stillWanted)
          }
        }),
      getLocalResearch: (candidate) =>
        task(async () => {
          const target = localResearchTargetSchema.parse(candidate)
          if (target.kind === 'saved') {
            const item = repository.getDiscoveryItem(target.itemId)
            return item?.triageState === 'saved' ? { kind: 'saved' as const, item } : null
          }
          if (target.kind === 'discover') {
            const snapshot = repository.getDiscoverSnapshot(target.sessionId)
            return snapshot?.items.some((item) => item.id === target.itemId)
              ? { kind: 'discover' as const, snapshot, itemId: target.itemId }
              : null
          }
          const state = await analysis.getAnalysisArtifact(target.analysisId)
          return state
            ? {
                kind: 'analysis' as const,
                state,
                item: repository.getDiscoveryItem(state.artifact.itemId)
              }
            : null
        }),
      searchDiscover: (candidate, id) =>
        task(() => {
          const request = discoverSearchRequestSchema.parse(candidate)
          const runId = discoverRunIdSchema.parse(id)
          return this.runDiscover(runId, (options) => discover.search(request, options))
        }),
      retryDiscover: (sessionId, sources, id) =>
        task(() => {
          const input = z
            .object({
              sessionId: itemId,
              sources: z.array(discoverSourceSchema).min(1).max(22),
              runId: discoverRunIdSchema
            })
            .strict()
            .parse({ sessionId, sources, runId: id })
          const previous = repository.getLatestDiscoverSnapshot()
          if (!previous || previous.id !== input.sessionId)
            throw new Error('Only the latest persisted Discover session can be retried')
          return this.runDiscover(input.runId, (options) =>
            discover.retry(previous, input.sources, options)
          )
        }),
      cancelDiscover: (candidate) =>
        task(() => {
          const runId = discoverRunIdSchema.parse(candidate)
          const canceled = this.activeRun?.runId === runId
          if (canceled) this.activeRun?.controller.abort()
          return { runId, canceled }
        }),
      getLatestDiscover: () => task(() => repository.getLatestDiscoverSnapshot()),
      // The complete argument list is checked, so a caller cannot pass anything unnoticed.
      getRecentDiscover: (...args) =>
        task(() => {
          noArguments.parse(args)
          return discoverSessionSummariesSchema.parse(repository.getRecentDiscover())
        }),
      findLocalPaper: (...args) =>
        task(() => {
          const [arxivId] = z.tuple([localPaperIdSchema]).parse(args)
          return localPaperLookupSchema.parse(repository.findLocalPaper(arxivId))
        }),
      shareLink: (...args) =>
        task(async () => {
          const [request] = z.tuple([shareLinkRequestSchema]).parse(args)
          if (!context.shareLink) throw new Error('The share menu is unavailable')
          return shareLinkResultSchema.parse({ shown: await context.shareLink(request) })
        }),
      getSavedSourceUpdate: (id) => task(() => repository.getSavedSourceUpdate(itemId.parse(id))),
      applySavedSourceUpdate: (candidate) =>
        task(() => {
          const input = savedSourceUpdateRequestSchema.parse(candidate)
          const status = services.library.applySavedSourceUpdate(input)
          return { status, item: repository.getDiscoveryItem(input.itemId) }
        }),
      getModelProvider: () =>
        task(() => {
          const summary = provider.getSummary()
          return summary && services.unified.summaryForPage(summary)
        }),
      getDiscoverSourcePreference: () => task(() => repository.getDiscoverSourcePreference()),
      saveDiscoverSourcePreference: (candidate) =>
        task(() =>
          repository.saveDiscoverSourcePreference(
            discoverSourcePreferenceInputSchema.parse(candidate)
          )
        ),
      getDiscoverPersonalizationSettings: () =>
        task(() => repository.getDiscoverPersonalizationSettings()),
      saveDiscoverPersonalizationPrompt: (candidate) =>
        task(() =>
          repository.saveDiscoverPersonalizationPrompt(
            discoverPersonalizationPromptSchema.parse(candidate)
          )
        ),
      getLocalAgentStatuses: () => task(() => agents.getStatuses()),
      analyzeItem: (id, candidate) =>
        task(() => {
          const options = { runner: runner.parse(candidate), ...taskStart() }
          const input = [itemId.parse(id), options] as const
          return this.oldWrite(() => analysis.analyzeItem(...input))
        }),
      analyzeDiscoverResult: (sessionId, id, candidate) =>
        task(() => {
          const input = resultInput
            .extend({ runner })
            .parse({ sessionId, itemId: id, runner: candidate })
          const options = { runner: input.runner, ...taskStart() }
          return this.oldWrite(() => {
            services.library.useSessionItem('analysis', input.sessionId, input.itemId)
            return analysis.analyzeItem(input.itemId, options)
          })
        }),
      getLatestAnalysis: (id) => task(() => repository.getLatestAnalysis(itemId.parse(id))),
      getAnalysisArtifact: (id) => task(() => analysis.getAnalysisArtifact(itemId.parse(id))),
      previewLlmWikiPromotion: (id, sessionId) =>
        this.wikiTask(() => {
          const input = llmWikiPromotionPreviewRequestSchema.parse({ itemId: id, sessionId })
          return this.oldWrite(() => {
            if (input.sessionId)
              services.library.useSessionItem('promotion', input.sessionId, input.itemId)
            return promotion.preview(input.itemId, context.ownerId, stillWanted)
          })
        }),
      confirmLlmWikiPromotion: (id) =>
        this.wikiTask(async () => {
          const { previewId } = llmWikiPromotionConfirmRequestSchema.parse({ previewId: id })
          const isConfirmed = await context.confirmPromotion()
          if (!isWanted(stillWanted)) return this.dropPreviews(promotion)
          if (!isConfirmed || !context.isAvailable())
            return promotion.cancel(previewId, context.ownerId, stillWanted)
          try {
            return await this.confirmedWrite(() => promotion.confirm(previewId, context.ownerId))
          } finally {
            // The vault may have changed, so a scan that started earlier must not be shown.
            services.wiki?.clearCache?.()
          }
        }),
      cancelLlmWikiPromotion: (id) =>
        this.wikiTask(() =>
          promotion.cancel(
            llmWikiPromotionConfirmRequestSchema.parse({ previewId: id }).previewId,
            context.ownerId,
            stillWanted
          )
        ),
      getLatestLlmWikiPromotion: (id) => task(() => promotion.getLatest(itemId.parse(id))),
      previewLlmWikiInboxCapture: (id, sessionId) =>
        this.wikiTask(() => {
          if (!services.inboxCapture)
            throw new Error('llm-wiki Inbox capture service is unavailable')
          const input = llmWikiInboxPreviewRequestSchema.parse({ itemId: id, sessionId })
          const { inboxCapture } = services
          return this.oldWrite(() => {
            if (input.sessionId)
              services.library.useSessionItem('capture', input.sessionId, input.itemId)
            return inboxCapture.preview(input.itemId, context.ownerId, stillWanted)
          })
        }),
      confirmLlmWikiInboxCapture: (id) =>
        this.wikiTask(async () => {
          if (!services.inboxCapture)
            throw new Error('llm-wiki Inbox capture service is unavailable')
          const { inboxCapture } = services
          const { previewId } = llmWikiInboxConfirmRequestSchema.parse({ previewId: id })
          const isConfirmed = await (context.confirmInboxCapture ?? context.confirmPromotion)()
          if (!isWanted(stillWanted)) return this.dropPreviews(inboxCapture)
          if (!isConfirmed || !context.isAvailable())
            return inboxCapture.cancel(previewId, context.ownerId, stillWanted)
          return this.confirmedWrite(() => inboxCapture.confirm(previewId, context.ownerId))
        }),
      cancelLlmWikiInboxCapture: (id) =>
        this.wikiTask(() => {
          if (!services.inboxCapture)
            throw new Error('llm-wiki Inbox capture service is unavailable')
          return services.inboxCapture.cancel(
            llmWikiInboxConfirmRequestSchema.parse({ previewId: id }).previewId,
            context.ownerId,
            stillWanted
          )
        }),
      getLatestLlmWikiInboxCapture: (id) =>
        task(() => {
          if (!services.inboxCapture)
            throw new Error('llm-wiki Inbox capture service is unavailable')
          return services.inboxCapture.getLatest(itemId.parse(id))
        }),
      getLlmWikiStatuses: (candidate) =>
        task(async () => {
          const request = llmWikiBatchStatusRequestSchema.parse(candidate)
          if (!services.wiki.statusBatch)
            throw new Error('llm-wiki batch status service is unavailable')
          return llmWikiBatchStatusResponseSchema.parse(await services.wiki.statusBatch(request))
        }),
      openLlmWikiNote: (candidate) =>
        task(() => services.wiki.open(llmWikiArxivIdSchema.parse(candidate))),
      chooseLlmWikiVaultFolder: () =>
        task(async () => {
          if (!context.chooseLlmWikiVaultFolder)
            throw new Error('llm-wiki folder picker is unavailable')
          return llmWikiFolderChoiceSchema.parse(await context.chooseLlmWikiVaultFolder())
        }),
      getReaderConfig: () =>
        task(async () => {
          if (!services.reader) throw new Error('Reader service is unavailable')
          return readerConfigSnapshotSchema.parse(await services.reader.getConfig(stillWanted))
        }),
      saveReaderSettings: (candidate) =>
        task(async () => {
          if (!services.reader) throw new Error('Reader service is unavailable')
          const validated = parseStrictReaderSettings(candidate)
          return readerConfigSnapshotSchema.parse(
            await services.reader.saveSettings(validated, stillWanted)
          )
        }),
      confirmReaderRoot: (token) =>
        task(async () => {
          if (!services.reader) throw new Error('Reader service is unavailable')
          const validated = readerRootConfirmationTokenSchema.parse(token)
          return readerConfigSnapshotSchema.parse(
            await services.reader.confirmRoot(validated, stillWanted)
          )
        }),
      chooseReaderFolder: () =>
        task(async () => {
          const choose = context.chooseReaderFolder ?? context.chooseLlmWikiVaultFolder
          if (!choose) throw new Error('Reader folder picker is unavailable')
          return llmWikiFolderChoiceSchema.parse(await choose())
        }),
      readReaderReport: (candidate) =>
        task(async () => {
          if (!services.reader) throw new Error('Reader service is unavailable')
          const request = readerReportRequestSchema.parse(candidate)
          return readerReportEnvelopeSchema.parse(
            await services.reader.readReport(request, stillWanted)
          )
        }),
      openReaderInObsidian: (candidate) =>
        task(async () => {
          if (!services.reader) throw new Error('Reader service is unavailable')
          const request = readerObsidianOpenRequestSchema.parse(candidate)
          return services.reader.openInObsidian(request, stillWanted)
        })
    }
  }

  command(command: AppCommand): void {
    if (!this.closed) this.commandListeners.forEach((listener) => listener(command))
  }

  async shutdown(): Promise<void> {
    this.closed = true
    this.activeRun?.controller.abort()
    this.progressListeners.clear()
    this.commandListeners.clear()
    await Promise.allSettled([...this.pending])
    await this.services.promotion.disposeOwner(this.context.ownerId)
    await this.services.inboxCapture?.disposeOwner(this.context.ownerId)
  }

  /** A write into the old tables waits for the library, which takes its result over at once. */
  private oldWrite<T>(write: () => T | Promise<T>): Promise<T> {
    return this.services.library.withOldWrite(write, this.context.stillWanted)
  }

  /** From here to the end of its cleanup nothing stops this write, not even leaving the window. */
  private confirmedWrite<T>(write: () => Promise<T>): Promise<T> {
    const { library, unified } = this.services
    return unified.confirmedWrites.run(() => library.withOldWrite(write))
  }

  /** A window that was left while its dialog was open writes nothing, not even a receipt. */
  private async dropPreviews(previews: {
    disposeOwner(ownerId: string): Promise<void>
  }): Promise<never> {
    await previews.disposeOwner(this.context.ownerId)
    throw new NoLongerWantedError()
  }

  private wikiTask<T>(operation: () => T | Promise<T>): Promise<T> {
    return this.services.unified.canWriteWiki
      ? this.task(operation)
      : Promise.reject(new Error('This application does not write into the wiki'))
  }

  /** The service checks the complete argument list of each method. */
  private libraryApi(): LibraryApi {
    const { library } = this.services
    const methods = Object.keys(LIBRARY_CHANNELS).map((name) => [
      name,
      (...args: unknown[]) =>
        this.task(() => library.call(name as keyof LibraryApi, args, this.context.stillWanted))
    ])
    return Object.fromEntries(methods) as LibraryApi
  }

  private subscribe<T>(
    listeners: Set<(value: T) => void>,
    listener: (value: T) => void
  ): () => void {
    if (!this.closed) listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  private credentials() {
    return this.services.credentials?.() ?? {}
  }

  private task<T>(operation: () => T | Promise<T>): Promise<T> {
    // A window that was left can still send for a moment before it closes.
    if (this.closed || !this.context.isAvailable() || !isWanted(this.context.stillWanted))
      return Promise.reject(new Error('Application window is closed'))
    let promise: Promise<T>
    try {
      promise = Promise.resolve(operation())
    } catch (error) {
      return Promise.reject(error)
    }
    this.pending.add(promise)
    void promise.then(
      () => this.pending.delete(promise),
      () => this.pending.delete(promise)
    )
    return promise
  }

  private async runDiscover(
    runId: string,
    operation: (
      options: Parameters<DiscoverService['search']>[1]
    ) => ReturnType<DiscoverService['search']>
  ) {
    if (this.activeRun) throw new Error('A Discover run is already active for this window')
    const controller = new AbortController()
    this.activeRun = { runId, controller }
    try {
      return await operation({
        ...this.credentials(),
        signal: controller.signal,
        stillWanted: this.context.stillWanted,
        onProgress: (progress) => {
          if (!this.closed && this.context.isAvailable())
            this.progressListeners.forEach((listener) => listener({ ...progress, runId }))
        }
      })
    } finally {
      if (this.activeRun?.runId === runId) this.activeRun = null
    }
  }
}
