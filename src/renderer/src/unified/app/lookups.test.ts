import { describe, expect, it, vi } from 'vitest'
import type { DiscoverSnapshot } from '../../../../shared/discover'
import type { LocalPaperLookup } from '../../../../shared/discoverHistory'
import type {
  LlmWikiBatchStatusRequest,
  LlmWikiBatchStatusResponse,
  LlmWikiLibraryStatus
} from '../../../../shared/llmWikiLibrary'
import type { LocalAgentStatus, ModelProviderSummary } from '../../../../shared/models'
import type { DefaultRunner } from '../../../../shared/unifiedSettings'
import { runnerCopy } from '../copy/common'
import { FakeMethod, flush, refuse } from '../today/fakeReader.testSupport'
import { createLocalPapers } from './localPapers'
import { createRunnerStore } from './runners'
import { createWikiStatusStore } from './wikiStatus'

const PAPER = '2612.24109'

describe('LocalPapers', () => {
  const found: LocalPaperLookup = {
    status: 'found',
    itemId: 'arxiv:1',
    externalId: `${PAPER}v2`,
    title: 'A paper',
    sessionId: null
  }
  const setup = () => {
    const find = new FakeMethod<string, LocalPaperLookup>(null)
    const papers = createLocalPapers({ findLocalPaper: find.invoke })
    return { find, papers, match: (id = PAPER) => papers.getSnapshot().get(id) }
  }

  it('asks once for a menu and a tab, and keeps the papers apart', async () => {
    const { find, papers, match } = setup()
    const listener = vi.fn()
    papers.subscribe(listener)
    papers.request(PAPER)
    papers.request(PAPER)
    expect(match()).toEqual({ status: 'pending' })
    papers.request('2612.00001')
    find.calls[0]?.reply(found)
    await flush()
    papers.request(PAPER)
    expect(find.calls.map(({ args }) => args)).toEqual([PAPER, '2612.00001'])
    expect(match()).toBe(found)
    expect(match('2612.00001')).toEqual({ status: 'pending' })
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('repeats a failed request but not an empty answer', async () => {
    const { find, papers, match } = setup()
    papers.request(PAPER)
    find.last.fail()
    await flush()
    expect(match()).toEqual({ status: 'failed' })
    papers.request(PAPER)
    find.last.reply({ status: 'none' })
    await flush()
    papers.request(PAPER)
    expect(find.count).toBe(2)
    expect(match()).toEqual({ status: 'none' })
  })

  it('drops the late answer of a request that was sent before the cache was cleared', async () => {
    const { find, papers, match } = setup()
    papers.request(PAPER)
    papers.invalidate()
    expect(match()).toBeUndefined()
    papers.request(PAPER)
    find.calls[1]?.reply(found)
    await flush()
    find.calls[0]?.reply({ status: 'none' })
    await flush()
    expect(match()).toBe(found)
  })

  it('has no answer without the interface', () => {
    const papers = createLocalPapers({})
    papers.request(PAPER)
    expect(papers.getSnapshot().get(PAPER)).toEqual({ status: 'failed' })
  })
})

describe('WikiStatusStore', () => {
  const status = (arxivId: string, value: LlmWikiLibraryStatus['status'] = 'recorded') =>
    ({ arxivId, status: value }) as LlmWikiLibraryStatus
  const reply = (ids: readonly string[], value?: LlmWikiLibraryStatus['status']) => ({
    checkedAt: '2026-12-27T00:00:00.000Z',
    statuses: Object.fromEntries(ids.map((id) => [id, status(id, value)]))
  })
  const setup = () => {
    const read = new FakeMethod<LlmWikiBatchStatusRequest, LlmWikiBatchStatusResponse>(null)
    const wiki = createWikiStatusStore({ getLlmWikiStatuses: read.invoke })
    return { read, wiki, match: (id = PAPER) => wiki.getSnapshot().get(id) }
  }

  it('asks once for each paper, in batches the interface accepts', async () => {
    const { read, wiki, match } = setup()
    const ids = Array.from({ length: 201 }, (_, index) => `2612.${String(10000 + index)}`)
    wiki.request([...ids, `${ids[0] ?? ''}v3`, 'not an identifier'])
    expect(read.calls.map(({ args }) => args)).toEqual([
      { arxivIds: ids.slice(0, 200) },
      { arxivIds: ids.slice(200) }
    ])
    expect(match(ids[0])).toBe('pending')
    read.calls[0]?.reply(reply(ids.slice(0, 199)))
    read.calls[1]?.fail()
    await flush()
    expect(match(ids[0])).toEqual(status(ids[0] ?? ''))
    expect([match(ids[199]), match(ids[200])]).toEqual(['failed', 'failed'])
    wiki.request(ids)
    expect(read.last.args).toEqual({ arxivIds: ids.slice(199) })
  })

  it('does not let an old answer replace the one of a new check', async () => {
    const { read, wiki, match } = setup()
    wiki.request([PAPER, '2612.00001'])
    wiki.refresh([`${PAPER}v2`])
    expect(read.last.args).toEqual({ arxivIds: [PAPER], refresh: true })
    read.calls[1]?.reply(reply([PAPER]))
    await flush()
    read.calls[0]?.reply(reply([PAPER, '2612.00001'], 'not-found'))
    await flush()
    expect(match()).toEqual(status(PAPER))
    expect(match('2612.00001')).toEqual(status('2612.00001', 'not-found'))
    const listener = vi.fn()
    wiki.subscribe(listener)
    wiki.request([PAPER])
    expect(listener).not.toHaveBeenCalled()
  })

  it('has no status without the interface', () => {
    const wiki = createWikiStatusStore({})
    wiki.request([PAPER])
    expect(wiki.getSnapshot().get(PAPER)).toBe('failed')
  })
})

describe('RunnerStore', () => {
  const service = { name: '实验室', model: 'model-1' } as ModelProviderSummary
  const agent = (runner: 'codex' | 'claude', available = true, label = 'Any') => ({
    runner,
    label,
    available
  })
  const setup = () => {
    const provider = new FakeMethod<void, ModelProviderSummary | null>(() => service)
    const agents = new FakeMethod<void, readonly LocalAgentStatus[]>(() => [
      agent('codex'),
      agent('claude')
    ])
    const latest = new FakeMethod<void, DiscoverSnapshot | null>(() => null)
    const runners = createRunnerStore({
      getModelProvider: provider.invoke,
      getLocalAgentStatuses: agents.invoke,
      getLatestDiscover: latest.invoke
    })
    const load = async () => {
      runners.refresh()
      await flush()
      return runners.getSnapshot()
    }
    return { provider, agents, latest, runners, load }
  }

  it('takes the default of the settings first, also when it cannot be used', async () => {
    const { provider, agents, latest } = setup()
    agents.auto = () => []
    const answer = new FakeMethod<void, DefaultRunner>(null)
    const api = {
      getModelProvider: provider.invoke,
      getLocalAgentStatuses: agents.invoke,
      getLatestDiscover: latest.invoke
    }
    const runners = createRunnerStore(api, () => answer.invoke())
    runners.refresh()
    await flush()
    // Another runner could be used before the default is known.
    expect(runners.getSnapshot()).toMatchObject({ phase: 'loading', current: null })
    answer.last.reply('claude')
    await flush()
    const { current, runners: choices } = runners.getSnapshot()
    expect(current).toBe('claude')
    expect(choices.find(({ id }) => id === 'claude')?.available).toBe(false)
  })

  it('follows a new default at once, and the user can still choose another one', async () => {
    const { runners, load, latest } = setup()
    runners.setDefault('codex')
    expect(latest.count).toBe(0)
    expect((await load()).current).toBe('codex')
    runners.choose('model-provider')
    expect((await load()).current).toBe('model-provider')
    runners.setDefault('claude')
    expect(runners.getSnapshot().current).toBe('claude')
    latest.auto = () => ({ runner: 'codex' }) as DiscoverSnapshot
    runners.setDefault('auto')
    expect(runners.getSnapshot()).toMatchObject({ phase: 'loading', current: null })
    await flush()
    expect(runners.getSnapshot()).toMatchObject({ phase: 'ready', current: 'codex' })
  })

  it('takes the first available runner when there was no search', async () => {
    const { provider, agents, runners, load } = setup()
    expect(runners.getSnapshot()).toEqual({ phase: 'loading', current: null, runners: [] })
    provider.auto = () => null
    const first = await load()
    expect(first.current).toBe('claude')
    expect(first.runners).toEqual([
      {
        id: 'model-provider',
        name: runnerCopy.names['model-provider'],
        available: false,
        detail: runnerCopy.noProvider
      },
      { id: 'claude', name: '本机 Claude Code', available: true, detail: runnerCopy.agent },
      { id: 'codex', name: '本机 Codex', available: true, detail: runnerCopy.agent }
    ])
    // It is not changed when it goes away, because another one has other costs.
    agents.auto = () => [agent('codex')]
    provider.auto = () => service
    const second = await load()
    expect(second.current).toBe('claude')
    expect(second.runners.map(({ available }) => available)).toEqual([true, false, true])
    expect(second.runners[0]?.detail).toBe('使用已配置的服务：实验室，model-1')
  })

  it('takes the runner of the last search, also when it is not available now', async () => {
    const { agents, latest, load } = setup()
    latest.auto = () => ({ runner: 'codex' }) as DiscoverSnapshot
    agents.auto = () => [agent('codex', false)]
    expect((await load()).current).toBe('codex')
    await load()
    expect(latest.count).toBe(1)
  })

  it('has no runner when none is available, and keeps the names of the trial', async () => {
    const { provider, agents, load } = setup()
    provider.auto = () => null
    agents.auto = () => [agent('claude', false, '模拟 Claude Code')]
    const { current, phase, runners } = await load()
    expect([phase, current]).toEqual(['ready', null])
    expect(runners.map(({ name }) => name)).toEqual(['模型服务', '模拟 Claude Code', '本机 Codex'])
  })

  it('keeps the choice of the user over a late answer', async () => {
    const { latest, runners } = setup()
    latest.auto = null
    runners.refresh()
    runners.choose('codex')
    latest.last.reply(null)
    await flush()
    expect(runners.getSnapshot()).toMatchObject({ phase: 'ready', current: 'codex' })
  })

  it('reports a failed read and drops the answer of an older one', async () => {
    const { provider, runners, load } = setup()
    provider.auto = refuse
    expect((await load()).phase).toBe('failed')
    provider.auto = null
    runners.refresh()
    expect(runners.getSnapshot().phase).toBe('loading')
    runners.refresh()
    provider.calls[2]?.reply(null)
    await flush()
    expect(runners.getSnapshot().current).toBe('claude')
    provider.calls[1]?.fail()
    await flush()
    expect(runners.getSnapshot().phase).toBe('ready')
  })
})
