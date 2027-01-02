import { randomBytes } from 'node:crypto'
import { inspect } from 'node:util'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import type { ModelProtocol } from '../../shared/models'
import { AnalysisService } from '../analysis/analysisService'
import { parseDiscoverPlan } from '../discover/discoverPlan'
import { DiscoverPlannerService } from '../discover/discoverPlanner'
import { ResearchRepository } from '../storage/researchRepository'
import { ProviderService, type ModelExecutionProfile } from './providerService'
import { runPromptWithModel, testModelProviderConnection } from './modelGateway'

/** The key of the user must not come back out of the one place that sends it (K3, K4). */

const PROTOCOLS = ['openai-compatible', 'anthropic-compatible'] as const
const newKey = (length: number) => randomBytes(length).toString('hex').slice(0, length)
const profileOf = (protocol: ModelProtocol, apiKey: string | null): ModelExecutionProfile => ({
  ...{ id: 'default', name: 'Service', protocol, model: 'model', apiKey },
  ...{ baseUrl: 'https://service.example', hasCredential: true, updatedAt: '2026-12-30' }
})
const reply = (protocol: ModelProtocol, text: string) =>
  JSON.stringify(
    protocol === 'openai-compatible'
      ? { choices: [{ message: { content: text } }] }
      : {
          content: [
            { type: 'text', text: 'First.' },
            { type: 'text', text }
          ]
        }
  )
const run = (profile: ModelExecutionProfile, fetcher?: typeof fetch) =>
  runPromptWithModel('Prompt', profile, { systemPrompt: 'System', ...(fetcher ? { fetcher } : {}) })
const failure = (task: Promise<unknown>) =>
  task.then(
    () => null,
    (error: unknown) => error
  )
/** Never shows the text itself when the check fails. */
const expectWithout = (key: string, ...values: unknown[]) =>
  expect(values.map((value) => inspect(value, { depth: null }).includes(key))).toEqual(
    values.map(() => false)
  )

describe.each(PROTOCOLS)('the key in an answer of an %s service', (protocol) => {
  it('makes the whole successful answer unusable', async () => {
    const key = newKey(40)
    const fetcher = vi.fn(async () => new Response(reply(protocol, `Your key is ${key}.`)))
    const error = await failure(run(profileOf(protocol, key), fetcher))
    expect(error).toBeInstanceOf(Error)
    expectWithout(key, error)
    const result = await testModelProviderConnection(profileOf(protocol, key), { fetcher })
    expect(result.status).toBe('protocol_error')
    expectWithout(key, result)
  })

  it('is only looked for when it has 8 characters or more', async () => {
    const answer = (key: string) =>
      failure(
        run(profileOf(protocol, key), async () => new Response(reply(protocol, `Text ${key}`)))
      )
    expect(await answer(newKey(7))).toBeNull()
    expect(await answer(newKey(8))).toBeInstanceOf(Error)
  })

  it('does not stop another answer, also without a key', async () => {
    for (const key of [newKey(40), null]) {
      const fetcher = async () => new Response(reply(protocol, 'A usual answer'))
      expect((await run(profileOf(protocol, key), fetcher)).content).toContain('A usual answer')
    }
  })

  it('leaves with no error of the service, of its answer or of the transport', async () => {
    const key = newKey(40)
    const nested = Object.assign(new Error(`first ${key}`), {
      cause: Object.assign(new Error('second'), { headers: { authorization: `Bearer ${key}` } })
    })
    const answers: readonly (() => Promise<Response>)[] = [
      async () => new Response(`Wrong key ${key}`, { status: 401 }),
      async () => new Response(`Not JSON ${key}`),
      async () => new Response(JSON.stringify({ [key]: key, choices: key, content: [{ key }] })),
      async () => Promise.reject(new Error(`Cannot send ${key}`)),
      async () => Promise.reject(nested),
      async () => Promise.reject(key)
    ]
    for (const fetcher of answers) {
      const error = await failure(run(profileOf(protocol, key), fetcher))
      expect(error).toBeInstanceOf(Error)
      expectWithout(key, error, String(error), (error as Error).stack)
      expectWithout(key, await testModelProviderConnection(profileOf(protocol, key), { fetcher }))
    }
  })

  it('leaves with no error of the real `fetch`, which names a header that it cannot send', async () => {
    // It is refused before a connection is opened.
    const key = `${newKey(20)}\n${newKey(20)}`
    const error = await failure(run(profileOf(protocol, key)))
    expect(error).toBeInstanceOf(Error)
    const text = `${String(error)}\n${(error as Error).stack}`
    expect(key.split('\n').map((part) => text.includes(part))).toEqual([false, false])
  })

  it('keeps every other error as it was', async () => {
    const error = Object.assign(new Error('getaddrinfo ENOTFOUND host'), { code: 'ENOTFOUND' })
    const fetcher = () => Promise.reject(error)
    expect(await failure(run(profileOf(protocol, newKey(40)), fetcher))).toBe(error)
  })
})

/** A complete plan. With a key it is as good a plan, so only the gateway can refuse it. */
const planWith = (rationale: string) =>
  JSON.stringify({
    ...{ version: 'discover-plan-v1', intentSummary: 'Pruning', rationale },
    arxiv: { categories: ['cs.LG'], keywords: ['channel pruning'], excludeKeywords: [] },
    github: { keywords: [], topics: [], languages: [] }
  })

describe('an answer with the key (K4)', () => {
  it('becomes no analysis and no search plan', async () => {
    const key = newKey(40)
    const database = new Database(':memory:')
    const repository = new ResearchRepository(database)
    const item = {
      ...({ id: 'arxiv:2612.00001', source: 'arxiv', kind: 'paper' } as const),
      ...{ externalId: '2612.00001', title: 'Pruning', summary: 'A method.', language: null },
      ...{ url: 'https://arxiv.org/abs/2612.00001', stars: null, metrics: {}, authors: [] },
      ...{ publishedAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z' },
      ...{ categories: ['cs.LG'], topics: [] }
    }
    repository.upsertRankedItems([{ item, score: 1, excluded: false, reasons: [] }], '2026')
    const providers = new ProviderService(repository, {
      isAvailable: async () => true,
      encrypt: async () => Buffer.from('ciphertext'),
      decrypt: async () => ({ value: key, shouldReEncrypt: false })
    })
    await providers.save({ ...profileOf('openai-compatible', key) })
    const echo = planWith(`The key is ${key}`)
    let answer = echo
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(reply('openai-compatible', answer)))
    )
    try {
      const planner = new DiscoverPlannerService({
        getModelProfile: () => providers.getExecutionProfile(),
        planWithModel: (prompt, profile) =>
          runPromptWithModel(prompt, profile, { systemPrompt: 'Plan' }),
        planWithLocalAgent: () => Promise.reject(new Error('Not used'))
      })
      const plan = () =>
        planner.plan({ intent: 'Pruning', sources: ['arxiv'], runner: 'model-provider' })
      const errors = [
        await failure(new AnalysisService(repository, providers).analyzeItem(item.id)),
        await failure(plan())
      ]
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(errors.every((error) => error instanceof Error)).toBe(true)
      expectWithout(key, ...errors)
      expect(database.prepare('SELECT * FROM analysis_artifact').all()).toEqual([])
      expect(parseDiscoverPlan(echo).rationale.includes(key)).toBe(true)
      answer = planWith('The usual words')
      expect((await plan()).plan.rationale).toBe('The usual words')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
