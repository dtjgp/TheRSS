import { afterEach, describe, expect, it, vi } from 'vitest'
import { FINISH_LIMIT_MS } from './leaving'
import {
  DAY,
  P,
  paperOf,
  repositoryItem,
  twoWindows,
  watch,
  type StepName
} from './twoWindows.testSupport'

/**
 * Q3: the application quits while an operation of its window waits, with the real services and a
 * clock of the test. An ordinary operation has 20 seconds, and a confirmed write into the wiki has
 * no limit. Contract: M4_CONTRACT.md, section 10.
 */
type App = Awaited<ReturnType<typeof twoWindows>>
type Window = App['old']
const ALL = ['close database', 'quit']
const daily = { kind: 'daily', date: DAY } as const
const list = { view: 'saved', type: 'all', wiki: 'all', cursor: null } as const
const request = { intent: 'pruning', runner: 'codex' as const, sources: ['arxiv' as const] }
const provider = {
  ...{ name: 'Provider', protocol: 'openai-compatible', model: 'model' },
  baseUrl: 'https://example.net/v1'
} as const

const start = async (options?: Parameters<typeof twoWindows>[0]) => {
  const app = await twoWindows(options)
  app.lab.repository.upsertRankedItems(
    [paperOf(P), repositoryItem].map((item) => ({ item, score: 1, excluded: false, reasons: [] })),
    '2026-12-30T00:00:00.000Z'
  )
  return app
}
/** Only the clock of the limits. The reads of files and the promises go on as always. */
const holdClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const settle = async () => {
  for (let round = 0; round < 5; round++) await new Promise((done) => setImmediate(done))
}
const pass = async (milliseconds: number) => {
  await settle()
  await vi.advanceTimersByTimeAsync(milliseconds)
  await settle()
}
afterEach(() => vi.useRealTimers())

describe('an ordinary operation that does not end', () => {
  const analyze = ({ api }: Window) => api.analyzeItem(`arxiv:${P}`, 'codex')

  it('has 20 seconds, and then the database closes and the application quits once', async () => {
    const app = await start()
    const held = app.hold('analyze')
    const operation = analyze(app.old).catch(() => undefined)
    await held.arrived
    holdClock()
    app.old.quit()
    app.old.quit()
    await pass(FINISH_LIMIT_MS - 1)
    expect(app.ended).toEqual([])
    expect(app.lab.database.open).toBe(true)
    await pass(1)
    expect(app.ended).toEqual(ALL)
    expect(app.lab.database.open).toBe(false)
    held.release()
    await operation
    await pass(FINISH_LIMIT_MS)
    expect(app.ended).toEqual(ALL)
  })

  it.each<[string, StepName, (window: Window, app: App) => Promise<unknown>, Error?]>([
    ['a list', 'recordedIds', ({ api }) => api.library.list(list)],
    ['a report', 'readReport', ({ api }) => api.readReaderReport(daily)],
    ['the report settings', 'rootIdentity', ({ api }) => api.getReaderConfig()],
    ['an analysis', 'analyze', analyze],
    ['a search', 'foundPapers', ({ api }) => api.searchDiscover(request, crypto.randomUUID())],
    ['the refresh of a source', 'recentPapers', ({ api }) => api.refreshSourceContent('arxiv')],
    [
      'a failed refresh',
      'recentPapers',
      ({ api }) => api.refreshSourceContent('arxiv'),
      new Error('Failed')
    ],
    [
      'a key',
      'encrypt',
      ({ stillWanted }, app) =>
        app.provider.save({ ...provider, apiKey: crypto.randomUUID() }, undefined, stillWanted)
    ]
  ])('uses no database when it ends after the quit: %s', async (_, step, operation, error) => {
    const app = await start()
    const held = app.hold(step, error)
    const end = operation(app.old, app).then(
      () => 'done',
      () => 'refused'
    )
    await held.arrived
    const { uses, stop } = watch(app.lab.database)
    holdClock()
    app.old.quit()
    await pass(FINISH_LIMIT_MS)
    expect(app.ended).toEqual(ALL)
    const before = uses()
    held.release()
    expect(await end).toBe('refused')
    await settle()
    const later = uses() - before
    stop()
    expect(later).toBe(0)
  })
})

describe.each([
  ['a promotion', `arxiv:${P}`, 'promote'],
  ['an Inbox capture', repositoryItem.id, 'capture']
] as const)('%s that the user confirmed', (_, id, step) => {
  const isPaper = step === 'promote'
  const preview = async ({ api }: Window) =>
    (await (isPaper ? api.previewLlmWikiPromotion(id) : api.previewLlmWikiInboxCapture(id)))
      .previewId!
  const confirm = ({ api }: Window, previewId: string) =>
    isPaper ? api.confirmLlmWikiPromotion(previewId) : api.confirmLlmWikiInboxCapture(previewId)
  /** One when the write started and one when it ended. */
  const receiptsOf = ({ lab }: App) =>
    lab
      .rows(`SELECT status FROM llm_wiki_${isPaper ? 'promotion' : 'inbox'}_receipt ORDER BY rowid`)
      .map(({ status }) => status)

  it.each(['with its window', 'after its window closed'])(
    'is waited for longer than 20 seconds, %s',
    async (when) => {
      const app = await start()
      const previewId = await preview(app.old)
      const held = app.hold(step)
      const write = confirm(app.old, previewId)
      await held.arrived
      holdClock()
      if (when !== 'with its window') {
        app.old.leave()
        await pass(FINISH_LIMIT_MS)
        // Closing a window alone ends no service.
        expect(app.lab.database.open).toBe(true)
      }
      app.old.quit()
      await pass(3 * FINISH_LIMIT_MS)
      expect(app.ended).toEqual([])
      held.release()
      expect(await write).toMatchObject({ status: 'completed' })
      await pass(0)
      expect(app.ended).toEqual(ALL)
      app.lab.restart()
      expect(receiptsOf(app)).toEqual(['running', 'completed'])
    }
  )

  it('is waited for until the cleanup after its failure ended', async () => {
    const app = await start()
    const previewId = await preview(app.old)
    const held = app.hold(step, new Error('The write failed'))
    const cleanup = app.hold('dispose')
    const write = confirm(app.old, previewId)
    await held.arrived
    holdClock()
    app.old.quit()
    await pass(FINISH_LIMIT_MS)
    held.release()
    await cleanup.arrived
    await pass(FINISH_LIMIT_MS)
    expect(app.ended).toEqual([])
    cleanup.release()
    const receipt = await write
    expect(['failed', 'partial']).toContain(receipt.status)
    await pass(0)
    expect(app.ended).toEqual(ALL)
    app.lab.restart()
    expect(receiptsOf(app)).toEqual(['running', receipt.status])
  })
})
