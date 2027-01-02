import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalAgentService, type LocalAgentProcessRequest } from '../core/agents/localAgentService'
import { AnalysisService } from '../core/analysis/analysisService'
import { analyzeWithModel, buildAnalysisPrompt } from '../core/models/modelGateway'
import { ProviderService } from '../core/models/providerService'
import { ResearchRepository } from '../core/storage/researchRepository'
import type { DiscoveryItem } from '../shared/discovery'
import type { UiLanguage } from '../shared/unifiedSettings'
import { WindowApplication, type ApplicationServices } from './windowApplication'

/** LA12: one task has one language, from the saved setting to the stored version. */

const base = {
  ...{ publishedAt: '2026-08-14T00:00:00.000Z', updatedAt: '2026-08-14T00:00:00.000Z' },
  ...{ authors: [], categories: [], topics: [], language: null, stars: null, metrics: {} }
}
const ITEMS = {
  paper: {
    ...{ ...base, id: 'arxiv:2608.00001', source: 'arxiv', kind: 'paper' },
    ...{ externalId: '2608.00001', title: 'Structured pruning', summary: 'A method.' },
    url: 'https://arxiv.org/abs/2608.00001'
  },
  repository: {
    ...{ ...base, id: 'github:owner/repo', source: 'github', kind: 'repository' },
    ...{ externalId: 'owner/repo', title: 'owner/repo', summary: '剪枝工具。' },
    url: 'https://github.com/owner/repo'
  }
} as const satisfies Record<string, DiscoveryItem>
const VERSIONS = {
  zh: { paper: 'llm-wiki-paper-l1-v3', repository: 'discovery-analysis-v2' },
  en: { paper: 'llm-wiki-paper-l1-v3-en', repository: 'discovery-analysis-v2-en' }
} as const
const CASES = (['model-provider', 'codex', 'claude'] as const).flatMap((runner) =>
  (['paper', 'repository'] as const).flatMap((name) =>
    (['zh', 'en'] as const).map((language) => ({ runner, name, language }))
  )
)

const open: Database.Database[] = []
afterEach(() => open.splice(0).forEach((database) => database.close()))

async function setup(initial: UiLanguage) {
  const database = new Database(':memory:')
  open.push(database)
  const repository = new ResearchRepository(database)
  repository.upsertRankedItems(
    Object.values(ITEMS).map((item) => ({ item, score: 1, excluded: false, reasons: [] })),
    '2026-08-15T10:00:00.000Z'
  )
  /** What waits before the request: the key of the service, or the search for the tool. */
  const wait = { until: Promise.resolve(), reached: () => {} }
  const pause = async (): Promise<void> => {
    wait.reached()
    await wait.until
  }
  const provider = new ProviderService(repository, {
    isAvailable: async () => true,
    encrypt: async (value) => Buffer.from(value),
    decrypt: async (value) => {
      await pause()
      return { value: value.toString(), shouldReEncrypt: false }
    }
  })
  await provider.save({
    ...{ name: 'Service', protocol: 'openai-compatible', baseUrl: 'https://service.invalid' },
    ...{ model: 'model-1', apiKey: ['a', 'placeholder', 'key'].join('-') }
  })
  /** The prompt of each request, without what is around it. */
  const prompts: string[] = []
  const fetcher = (async (_url: unknown, request: RequestInit) => {
    prompts.push(JSON.parse(String(request.body)).messages[1].content)
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Answer' } }] }))
  }) as typeof fetch
  const agents = new LocalAgentService({
    resolveExecutable: async (runner) => {
      await pause()
      return `/fixture/${runner}`
    },
    execute: async ({ stdin }: LocalAgentProcessRequest) => {
      prompts.push(stdin.slice(stdin.indexOf('\n\n') + 2))
      return 'Answer'
    },
    environment: {}
  })
  const analysis = new AnalysisService(
    ...([repository, provider] as const),
    (item, profile, options) => analyzeWithModel(item, profile, { ...options, fetcher }),
    agents.analyze.bind(agents)
  )
  const setting = { language: initial }
  const library = { withOldWrite: (write: () => unknown) => write() }
  const application = new WindowApplication(
    { repository, provider, analysis, agents, library } as unknown as ApplicationServices,
    {
      ...{ ownerId: 'window', isAvailable: () => true, stillWanted: () => true },
      confirmPromotion: async () => false,
      language: () => setting.language
    }
  )
  /** The next request waits before it is made. */
  const hold = () => {
    let release!: () => void
    wait.until = new Promise((resolve) => (release = resolve))
    const reached = new Promise<void>((resolve) => (wait.reached = resolve))
    return { reached, release }
  }
  const stored = () =>
    database.prepare('SELECT prompt_version FROM analysis_artifact ORDER BY rowid').pluck().all()
  return { repository, analysis, api: application.api, setting, prompts, hold, stored }
}
const promptOf = (
  { repository }: Awaited<ReturnType<typeof setup>>,
  name: keyof typeof ITEMS,
  language: UiLanguage
) => buildAnalysisPrompt(repository.getDiscoveryItem(ITEMS[name].id)!, language)

describe('the language of an analysis (LA12)', () => {
  it.each(CASES)(
    'of a $name with $runner in $language is in its request and its version',
    async ({ runner, name, language }) => {
      const f = await setup(language)
      const artifact = await f.api.analyzeItem(ITEMS[name].id, runner)
      expect(f.prompts).toEqual([promptOf(f, name, language)])
      expect(artifact.promptVersion).toBe(VERSIONS[language][name])
      expect(f.stored()).toEqual([VERSIONS[language][name]])
    }
  )

  it.each(CASES)(
    'stays $language for a $name with $runner when the setting changes meanwhile',
    async ({ runner, name, language }) => {
      const f = await setup(language)
      const next = language === 'zh' ? 'en' : 'zh'
      const { reached, release } = f.hold()
      const task = f.api.analyzeItem(ITEMS[name].id, runner)
      await reached
      f.setting.language = next
      release()
      expect((await task).promptVersion).toBe(VERSIONS[language][name])
      expect(f.prompts).toEqual([promptOf(f, name, language)])
      // The next one has the new language.
      await f.api.analyzeItem(ITEMS[name].id, runner)
      expect(f.prompts[1]).toBe(promptOf(f, name, next))
      expect(f.stored()).toEqual([VERSIONS[language][name], VERSIONS[next][name]])
    }
  )

  it.each(CASES.filter(({ language }) => language === 'zh'))(
    'is the saved one for a $name with $runner, whatever a page sends',
    async ({ runner, name }) => {
      const f = await setup('zh')
      const analyze = f.api.analyzeItem as (...args: unknown[]) => Promise<unknown>
      await analyze(ITEMS[name].id, runner, 'en', { language: 'en' })
      expect(f.prompts).toEqual([promptOf(f, name, 'zh')])
      expect(f.stored()).toEqual([VERSIONS.zh[name]])
    }
  )

  it('of older results stays, and neither it nor the version makes them out of date', async () => {
    const f = await setup('zh')
    const old = await f.api.analyzeItem(ITEMS.paper.id, 'codex')
    const versions = ['llm-wiki-paper-l1-v1', 'llm-wiki-paper-l1-v2', 'discovery-analysis-v1']
    const older = versions.map((promptVersion) => ({ ...old, id: promptVersion, promptVersion }))
    for (const artifact of older)
      f.repository.saveAnalysis(artifact, { inputTokens: null, outputTokens: null })
    f.setting.language = 'en'
    const recent = await f.api.analyzeItem(ITEMS.paper.id, 'codex')
    for (const artifact of [old, ...older, recent])
      expect(await f.api.getAnalysisArtifact(artifact.id)).toMatchObject({
        ...{ artifact, freshness: 'current' }
      })
    // Only the two that were asked for were made.
    expect(f.prompts).toHaveLength(2)
  })
})
