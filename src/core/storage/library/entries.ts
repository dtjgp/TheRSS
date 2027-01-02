import type { DashboardItem } from '../../../shared/api'
import type { AnalysisArtifactState } from '../../../shared/models'
import type { LibraryEntry, WorkKey, WorkRecord, WorkVersion } from '../../../shared/library'
import { hashAnalysisSource } from '../../analysis/sourceSnapshot'
import { getAnalysisArtifact } from '../analysisArtifactStore'
import { parseStringList } from '../rowParsers'
import { contentHash, type ContentRow, type IdentityRow } from './content'
import { IS_VERSION } from './identity'
import { readNotes, readState } from './states'
import { firstVersion, type LibraryTables, type ReportRow } from './tables'

/** Rows and details of works. A title comes from an item, the daily index or an old report. */
interface FullItem extends ContentRow, IdentityRow {
  readonly item_id: string
  readonly item_kind: ContentRow['item_kind']
  readonly reasons_json: string
  readonly score: number
  readonly triage_state: DashboardItem['triageState']
  readonly last_seen_at: string
  readonly before_dismiss: string | null
  readonly obtained_at: string | null
  readonly obtained_hash: string | null
}

const FULL_ITEM = `SELECT d.id AS item_id, d.source, d.item_kind, d.external_id, d.title,
    d.summary, d.authors_json, d.url, d.published_at, d.reasons_json, d.score, d.triage_state,
    d.last_seen_at, l.before_dismiss, l.obtained_at, l.obtained_hash
  FROM library_item l JOIN discovery_item d ON d.id = l.item_id WHERE ${IS_VERSION}`

/** What an entry shows of one version. A search result has it too. */
export type EntryVersion = Pick<FullItem, 'title' | 'source' | 'item_kind' | 'published_at'>

/** One stored version of the work, or undefined when the item is not one. */
export const readVersion = (
  tables: LibraryTables,
  key: WorkKey,
  itemId: string
): EntryVersion | undefined =>
  tables.sql(`${FULL_ITEM} AND l.item_id = ? AND l.work_key = ?`).get(itemId, key) as
    FullItem | undefined

/** What a search result shows, and a write from it stores. No version: none can be written. */
export interface Shown {
  readonly version: EntryVersion | undefined
  readonly report?: ReportRow | undefined
}

/** `chosen` replaces the usual version of the work and the newest report. */
export function readEntry(tables: LibraryTables, key: WorkKey, chosen?: Shown): LibraryEntry {
  const work = tables.work(key)
  const arxivId = key.startsWith('arxiv:') ? key.slice('arxiv:'.length) : null
  const shown = chosen ? undefined : tables.shownItem(key)
  const item =
    chosen?.version ?? (shown === undefined ? undefined : readVersion(tables, key, shown))
  const indexed = chosen?.report ?? tables.reportRows(arxivId)[0]
  return {
    state: readState(tables, key),
    arxivId,
    itemKind: work?.kind ?? item?.item_kind ?? 'paper',
    title: item?.title.trim()
      ? { text: item.title, from: 'item' }
      : indexed
        ? { text: indexed.title, from: { report: 'daily', date: indexed.edition_date } }
        : work?.fallback_title && work.fallback_kind && work.fallback_date
          ? {
              text: work.fallback_title,
              from: { report: work.fallback_kind, date: work.fallback_date }
            }
          : null,
    reason: indexed?.reason ?? null,
    priority: indexed?.priority ?? null,
    source: item?.source ?? null,
    date: indexed?.edition_date ?? item?.published_at.slice(0, 10) ?? work?.fallback_date ?? null
  }
}

/** Undefined when neither an item, nor a work, nor the daily index has this key. */
export function readRecord(tables: LibraryTables, key: WorkKey): WorkRecord | undefined {
  const stored = tables.sql(`${FULL_ITEM} AND l.work_key = ?`).all(key) as FullItem[]
  const shown = tables.shownItem(key)
  const isShown = ({ item_id }: FullItem) => item_id === shown
  const sorted = firstVersion(stored)
  const items = [...sorted.filter(isShown), ...sorted.filter((item) => !isShown(item))]
  const entry = readEntry(tables, key)
  const editions = tables.reportRows(entry.arxivId).map(({ edition_date }) => edition_date)
  if (!tables.work(key) && items.length === 0 && editions.length === 0) return undefined
  return {
    entry,
    versions: items.map(versionOf),
    editions,
    notes: readNotes(tables, key),
    analyses: readAnalyses(tables, key, items)
  }
}

function versionOf(item: FullItem): WorkVersion {
  // Another writer may have replaced the content since. Then only the old time is known.
  const isKnown = item.obtained_at !== null && item.obtained_hash === contentHash(item)
  return {
    itemId: item.item_id,
    source: item.source,
    externalId: item.external_id,
    title: item.title,
    authors: parseStringList(item.authors_json),
    summary: item.summary.trim() ? item.summary : null,
    url: item.url,
    publishedAt: item.published_at,
    obtainedAt: isKnown && item.obtained_at !== null ? item.obtained_at : item.last_seen_at,
    about: !isKnown,
    saved: item.triage_state === 'saved' || item.before_dismiss === 'saved'
  }
}

/** The history of all versions, the newest first. Each one is compared with its own version. */
function readAnalyses(
  tables: LibraryTables,
  key: WorkKey,
  items: readonly FullItem[]
): AnalysisArtifactState[] {
  const hashes = new Map(items.map((item) => [item.item_id, hashAnalysisSource(asDashboard(item))]))
  const ids = tables
    .sql(
      `SELECT a.id FROM library_item l JOIN discovery_item d ON d.id = l.item_id
       JOIN analysis_artifact a ON a.item_id = l.item_id
       WHERE l.work_key = ? AND ${IS_VERSION} ORDER BY a.rowid DESC`
    )
    .pluck()
    .all(key) as string[]
  return ids.flatMap((id): AnalysisArtifactState[] => {
    const artifact = getAnalysisArtifact(tables.database, id)
    if (!artifact) return []
    if (artifact.sourceHash === 'legacy-unavailable')
      return [{ artifact, freshness: 'legacy_unavailable', currentSourceHash: null }]
    const currentSourceHash = hashes.get(artifact.itemId) ?? null
    const freshness = currentSourceHash === artifact.sourceHash ? 'current' : 'stale'
    return [{ artifact, freshness, currentSourceHash }]
  })
}

const asDashboard = (item: FullItem): DashboardItem => ({
  id: item.item_id,
  source: item.source,
  kind: item.item_kind,
  title: item.title,
  summary: item.summary,
  url: item.url,
  publishedAt: item.published_at,
  score: item.score,
  triageState: item.triage_state,
  reasons: parseStringList(item.reasons_json)
})
