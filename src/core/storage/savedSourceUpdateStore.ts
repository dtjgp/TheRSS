import type Database from 'better-sqlite3'
import type { DashboardItem } from '../../shared/api'
import type {
  SavedSourceUpdateCandidate,
  SavedSourceUpdateRequest,
  SavedSourceUpdateStatus
} from '../../shared/savedSourceUpdate'
import { hashAnalysisSource } from '../analysis/sourceSnapshot'
import { contentHash, sortableTime, type ContentRow } from './library/content'
import { LIBRARY_VERSION, libraryVersion } from './library/schema'
import { parseStringList } from './rowParsers'
import { RESULT_OBTAINED_AT } from './resultTime'
import { replaceSavedDiscoverSnapshot } from './discoverSnapshotStore'

interface CaptureRow extends ContentRow {
  item_id: string
  source: DashboardItem['source']
  external_id: string
  updated_at: string
  score: number
  reasons_json: string
}
interface ResultRow extends CaptureRow {
  session_id: string
  /** Null when the session does not say when the source gave it. */
  retrieved_at: string | null
  created_at: string
}
interface SavedRow extends CaptureRow {
  triage_state: string
  last_seen_at: string
}
/** The hash of the interface, which also names the source of an analysis. It has the score. */
function sourceHash(row: CaptureRow): string {
  return hashAnalysisSource({
    id: row.item_id,
    source: row.source,
    kind: row.item_kind,
    title: row.title,
    summary: row.summary,
    url: row.url,
    publishedAt: row.published_at,
    score: row.score,
    reasons: parseStringList(row.reasons_json),
    triageState: 'saved'
  })
}
function savedRow(database: Database.Database, itemId: string): SavedRow | undefined {
  return database
    .prepare('SELECT id AS item_id, * FROM discovery_item WHERE id = ? AND triage_state = ?')
    .get(itemId, 'saved') as SavedRow | undefined
}
/**
 * Null in a database without a library, for a record without an exact time, and when another writer
 * replaced the recorded content. Throws when there is a time that this version cannot verify. This
 * store only reads the library: a start without it must not write there.
 */
function recordedTime(database: Database.Database, itemId: string, hash: string): string | null {
  const version = libraryVersion(database)
  if (version === null) {
    const items = database
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'library_item'")
      .get()
    if (items) throw new Error('The library has no version')
    return null
  }
  const row = database
    .prepare('SELECT obtained_at, obtained_hash FROM library_item WHERE item_id = ?')
    .get(itemId) as { obtained_at: unknown; obtained_hash: unknown } | undefined
  if (!row || (row.obtained_at === null && row.obtained_hash === null)) return null
  const { obtained_at, obtained_hash } = row
  if (
    version !== LIBRARY_VERSION ||
    typeof obtained_at !== 'string' ||
    typeof obtained_hash !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(obtained_hash)
  )
    throw new Error('The exact time cannot be verified')
  return obtained_hash === hash ? obtained_at : null
}
/** Null for damaged content or reasons. The error itself has a part of the stored text. */
function hashesOf(row: CaptureRow): { readonly content: string; readonly source: string } | null {
  try {
    const content = contentOf(row)
    return content === null ? null : { content, source: sourceHash(row) }
  } catch {
    return null
  }
}

export function getSavedSourceUpdate(
  database: Database.Database,
  itemId: string
): SavedSourceUpdateCandidate | null {
  const saved = savedRow(database, itemId)
  const found = saved && findUpdate(database, saved)
  return found && found !== 'unreadable' ? found : null
}
/**
 * Null for a damaged list of authors, and for a value that SQLite did not store as text: its hash
 * would be another one. The reasons do not matter for the content.
 */
function contentOf(row: CaptureRow): string | null {
  const { item_kind, title, summary, authors_json, url, published_at } = row
  const values: unknown[] = [item_kind, title, summary, authors_json, url, published_at]
  if (values.some((value) => typeof value !== 'string')) return null
  try {
    return contentHash(row)
  } catch {
    return null
  }
}
/**
 * The latest known time of the saved content, or null when one of its times cannot be read. It can
 * be too late, but never too early: a result counts with the time of its session when nobody knows
 * when the source gave it.
 */
function latestTimeOf(
  database: Database.Database,
  saved: SavedRow,
  content: string,
  sameContent: readonly string[]
): string | null {
  let recorded: string | null
  try {
    recorded = recordedTime(database, saved.item_id, content)
  } catch {
    return null
  }
  const known = [saved.last_seen_at, ...(recorded === null ? [] : [recorded])].map(sortableTime)
  const times = known.filter((time) => time !== null)
  return times.length < known.length ? null : ([...times, ...sameContent].sort().at(-1) ?? null)
}
/**
 * The newest result with a known time, when it is later than every known time of the saved content.
 * Only the content decides, because the score and the reasons depend on the search. A record that
 * could change the answer but cannot be read is not passed over: then there is no update.
 */
function findUpdate(
  database: Database.Database,
  saved: SavedRow
): SavedSourceUpdateCandidate | 'unreadable' | null {
  const itemId = saved.item_id
  // The cross join keeps this order of the tables, so SQLite finds the results by their index.
  const results = database
    .prepare(
      `SELECT r.*, s.created_at, ${RESULT_OBTAINED_AT} AS retrieved_at
       FROM discover_session s CROSS JOIN discover_result r ON r.session_id = s.id
       WHERE r.item_id = ? AND r.source = ? AND r.item_kind = ? AND r.external_id = ?
       ORDER BY s.created_at DESC, s.id DESC`
    )
    .all(itemId, saved.source, saved.item_kind, saved.external_id) as ResultRow[]
  const captures: { row: ResultRow; time: string; content: string | null }[] = []
  for (const row of results) {
    const time = sortableTime(row.retrieved_at ?? row.created_at)
    if (time === null) return 'unreadable'
    captures.push({ row, time, content: contentOf(row) })
  }
  const candidate = captures
    .filter(({ row }) => row.retrieved_at !== null)
    .reduce<(typeof captures)[number] | null>(
      (newest, capture) => (newest && newest.time >= capture.time ? newest : capture),
      null
    )
  if (!candidate) return null
  const [savedHashes, candidateHashes] = [hashesOf(saved), hashesOf(candidate.row)]
  if (!savedHashes || !candidateHashes) return 'unreadable'
  if (candidateHashes.content === savedHashes.content) return null
  const [sourceTime, candidateTime] = [saved, candidate.row].map(({ updated_at }) =>
    sortableTime(updated_at)
  )
  if (!sourceTime || !candidateTime) return 'unreadable'
  if (candidateTime < sourceTime) return null
  if (captures.some(({ time, content }) => content === null && time >= candidate.time))
    return 'unreadable'
  const sameContent = captures.filter(({ content }) => content === savedHashes.content)
  const observedAfter = latestTimeOf(
    database,
    saved,
    savedHashes.content,
    sameContent.map(({ time }) => time)
  )
  if (observedAfter === null) return 'unreadable'
  if (candidate.time <= observedAfter) return null
  return {
    itemId,
    sessionId: candidate.row.session_id,
    title: candidate.row.title,
    retrievedAt: candidate.time,
    updatedAt: candidate.row.updated_at,
    currentSourceHash: savedHashes.source,
    sourceHash: candidateHashes.source
  }
}
/** `obtained` gets the time of the new content, inside the same transaction. */
export function applySavedSourceUpdate(
  database: Database.Database,
  request: SavedSourceUpdateRequest,
  updatedAt: string,
  obtained?: (at: string) => void
): SavedSourceUpdateStatus {
  return database.transaction((): SavedSourceUpdateStatus => {
    const current = savedRow(database, request.itemId)
    const hashes = current && hashesOf(current)
    if (!hashes) return 'unavailable'
    if (hashes.source !== request.expectedSourceHash) return 'conflict'
    const candidate = findUpdate(database, current)
    if (candidate === 'unreadable') return 'unavailable'
    if (!candidate) return 'unchanged'
    if (candidate.sessionId !== request.sessionId || candidate.sourceHash !== request.sourceHash)
      return 'conflict'
    replaceSavedDiscoverSnapshot(database, candidate.sessionId, request.itemId, updatedAt)
    obtained?.(candidate.retrievedAt)
    return 'updated'
  })()
}
