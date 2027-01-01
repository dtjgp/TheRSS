import type Database from 'better-sqlite3'
import type { DiscoveryItemKind, DiscoverySource } from '../../../shared/discovery'
import {
  arxivWorkId,
  workKeyOf,
  type OldDataCategory,
  type OldDataFault,
  type WorkKey
} from '../../../shared/library'
import {
  READER_STATE_MAX_PAPERS,
  readerScopeSchema,
  readerStateSchema
} from '../../../shared/readerState'
import { IS_VERSION, isVersion } from './identity'
import { isUsualTime, itemWorkKey, sortableTime } from './content'

/**
 * Reads the rows of the old interface and says which of them cannot be used. Section 9.3 has the
 * categories. Nothing here returns the text of a bad row.
 */
export type Triage = 'new' | 'viewed' | 'saved' | 'dismissed'
export const EMPTY_LIST = '[]'

/** An old item with its baseline, which is null before the first takeover. */
export interface OldItem {
  readonly id: string
  readonly source: DiscoverySource
  readonly item_kind: DiscoveryItemKind
  readonly external_id: string
  readonly triage_state: Triage
  readonly triage_updated_at: string
  readonly work_key: WorkKey | null
  readonly seen_triage: Triage | null
  readonly before_dismiss: Triage | null
  readonly skipped: number | null
}

export interface OldReader {
  readonly scope: string
  readonly arxiv_id: string
  readonly bookmarked: number
  readonly is_read: number
  readonly projects_json: string
  readonly notes_json: string
  readonly updated_at: string
  readonly work_key: WorkKey | null
  readonly seen_bookmarked: number | null
  readonly seen_read: number | null
  readonly seen_projects: string | null
  readonly seen_notes: string | null
  readonly skipped: number | null
}

export type ItemCheck =
  | { readonly key: WorkKey; readonly time: string }
  /** `key` is null when the row cannot have a baseline. */
  | { readonly fault: OldDataCategory; readonly key: WorkKey | null }
export type ReaderCheck =
  | {
      readonly key: WorkKey
      readonly time: string
      readonly projects: readonly string[]
      readonly notes: readonly string[]
    }
  | { readonly fault: OldDataCategory; readonly key: WorkKey | null }

const ITEM_COLUMNS = `d.id, d.source, d.item_kind, d.external_id, d.triage_state,
  d.triage_updated_at`
const READER_COLUMNS = `r.scope, r.arxiv_id, r.bookmarked, r.is_read, r.projects_json,
  r.notes_json, r.updated_at`

/** Before the migration there is no baseline, so every row counts as new. */
export function readAllItems(database: Database.Database): OldItem[] {
  return database
    .prepare(
      `SELECT ${ITEM_COLUMNS}, NULL AS work_key, NULL AS seen_triage, NULL AS before_dismiss,
              NULL AS skipped
       FROM discovery_item d ORDER BY d.id`
    )
    .all() as OldItem[]
}

export function readAllReaders(database: Database.Database): OldReader[] {
  return database
    .prepare(
      `SELECT ${READER_COLUMNS}, NULL AS work_key, NULL AS seen_bookmarked, NULL AS seen_read,
              NULL AS seen_projects, NULL AS seen_notes, NULL AS skipped
       FROM reader_paper_state r ORDER BY r.scope, r.arxiv_id`
    )
    .all() as OldReader[]
}

/**
 * Rows that differ from their baseline, were skipped, do not have the usual time, or are another
 * paper now. The other
 * rows equal a baseline that was valid, so they need no further check.
 */
export const CHANGED_ITEMS = `
  SELECT ${ITEM_COLUMNS}, l.work_key, l.seen_triage, l.before_dismiss, l.skipped
  FROM discovery_item d LEFT JOIN library_item l ON l.item_id = d.id
  WHERE l.item_id IS NULL OR l.skipped = 1 OR l.seen_triage <> d.triage_state
     OR (d.triage_state IN ('saved', 'dismissed') AND NOT ${isUsualTime('d.triage_updated_at')})
     OR NOT ${IS_VERSION}
  ORDER BY d.id`
export const CHANGED_READERS = `
  SELECT ${READER_COLUMNS}, l.work_key, l.bookmarked AS seen_bookmarked, l.is_read AS seen_read,
         l.projects_json AS seen_projects, l.notes_json AS seen_notes, l.skipped
  FROM reader_paper_state r
  LEFT JOIN library_reader l ON l.scope = r.scope AND l.arxiv_id = r.arxiv_id
  WHERE l.scope IS NULL OR l.skipped = 1 OR l.bookmarked <> r.bookmarked
     OR l.is_read <> r.is_read OR l.projects_json <> r.projects_json
     OR l.notes_json <> r.notes_json OR NOT ${isUsualTime('r.updated_at')}
  ORDER BY r.scope, r.arxiv_id`

export function checkItem(row: OldItem): ItemCheck {
  const key = row.work_key ?? itemWorkKey(row.id, row)
  // The row is another paper than before. Its marks do not belong to the work, which keeps its own.
  if (row.work_key && !isVersion(row.work_key, row.id, row)) return { fault: 'item-id', key }
  if (!key) return { fault: 'item-id', key: null }
  const time = sortableTime(row.triage_updated_at)
  if (!time && (row.triage_state === 'saved' || row.triage_state === 'dismissed'))
    return { fault: 'item-time', key }
  // Another state has no mark and therefore needs no time.
  return { key, time: time ?? '' }
}

const listShape = readerStateSchema.shape.papers.element.shape

/** The cleaned names or notes of a valid stored list. */
export function parseList(kind: 'projects' | 'notes', json: string): readonly string[] {
  return json === EMPTY_LIST ? [] : listShape[kind].parse(JSON.parse(json))
}

export function checkReader(row: OldReader): ReaderCheck {
  if (!readerScopeSchema.safeParse(row.scope).success) return { fault: 'reader-scope', key: null }
  // The old Reader stores the identifier without a version.
  const key =
    arxivWorkId(row.arxiv_id) === row.arxiv_id ? workKeyOf({ arxivId: row.arxiv_id }) : null
  if (!key || row.arxiv_id.includes('/')) return { fault: 'reader-values', key: null }
  let lists: { projects: unknown; notes: unknown }
  try {
    lists = { projects: JSON.parse(row.projects_json), notes: JSON.parse(row.notes_json) }
  } catch {
    return { fault: 'reader-json', key }
  }
  const projects = listShape.projects.safeParse(lists.projects)
  const notes = listShape.notes.safeParse(lists.notes)
  if (!projects.success || !notes.success) return { fault: 'reader-values', key }
  const time = sortableTime(row.updated_at)
  if (!time) return { fault: 'reader-time', key }
  return { key, time, projects: projects.data, notes: notes.data }
}

export class LibraryDataError extends Error {
  constructor(readonly fault: OldDataFault) {
    super(`The old data has ${fault.count} rows of the category ${fault.category}`)
    this.name = 'LibraryDataError'
  }
}

/** Stops the first migration. One category is reported at a time, in the order of section 9.3. */
export function requireValidRows(items: readonly OldItem[], readers: readonly OldReader[]): void {
  const counts = new Map<OldDataCategory, number>()
  const count = (category: OldDataCategory, rows = 1): void =>
    void counts.set(category, (counts.get(category) ?? 0) + rows)
  const perScope = new Map<string, number>()
  for (const row of readers) {
    const check = checkReader(row)
    if ('fault' in check) count(check.fault)
    perScope.set(row.scope, (perScope.get(row.scope) ?? 0) + 1)
  }
  for (const rows of perScope.values()) if (rows > READER_STATE_MAX_PAPERS) count('reader-limit')
  for (const row of items) {
    const check = checkItem(row)
    if ('fault' in check) count(check.fault)
  }
  const order: readonly OldDataCategory[] = [
    'reader-json',
    'reader-values',
    'reader-scope',
    'reader-time',
    'reader-limit',
    'item-time',
    'item-id'
  ]
  for (const category of order) {
    const rows = counts.get(category)
    if (rows) throw new LibraryDataError({ category, count: rows })
  }
}
