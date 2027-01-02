import { randomUUID } from 'node:crypto'
import type {
  AnalysisArtifact,
  AnalysisArtifactState,
  AnalysisRunner,
  LocalAgentRunner
} from '../../shared/models'
import type { LocalAgentAnalysisResponse } from '../agents/localAgentService'
import {
  analysisPromptVersionFor,
  analyzeWithModel,
  type ModelAnalysisResponse
} from '../models/modelGateway'
import type { ModelExecutionProfile, ProviderService } from '../models/providerService'
import type { ResearchRepository } from '../storage/researchRepository'
import type { DashboardItem } from '../../shared/api'
import type { UiLanguage } from '../../shared/unifiedSettings'
import { requireWanted, type StillWanted } from '../stillWanted'
import { hashAnalysisSource } from './sourceSnapshot'

type AnalysisGateway = (
  item: DashboardItem,
  profile: ModelExecutionProfile,
  options?: { readonly language?: UiLanguage }
) => Promise<ModelAnalysisResponse>

interface AnalyzeOptions {
  readonly runner?: AnalysisRunner
  readonly now?: Date
  readonly idFactory?: () => string
  readonly stillWanted?: StillWanted | undefined
  /** Of the whole task: the request and the stored version. None is Chinese. */
  readonly language?: UiLanguage | undefined
}

/** `beforeUse` runs when the agent was found and gets its prompt next. An error stops it. */
type LocalAgentExtras = [beforeUse?: (() => void) | undefined, language?: UiLanguage]
type LocalAgentGateway = (
  item: DashboardItem,
  runner: LocalAgentRunner,
  ...extras: LocalAgentExtras
) => Promise<LocalAgentAnalysisResponse>

export class AnalysisService {
  readonly #repository: ResearchRepository
  readonly #providers: ProviderService
  readonly #gateway: AnalysisGateway
  readonly #localAgentGateway: LocalAgentGateway | null

  constructor(
    repository: ResearchRepository,
    providers: ProviderService,
    gateway: AnalysisGateway = analyzeWithModel,
    localAgentGateway: LocalAgentGateway | null = null
  ) {
    this.#repository = repository
    this.#providers = providers
    this.#gateway = gateway
    this.#localAgentGateway = localAgentGateway
  }

  async analyzeItem(itemId: string, options: AnalyzeOptions = {}): Promise<AnalysisArtifact> {
    const item = this.#repository.readItemForUse(itemId)
    if (!item) throw new Error(`Unknown discovery item: ${itemId}`)

    const { runner = 'model-provider', stillWanted, language = 'zh' } = options
    // The version and the request below have one language, whatever is saved in the meantime.
    const promptVersion = analysisPromptVersionFor(item, language)
    let response: ModelAnalysisResponse | LocalAgentAnalysisResponse
    let providerId: string
    let providerName: string
    let model: string
    if (runner === 'model-provider') {
      const provider = await this.#providers.getExecutionProfile(stillWanted)
      requireWanted(stillWanted)
      this.#repository.recheckForUse(itemId)
      response = await this.#gateway(item, provider, ...(language === 'zh' ? [] : [{ language }]))
      providerId = provider.id
      providerName = provider.name
      model = provider.model
    } else {
      if (!this.#localAgentGateway) throw new Error('Local agent analysis is unavailable')
      const beforeUse = this.#repository.hasLibrary
        ? () => {
            requireWanted(stillWanted)
            this.#repository.recheckForUse(itemId)
          }
        : undefined
      // Chinese is what both gateways use without a language.
      const chinese: LocalAgentExtras = beforeUse ? [beforeUse] : []
      const localResponse = await this.#localAgentGateway(
        item,
        runner,
        ...(language === 'zh' ? chinese : ([beforeUse, language] satisfies LocalAgentExtras))
      )
      response = localResponse
      providerId = localResponse.providerId
      providerName = localResponse.providerName
      model = localResponse.model
    }
    const artifact: AnalysisArtifact = {
      id: (options.idFactory ?? randomUUID)(),
      itemId,
      providerId,
      providerName,
      model,
      promptVersion,
      sourceHash: hashAnalysisSource(item),
      content: response.content,
      createdAt: (options.now ?? new Date()).toISOString()
    }
    requireWanted(stillWanted)
    this.#repository.saveAnalysis(artifact, response)
    return artifact
  }

  async getAnalysisArtifact(analysisId: string): Promise<AnalysisArtifactState | null> {
    const artifact = this.#repository.getAnalysisArtifact(analysisId)
    if (!artifact) return null
    if (artifact.sourceHash === 'legacy-unavailable') {
      return { artifact, freshness: 'legacy_unavailable', currentSourceHash: null }
    }
    const item = this.#repository.getDiscoveryItem(artifact.itemId)
    if (!item) return { artifact, freshness: 'source_missing', currentSourceHash: null }
    const currentSourceHash = hashAnalysisSource(item)
    return {
      artifact,
      freshness: currentSourceHash === artifact.sourceHash ? 'current' : 'stale',
      currentSourceHash
    }
  }
}
