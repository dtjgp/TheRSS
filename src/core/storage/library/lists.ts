import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  LIBRARY_PAGE_SIZE,
  type LibraryListRequest,
  type LibraryPage,
  type WorkKey
} from '../../../shared/library'
import { readEntry } from './entries'
import { IS_VERSION } from './identity'
import type { LibraryTables } from './tables'

/**
 * The lists of the library and of a project. A list and its total show what existed when the user
 * started to browse. Contract: M3_CONTRACT.md, section 9.7.
 */
const cursorSchema = z
  .object({
    generation: z.string(),
    request: z.string(),
    bound: z.union([z.string(), z.number()]),
    sort: z.union([z.string(), z.number()]),
    key: z.string()
  })
  .strict()
type Cursor = z.infer<typeof cursorSchema>

const KINDS = {
  all: null,
  paper: ['paper'],
  code: ['repository', 'model', 'dataset'],
  article: ['article', 'post']
} as const

const MARK_COLUMNS = { queued: 'to_read_at', saved: 'saved_at', dismissed: 'dismissed_at' } as const

/** The rows of a tab, without the page. The total uses the same text. */
function sourceOf(view: LibraryListRequest['view']): { from: string; sort: string } {
  if (typeof view === 'object')
    return {
      from: `library_project_work m JOIN library_work w ON w.work_key = m.work_key
             WHERE m.project_id = @project AND w.dismissed_at IS NULL AND m.added_at <= @bound`,
      sort: 'm.added_at'
    }
  if (view === 'analyzed')
    return {
      from: `(SELECT l.work_key, max(a.rowid) AS latest
              FROM analysis_artifact a JOIN library_item l ON l.item_id = a.item_id
              JOIN discovery_item d ON d.id = l.item_id
              WHERE a.rowid <= @bound AND ${IS_VERSION} GROUP BY l.work_key) x
             JOIN library_work w ON w.work_key = x.work_key
             WHERE w.dismissed_at IS NULL`,
      sort: 'x.latest'
    }
  const column = `w.${MARK_COLUMNS[view]}`
  const shown = view === 'dismissed' ? '' : 'AND w.dismissed_at IS NULL'
  return {
    from: `library_work w WHERE ${column} IS NOT NULL AND ${column} <= @bound ${shown}`,
    sort: column
  }
}

const digest = ({ view, type, wiki }: LibraryListRequest): string =>
  createHash('sha256')
    .update(JSON.stringify([view, type, wiki]))
    .digest('hex')
    .slice(0, 16)

function parseCursor(text: string): Cursor | null {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(text, 'base64url').toString('utf8')))
  } catch {
    return null
  }
}

/** `recorded` is null when the wiki cannot be read. A filter by the wiki then finds nothing. */
export function readList(
  tables: LibraryTables,
  request: LibraryListRequest,
  recorded: ReadonlySet<string> | null,
  /** Differs in every run and after each change that brings older entries back. */
  generation: string
): LibraryPage | 'expired' {
  const cursor = request.cursor === null ? null : parseCursor(request.cursor)
  if (
    request.cursor !== null &&
    (!cursor || cursor.generation !== generation || cursor.request !== digest(request))
  )
    return 'expired'
  const wikiReadable = recorded !== null
  if (request.wiki !== 'all' && !wikiReadable)
    return { entries: [], total: 0, others: 0, next: null, wikiReadable }

  const bound =
    cursor?.bound ??
    (request.view === 'analyzed'
      ? (tables.sql('SELECT ifnull(max(rowid), 0) FROM analysis_artifact').pluck().get() as number)
      : tables.latestTime())
  const { from, sort } = sourceOf(request.view)
  const kinds = KINDS[request.type]
  const isRecorded =
    'w.arxiv_id IS NOT NULL AND w.arxiv_id IN (SELECT value FROM json_each(@recorded))'
  const rows = `FROM ${from}
    ${kinds ? 'AND w.kind IN (SELECT value FROM json_each(@kinds))' : ''}
    ${request.wiki === 'all' ? '' : `AND ${request.wiki === 'other' ? 'NOT ' : ''}(${isRecorded})`}`
  const values = {
    bound,
    ...(typeof request.view === 'object' ? { project: request.view.projectId } : {}),
    ...(kinds ? { kinds: JSON.stringify(kinds) } : {}),
    ...(request.wiki === 'all' ? {} : { recorded: JSON.stringify([...(recorded ?? [])]) })
  }
  const { total, others } = tables
    .sql(
      `SELECT count(*) AS total,
              count(*) FILTER (WHERE w.kind NOT IN (SELECT value FROM json_each(@papers))) AS others
       ${rows}`
    )
    .get({ ...values, papers: JSON.stringify(KINDS.paper) }) as { total: number; others: number }
  const page = tables
    .sql(
      `SELECT w.work_key AS key, ${sort} AS sort ${rows}
       ${cursor ? `AND (${sort}, w.work_key) < (@sort, @key)` : ''}
       ORDER BY ${sort} DESC, w.work_key DESC LIMIT ${LIBRARY_PAGE_SIZE + 1}`
    )
    .all(cursor ? { ...values, sort: cursor.sort, key: cursor.key } : values) as {
    key: WorkKey
    sort: string | number
  }[]
  const shown = page.slice(0, LIBRARY_PAGE_SIZE)
  const last = shown.at(-1)
  const next: Cursor | null =
    last && page.length > shown.length
      ? { generation, request: digest(request), bound, sort: last.sort, key: last.key }
      : null
  return {
    entries: shown.map(({ key }) => readEntry(tables, key)),
    total,
    others,
    next: next && Buffer.from(JSON.stringify(next)).toString('base64url'),
    wikiReadable
  }
}
