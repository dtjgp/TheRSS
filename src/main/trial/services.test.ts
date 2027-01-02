import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { AnalysisService } from '../../core/analysis/analysisService'
import { DiscoverPlannerService } from '../../core/discover/discoverPlanner'
import { DiscoverService } from '../../core/discover/discoverService'
import { ResearchRepository } from '../../core/storage/researchRepository'
import { DISCOVER_SOURCE_IDS, type DiscoverRunner } from '../../shared/discover'
import { TrialControl } from './control'
import {
  TrialAgentService,
  TrialDiscoveryService,
  TrialProviderService,
  createTrialAnalysis,
  createTrialDiscover
} from './services'
import { NOT_IN_TRIAL } from '../notInTrial'
import { trialResults } from './syntheticResults'

const delays = { plan: 0, source: 0, analysis: 0, pdf: 0 }

function setup() {
  const repository = new ResearchRepository(new Database(':memory:'))
  const control = new TrialControl('id')
  const provider = new TrialProviderService(repository)
  const agents = new TrialAgentService(control, delays)
  const trial = createTrialDiscover(control, delays)
  const discover = new DiscoverService({
    planner: new DiscoverPlannerService({
      getModelProfile: provider.getExecutionProfile,
      planWithModel: trial.planWithModel,
      planWithLocalAgent: trial.planWithLocalAgent
    }),
    repository,
    ...trial.fetchers
  })
  const analysis = new AnalysisService(
    repository,
    provider,
    createTrialAnalysis(control, delays),
    agents.analyze.bind(agents)
  )
  const search = (sources = DISCOVER_SOURCE_IDS, runner: DiscoverRunner = 'codex') =>
    discover.search(
      { intent: 'question', sources: [...sources], runner },
      { signal: new AbortController().signal }
    )
  return { repository, control, provider, agents, discover, analysis, search }
}

describe('simulated search', () => {
  it('answers all 22 sources, fails GitHub first and succeeds when it is retried', async () => {
    const f = setup()
    const first = await f.search()
    expect(first.status).toBe('partial')
    expect(first.provenance.providerName).toMatch(/^模拟/u)
    for (const source of DISCOVER_SOURCE_IDS)
      expect(first.sourceOutcomes[source]?.status).toBe(
        source === 'github' ? 'failed' : trialResults(source).length > 0 ? 'healthy' : 'no_results'
      )
    expect(first.items.every((item) => item.title.startsWith('【模拟】'))).toBe(true)
    expect(first.items.map((item) => item.externalId)).toContain('2601.00001v2')

    const retried = await f.discover.retry(first, ['github'], {
      signal: new AbortController().signal
    })
    expect(retried.sourceOutcomes.github).toMatchObject({ status: 'healthy', resultCount: 2 })
    expect(retried.items.some((item) => item.kind === 'repository')).toBe(true)
    expect(f.control.calls()).toMatchObject({ plan: 1, 'source:github': 2, 'source:arxiv': 1 })

    expect((await f.search(['github'], 'model-provider')).sourceOutcomes.github.status).toBe(
      'failed'
    )
  })

  it('retries GitHub successfully after a canceled search', async () => {
    const f = setup()
    const abort = new AbortController()
    f.control.pause('source:arxiv')
    const running = f.discover.search(
      { intent: 'question', sources: [...DISCOVER_SOURCE_IDS], runner: 'claude' },
      { signal: abort.signal }
    )
    await expect.poll(() => f.control.waiting('source:arxiv')).toBe(1)
    abort.abort()
    const canceled = await running
    expect(canceled.sourceOutcomes.arxiv.status).toBe('canceled')
    f.control.release('source:arxiv')
    const github = await f.discover.retry(canceled, ['github'], {
      signal: new AbortController().signal
    })
    expect(github.sourceOutcomes.github.status).toBe('healthy')
  })
})

describe('simulated models and tools', () => {
  it('analyze with fixed text and a name that says so', async () => {
    const f = setup()
    const session = await f.search(['arxiv'])
    const itemId = 'arxiv:2601.00001v2'
    f.repository.materializeDiscoverResultForAnalysis(session.id, itemId)
    for (const runner of ['model-provider', 'codex', 'claude'] as const) {
      const artifact = await f.analysis.analyzeItem(itemId, { runner })
      expect(artifact.content).toMatch(/^【模拟分析】不是对论文的真实评价。\n/u)
      expect(artifact.providerName).toMatch(/^模拟/u)
    }
    expect(f.control.calls().analysis).toBe(3)
    expect(await f.agents.getStatuses()).toEqual([
      { runner: 'codex', label: '模拟 Codex CLI', available: true },
      { runner: 'claude', label: '模拟 Claude Code', available: true }
    ])
  })

  it('shows a model service without a key and refuses to change it', async () => {
    const f = setup()
    expect(f.provider.getSummary()).toMatchObject({ name: '模拟模型服务', hasCredential: false })
    expect((await f.provider.getExecutionProfile()).apiKey).toBeNull()
    const discovery = new TrialDiscoveryService(f.repository)
    for (const call of [
      f.provider.save,
      f.provider.clearCredential,
      discovery.refreshSourceContent
    ])
      await expect(call()).rejects.toThrow(NOT_IN_TRIAL)
    expect(f.repository.getModelProvider()).toBeNull()
  })
})
