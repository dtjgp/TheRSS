import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { work } from '../core/storage/library/lab.testSupport'
import { NoLongerWantedError } from '../core/stillWanted'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { DAY, P, paperOf, repositoryItem, twoWindows } from './twoWindows.testSupport'

/**
 * R2-a: the content of a saved record changes only when the user updates it. A search with the
 * same ID is not newer because it is there: it can be older than what is stored.
 */
type App = Awaited<ReturnType<typeof twoWindows>>
type Api = App['old']['api']

const ID = `arxiv:${P}`
const REPOSITORY = repositoryItem.id
const request = { intent: 'pruning', runner: 'codex' as const, sources: ['arxiv' as const] }
const stored = (item = paperOf(P)) => ({ ...item, summary: 'What the user saved.' })

/** Two saved records, each with a search of the same ID that has another text and is not newer. */
async function savedApp(options: Parameters<typeof twoWindows>[0] = {}) {
  const app = await twoWindows(options)
  const { repository } = app.lab
  const { api } = app.old
  app.steps.foundPapers = async () => [paperOf(P), repositoryItem]
  const { id: session, createdAt } = await api.searchDiscover(request, crypto.randomUUID())
  repository.upsertRankedItems(
    [stored(), stored(repositoryItem)].map((item) => ({
      item,
      score: 1,
      excluded: false,
      reasons: []
    })),
    createdAt
  )
  for (const id of [ID, REPOSITORY]) repository.setTriageState(id, 'saved')
  const { id: analysis } = await api.analyzeItem(ID, 'codex')
  const content = () =>
    app.lab.rows(
      `SELECT id, title, summary, url, published_at, updated_at, authors_json, categories_json,
         topics_json, language, stars, score, reasons_json FROM discovery_item ORDER BY id`
    )
  const freshness = async () => (await api.getAnalysisArtifact(analysis))?.freshness
  expect(content()).toMatchObject([{ summary: stored().summary }, { summary: stored().summary }])
  expect(await freshness()).toBe('current')
  return { app, api, session, content, freshness }
}

describe('a save after a search with the same ID', () => {
  it('has no update to offer when the search is not newer', async () => {
    const { api } = await savedApp()
    for (const id of [ID, REPOSITORY]) expect(await api.getSavedSourceUpdate(id)).toBeNull()
  })

  it('keeps the content of the record', async () => {
    const { app, api, session, content, freshness } = await savedApp()
    const record = content()
    const mark = (value: boolean) =>
      api.library.change({
        ...{ kind: 'mark', key: work(P), mark: 'saved', by: 'user', value },
        origin: { kind: 'session', sessionId: session, itemId: ID }
      })
    expect((await mark(true)).value).toMatchObject({ result: 'refused', reason: 'unchanged' })
    for (const value of [false, true])
      expect((await mark(value)).value).toMatchObject({ result: 'done' })
    expect(content()).toEqual(record)
    expect(app.lab.repository.getDiscoveryItem(ID)?.triageState).toBe('saved')
    expect(await freshness()).toBe('current')
  })
})

/** Every method outside the library that writes. */
const analyze = (api: Api, session: string) => api.analyzeDiscoverResult(session, ID, 'codex')
const promote = (api: Api, session: string) => api.previewLlmWikiPromotion(ID, session)
const capture = (api: Api, session: string) => api.previewLlmWikiInboxCapture(REPOSITORY, session)
const WRITES: [string, (api: Api, session: string, app: App) => Promise<unknown>][] = [
  ['analyzeItem', (api) => api.analyzeItem(ID, 'codex')],
  ['analyzeDiscoverResult', analyze],
  ['previewLlmWikiPromotion', promote],
  [
    'confirmLlmWikiPromotion',
    async (api, session) => api.confirmLlmWikiPromotion((await promote(api, session)).previewId!)
  ],
  [
    'cancelLlmWikiPromotion',
    async (api, session) => api.cancelLlmWikiPromotion((await promote(api, session)).previewId!)
  ],
  ['previewLlmWikiInboxCapture', capture],
  [
    'confirmLlmWikiInboxCapture',
    async (api, session) => api.confirmLlmWikiInboxCapture((await capture(api, session)).previewId!)
  ],
  [
    'cancelLlmWikiInboxCapture',
    async (api, session) => api.cancelLlmWikiInboxCapture((await capture(api, session)).previewId!)
  ],
  [
    'refreshSourceContent',
    async (api) =>
      expect(await api.refreshSourceContent('arxiv')).toMatchObject({ returnedCount: 1 })
  ],
  ['searchDiscover', (api) => api.searchDiscover(request, crypto.randomUUID())],
  [
    'retryDiscover',
    async (api, _, app) => {
      app.steps.foundPapers = async () => Promise.reject(new Error('Failed'))
      const { id } = await api.searchDiscover(request, crypto.randomUUID())
      app.steps.foundPapers = async () => [paperOf(P)]
      await api.retryDiscover(id, ['arxiv'], crypto.randomUUID())
    }
  ],
  ['saveDiscoverSourcePreference', (api) => api.saveDiscoverSourcePreference(['arxiv'])],
  ['saveDiscoverPersonalizationPrompt', (api) => api.saveDiscoverPersonalizationPrompt('Text')],
  [
    'saveReaderSettings',
    async (api, _, { lab }) =>
      api.saveReaderSettings({
        ...DEFAULT_READER_SETTINGS,
        root: lab.repository.getReaderSettings().root
      })
  ]
]

describe('the methods outside the library that write', () => {
  it('readReaderReport writes the index of the reports, and keeps the content', async () => {
    const { app, api, content, freshness } = await savedApp({ withIndex: true })
    const before = content()
    const indexed = () => app.count('library_report_edition')
    expect(indexed()).toBe(0)
    expect((await api.readReaderReport({ kind: 'daily', date: DAY })).result?.date).toBe(DAY)
    await expect.poll(indexed).toBe(1)
    expect(content()).toEqual(before)
    expect(await freshness()).toBe('current')
  })

  it.each(WRITES)('%s keeps the content of a saved record', async (_, write) => {
    const { app, api, session, content, freshness } = await savedApp()
    const before = content()
    await write(api, session, app)
    expect(content()).toEqual(before)
    expect(await freshness()).toBe('current')
  })
})

/** The error of a source can have a path of this computer or a key in it. */
describe('a refresh of one source that fails', () => {
  const HOME = '/Users/synthetic-example/Private folder'
  const KEY = ['synthetic', 'key', '7f3a91'].join('-')
  const text = `GET https://api.example/v1?api_key=${KEY} (Bearer ${KEY}) failed, see ${HOME}/a.json`
  const stored = (app: App) =>
    app.lab.rows('SELECT source, status, error_message FROM source_run') as {
      error_message: string
    }[]

  it('leaves no part of its error in the database, in the refusal or in the state', async () => {
    const { app, api, content } = await savedApp()
    await api.refreshSourceContent('arxiv')
    const before = [content(), (await api.getSourceContent('arxiv')).items]
    app.steps.recentPapers = async () => Promise.reject(new Error(text, { cause: text }))
    const refusal = await api.refreshSourceContent('arxiv').then(
      () => null,
      (error: unknown) => error
    )
    expect(refusal).toEqual(new Error('The source could not be refreshed'))
    expect(stored(app)).toMatchObject([{ source: 'arxiv', status: 'failed' }])
    expect(stored(app)[0]!.error_message).toContain('GET https://api.example/v1?')
    const state = (await api.getSourceHealth()).arxiv!
    expect(state).toMatchObject({ status: 'failed', context: 'source' })
    for (const shown of [inspect(refusal, { showHidden: true }), stored(app), state])
      for (const secret of [KEY, HOME, 'synthetic-example'])
        expect(JSON.stringify(shown)).not.toContain(secret)
    // What was there before stays.
    expect([content(), (await api.getSourceContent('arxiv')).items]).toEqual(before)
  })

  it('hides a key that the limit of the stored text would cut', async () => {
    const app = await twoWindows()
    const start = `${'x'.repeat(480)} token=`
    app.steps.recentPapers = async () => Promise.reject(new Error(`${start}${KEY}`))
    await expect(app.old.api.refreshSourceContent('arxiv')).rejects.toThrow(
      'could not be refreshed'
    )
    const [{ error_message: message }] = stored(app) as [{ error_message: string }]
    expect(message.length).toBeLessThanOrEqual(500)
    expect(message).not.toContain('synthetic')
  })

  it('says that GitHub has no separate refresh, and keeps no record of it', async () => {
    const app = await twoWindows()
    await expect(app.old.api.refreshSourceContent('github')).rejects.toThrow(
      'GitHub does not support a separate refresh'
    )
    expect(stored(app)).toEqual([])
    expect((await app.old.api.getSourceHealth()).github!.status).toBe('idle')
  })

  it.each([
    ['an answer', undefined],
    ['an error', new Error(text)]
  ])('stays a cancellation for a window that was left before %s', async (_, error) => {
    const app = await twoWindows()
    const held = app.hold('recentPapers', error)
    const { results } = await app.reopen(held, app.old.api.refreshSourceContent('arxiv'))
    expect(results).toEqual([{ status: 'rejected', reason: new NoLongerWantedError() }])
    expect(stored(app)).toEqual([])
  })
})

/** Section 15, case 6 of M5_CONTRACT.md. Nothing in the new interface needs the old profile. */
describe('a damaged old interest profile', () => {
  it('breaks neither the state of the sources nor the update of a saved record', async () => {
    const { app, api, session } = await savedApp()
    const damage = `INSERT OR REPLACE INTO interest_profile VALUES (1, '{"arxiv":', 'then')`
    app.lab.database.exec(damage)
    expect(() => app.lab.repository.getInterestProfile()).toThrow()

    expect((await api.getSourceHealth()).arxiv).toMatchObject({
      ...{ status: 'healthy', context: 'discover', errorMessage: null }
    })

    // A later search makes an update possible.
    app.steps.foundPapers = async () => [{ ...paperOf(P), summary: 'The newer text.' }]
    const { id: later } = await api.searchDiscover(request, crypto.randomUUID())
    expect(later).not.toBe(session)
    const laterTime = new Date(Date.now() + 60_000).toISOString()
    app.lab.database
      .prepare('UPDATE discover_session SET created_at = ? WHERE id = ?')
      .run(laterTime, later)
    const update = (await api.getSavedSourceUpdate(ID))!
    const change = {
      ...{ itemId: ID, sessionId: update.sessionId, sourceHash: update.sourceHash },
      expectedSourceHash: update.currentSourceHash
    }
    expect(await api.applySavedSourceUpdate(change)).toMatchObject({
      status: 'updated',
      item: { id: ID, summary: 'The newer text.', triageState: 'saved' }
    })
    // The same request again is not a second success.
    expect(await api.applySavedSourceUpdate(change)).toMatchObject({ status: 'conflict' })
    expect(app.lab.rows('SELECT profile_json FROM interest_profile')).toEqual([
      { profile_json: '{"arxiv":' }
    ])
  })
})
