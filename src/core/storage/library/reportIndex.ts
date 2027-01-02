import { createHash } from 'node:crypto'
import type { ReaderSettings } from '../../../shared/readerState'
import { REPORT_READER_MAX_DATES, type ReportReaderResult } from '../../../shared/reportReader'
import { IS_NOT_STALE, REPORT_ROW, type LibraryTables, type ReportRow } from './tables'

/**
 * The titles, reasons, priorities and scores of the daily reports, without their text. The rows
 * are derived from the files and can always be built again. Contract: M3_CONTRACT.md, section 9.8.
 */
export type SourceSettings = Pick<ReaderSettings, 'dailyDir' | 'format'>

/** The folder alone is not enough: another daily folder or format in it gives other editions. */
export const reportSource = (scope: string, { dailyDir, format }: SourceSettings): string =>
  createHash('sha256')
    .update(JSON.stringify([scope, dailyDir, format]))
    .digest('hex')
    .slice(0, 32)

/**
 * One write of the index. It adds no work and changes no mark, so it does not take over the old
 * rows. It never waits for another process, because the caller can repeat it.
 */
export function writeIndex<T>(tables: LibraryTables, write: () => T): T {
  const { database } = tables
  const waited = database.pragma('busy_timeout', { simple: true }) as number
  database.pragma('busy_timeout = 0')
  try {
    return database.transaction(write).immediate()
  } finally {
    database.pragma(`busy_timeout = ${waited}`)
  }
}

/** The dates whose rows equal the file that was read last. A stale edition is not one of them. */
export function freshDates(tables: LibraryTables, source: string): string[] {
  return tables
    .sql("SELECT edition_date FROM library_report_edition WHERE source = ? AND status <> 'stale'")
    .pluck()
    .all(source) as string[]
}

/**
 * Deletes the editions of every other source, or all of them. The works keep the titles that they
 * have. They get none of the deleted rows, because a work can be newer than the change of source.
 */
export function keepOnlySource(tables: LibraryTables, source: string | null): void {
  tables.sql('DELETE FROM library_report_edition WHERE source IS NOT ?').run(source)
}

/** For the works that were added while no row could be used. */
export function addMissingTitles(tables: LibraryTables, source: string): void {
  keepTitles(tables, 'p.source = @source', { source })
}

/** True when a date that is not in the list certainly has no file. */
export function isCompleteList({ dates, emptyFolder }: ReportReaderResult): boolean {
  // A missing folder also has no dates.
  return dates.length > 0 ? dates.length < REPORT_READER_MAX_DATES : emptyFolder === true
}

export function deleteMissingDates(
  tables: LibraryTables,
  source: string,
  dates: readonly string[]
): void {
  const missing =
    'p.source = @source AND p.edition_date NOT IN (SELECT value FROM json_each(@dates))'
  const values = { source, dates: JSON.stringify(dates) }
  keepTitles(tables, missing, values)
  tables.sql(`DELETE FROM library_report_edition AS p WHERE ${missing}`).run(values)
}

/** The file could not be read. Its old rows stay, and nothing uses them until it is read again. */
export function keepAsStale(tables: LibraryTables, source: string, date: string): void {
  tables
    .sql("UPDATE library_report_edition SET status = 'stale' WHERE source = ? AND edition_date = ?")
    .run(source, date)
}

/**
 * Replaces one edition and returns its rows as the database has them. A file that could not be read
 * keeps its old rows. Null says so.
 */
export function recordEdition(
  tables: LibraryTables,
  source: string,
  result: ReportReaderResult,
  now: string
): ReadonlyMap<string, ReportRow> | null {
  const { date, papers, editionToken } = result
  if (date === null) return null
  if (!editionToken) {
    keepAsStale(tables, source, date)
    return null
  }
  tables
    .sql('DELETE FROM library_report_edition WHERE source = ? AND edition_date = ?')
    .run(source, date)
  tables
    .sql(
      `INSERT INTO library_report_edition(source, edition_date, status, indexed_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(source, date, result.status === 'partial' ? 'partial' : 'completed', now)
  const add = tables.sql(
    `INSERT INTO library_report_paper(
       source, edition_date, arxiv_id, title, reason, priority, score
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  for (const { arxivId, title, reason, priority, score } of papers)
    add.run(source, date, arxivId, title, reason, priority, score)
  const rows = tables
    .sql(`SELECT ${REPORT_ROW} FROM library_report_paper p WHERE ${OF_DATE}`)
    .all({ source, date }) as ReportRow[]
  return new Map(rows.map((row) => [row.arxiv_id, row]))
}

const OF_DATE = 'p.source = @source AND p.edition_date = @date'
/** For the works without a title, in the transaction that has written this edition. */
export function rememberTitles(tables: LibraryTables, source: string, date: string): void {
  keepTitles(tables, OF_DATE, { source, date })
}

/**
 * A work without a title keeps the newest one of these rows, also after they are deleted. Only a
 * row that a reply could show in this transaction gives one.
 */
function keepTitles(
  tables: LibraryTables,
  where: string,
  values: Readonly<Record<string, string>>
): void {
  const rows = tables
    .sql(
      `SELECT ${REPORT_ROW} FROM library_work w JOIN library_report_paper p ON p.arxiv_id = w.arxiv_id
       WHERE w.fallback_title IS NULL AND ${where} AND ${IS_NOT_STALE}
       ORDER BY p.edition_date DESC`
    )
    .all(values) as ReportRow[]
  const store = tables.sql(
    `UPDATE library_work SET fallback_title = ?, fallback_kind = 'daily', fallback_date = ?
     WHERE arxiv_id = ? AND fallback_title IS NULL`
  )
  for (const row of rows)
    if (tables.admitReport(row) !== null) store.run(row.title, row.edition_date, row.arxiv_id)
}
