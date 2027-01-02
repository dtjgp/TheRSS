import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { FakeLibrary } from '../../src/renderer/src/unified/app/fakeLibrary.testSupport'
import type { LibraryEntry, WorkKey, WorkVersion } from '../../src/shared/library'

/**
 * Papers with several versions, for the comparison of the stand-in with the application. The usual
 * version of each paper has another title than the version that a search finds.
 */
const T0 = '2026-12-01T00:00:00.000Z'
const HASH = 'a'.repeat(64)
/** Both versions are stored, and only the older one has an analysis. */
const BOTH = '2612.00001'
/** Only the newer version is stored; the older one is the result of a search. */
const SEARCHED = '2612.00002'
/** Its row is damaged, and it has an analysis. */
const BROKEN = '2612.00003'
const FINDING = 'An invented finding about routing.'
const SEARCH = { sessionId: 'synthetic-search', at: '2026-12-03T00:00:00.000Z' }

const versionOf = (paper: string, version: number, title: string): WorkVersion => ({
  itemId: `arxiv:${paper}v${version}`,
  source: 'arxiv',
  externalId: `${paper}v${version}`,
  title,
  authors: ['A. Author'],
  summary: 'Synthetic.',
  url: `https://arxiv.org/abs/${paper}v${version}`,
  publishedAt: `2026-11-0${version}T00:00:00.000Z`,
  obtainedAt: T0,
  about: true,
  saved: version === 2
})
const [BETA, ALPHA] = [versionOf(BOTH, 2, 'Beta Method'), versionOf(BOTH, 1, 'Alpha Method')]
const [DELTA, GAMMA] = [
  versionOf(SEARCHED, 2, 'Delta Method'),
  versionOf(SEARCHED, 1, 'Gamma Method')
]
const DAMAGED = versionOf(BROKEN, 1, 'Broken Method')

export function addVersionsToProfile(profile: string): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    const item = database.prepare(
      `INSERT INTO discovery_item(
         id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
         authors_json, categories_json, topics_json, score, excluded, reasons_json, in_daily_inbox,
         triage_state, triage_updated_at, first_seen_at, last_seen_at
       ) VALUES (@itemId, @source, 'paper', @externalId, @title, @summary, @url, @publishedAt,
                 @publishedAt, '["A. Author"]', '[]', '[]', 1, 0, '[]', 0, @triage, @at, @seen, @seen)`
    )
    const add = (version: WorkVersion, triage: 'new' | 'saved', at: string) =>
      item.run({ ...version, authors: null, about: null, saved: null, triage, at, seen: T0 })
    const analysis = database.prepare(
      `INSERT INTO analysis_artifact(
         id, item_id, provider_id, provider_name, model, prompt_version, source_hash, content,
         created_at
       ) VALUES (?, ?, 'local', 'Local', 'fixture', 'v1', ?, ?, ?)`
    )
    database.transaction(() => {
      add(BETA, 'saved', '2026-12-01T03:00:00.000Z')
      add(ALPHA, 'new', T0)
      add(DELTA, 'saved', '2026-12-01T02:00:00.000Z')
      add(DAMAGED, 'saved', 'never')
      analysis.run('analysis-alpha', ALPHA.itemId, HASH, FINDING, T0)
      analysis.run('analysis-broken', DAMAGED.itemId, HASH, FINDING, T0)
      database
        .prepare(
          `INSERT INTO discover_session(
             id, intent, runner, status, plan_json, provenance_json, created_at
           ) VALUES (?, 'Invented question', 'codex', 'completed', '{}', '{}', ?)`
        )
        .run(SEARCH.sessionId, SEARCH.at)
      database
        .prepare(
          `INSERT INTO discover_result(
             session_id, item_id, source, item_kind, external_id, title, summary, url,
             published_at, updated_at, authors_json, categories_json, topics_json, score,
             reasons_json, result_rank
           ) VALUES (@sessionId, @itemId, @source, 'paper', @externalId, @title, @summary, @url,
                     @publishedAt, @publishedAt, '["A. Author"]', '[]', '[]', 1, '[]', 0)`
        )
        .run({ ...GAMMA, authors: null, about: null, saved: null, sessionId: SEARCH.sessionId })
    })()
  } finally {
    database.close()
  }
}

export function addVersionsToFake(fake: FakeLibrary): void {
  const entryOf = ({ title, source, publishedAt }: WorkVersion): Partial<LibraryEntry> => ({
    title: { text: title, from: 'item' },
    source,
    date: publishedAt.slice(0, 10)
  })
  const analysisOf = (id: string, { itemId }: WorkVersion) => ({
    artifact: {
      id,
      itemId,
      providerId: 'local',
      providerName: 'Local',
      model: 'fixture',
      promptVersion: 'v1',
      sourceHash: HASH,
      content: FINDING,
      createdAt: T0
    },
    freshness: 'stale' as const,
    currentSourceHash: HASH
  })
  const key = (paper: string) => `arxiv:${paper}` as WorkKey
  fake.put(key(BOTH), {
    marks: { saved: true },
    entry: entryOf(BETA),
    versions: [BETA, ALPHA],
    analysisCount: 1,
    analyses: [analysisOf('analysis-alpha', ALPHA)]
  })
  fake.put(key(SEARCHED), {
    marks: { saved: true },
    entry: entryOf(DELTA),
    versions: [DELTA],
    found: [{ ...GAMMA, sessionId: SEARCH.sessionId, date: SEARCH.at.slice(0, 10) }]
  })
  fake.put(key(BROKEN), {
    entry: entryOf(DAMAGED),
    versions: [DAMAGED],
    analysisCount: 1,
    analyses: [analysisOf('analysis-broken', DAMAGED)]
  })
  fake.unusable.add(DAMAGED.itemId)
  if (fake.status.phase === 'ready') fake.status = { ...fake.status, skipped: 1 }
}
