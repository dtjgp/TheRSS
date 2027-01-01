import type Database from 'better-sqlite3'
import { RECENT_DISCOVER_LIMIT, type DiscoverSessionSummary } from '../../shared/discoverHistory'

interface SessionRow {
  id: string
  intent: string
  created_at: string
  result_count: number
  first_item_id: string | null
}

/** The latest sessions, newest first. A repeated question appears once, with its latest session. */
export function getRecentDiscover(database: Database.Database): readonly DiscoverSessionSummary[] {
  const rows = database
    .prepare(
      `SELECT s.id, s.intent, s.created_at,
              (SELECT COUNT(*) FROM discover_result r WHERE r.session_id = s.id) AS result_count,
              (SELECT r.item_id FROM discover_result r WHERE r.session_id = s.id
               ORDER BY r.result_rank, r.item_id LIMIT 1) AS first_item_id
       FROM discover_session s
       ORDER BY s.created_at DESC, s.id DESC`
    )
    .iterate() as IterableIterator<SessionRow>
  const recent = new Map<string, DiscoverSessionSummary>()
  for (const row of rows) {
    const intent = row.intent.trim()
    if (!recent.has(intent))
      recent.set(intent, {
        id: row.id,
        intent,
        createdAt: row.created_at,
        resultCount: row.result_count,
        firstItemId: row.first_item_id
      })
    if (recent.size === RECENT_DISCOVER_LIMIT) break
  }
  return [...recent.values()]
}
