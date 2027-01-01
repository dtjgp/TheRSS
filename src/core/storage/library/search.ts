import type {
  LibrarySearch,
  SearchGroup,
  SearchHit,
  SearchPlace,
  SearchScope,
  WorkKey,
  WorkOrigin
} from '../../../shared/library'
import { localDateKey } from '../../../shared/date'
import { workKeyOf, workKeySchema, workOriginSchema } from '../../../shared/library'
import { itemWorkKey, type IdentityRow } from './content'
import { readEntry, readVersion, type Shown } from './entries'
import { IS_USABLE } from './identity'
import { readProjects } from './states'
import {
  IS_NOT_STALE,
  REPORT_ROW,
  type ItemRow,
  type LibraryTables,
  type ReportRow
} from './tables'

/**
 * The search over everything that is stored on this computer. A work is one row in the first
 * group that found it, so the groups are cut only after this. Contract: M3_CONTRACT.md, section 8.
 */
export const SEARCH_MIN_LENGTH = 2
const LIMIT_OF_ALL = 5
const LIMIT_OF_ONE = 50
const EXCERPT_BEFORE = 40
const EXCERPT_LENGTH = 160
const GROUPS = [
  'daily',
  'saved',
  'other',
  'results',
  'notes',
  'projects',
  'analyses'
] as const satisfies readonly SearchGroup[]

/** As `LibraryTables.admitReport`. Null also for an edition that this search tried to read. */
export type TicketOf = (row: ReportRow) => string | null | undefined
export interface FoundHits {
  readonly groups: LibrarySearch['groups']
  /** Days whose ticket a shown paper needs for a write. */
  readonly ticketsNeeded: readonly string[]
}

type ResultRow = IdentityRow & {
  readonly item_id: string
  readonly session_id: string
  readonly title: string
  readonly published_at: string
  readonly created_at: string
}

/** `%`, `_` and the escape character are ordinary characters of the user. */
const patternOf = (query: string): string => `%${query.replace(/[\\%_]/gu, '\\$&')}%`
const like = (...columns: string[]): string =>
  `(${columns.map((column) => `${column} LIKE @pattern ESCAPE '\\'`).join(' OR ')})`
const ITEM_TEXT = like('d.title', 'd.summary', 'd.reasons_json', 'd.external_id')

export function findInLibrary(
  tables: LibraryTables,
  text: string,
  scope: SearchScope | 'all',
  ticketOf: TicketOf
): FoundHits {
  const query = text.trim()
  // SQLite ends a pattern at the first zero character, so the rest would match nothing.
  if ([...query].length < SEARCH_MIN_LENGTH || query.includes('\0'))
    return { groups: [], ticketsNeeded: [] }
  /** Null while no source of reports is confirmed. */
  const source = tables.openReports()
  const values = { pattern: patternOf(query) }
  /** The places of each work, in the order of the groups. The first one decides about its row. */
  const works = new Map<WorkKey, SearchPlace[]>()
  /** The works of each group, in the order of that group. */
  const members = new Map<SearchGroup, Set<WorkKey>>()
  const results = new Map<WorkKey, ResultRow>()
  const analyses = new Map<WorkKey, { id: string; item_id: string }>()
  /** The newest report of each paper that matches, with its ticket. */
  const reports = new Map<WorkKey, { row: ReportRow; ticket: string | undefined }>()
  const add = (key: WorkKey, place: SearchPlace) => {
    const places = works.get(key)
    if (places) places.push(place)
    else works.set(key, [place])
    members.set(place.group, (members.get(place.group) ?? new Set()).add(key))
  }

  if (source !== null)
    for (const row of rows<ReportRow>(
      `SELECT ${REPORT_ROW} FROM library_report_paper p
       WHERE p.source = @source AND ${like('p.title', 'p.reason', 'p.arxiv_id')} AND ${IS_NOT_STALE}
       ORDER BY p.edition_date DESC, p.score DESC, p.arxiv_id`,
      { source }
    )) {
      const key = workKeyOf({ arxivId: row.arxiv_id })
      const ticket = key ? ticketOf(row) : null
      if (!key || ticket === null) continue
      if (!reports.has(key)) reports.set(key, { row, ticket })
      add(key, { group: 'daily', date: row.edition_date, weekly: false })
    }
  addMarkedWorks()
  addResults()
  const notes = findNotes().filter(({ work_key }) => isKey(work_key))
  for (const key of new Set(notes.map(({ work_key }) => work_key)))
    works.get(key)?.push(placeOf('notes'))
  addAnalyses()

  const limit = scope === 'all' ? LIMIT_OF_ALL : LIMIT_OF_ONE
  const needed = new Set<string>()
  const dismissed = new Set(
    tables
      .sql('SELECT work_key FROM library_work WHERE dismissed_at IS NOT NULL')
      .pluck()
      .all() as WorkKey[]
  )
  const groups = GROUPS.filter((group) => scope === 'all' || group === scope).flatMap((group) => {
    const hits: SearchHit[] = []
    for (const read of hitsOf(group)) {
      const hit = read()
      if (hit) hits.push(hit)
      // One more than shown says that there are more.
      if (hits.length > limit) break
    }
    return hits.length > 0 ? [{ group, hits: hits.slice(0, limit), more: hits.length > limit }] : []
  })
  return { groups, ticketsNeeded: [...needed] }

  // ----------

  function rows<T>(sql: string, more: Readonly<Record<string, string>> = {}): T[] {
    return tables.sql(sql).all({ ...values, ...more }) as T[]
  }

  function addMarkedWorks(): void {
    const marked = rows<{
      work_key: WorkKey
      saved_at: string | null
      report: 'daily' | 'weekly' | null
      report_date: string | null
    }>(
      `SELECT * FROM (
         SELECT w.work_key, w.saved_at, ${like('w.fallback_title')} AS by_fallback,
                (${like('w.arxiv_id')} OR EXISTS (
                  SELECT 1 FROM library_item l JOIN discovery_item d ON d.id = l.item_id
                  WHERE l.work_key = w.work_key AND ${ITEM_TEXT} AND ${IS_USABLE})) AS by_item,
                CASE WHEN ${like('w.fallback_title')} THEN w.fallback_kind END AS report,
                CASE WHEN ${like('w.fallback_title')} THEN w.fallback_date END AS report_date,
                max(ifnull(w.to_read_at, ''), ifnull(w.read_at, ''), ifnull(w.dismissed_at, ''),
                    w.added_at) AS changed_at
         FROM library_work w
         WHERE w.saved_at IS NOT NULL OR w.to_read_at IS NOT NULL OR w.read_at IS NOT NULL
            OR w.dismissed_at IS NOT NULL
            OR EXISTS (SELECT 1 FROM library_project_work m WHERE m.work_key = w.work_key)
            OR EXISTS (SELECT 1 FROM library_note n WHERE n.work_key = w.work_key))
       WHERE by_fallback OR by_item
       ORDER BY ifnull(saved_at, changed_at) DESC, work_key DESC`
    )
    for (const row of marked) {
      const isListed = works
        .get(row.work_key)
        ?.some(({ group, date }) => group === 'daily' && date === row.report_date)
      const isReport = row.report !== null && !(row.report === 'daily' && isListed)
      add(row.work_key, {
        group: row.saved_at ? 'saved' : 'other',
        date: isReport ? row.report_date : null,
        weekly: isReport && row.report === 'weekly'
      })
    }
  }

  /** The newest search that found the work, and whose item a write accepts. */
  function addResults(): void {
    for (const row of rows<ResultRow>(
      `SELECT r.item_id, r.session_id, r.source, r.item_kind, r.external_id, r.title,
              r.published_at, s.created_at
       FROM discover_result r JOIN discover_session s ON s.id = r.session_id
       WHERE ${like('r.title', 'r.summary', 'r.reasons_json', 'r.external_id', 's.intent')}
       ORDER BY s.created_at DESC, s.id DESC, r.result_rank`
    )) {
      const key = itemWorkKey(row.item_id, row)
      if (!key || results.has(key) || !isOrigin(sessionOf(row))) continue
      // The stored row is damaged or another paper now, so a write from this one changes nothing.
      if (tables.judge(row.item_id, row) !== 'fits') continue
      results.set(key, row)
      add(key, { group: 'results', date: localDay(row.created_at), weekly: false })
    }
  }

  function findNotes(): { id: string; work_key: WorkKey; body: string }[] {
    return rows(
      `SELECT n.id, n.work_key, n.body FROM library_note n WHERE ${like('n.body')}
       ORDER BY ifnull(n.updated_at, n.created_at) DESC, n.work_key, n.position`
    )
  }

  /** The newest analysis of each work that matches. */
  function addAnalyses(): void {
    for (const { work_key, ...found } of rows<{ id: string; item_id: string; work_key: WorkKey }>(
      `SELECT a.id, a.item_id, l.work_key FROM analysis_artifact a
       JOIN library_item l ON l.item_id = a.item_id JOIN discovery_item d ON d.id = a.item_id
       WHERE ${like('d.title', 'a.provider_name', 'a.model', 'a.content')} AND ${IS_USABLE}
       ORDER BY a.rowid DESC`
    )) {
      if (analyses.has(work_key)) continue
      analyses.set(work_key, found)
      add(work_key, placeOf('analyses'))
    }
  }

  /** The rows of a group in their order. Each one is read only when it is shown. */
  function hitsOf(group: SearchGroup): (() => SearchHit | null)[] {
    if (group === 'projects') {
      const name = foldCase(query)
      return readProjects(tables)
        .filter((project) => foldCase(project.name).includes(name))
        .map((project) => () => ({ kind: 'project', project }))
    }
    if (group === 'notes')
      return dismissedLast(notes, ({ work_key }) => work_key).map((note) => () => ({
        kind: 'note',
        entry: readEntry(tables, note.work_key, usualOf(note.work_key)),
        noteId: note.id,
        excerpt: excerptOf(note.body, query)
      }))
    const inGroup = [...(members.get(group) ?? [])].filter(
      (key) => scope !== 'all' || works.get(key)?.[0]?.group === group
    )
    return dismissedLast(inGroup, (key) => key).map((key) => () => workHit(key, group))
  }

  function dismissedLast<T>(list: readonly T[], keyOf: (row: T) => WorkKey): T[] {
    return [
      ...list.filter((row) => !dismissed.has(keyOf(row))),
      ...list.filter((row) => dismissed.has(keyOf(row)))
    ]
  }

  /** Null for a paper that is only in a report that cannot be read, because no write accepts it. */
  function workHit(key: WorkKey, group: SearchGroup): SearchHit | null {
    const places = works.get(key) ?? []
    const analysis = analyses.get(key)
    if (group === 'analyses' && analysis) {
      const entry = readEntry(tables, key, { version: readVersion(tables, key, analysis.item_id) })
      return { kind: 'analysis', entry, analysisId: analysis.id }
    }
    const target = targetOf(key, group)
    if (!target) return null
    const entry = readEntry(tables, key, target.shown)
    return { kind: 'work', entry, origin: target.origin, found: places }
  }

  /** The start of a write from this row, and what that write stores and the row shows. */
  function targetOf(key: WorkKey, group: SearchGroup): Target | null {
    if (group === 'results') return fromSession(key)
    const itemId = chosenItem(key, group, tables.usableItems(key))
    if (itemId !== undefined) return ofItem(key, itemId)
    const report = reports.get(key)
    const isUntried = report !== undefined && report.ticket === undefined
    if (isUntried && !tables.work(key)) needed.add(report.row.edition_date)
    if (isUntried || tables.work(key))
      return { origin: { kind: 'work' }, shown: { version: undefined } }
    if (!report?.ticket) return fromSession(key)
    const { arxiv_id: arxivId, edition_date: date } = report.row
    return {
      origin: { kind: 'report', ticket: report.ticket, arxivId, report: 'daily', date },
      shown: { version: undefined, report: report.row }
    }
  }

  /** The version that stands for the work. None: a damaged one is not shown here. */
  function usualOf(key: WorkKey): Shown {
    const itemId = tables.usableItems(key)[0]?.item_id
    return { version: itemId === undefined ? undefined : readVersion(tables, key, itemId) }
  }

  function ofItem(key: WorkKey, itemId: string): Target {
    return {
      origin: { kind: 'item', itemId },
      shown: { version: readVersion(tables, key, itemId) }
    }
  }

  /** The stored item of the search result, or the result itself when it is not stored yet. */
  function fromSession(key: WorkKey): Target | null {
    const row = results.get(key)
    if (!row) return null
    return readVersion(tables, key, row.item_id)
      ? ofItem(key, row.item_id)
      : { origin: sessionOf(row), shown: { version: row } }
  }

  /** The usual version, or the one that matched when the usual one does not. */
  function chosenItem(
    key: WorkKey,
    group: SearchGroup,
    usable: readonly ItemRow[]
  ): string | undefined {
    const usual = usable[0]?.item_id
    if (usual === undefined || (group !== 'saved' && group !== 'other')) return usual
    const { arxiv_id: arxivId, fallback_title: title } = tables.work(key) ?? {}
    if (foldCase(`${arxivId ?? ''}\n${title ?? ''}`).includes(foldCase(query))) return usual
    const matching = new Set(
      tables
        .sql(
          `SELECT d.id FROM library_item l JOIN discovery_item d ON d.id = l.item_id
           WHERE l.work_key = @key AND ${ITEM_TEXT} AND ${IS_USABLE}`
        )
        .pluck()
        .all({ ...values, key }) as string[]
    )
    return usable.find(({ item_id }) => matching.has(item_id))?.item_id ?? usual
  }
}

interface Target {
  readonly origin: WorkOrigin
  readonly shown: Shown
}
const sessionOf = ({ session_id, item_id }: ResultRow): WorkOrigin => ({
  kind: 'session',
  sessionId: session_id,
  itemId: item_id
})
/** The page sends both back. The other places have only versions whose ID the next request takes. */
const isKey = (key: WorkKey): boolean => workKeySchema.safeParse(key).success
const isOrigin = (origin: WorkOrigin): boolean => workOriginSchema.safeParse(origin).success

/** The day of the user, as the pages show the same time. A damaged time stays as it is stored. */
const localDay = (time: string): string => {
  const date = new Date(time)
  return Number.isNaN(date.getTime()) ? time.slice(0, 10) : localDateKey(date)
}
const placeOf = (group: SearchGroup): SearchPlace => ({ group, date: null, weekly: false })

/** As `LIKE` does it: only the letters A to Z. The length stays the same. */
const foldCase = (text: string): string =>
  text.replace(/[A-Z]+/gu, (letters) => letters.toLowerCase())

/** The part of a note around the first match, on one line. */
function excerptOf(body: string, query: string): string {
  const at = Math.max(0, foldCase(body).indexOf(foldCase(query)))
  const start = body.length <= EXCERPT_LENGTH ? 0 : Math.max(0, at - EXCERPT_BEFORE)
  const end = Math.max(start + EXCERPT_LENGTH, at + query.length)
  const part = body
    .slice(start, end)
    // Half of a pair at the edge is no character.
    .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  return `${start > 0 ? '…' : ''}${part}${end < body.length ? '…' : ''}`
}
