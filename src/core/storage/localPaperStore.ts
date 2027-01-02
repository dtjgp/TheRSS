import type Database from 'better-sqlite3'
import { localPaperIdSchema, type LocalPaperLookup } from '../../shared/discoverHistory'

interface PaperRow {
  item_id: string
  external_id: string
  title: string
  session_id: string | null
}

/** The digits of the version; empty for an identifier without one. */
const versionOf = (arxivId: string): string => /v(\d+)$/u.exec(arxivId)?.[1] ?? ''

/** Compares two versions as digits, because a long one is not exact as a number. */
const isHigher = (one: string, other: string): boolean =>
  one.length === other.length ? one > other : one.length > other.length

/**
 * Finds the local arXiv record of a paper. Without a version it is the record with the highest
 * version; with a version only that one. Two records of the same version are not decided here.
 */
export function findLocalPaper(database: Database.Database, arxivId: string): LocalPaperLookup {
  const base = arxivId.replace(/v\d+$/u, '')
  // Stored records come first, then results from the latest session on.
  const rows = database
    .prepare(
      `SELECT item_id, external_id, title, session_id FROM (
         SELECT id AS item_id, external_id, title, NULL AS session_id, '' AS created_at,
                0 AS position
         FROM discovery_item
         WHERE source = 'arxiv' AND item_kind = 'paper'
           AND (external_id = @base OR external_id GLOB @base || 'v[0-9]*')
         UNION ALL
         SELECT r.item_id, r.external_id, r.title, r.session_id, s.created_at, 1
         FROM discover_result r JOIN discover_session s ON s.id = r.session_id
         WHERE r.source = 'arxiv' AND r.item_kind = 'paper'
           AND (r.external_id = @base OR r.external_id GLOB @base || 'v[0-9]*')
       )
       ORDER BY position, created_at DESC, session_id DESC`
    )
    .all({ base }) as PaperRow[]
  const items = new Map<string, PaperRow>()
  for (const row of rows)
    if (!items.has(row.item_id) && localPaperIdSchema.safeParse(row.external_id).success)
      items.set(row.item_id, row)

  let wanted = arxivId
  if (base === arxivId)
    for (const { external_id } of items.values())
      if (isHigher(versionOf(external_id), versionOf(wanted))) wanted = external_id
  const [found, another] = [...items.values()].filter((row) => row.external_id === wanted)
  if (!found) return { status: 'none' }
  if (another) return { status: 'ambiguous' }
  return {
    status: 'found',
    itemId: found.item_id,
    externalId: found.external_id,
    title: found.title,
    sessionId: found.session_id
  }
}
