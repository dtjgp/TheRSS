import type Database from 'better-sqlite3'
import type { DiscoveryItemKind, DiscoverySource } from '../../../shared/discovery'
import type { ReportEdition, WorkKey } from '../../../shared/library'
import type { ReportPaper } from '../../../shared/reportReader'
import type { OldItemIdentity } from '../oldWriteGuard'
import type { ContentRow } from './content'
import { isUsable, isVersion, judgeIdentity, type Verdict } from './identity'
import type { Triage } from './oldRows'

export interface WorkRow {
  readonly work_key: WorkKey
  readonly kind: DiscoveryItemKind
  readonly arxiv_id: string | null
  readonly display_item_id: string | null
  readonly fallback_title: string | null
  readonly fallback_kind: 'daily' | 'weekly' | null
  readonly fallback_date: string | null
  readonly saved_at: string | null
  readonly to_read_at: string | null
  readonly read_at: string | null
  readonly dismissed_at: string | null
  readonly added_at: string
}
/** An old item of a work together with its baseline. */
export interface ItemRow {
  readonly item_id: string
  readonly source: DiscoverySource
  readonly item_kind: DiscoveryItemKind
  readonly external_id: string
  readonly triage_state: Triage
  readonly triage_updated_at: string
  readonly excluded: number
  readonly before_dismiss: Triage | null
  readonly skipped: number
}
/** One old item with its content. The last three are null when it has no baseline. */
export interface StoredItem extends ContentRow {
  readonly source: DiscoverySource
  readonly external_id: string
  readonly triage_state: Triage
  readonly work_key: WorkKey | null
  readonly before_dismiss: Triage | null
  readonly skipped: number | null
}
export interface ReaderRow {
  readonly scope: string
  readonly arxiv_id: string
  readonly work_key: WorkKey
  readonly bookmarked: number
  readonly is_read: number
  readonly projects_json: string
  readonly notes_json: string
  readonly skipped: number
}
export interface NoteRow {
  readonly id: string
  readonly work_key: WorkKey
  readonly body: string
  readonly position: number
  readonly scopes_json: string
  readonly created_at: string | null
  readonly updated_at: string | null
}
/** One paper of one daily edition, with what a reply shows of it. */
export interface ReportRow {
  readonly edition_date: string
  readonly arxiv_id: string
  readonly title: string
  readonly reason: string | null
  readonly priority: ReportPaper['priority']
}
export interface ProjectRow {
  readonly id: string
  readonly name: string
  readonly created_at: string
}

/** Compares two versions as digits, because a long one is not exact as a number. */
function isHigherVersion(one: string, other: string): boolean {
  const digits = (id: string) => /v(\d+)$/u.exec(id)?.[1] ?? ''
  const [first, second] = [digits(one), digits(other)]
  return first.length === second.length ? first > second : first.length > second.length
}

/** The item that stands for its work: arXiv before other sources, then the highest version. */
export function firstVersion<T extends Pick<ItemRow, 'source' | 'external_id' | 'item_id'>>(
  items: readonly T[]
): T[] {
  const rank = ({ source }: T): number => (source === 'arxiv' ? 0 : 1)
  return [...items].sort((one, other) => {
    if (rank(one) !== rank(other)) return rank(one) - rank(other)
    if (isHigherVersion(one.external_id, other.external_id)) return -1
    if (isHigherVersion(other.external_id, one.external_id)) return 1
    return one.item_id < other.item_id ? -1 : 1
  })
}

export function addScope(json: string, scope: string): string {
  const scopes = JSON.parse(json) as string[]
  return scopes.includes(scope) ? json : JSON.stringify([...scopes, scope].sort())
}

/** For `library_report_paper p`. The last read of a stale edition failed. */
export const REPORT_ROW = 'p.edition_date, p.arxiv_id, p.title, p.reason, p.priority'
export const IS_NOT_STALE = `p.edition_date NOT IN (
  SELECT e.edition_date FROM library_report_edition e WHERE e.source = @source AND e.status = 'stale')`

/** Prepared statements and the reads that several parts of the library share. */
export class LibraryTables {
  readonly #statements = new Map<string, Database.Statement>()
  /**
   * The report source whose rows can be used now, or null while none is confirmed. Every read of
   * the daily index asks it inside its own transaction. Contract: section 9.8.
   */
  openReports: () => string | null = () => null
  /**
   * The one condition for a row of the daily index, asked in the transaction that read it: the
   * ticket of its edition, null when nothing may use the row, or undefined when this run did not
   * read the edition yet. Contract: section 9.8.
   */
  admitReport: (row: ReportRow) => string | null | undefined = () => undefined

  constructor(readonly database: Database.Database) {
    database.function(
      'library_is_usable',
      { deterministic: true },
      (key, skipped, id, source, item_kind, external_id) =>
        isUsable(key as WorkKey, skipped === 1, String(id), {
          source,
          item_kind,
          external_id
        } as OldItemIdentity)
          ? 1
          : 0
    )
    database.function(
      'library_is_version',
      { deterministic: true },
      (key, id, source, item_kind, external_id) =>
        key === null ||
        isVersion(key as WorkKey, String(id), { source, item_kind, external_id } as OldItemIdentity)
          ? 1
          : 0
    )
  }

  sql(text: string): Database.Statement {
    let statement = this.#statements.get(text)
    if (!statement) {
      statement = this.database.prepare(text)
      this.#statements.set(text, statement)
    }
    return statement
  }

  work(key: WorkKey): WorkRow | undefined {
    return this.sql('SELECT * FROM library_work WHERE work_key = ?').get(key) as WorkRow | undefined
  }

  /** The versions of a work. A row that is another paper now is none. */
  items(key: WorkKey): ItemRow[] {
    const rows = this.sql(
      `SELECT d.id AS item_id, d.source, d.item_kind, d.external_id, d.triage_state,
              d.triage_updated_at, d.excluded, l.before_dismiss, l.skipped
       FROM library_item l JOIN discovery_item d ON d.id = l.item_id
       WHERE l.work_key = ? ORDER BY d.id`
    ).all(key) as ItemRow[]
    return rows.filter((row) => isVersion(key, row.item_id, row))
  }

  /** The versions that a write can change, the one that stands for the work first. */
  usableItems(key: WorkKey): ItemRow[] {
    return firstVersion(
      this.items(key).filter((row) => isUsable(key, row.skipped === 1, row.item_id, row))
    )
  }

  /**
   * The version that a list and the details show. A damaged one stands for the work only while
   * there is no other, and no write changes it.
   */
  shownItem(key: WorkKey): string | undefined {
    return (this.usableItems(key)[0] ?? firstVersion(this.items(key))[0])?.item_id
  }

  /** The rows of this paper in the daily index that can be used now, the newest first. */
  reportRows(arxivId: string | null): ReportRow[] {
    const source = arxivId === null ? null : this.openReports()
    if (source === null) return []
    const rows = this.sql(
      `SELECT ${REPORT_ROW} FROM library_report_paper p
       WHERE p.source = @source AND p.arxiv_id = @arxivId AND ${IS_NOT_STALE}
       ORDER BY p.edition_date DESC`
    ).all({ source, arxivId }) as ReportRow[]
    return rows.filter((row) => this.admitReport(row) !== null)
  }

  /** Judges a write to this ID, also when only the old row or only the baseline exists. */
  judge(id: string, found: OldItemIdentity | null = null): Verdict {
    const known = this.sql(
      `SELECT d.id, d.source, d.item_kind, d.external_id, l.work_key, l.skipped
       FROM (SELECT ? AS id) x LEFT JOIN discovery_item d ON d.id = x.id
       LEFT JOIN library_item l ON l.item_id = x.id`
    ).get(id) as OldItemIdentity & {
      id: string | null
      work_key: WorkKey | null
      skipped: number | null
    }
    return judgeIdentity(id, found, {
      row: known.id === null ? null : known,
      workKey: known.work_key,
      skipped: known.skipped === 1
    })
  }

  /**
   * The old row is gone, and a checked write brings the same paper again. That is a new row, so its
   * marks count. The row of another program counts as a repaired one.
   */
  renewLost(id: string): void {
    this.sql(
      `UPDATE library_item SET seen_triage = 'new', before_dismiss = NULL, skipped = 0
       WHERE item_id = ? AND NOT EXISTS (SELECT 1 FROM discovery_item d WHERE d.id = item_id)`
    ).run(id)
  }

  item(id: string): StoredItem | undefined {
    return this.sql(
      `SELECT d.source, d.external_id, d.triage_state, d.item_kind, d.title, d.summary,
              d.authors_json, d.url, d.published_at, l.work_key, l.before_dismiss, l.skipped
       FROM discovery_item d LEFT JOIN library_item l ON l.item_id = d.id WHERE d.id = ?`
    ).get(id) as StoredItem | undefined
  }

  /** The baselines, which equal the old rows after a takeover unless the row was skipped. */
  readers(key: WorkKey): ReaderRow[] {
    return this.sql('SELECT * FROM library_reader WHERE work_key = ? ORDER BY scope').all(
      key
    ) as ReaderRow[]
  }

  notes(key: WorkKey): NoteRow[] {
    return this.sql('SELECT * FROM library_note WHERE work_key = ? ORDER BY position, id').all(
      key
    ) as NoteRow[]
  }

  projectNamed(name: string): ProjectRow | undefined {
    return this.sql('SELECT * FROM library_project WHERE name = ?').get(name) as
      ProjectRow | undefined
  }

  project(id: string): ProjectRow | undefined {
    return this.sql('SELECT * FROM library_project WHERE id = ?').get(id) as ProjectRow | undefined
  }

  /**
   * Adds the work when it is missing. An arXiv paper is a paper, whatever its item says. A work
   * without a title keeps the one of the given report. A new work else keeps that of the index,
   * because the rows can already belong to an earlier source when it is needed.
   */
  ensureWork(
    key: WorkKey,
    kind: DiscoveryItemKind,
    addedAt: string,
    from?: ReportEdition & { readonly title: string }
  ): void {
    const arxivId = key.startsWith('arxiv:') ? key.slice('arxiv:'.length) : null
    const added = this.sql(
      `INSERT INTO library_work(work_key, kind, arxiv_id, added_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(work_key) DO NOTHING`
    ).run(key, arxivId ? 'paper' : kind, arxivId, addedAt)
    if (added.changes > 0) this.refreshDisplay(key)
    const report = from ?? (added.changes > 0 ? this.#indexedReport(arxivId) : undefined)
    if (report)
      this.sql(
        `UPDATE library_work SET fallback_title = ?, fallback_kind = ?, fallback_date = ?
         WHERE work_key = ? AND fallback_title IS NULL`
      ).run(report.title, report.report, report.date, key)
  }

  #indexedReport(arxivId: string | null): (ReportEdition & { title: string }) | undefined {
    const [row] = this.reportRows(arxivId)
    return row && { title: row.title, report: 'daily', date: row.edition_date }
  }

  refreshDisplay(key: WorkKey): void {
    const display = firstVersion(this.items(key))[0]
    if (display)
      this.sql(
        `UPDATE library_work SET display_item_id = ?,
                kind = CASE WHEN arxiv_id IS NULL THEN ? ELSE kind END
         WHERE work_key = ?`
      ).run(display.item_id, display.item_kind, key)
  }

  /** The latest time that the library stored. A new time must come after it. */
  latestTime(): string {
    const latest = this.sql(
      `SELECT max(latest) FROM (
         SELECT max(max(ifnull(saved_at, ''), ifnull(to_read_at, ''), ifnull(read_at, ''),
                        ifnull(dismissed_at, ''), added_at)) AS latest FROM library_work
         UNION ALL SELECT max(created_at) FROM library_project
         UNION ALL SELECT max(added_at) FROM library_project_work
         UNION ALL SELECT max(max(ifnull(created_at, ''), ifnull(updated_at, ''))) FROM library_note
       )`
    )
      .pluck()
      .get() as string | null
    return latest ?? ''
  }
}
