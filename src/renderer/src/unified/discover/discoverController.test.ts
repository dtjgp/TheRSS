import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DISCOVER_SOURCE_IDS } from '../../../../shared/discover'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import type { AppServices } from '../app/services'
import { messageTextOf, pressStar } from '../app/services.testSupport'
import { discoverCopy } from '../copy/discover'
import { flush, refuse } from '../today/fakeReader.testSupport'
import {
  CANCELED,
  FakeDiscover,
  repositoryItem,
  resultItem,
  snapshotOf,
  summaryOf
} from './discover.testSupport'

const FIRST = snapshotOf('one', 'first question', [resultItem('2612.00001')])
const NEW = snapshotOf('two', 'new question', [resultItem('2612.00002')])

let fake: FakeDiscover
let services: AppServices
const controller = () => services.discover
const state = () => controller().getSnapshot()
const message = () => messageTextOf(services) ?? null
const starred = (id: string) => services.library.getSnapshot().works.get(arxivKey(id))?.marks.saved

/** A ready page, by default with one stored search. */
async function ready(latest = FIRST): Promise<void> {
  fake.latest.auto = () => latest
  services = fake.services()
  controller().subscribe(() => undefined)
  controller().start()
  controller().setActive(true)
  await flush()
}
/** Asks and starts a search. */
function ask(question: string): void {
  controller().setQuestion(question)
  controller().submit()
}

beforeEach(async () => {
  fake = new FakeDiscover()
  await ready()
})
afterEach(() => vi.useRealTimers())

describe('start', () => {
  it('reads the choices for the first listener and the stored searches for the page', async () => {
    fake = new FakeDiscover()
    services = fake.services()
    await flush()
    expect([fake.preference.count, fake.provider.count, fake.latest.count]).toEqual([0, 0, 0])
    expect(state().selectedSources).toBeNull()

    controller().subscribe(() => undefined)
    controller().subscribe(() => undefined)
    await flush()
    expect([fake.preference.count, fake.provider.count, fake.recent.count]).toEqual([1, 1, 0])
    expect(state().selectedSources).toBe(2)

    const before = fake.latest.count
    controller().start()
    controller().start()
    await flush()
    expect([fake.latest.count - before, fake.recent.count]).toEqual([1, 1])
  })

  it('shows the last search with its question and sends nothing', () => {
    expect(state().draft.text).toBe('first question')
    expect(state().session).toEqual({ snapshot: FIRST, isStored: true, lost: 0 })
    expect(state().latestId).toBe('one')
    expect(fake.search.count).toBe(0)
  })

  it('keeps what the user wrote before the last search arrived', async () => {
    fake = new FakeDiscover()
    fake.latest.auto = null
    services = fake.services()
    controller().start()
    controller().setQuestion('typed early')
    for (const call of fake.latest.calls) call.reply(FIRST)
    await flush()
    expect(state().draft.text).toBe('typed early')
    expect(state().session?.snapshot.id).toBe('one')
  })

  it('reads the last search again after a failure', async () => {
    fake = new FakeDiscover()
    fake.latest.auto = refuse
    services = fake.services()
    controller().start()
    await flush()
    expect(state().latest).toBe('failed')
    fake.latest.auto = () => FIRST
    controller().retryLatest()
    expect(state().latest).toBe('reading')
    await flush()
    expect(state()).toMatchObject({ latest: 'ready', latestId: 'one' })
  })
})

describe('search', () => {
  it('sends the question, the sources and the runner once', async () => {
    controller().setQuestion('  new question ')
    controller().submit()
    controller().submit()
    expect(fake.search.calls.map(({ args }) => args.request)).toEqual([
      { intent: 'new question', runner: 'claude', sources: ['arxiv', 'github'] }
    ])
    expect(fake.search.last.args.runId).toMatch(/^[A-Za-z0-9:_-]{1,100}$/u)
    expect(state().run).toMatchObject({ phase: 'planning', completed: 0, canceling: false })

    fake.progress({ completedSources: 1 })
    expect(state().run).toMatchObject({ phase: 'searching', completed: 1 })
    fake.progress({ runId: 'another-run', completedSources: 2 })
    expect(state().run?.completed).toBe(1)

    fake.search.last.reply(NEW)
    await flush()
    expect(state().run).toBeNull()
    expect(state().session).toEqual({ snapshot: NEW, isStored: false, lost: 0 })
    expect(state().latestId).toBe('two')
    expect(fake.recent.count).toBe(2)
    expect(fake.listening).toBe(0)
    expect(message()).toBeNull()
  })

  it('does not take the sources and the runner that change during the run', () => {
    ask('new question')
    controller().toggleSource('github')
    controller().selectAllSources()
    controller().restoreDefaultSources()
    expect(state().selectedSources).toBe(2)
    expect(state().run?.sources).toEqual(['arxiv', 'github'])
  })

  it('shows the default filters after a search and closes the open result before it', async () => {
    controller().openResult('arxiv:2612.00001v1')
    controller().setFilters({ kind: 'repository', wiki: 'collected' })
    ask('new question')
    expect(state().open).toBeNull()
    fake.search.last.reply(NEW)
    await flush()
    expect(state().filters).toEqual({
      kind: 'all',
      timeRange: 'all',
      sortOrder: 'relevance',
      wiki: 'all'
    })
  })

  it('does not let its older list change a star that was confirmed later', async () => {
    ask('new question')
    await pressStar(services, {
      itemId: 'arxiv:2612.00002v1',
      workKey: arxivKey('2612.00002')
    })
    fake.search.last.reply(NEW)
    await flush()
    expect(starred('2612.00002')).toBe(true)
  })

  it('forgets the local papers and asks for the wiki status of its papers', async () => {
    services.localPapers.request('2612.00002')
    await flush()
    const item = repositoryItem('tool')
    ask('new question')
    fake.search.last.reply({ ...NEW, items: [...NEW.items, item] })
    await flush()
    expect(services.localPapers.getSnapshot().size).toBe(0)
    expect(fake.wiki.last.args.arxivIds).toEqual(['2612.00002'])
  })

  it('announces the end only while the user is somewhere else', async () => {
    ask('new question')
    controller().setActive(false)
    fake.search.last.reply(NEW)
    await flush()
    const shown = services.shell.getSnapshot().message
    expect(message()).toBe(discoverCopy.finished(1))
    services.shell.openPage('weekly')
    const { run } = shown!.action as { run: () => void }
    run()
    expect(services.shell.getSnapshot().page).toBe('discover')
  })

  it.each([
    ['failed', snapshotOf('x', 'q', [], { arxiv: 'failed' }), discoverCopy.allFailed],
    ['canceled', snapshotOf('x', 'q', [], { arxiv: 'canceled' }), discoverCopy.canceled(1)]
  ])('names a %s search as it is when the user is somewhere else', async (_name, result, text) => {
    ask('q')
    controller().setActive(false)
    fake.search.last.reply(result)
    await flush()
    expect(message()).toBe(text)
  })

  it('settles for half a second after each run, and not while another one goes on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pass = (time: number) => vi.advanceTimersByTimeAsync(time)
    const settling = () => state().settling
    ask('new question')
    expect(settling()).toBe(false)
    fake.search.last.reply(NEW)
    await pass(0)
    expect(settling()).toBe(true)
    await pass(100)
    ask('another question')
    expect(settling()).toBe(false)
    fake.search.last.fail()
    await pass(499)
    expect(settling()).toBe(true)
    await pass(1)
    expect(settling()).toBe(false)
    expect(fake.search.count).toBe(2)
  })
})

describe('what blocks a search', () => {
  const attempts = [
    ['the button and Enter', () => controller().submit()],
    ['another page', () => controller().open('a question', true)]
  ] as const

  /** Nothing is sent now, and nothing is sent when the reason goes away. */
  async function staysQuiet(attempt: () => void, resolve: () => void): Promise<void> {
    attempt()
    await flush()
    expect(fake.search.count).toBe(0)
    resolve()
    await flush()
    expect(fake.search.count).toBe(0)
    expect(state().run).toBeNull()
  }

  it.each(attempts)('waits for the sources (%s)', async (_name, attempt) => {
    fake = new FakeDiscover()
    fake.preference.auto = null
    await ready()
    await staysQuiet(attempt, () => fake.preference.last.reply({ sources: ['arxiv'] } as never))
    expect(state().selectedSources).toBe(1)
  })

  it.each(attempts)('does not search when the sources cannot be read (%s)', async (_n, attempt) => {
    fake = new FakeDiscover()
    fake.preference.auto = refuse
    await ready()
    expect(state().sources.phase).toBe('failed')
    fake.preference.auto = null
    await staysQuiet(attempt, () => {
      controller().retrySources()
      expect(state().sources.phase).toBe('loading')
      fake.preference.last.reply({ sources: ['arxiv'] } as never)
    })
    expect(state().sources.phase).toBe('ready')
  })

  it.each(attempts)('needs a source (%s)', async (_name, attempt) => {
    controller().toggleSource('arxiv')
    controller().toggleSource('github')
    expect(state().selectedSources).toBe(0)
    await staysQuiet(attempt, () => controller().restoreDefaultSources())
    expect(state().selectedSources).toBe(2)
  })

  it.each(attempts)('waits for the runner (%s)', async (_name, attempt) => {
    fake = new FakeDiscover()
    fake.provider.auto = null
    await ready()
    await staysQuiet(attempt, () => fake.provider.last.reply(null))
  })

  it.each(attempts)(
    'needs an available runner and changes none itself (%s)',
    async (_n, attempt) => {
      fake = new FakeDiscover()
      fake.answers.getLocalAgentStatuses = () => Promise.resolve([])
      await ready()
      expect(services.runners.getSnapshot()).toMatchObject({ phase: 'ready', current: 'claude' })
      await staysQuiet(attempt, () => services.runners.choose('model-provider'))
    }
  )

  it('needs a question', async () => {
    controller().setQuestion('   ')
    await staysQuiet(
      () => controller().submit(),
      () => controller().setQuestion('question')
    )
    await staysQuiet(
      () => controller().open('  ', true),
      () => controller().setQuestion('question')
    )
  })

  it('does not start a second run', async () => {
    ask('new question')
    controller().open('other question', true)
    controller().searchAgain()
    controller().retry()
    fake.search.last.reply(NEW)
    await flush()
    expect([fake.search.count, fake.retry.count]).toEqual([1, 0])
    expect(state().draft.text).toBe('other question')
  })
})

describe('new default sources from the settings (S4)', () => {
  it('are taken for the next search when the user did not change the sources', () => {
    controller().defaultsSaved(['github'])
    expect(state().sources).toEqual({ phase: 'ready', selected: ['github'], defaults: ['github'] })
    expect(state().selectedSources).toBe(1)
  })

  it('leave a changed choice alone, and are there when the user goes back to them', () => {
    controller().toggleSource('github')
    controller().defaultsSaved(['github', 'folo:64'])
    expect(state().sources.selected).toEqual(['arxiv'])
    controller().restoreDefaultSources()
    expect(new Set(state().sources.selected)).toEqual(new Set(['github', 'folo:64']))
  })

  it('leave a changed choice alone also after they were the same once', () => {
    controller().toggleSource('github')
    controller().defaultsSaved(['arxiv'])
    controller().defaultsSaved(['arxiv', 'folo:64'])
    expect(state().sources.selected).toEqual(['arxiv'])
    // Back to the defaults, the choice follows them again.
    controller().restoreDefaultSources()
    controller().defaultsSaved(['github'])
    expect(state().sources.selected).toEqual(['github'])
  })

  it('leave a choice alone that is the same as the old defaults', () => {
    controller().toggleSource('github')
    controller().toggleSource('github')
    controller().defaultsSaved(['github'])
    expect(state().sources.selected).toEqual(['arxiv', 'github'])
  })

  it('are followed again after the sources were read again', async () => {
    controller().toggleSource('github')
    controller().retrySources()
    await flush()
    controller().defaultsSaved(['github'])
    expect(state().sources.selected).toEqual(['github'])
  })

  it('win against an older read, and need none before the page was used', async () => {
    fake.preference.auto = null
    controller().retrySources()
    controller().defaultsSaved(['github'])
    fake.preference.last.reply({ sources: ['arxiv'] } as never)
    await flush()
    expect(state().sources.selected).toEqual(['github'])

    const unused = fake.services().discover
    unused.defaultsSaved(['github'])
    expect(unused.getSnapshot().sources.phase).toBe('loading')
    expect(unused.getSnapshot().selectedSources).toBeNull()
  })

  it('do not change a running search', () => {
    ask('a question')
    controller().defaultsSaved(['github'])
    expect(state().run?.sources).toEqual(['arxiv', 'github'])
    expect(state().sources.selected).toEqual(['github'])
  })
})

describe('sources', () => {
  it('keeps the order of the registry and offers all and the default', () => {
    controller().toggleSource('folo:64')
    controller().toggleSource('arxiv')
    expect(state().sources.selected).toEqual(
      DISCOVER_SOURCE_IDS.filter((id) => id === 'folo:64' || id === 'github')
    )
    controller().selectAllSources()
    expect(state().selectedSources).toBe(22)
    controller().restoreDefaultSources()
    expect(state().sources.selected).toEqual(['arxiv', 'github'])
  })
})

describe('cancel and failure', () => {
  it('keeps the new text and the earlier results when the plan is canceled', async () => {
    ask('question A')
    controller().setQuestion('question B')
    controller().cancel()
    controller().cancel()
    expect(fake.cancel.calls.map(({ args }) => args)).toEqual([fake.search.last.args.runId])
    expect(state().run?.canceling).toBe(true)
    await flush()
    expect(state().run?.canceling).toBe(true)
    fake.search.last.fail(CANCELED)
    await flush()
    expect(state()).toMatchObject({ run: null, problem: null, latestId: 'one' })
    expect(state().draft.text).toBe('question B')
    expect(state().session?.snapshot).toBe(FIRST)
    expect(message()).toBe(discoverCopy.nothingNew)
  })

  it('keeps the new text and the earlier results when the plan fails', async () => {
    ask('question A')
    controller().setQuestion('question B')
    fake.search.last.fail()
    await flush()
    expect(state()).toMatchObject({ run: null, problem: 'plan' })
    expect(state().session?.snapshot).toBe(FIRST)
    controller().searchAgain()
    expect(fake.search.count).toBe(1)
    controller().submit()
    expect(fake.search.last.args.request.intent).toBe('question B')
    expect(state()).toMatchObject({ problem: null, failed: null })
  })

  it('does not call it a failed plan when the sources were already asked', async () => {
    ask('question A')
    fake.progress({ completedSources: 0 })
    fake.search.last.fail()
    await flush()
    expect(state().problem).toBe('search')
  })

  it('takes the returned session when cancel and the end cross', async () => {
    ask('new question')
    controller().cancel()
    fake.search.last.reply(NEW)
    await flush()
    expect(state().session?.snapshot).toBe(NEW)
    expect(message()).toBeNull()
  })

  it('lets the user cancel again when the request did not arrive', async () => {
    fake.cancel.auto = refuse
    ask('new question')
    controller().cancel()
    await flush()
    expect(state().run?.canceling).toBe(false)
    expect(message()).toBe(discoverCopy.notCanceled)
    fake.cancel.auto = (runId) => ({ runId, canceled: true })
    controller().cancel()
    await flush()
    expect(state().run?.canceling).toBe(true)
  })

  it('says that an earlier run is still active', async () => {
    ask('new question')
    fake.search.last.fail(
      new Error(
        "Error invoking remote method 'discover:search': Error: A Discover run is already active for this window"
      )
    )
    await flush()
    expect(state().problem).toBe('busy')
  })

  it('does not take the progress and the reply of a run that has ended', async () => {
    ask('question A')
    const { runId } = fake.search.last.args
    fake.search.last.fail(CANCELED)
    await flush()
    ask('question B')
    fake.progress({ runId, completedSources: 2 })
    expect(state().run).toMatchObject({ phase: 'planning', completed: 0 })
  })
})

describe('retry', () => {
  const arxiv = resultItem('2612.00001')
  const PARTIAL = snapshotOf('partial', 'first question', [arxiv], {
    arxiv: 'healthy',
    github: 'failed',
    'folo:64': 'partial',
    'folo:77': 'canceled',
    'folo:79': 'no_results'
  })
  beforeEach(async () => {
    fake = new FakeDiscover()
    await ready(PARTIAL)
  })

  it('sends only the unfinished sources and keeps results, filters and the open one', async () => {
    controller().setFilters({ sortOrder: 'newest' })
    controller().openResult(arxiv.id)
    controller().retry()
    controller().retry()
    expect(fake.retry.count).toBe(1)
    expect(fake.retry.last.args.sessionId).toBe('partial')
    expect(new Set(fake.retry.last.args.sources)).toEqual(new Set(['github', 'folo:64', 'folo:77']))
    expect(state().run).toMatchObject({ kind: 'retry', phase: 'searching' })
    expect(state().session?.snapshot).toBe(PARTIAL)

    const again = { ...arxiv, score: 90 }
    const next = snapshotOf('next', 'first question', [again, repositoryItem('tool')])
    fake.retry.last.reply(next)
    await flush()
    expect(state().session).toEqual({ snapshot: next, isStored: false, lost: 0 })
    expect(state().filters.sortOrder).toBe('newest')
    expect(state().open).toEqual({ item: again, sessionId: 'next' })
    expect(fake.search.count).toBe(0)
  })

  it('uses the new session after a canceled retry', async () => {
    controller().retry()
    controller().cancel()
    const canceled = snapshotOf('again', 'first question', [arxiv], {
      arxiv: 'healthy',
      github: 'canceled'
    })
    fake.retry.last.reply(canceled)
    await flush()
    controller().retry()
    expect(fake.retry.last.args).toMatchObject({ sessionId: 'again', sources: ['github'] })
  })

  it('keeps everything when the retry is refused', async () => {
    controller().openResult(arxiv.id)
    controller().retry()
    fake.retry.last.fail()
    await flush()
    expect(state()).toMatchObject({ problem: 'retry', run: null, latestId: 'partial' })
    expect(state().session?.snapshot).toBe(PARTIAL)
    expect(state().open?.item.id).toBe(arxiv.id)
  })

  it('says how many earlier results the new session does not have', async () => {
    controller().openResult(arxiv.id)
    controller().retry()
    fake.retry.last.reply(snapshotOf('next', 'first question', [repositoryItem('tool')]))
    await flush()
    expect(state().session?.lost).toBe(1)
    // The open result stays until the user closes it.
    expect(state().open).toEqual({ item: arxiv, sessionId: 'partial' })
  })

  it('does not retry an earlier search', async () => {
    fake.local.auto = () => ({ kind: 'discover', snapshot: PARTIAL, itemId: arxiv.id })
    ask('new question')
    fake.search.last.reply(NEW)
    await flush()
    controller().openRecent(summaryOf(PARTIAL))
    await flush()
    expect(state().session?.snapshot).toBe(PARTIAL)
    controller().retry()
    expect(fake.retry.count).toBe(0)
  })
})

describe('draft', () => {
  const undo = () => services.undo.run()

  it('replaces an unsearched question and gives it back once', async () => {
    controller().setQuestion('my own question')
    services.shell.openDiscover('from a paper', false)
    expect(state().draft.text).toBe('from a paper')
    expect(message()).toBe(discoverCopy.replaced)
    await expect(undo()).resolves.toBe('done')
    expect(state().draft.text).toBe('my own question')
    await expect(undo()).resolves.toBe('none')
    expect(fake.search.count).toBe(0)
  })

  it('has no undo after the user typed, even back to the same text', async () => {
    controller().setQuestion('my own question')
    controller().open('from a paper', false)
    controller().setQuestion('from a paper!')
    controller().setQuestion('from a paper')
    expect(services.undo.getSnapshot().available).toBe(false)
    await expect(undo()).resolves.toBe('none')
    expect(state().draft.text).toBe('from a paper')
  })

  it.each(['first question', '   '])('replaces %j without a message', (text) => {
    controller().setQuestion(text)
    controller().open('from a paper', false)
    expect(message()).toBeNull()
    expect(services.undo.getSnapshot().available).toBe(false)
  })

  it('takes at most 2,000 characters', () => {
    controller().open('x'.repeat(2_100), false)
    expect(state().draft.text).toHaveLength(2_000)
    controller().setQuestion('y'.repeat(2_100))
    expect(state().draft.text).toHaveLength(2_000)
  })

  it('searches at once for the last line of the search field', () => {
    controller().open('new question', true)
    expect(fake.search.last.args.request.intent).toBe('new question')
  })
})

describe('recent searches', () => {
  const OLD = snapshotOf('old', 'old question', [resultItem('2612.00009')])
  const EMPTY = snapshotOf('empty', 'empty question')
  const open = () => controller().openRecent(summaryOf(OLD))
  const answer = () => fake.local.last.reply({ kind: 'discover', snapshot: OLD, itemId: 'any' })
  beforeEach(() => {
    fake.local.auto = null
  })

  it('shows the stored results and searches nothing', async () => {
    controller().setFilters({ kind: 'paper' })
    open()
    expect(state().draft.text).toBe('old question')
    expect(state().history?.phase).toBe('reading')
    expect(fake.local.last.args).toEqual({
      kind: 'discover',
      sessionId: 'old',
      itemId: 'arxiv:2612.00009v1'
    })
    answer()
    await flush()
    expect(state().session).toEqual({ snapshot: OLD, isStored: true, lost: 0 })
    expect(state()).toMatchObject({ history: null, latestId: 'one' })
    expect(state().filters.kind).toBe('all')
    expect(state().sources.selected).toEqual(['arxiv', 'github'])
    expect([fake.search.count, fake.retry.count]).toEqual([0, 0])
  })

  it('only fills in the question of a search without results', () => {
    controller().openRecent(summaryOf(EMPTY))
    expect(state().draft.text).toBe('empty question')
    expect(state().session?.snapshot).toBe(FIRST)
    expect(fake.local.count).toBe(0)
  })

  it('names a record that is gone and one that cannot be read', async () => {
    open()
    fake.local.last.reply(null)
    await flush()
    expect(state().history?.phase).toBe('missing')
    open()
    fake.local.last.fail()
    await flush()
    expect(state().history?.phase).toBe('failed')
    expect(state().session?.snapshot).toBe(FIRST)
  })

  it('drops a reply after the user typed or started a search', async () => {
    open()
    controller().setQuestion('typed meanwhile')
    expect(state().history).toBeNull()
    answer()
    await flush()
    expect(state().session?.snapshot).toBe(FIRST)
    expect(state().draft.text).toBe('typed meanwhile')

    open()
    ask('new question')
    fake.search.last.reply(NEW)
    await flush()
    answer()
    await flush()
    expect(state().session?.snapshot).toBe(NEW)
  })

  it('takes the last one of two clicks', async () => {
    open()
    controller().openRecent(summaryOf(FIRST))
    fake.local.last.reply({ kind: 'discover', snapshot: FIRST, itemId: 'any' })
    await flush()
    fake.local.calls.at(-2)!.reply({ kind: 'discover', snapshot: OLD, itemId: 'any' })
    await flush()
    expect(state().session?.snapshot).toBe(FIRST)
  })

  it('does nothing during a run', () => {
    ask('new question')
    open()
    expect(state().draft.text).toBe('new question')
    expect(fake.local.count).toBe(0)
  })

  it('does without the list when the interface is missing or fails', async () => {
    fake.recent.auto = refuse
    ask('new question')
    fake.search.last.reply(NEW)
    await flush()
    expect(state().recent).toEqual([])
  })
})

describe('list', () => {
  it('opens, closes and shows more', () => {
    controller().openResult('unknown')
    expect(state().open).toBeNull()
    controller().openResult('arxiv:2612.00001v1')
    expect(state().open).toEqual({ item: FIRST.items[0], sessionId: 'one' })
    controller().closeResult()
    expect(state().open).toBeNull()
    expect(state().limit).toBe(24)
    controller().showMore()
    expect(state().limit).toBe(48)
    controller().setFilters({ kind: 'paper', sortOrder: 'newest' })
    expect(state()).toMatchObject({ limit: 24, filters: { kind: 'paper', sortOrder: 'newest' } })
    controller().clearFilters()
    expect(state().filters).toMatchObject({ kind: 'all', sortOrder: 'relevance' })
  })
})

it('R2-06: the end of a search elsewhere does not cover the undo of a newer change', async () => {
  fake.search.auto = null
  ask('new question')
  controller().setActive(false)
  await pressStar(services, { itemId: 'arxiv:2612.00001', workKey: arxivKey('2612.00001') })
  const newer = services.shell.getSnapshot().message
  expect(newer?.undo).toBe(services.undo.current())
  fake.search.last.reply(NEW)
  await flush()
  expect(state().session?.snapshot.id).toBe('two')
  expect(services.shell.getSnapshot().message).toBe(newer)
})
