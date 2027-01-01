import { randomUUID } from 'node:crypto'
import type { WorkKey } from '../../../shared/library'
import { IS_VERSION } from './identity'
import {
  CHANGED_ITEMS,
  CHANGED_READERS,
  EMPTY_LIST,
  checkItem,
  checkReader,
  parseList,
  readAllItems,
  readAllReaders,
  type OldItem,
  type OldReader
} from './oldRows'
import { addScope, type LibraryTables, type NoteRow, type WorkRow } from './tables'

/**
 * Takes over what the old interface added. A removal there changes only the baseline, never the
 * library. Runs inside the write transaction of the caller. Contract: M3_CONTRACT.md, section 9.4.
 */
export interface Takeover {
  /** Any difference to a baseline, also one that brought nothing back. */
  readonly changed: boolean
  /** Old rows that cannot be read now. */
  readonly skipped: number
}

/** What the old rows of one batch say about the marks of a work. */
interface Marks {
  savedAt: string | null
  readAt: string | null
  dismissedAt: string | null
  restored: boolean
}

/** The list of one report source, where it was at the last takeover and where it is now. */
interface NoteSource {
  readonly scope: string
  readonly before: readonly string[]
  readonly after: readonly string[]
}

const earlier = (one: string | null, other: string): string =>
  one !== null && one <= other ? one : other

export function countOf(list: readonly string[], value: string): number {
  return list.reduce((count, entry) => (entry === value ? count + 1 : count), 0)
}

class Absorption {
  changed = false
  skipped = 0
  readonly #marks = new Map<WorkKey, Marks>()
  readonly #notes = new Map<WorkKey, NoteSource[]>()
  readonly #newVersions = new Set<WorkKey>()

  constructor(
    private readonly tables: LibraryTables,
    /** The first migration has no baseline and writes no old row. */
    private readonly first: boolean,
    private readonly now: string
  ) {}

  run(): Takeover {
    const { database } = this.tables
    const items = this.first
      ? readAllItems(database)
      : (this.tables.sql(CHANGED_ITEMS).all() as OldItem[])
    const readers = this.first
      ? readAllReaders(database)
      : (this.tables.sql(CHANGED_READERS).all() as OldReader[])
    for (const row of items) this.#takeItem(row)
    for (const key of this.#newVersions) this.tables.refreshDisplay(key)
    if (!this.first) {
      this.#leaveLostItems()
      this.#dropLostReaders()
    }
    for (const row of readers) this.#takeReader(row)
    for (const [key, sources] of this.#notes) this.#addNotes(key, sources)
    this.#addAnalyzedWorks()
    for (const [key, marks] of this.#marks) this.#applyMarks(key, marks)
    return { changed: this.changed, skipped: this.skipped }
  }

  #marksOf(key: WorkKey): Marks {
    let marks = this.#marks.get(key)
    if (!marks) {
      marks = { savedAt: null, readAt: null, dismissedAt: null, restored: false }
      this.#marks.set(key, marks)
    }
    return marks
  }

  #takeItem(row: OldItem): void {
    const { sql } = this
    const check = checkItem(row)
    const before = row.seen_triage ?? 'new'
    if ('fault' in check) {
      this.skipped += 1
      if (!check.key || row.skipped === 1) return
      this.changed = true
      sql(
        `INSERT INTO library_item(item_id, work_key, seen_triage, skipped) VALUES (?, ?, 'new', 1)
         ON CONFLICT(item_id) DO UPDATE SET skipped = 1`
      ).run(row.id, check.key)
      if (row.seen_triage === null) this.#newVersions.add(check.key)
      return
    }
    if (row.seen_triage === null) {
      sql("INSERT INTO library_item(item_id, work_key, seen_triage) VALUES (?, ?, 'new')").run(
        row.id,
        check.key
      )
      this.#newVersions.add(check.key)
    }
    const now = row.triage_state
    if (now === before && row.skipped !== 1) return
    this.changed = true
    // The state before the dismissal is unknown in the first migration.
    const left = this.first ? 'viewed' : before
    const kept = now === before ? row.before_dismiss : left
    sql(
      'UPDATE library_item SET seen_triage = ?, before_dismiss = ?, skipped = 0 WHERE item_id = ?'
    ).run(now, now === 'dismissed' ? kept : null, row.id)
    // A repaired row counts for the marks only from its next change.
    if (now === before || row.skipped === 1) return
    if (now === 'saved' || now === 'dismissed')
      this.tables.ensureWork(check.key, row.item_kind, check.time)
    const marks = this.#marksOf(check.key)
    if (now === 'saved') marks.savedAt = earlier(marks.savedAt, check.time)
    if (now === 'dismissed') marks.dismissedAt = earlier(marks.dismissedAt, check.time)
    if (before === 'dismissed') marks.restored = true
  }

  /** A row that is gone keeps its work. When it comes back, it counts as a repaired one. */
  #leaveLostItems(): void {
    const lost = this.sql(
      `UPDATE library_item SET skipped = 1 WHERE skipped = 0
         AND NOT EXISTS (SELECT 1 FROM discovery_item d WHERE d.id = library_item.item_id)`
    ).run()
    if (lost.changes > 0) this.changed = true
  }

  /**
   * The key of an old row is no longer there, because it was damaged or corrected. Its baseline can
   * never be written back. What the row brought stays, and the row itself counts as another one.
   */
  #dropLostReaders(): void {
    const lost = this.sql(
      `DELETE FROM library_reader WHERE NOT EXISTS (
         SELECT 1 FROM reader_paper_state r
         WHERE r.scope = library_reader.scope AND r.arxiv_id = library_reader.arxiv_id)`
    ).run()
    if (lost.changes > 0) this.changed = true
  }

  #takeReader(row: OldReader): void {
    const { sql } = this
    const check = checkReader(row)
    if ('fault' in check) {
      this.skipped += 1
      if (!check.key || row.skipped === 1) return
      this.changed = true
      this.tables.ensureWork(check.key, 'paper', this.now)
      sql(
        `INSERT INTO library_reader(
           scope, arxiv_id, work_key, bookmarked, is_read, projects_json, notes_json, skipped
         ) VALUES (?, ?, ?, 0, 0, '[]', '[]', 1)
         ON CONFLICT(scope, arxiv_id) DO UPDATE SET skipped = 1`
      ).run(row.scope, row.arxiv_id, check.key)
      return
    }
    const seen = {
      bookmarked: row.seen_bookmarked ?? 0,
      read: row.seen_read ?? 0,
      projects: row.seen_projects ?? EMPTY_LIST,
      notes: row.seen_notes ?? EMPTY_LIST
    }
    const same =
      row.work_key !== null &&
      row.skipped !== 1 &&
      seen.bookmarked === row.bookmarked &&
      seen.read === row.is_read &&
      seen.projects === row.projects_json &&
      seen.notes === row.notes_json
    // The row only has an unusual form of a valid time.
    if (same) return
    this.changed = true
    this.tables.ensureWork(check.key, 'paper', check.time)
    if (row.skipped !== 1) {
      const marks = this.#marksOf(check.key)
      if (row.bookmarked > seen.bookmarked) marks.savedAt = earlier(marks.savedAt, check.time)
      if (row.is_read > seen.read) marks.readAt = earlier(marks.readAt, check.time)
    }
    const known = parseList('projects', seen.projects)
    for (const name of check.projects)
      if (!known.includes(name)) this.#addMembership(check.key, name, row.scope, check.time)
    const source = {
      scope: row.scope,
      before: parseList('notes', seen.notes),
      after: check.notes
    }
    const sources = this.#notes.get(check.key)
    if (sources) sources.push(source)
    else this.#notes.set(check.key, [source])
    sql(
      `INSERT INTO library_reader(
         scope, arxiv_id, work_key, bookmarked, is_read, projects_json, notes_json, skipped
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(scope, arxiv_id) DO UPDATE SET
         bookmarked = excluded.bookmarked,
         is_read = excluded.is_read,
         projects_json = excluded.projects_json,
         notes_json = excluded.notes_json,
         skipped = 0`
    ).run(
      row.scope,
      row.arxiv_id,
      check.key,
      row.bookmarked,
      row.is_read,
      row.projects_json,
      row.notes_json
    )
  }

  #addMembership(key: WorkKey, name: string, scope: string, time: string): void {
    const { sql } = this
    let id = this.tables.projectNamed(name)?.id
    if (!id) {
      id = randomUUID()
      sql('INSERT INTO library_project(id, name, created_at) VALUES (?, ?, ?)').run(
        id,
        name,
        this.now
      )
    }
    const member = sql(
      'SELECT added_at, scopes_json FROM library_project_work WHERE project_id = ? AND work_key = ?'
    ).get(id, key) as { added_at: string; scopes_json: string } | undefined
    if (member)
      sql(
        'UPDATE library_project_work SET scopes_json = ? WHERE project_id = ? AND work_key = ?'
      ).run(addScope(member.scopes_json, scope), id, key)
    else
      sql(
        `INSERT INTO library_project_work(project_id, work_key, added_at, scopes_json)
         VALUES (?, ?, ?, ?)`
      ).run(id, key, time, JSON.stringify([scope]))
  }

  /**
   * For each text, a source can ask for the copies that it added and that the work does not have.
   * The work gets the largest request and not the sum, so the reading order does not matter.
   */
  #addNotes(key: WorkKey, sources: readonly NoteSource[]): void {
    const { sql } = this
    const notes = this.tables.notes(key)
    const bodies = notes.map(({ body }) => body)
    const wanted = new Map<string, number>()
    for (const { before, after } of sources)
      for (const text of new Set(after)) {
        const copies = countOf(after, text)
        const add = Math.min(copies - countOf(before, text), copies - countOf(bodies, text))
        if (add > 0) wanted.set(text, Math.max(wanted.get(text) ?? 0, add))
      }
    let position = Math.max(-1, ...notes.map((note) => note.position))
    for (const { after } of sources) {
      const seen = new Map<string, number>()
      for (const text of after) {
        const copy = (seen.get(text) ?? 0) + 1
        seen.set(text, copy)
        const open = wanted.get(text) ?? 0
        if (open === 0 || countOf(bodies, text) >= copy) continue
        wanted.set(text, open - 1)
        bodies.push(text)
        position += 1
        sql('INSERT INTO library_note(id, work_key, body, position) VALUES (?, ?, ?, ?)').run(
          randomUUID(),
          key,
          text,
          position
        )
      }
    }
    // The origin is kept also when the work already had enough copies.
    for (const { scope, before, after } of sources)
      for (const text of new Set(after)) {
        const copies = countOf(after, text)
        if (copies <= countOf(before, text)) continue
        const same = this.tables.notes(key).filter(({ body }) => body === text)
        for (const note of same.slice(0, copies)) this.#addNoteScope(note, scope)
      }
  }

  #addNoteScope(note: NoteRow, scope: string): void {
    const scopes = addScope(note.scopes_json, scope)
    if (scopes !== note.scopes_json)
      this.sql('UPDATE library_note SET scopes_json = ? WHERE id = ?').run(scopes, note.id)
  }

  #addAnalyzedWorks(): void {
    const rows = this.sql(
      `SELECT l.work_key, d.item_kind, l.item_id FROM library_item l
       JOIN discovery_item d ON d.id = l.item_id
       WHERE EXISTS (SELECT 1 FROM analysis_artifact a WHERE a.item_id = l.item_id)
         AND ${IS_VERSION}
         AND NOT EXISTS (SELECT 1 FROM library_work w WHERE w.work_key = l.work_key)
       ORDER BY l.item_id`
    ).all() as { work_key: WorkKey; item_kind: WorkRow['kind'] }[]
    for (const row of rows) this.tables.ensureWork(row.work_key, row.item_kind, this.now)
  }

  #applyMarks(key: WorkKey, marks: Marks): void {
    const { sql } = this
    if (marks.savedAt !== null)
      sql('UPDATE library_work SET saved_at = ? WHERE work_key = ? AND saved_at IS NULL').run(
        marks.savedAt,
        key
      )
    if (marks.readAt !== null)
      sql('UPDATE library_work SET read_at = ? WHERE work_key = ? AND read_at IS NULL').run(
        marks.readAt,
        key
      )
    if (marks.savedAt !== null || marks.restored) this.#endDismissal(key)
    else if (marks.dismissedAt !== null)
      sql(
        'UPDATE library_work SET dismissed_at = ? WHERE work_key = ? AND dismissed_at IS NULL'
      ).run(marks.dismissedAt, key)
  }

  /** The only case in which a takeover writes the old items. A bad row is left as it is. */
  #endDismissal(key: WorkKey): void {
    const { sql } = this
    sql('UPDATE library_work SET dismissed_at = NULL WHERE work_key = ?').run(key)
    if (this.first) return
    for (const item of this.tables.items(key)) {
      if (item.triage_state !== 'dismissed' || item.skipped === 1) continue
      sql('UPDATE discovery_item SET triage_state = ?, triage_updated_at = ? WHERE id = ?').run(
        item.before_dismiss,
        this.now,
        item.item_id
      )
      sql('UPDATE library_item SET seen_triage = ?, before_dismiss = NULL WHERE item_id = ?').run(
        item.before_dismiss,
        item.item_id
      )
    }
  }

  private readonly sql = (text: string) => this.tables.sql(text)
}

export function absorbOldRows(tables: LibraryTables, first: boolean, now: string): Takeover {
  return new Absorption(tables, first, now).run()
}
