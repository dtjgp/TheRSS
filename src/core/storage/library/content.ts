import { createHash } from 'node:crypto'
import type { DiscoveryItemKind, DiscoverySource } from '../../../shared/discovery'
import { workKeyOf, type WorkKey } from '../../../shared/library'
import { parseStringList } from '../rowParsers'

/** The content columns that `discovery_item` and `discover_result` share. */
export interface ContentRow {
  readonly item_kind: DiscoveryItemKind
  readonly title: string
  readonly summary: string
  readonly authors_json: string
  readonly url: string
  readonly published_at: string
}

export interface IdentityRow {
  readonly source: DiscoverySource
  readonly item_kind: DiscoveryItemKind
  readonly external_id: string
}

/**
 * Says whether two snapshots of an item have the same content. Unlike `hashAnalysisSource` it
 * leaves out the score and the reasons, which depend on the search and not on the source.
 */
export function contentHash(row: ContentRow): string {
  const { item_kind, title, summary, authors_json, url, published_at } = row
  const authors = parseStringList(authors_json)
  return createHash('sha256')
    .update(JSON.stringify([item_kind, title, summary, authors, url, published_at]))
    .digest('hex')
}

export const itemWorkKey = (id: string, row: IdentityRow): WorkKey | null =>
  workKeyOf({ id, source: row.source, kind: row.item_kind, externalId: row.external_id })

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u

/** The same moment in the one form that sorts as text, or null when it is no complete time. */
export function sortableTime(value: string): string | null {
  if (!ISO_TIME.test(value)) return null
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return null
  const canonical = new Date(time).toISOString()
  // JavaScript moves February 31 to March, and the date of another zone can differ by one day.
  const shift = Math.abs(Date.parse(`${value.slice(0, 10)}T12:00:00Z`) - time)
  const day = new Date(Date.parse(`${value.slice(0, 10)}T00:00:00Z`)).toISOString().slice(0, 10)
  return day === value.slice(0, 10) && shift < 36 * 3_600_000 && canonical.length === 24
    ? canonical
    : null
}

/** SQLite recognizes the usual form itself, so that only other values need `sortableTime`. */
export const isUsualTime = (column: string): string =>
  `strftime('%Y-%m-%dT%H:%M:%fZ', ${column}) IS ${column}`
