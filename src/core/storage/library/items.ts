import type { DiscoveryItemKind, DiscoverySource } from '../../../shared/discovery'
import type { WorkKey } from '../../../shared/library'
import { contentHash, itemWorkKey, sortableTime, type ContentRow } from './content'
import { IS_VERSION } from './identity'
import { isKeptItem } from '../keptItems'
import type { LeftRows, OldRows } from '../oldWriteGuard'
import { RESULT_OBTAINED_AT } from '../resultTime'
import type { LibraryTables } from './tables'

/** An item from a search or a lookup, in the columns of the old table. */
export interface FoundItem extends ContentRow {
  readonly item_id: string
  readonly source: DiscoverySource
  readonly item_kind: DiscoveryItemKind
  readonly external_id: string
  readonly updated_at: string
  readonly categories_json: string
  readonly topics_json: string
  readonly language: string | null
  readonly stars: number | null
}

export type SessionItem = FoundItem & { readonly retrieved_at: string | null }

export function sessionItem(
  tables: LibraryTables,
  sessionId: string,
  itemId: string
): SessionItem | undefined {
  return tables
    .sql(
      `SELECT r.item_id, r.source, r.item_kind, r.external_id, r.title, r.summary, r.url,
              r.published_at, r.updated_at, r.authors_json, r.categories_json, r.topics_json,
              r.language, r.stars, ${RESULT_OBTAINED_AT} AS retrieved_at
       FROM discover_result r JOIN discover_session s ON s.id = r.session_id
       WHERE r.session_id = ? AND r.item_id = ?`
    )
    .get(sessionId, itemId) as SessionItem | undefined
}

/**
 * Judges the rows of an old write. Asked after the takeover and under the same lock, so the
 * baselines are those of now. Null refuses the write. A batch is never refused: it gets the rows
 * that it must leave.
 */
export function judgeOldRows(tables: LibraryTables, rows: OldRows): LeftRows | null {
  if (rows.table === 'reader_paper_state') {
    const skipped = tables
      .sql(
        `SELECT ifnull(l.skipped, 1) FROM reader_paper_state r
         LEFT JOIN library_reader l ON l.scope = r.scope AND l.arxiv_id = r.arxiv_id
         WHERE r.scope = ? AND r.arxiv_id = ?`
      )
      .pluck()
      .get(rows.scope, rows.arxivId)
    return skipped === undefined || skipped === 0 ? new Map() : null
  }
  const left = new Map<number, 'damaged' | 'other' | 'invalid' | 'kept'>()
  const accepted = new Map<string, string>()
  for (const [index, { id, found }] of rows.items.entries()) {
    let verdict = tables.judge(id, found)
    if (found && verdict === 'fits') {
      // The old upsert never changes the source and the number. Only an item that is written
      // takes the ID, so a refused one does not stop the items after it.
      const identity = JSON.stringify([found.source, found.external_id, itemWorkKey(id, found)])
      if ((accepted.get(id) ?? identity) === identity) {
        accepted.set(id, identity)
        tables.renewLost(id)
      } else verdict = 'other'
    }
    if (verdict !== 'fits') left.set(index, verdict)
    else if (rows.isBatch && rows.obtainedAt && isKeptItem(tables, id)) left.set(index, 'kept')
  }
  return left.size > 0 && !rows.isBatch ? null : left
}

/** True when any stored version of the work has a summary. */
export const hasSummary = (tables: LibraryTables, key: WorkKey): boolean =>
  (
    tables
      .sql(
        `SELECT d.summary FROM library_item l JOIN discovery_item d ON d.id = l.item_id
         WHERE l.work_key = ? AND ${IS_VERSION}`
      )
      .pluck()
      .all(key) as string[]
  ).some((summary) => summary.trim())

export interface WriteTimes {
  /** Strictly later than every time in the library, so it can be later than `clock`. */
  readonly now: string
  readonly clock: string
}

/**
 * Adds a found item to the old table without any effect there: it is excluded, not in the inbox,
 * and does not move the time of its source. A time after `clock` is replaced by it, because nobody
 * can have seen the item then. An item with this ID stays as it is. False says so.
 * `obtainedAt` is null when nobody knows it.
 */
export function insertFoundItem(
  tables: LibraryTables,
  item: FoundItem,
  key: WorkKey,
  obtainedAt: string | null,
  { now, clock }: WriteTimes
): boolean {
  const verdict = tables.judge(item.item_id, item)
  if (itemWorkKey(item.item_id, item) !== key || verdict === 'other' || verdict === 'invalid')
    throw new Error('The item is not of this work')
  const latest = tables
    .sql('SELECT max(last_seen_at) FROM discovery_item WHERE source = ?')
    .pluck()
    .get(item.source) as string | null
  const known = latest ?? item.published_at
  const time = sortableTime(known)
  const seenAt = time !== null && time > clock ? clock : known
  const added = tables
    .sql(
      `INSERT INTO discovery_item(
         id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
         authors_json, categories_json, topics_json, language, stars, score,
         excluded, reasons_json, in_daily_inbox, triage_state, triage_updated_at,
         first_seen_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, '[]', 0, 'new', ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`
    )
    .run(
      item.item_id,
      item.source,
      item.item_kind,
      item.external_id,
      item.title,
      item.summary,
      item.url,
      item.published_at,
      item.updated_at,
      item.authors_json,
      item.categories_json,
      item.topics_json,
      item.language,
      item.stars,
      now,
      seenAt,
      seenAt
    )
  if (added.changes === 0) return false
  tables
    .sql(
      `INSERT INTO library_item(item_id, work_key, seen_triage, obtained_at, obtained_hash)
       VALUES (?, ?, 'new', ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET
         seen_triage = 'new', before_dismiss = NULL, skipped = 0,
         obtained_at = excluded.obtained_at, obtained_hash = excluded.obtained_hash`
    )
    .run(item.item_id, key, obtainedAt, obtainedAt && contentHash(item))
  tables.refreshDisplay(key)
  return true
}
