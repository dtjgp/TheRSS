import { LocalAgentService } from '../../core/agents/localAgentService'
import type { DiscoverService } from '../../core/discover/discoverService'
import { DiscoveryService } from '../../core/discovery/discoveryService'
import { ProviderService, type ModelExecutionProfile } from '../../core/models/providerService'
import type { ModelAnalysisResponse } from '../../core/models/modelGateway'
import type { ResearchRepository } from '../../core/storage/researchRepository'
import type { DiscoverSource } from '../../shared/discover'
import type { LocalAgentRunner, ModelProviderSummary } from '../../shared/models'
import type { TrialControl } from './control'
import type { PaperLookup } from '../libraryPaperInfo'
import { refuseInTrial as notInTrial } from '../notInTrial'
import { trialPaper } from './syntheticLibrary'
import { TRIAL_ANALYSIS, TRIAL_PLAN, trialResults } from './syntheticResults'

/** Used only without a test; no test may depend on these times. */
export interface TrialDelays {
  readonly plan: number
  readonly source: number
  readonly analysis: number
  readonly pdf: number
}
export const TRIAL_DELAYS: TrialDelays = { plan: 1_000, source: 1_000, analysis: 2_000, pdf: 500 }

const PROVIDER: ModelProviderSummary = {
  id: 'trial-provider',
  name: '模拟模型服务',
  protocol: 'openai-compatible',
  baseUrl: 'https://trial.invalid',
  model: '模拟模型',
  hasCredential: false,
  updatedAt: '2026-12-01T00:00:00.000Z'
}

/** A fixed model service without a key. It cannot be changed, and it never reads a credential. */
export class TrialProviderService extends ProviderService {
  constructor(repository: ResearchRepository) {
    super(repository, {
      isAvailable: async () => false,
      encrypt: notInTrial,
      decrypt: notInTrial
    })
  }
  override getSummary = (): ModelProviderSummary => PROVIDER
  override save = notInTrial
  override clearCredential = notInTrial
  override getExecutionProfile = async (): Promise<ModelExecutionProfile> => ({
    ...PROVIDER,
    apiKey: null
  })
}

/** The real service with a simulated lookup and process. Its names say that it is a simulation. */
export class TrialAgentService extends LocalAgentService {
  constructor(control: TrialControl, delays: TrialDelays) {
    super({
      resolveExecutable: async (runner) => `/trial/${runner}`,
      execute: ({ signal }) =>
        control.run('analysis', delays.analysis, () => TRIAL_ANALYSIS, signal),
      // Nothing is started, so the environment of this process is not passed on either.
      environment: {}
    })
  }
  override async getStatuses() {
    const statuses = await super.getStatuses()
    return statuses.map((status) => ({ ...status, label: `模拟 ${status.label}` }))
  }
  override async analyze(...args: Parameters<LocalAgentService['analyze']>) {
    const response = await super.analyze(...args)
    return { ...response, providerName: `模拟 ${response.providerName}` }
  }
}

/** The refresh of an information source. */
export class TrialDiscoveryService extends DiscoveryService {
  override refreshSourceContent = notInTrial
}

type DiscoverDependencies = ConstructorParameters<typeof DiscoverService>[0]
type Fetchers = Required<
  Pick<DiscoverDependencies, 'fetchArxiv' | 'fetchGitHub' | 'fetchConfiguredSource'>
>

/** The fixed plan and the fixed results of the 22 sources. */
export function createTrialDiscover(control: TrialControl, delays: TrialDelays) {
  // A new search plans first; a retry does not. Both use one signal for all their calls.
  const newSearches = new WeakSet<AbortSignal>()
  const plan = (signal?: AbortSignal): Promise<ModelAnalysisResponse> => {
    if (signal) newSearches.add(signal)
    return control.run(
      'plan',
      delays.plan,
      () => ({ content: TRIAL_PLAN, inputTokens: null, outputTokens: null }),
      signal
    )
  }
  const items = (source: DiscoverSource, signal?: AbortSignal) =>
    control.run(
      `source:${source}`,
      delays.source,
      () => {
        if (source === 'github' && signal && newSearches.has(signal))
          throw new Error('模拟的失败：GitHub 第一次总是失败，重试会成功。')
        return trialResults(source)
      },
      signal
    )
  const fetchers: Fetchers = {
    fetchArxiv: (_interest, options) => items('arxiv', options?.signal),
    fetchGitHub: (_interest, options) => items('github', options.signal),
    fetchConfiguredSource: async (definition, _profile, options) => ({
      items: await items(definition.id as DiscoverSource, options.signal),
      rejectedCount: 0
    })
  }
  return {
    fetchers,
    planWithModel: (_prompt: string, _profile: ModelExecutionProfile, signal?: AbortSignal) =>
      plan(signal),
    planWithLocalAgent: async (
      _prompt: string,
      runner: LocalAgentRunner,
      signal?: AbortSignal
    ) => ({
      ...(await plan(signal)),
      providerId: `local-agent:${runner}`,
      providerName: runner === 'codex' ? '模拟 Codex CLI' : '模拟 Claude Code',
      model: '模拟模型'
    })
  }
}

/** The first lookup of a run fails, so that the retry of the user can be seen. */
export function createTrialLookup(control: TrialControl, delays: TrialDelays): PaperLookup {
  let isFirst = true
  return (arxivId) =>
    control.run('paper-info', delays.source, () => {
      const isRefused = isFirst
      isFirst = false
      return isRefused
        ? { status: 'failed' as const }
        : { status: 'found' as const, item: trialPaper(arxivId) }
    })
}

export function createTrialAnalysis(control: TrialControl, delays: TrialDelays) {
  return (): Promise<ModelAnalysisResponse> =>
    control.run('analysis', delays.analysis, () => ({
      content: TRIAL_ANALYSIS,
      inputTokens: null,
      outputTokens: null
    }))
}
