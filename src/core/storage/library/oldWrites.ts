import {
  READER_NOTES_MAX,
  READER_PROJECTS_MAX,
  READER_STATE_MAX_PAPERS
} from '../../../shared/readerState'
import type { WorkKey } from '../../../shared/library'
import { countOf } from './absorb'
import type { Journal } from './journal'
import { EMPTY_LIST, parseList, type Triage } from './oldRows'
import type { ItemRow, LibraryTables, ReaderRow } from './tables'

/**
 * Writes the old places and their baselines together, so that the next takeover sees no change.
 * A skipped row is never written. Contract: M3_CONTRACT.md, section 9.5.
 */
export class OldPlaces {
  constructor(
    private readonly tables: LibraryTables,
    private readonly journal: Journal,
    private readonly now: string
  ) {}

  setTriage(item: ItemRow, state: Triage, shown = false): void {
    if (item.skipped === 1) return
    this.journal.update(
      'discovery_item',
      { id: item.item_id },
      { triage_state: state, triage_updated_at: this.now, ...(shown ? { excluded: 0 } : {}) }
    )
    const left = item.triage_state === 'dismissed' ? null : item.triage_state
    this.journal.update(
      'library_item',
      { item_id: item.item_id },
      { seen_triage: state, before_dismiss: state === 'dismissed' ? left : null }
    )
  }

  /** The state that a dismissed item returns to. */
  setBeforeDismiss(item: ItemRow, state: Triage): void {
    if (item.skipped === 1) return
    this.journal.update('library_item', { item_id: item.item_id }, { before_dismiss: state })
  }

  setReader(
    row: ReaderRow,
    values: Partial<Pick<ReaderRow, 'bookmarked' | 'is_read' | 'projects_json' | 'notes_json'>>
  ): void {
    if (row.skipped === 1) return
    const key = { scope: row.scope, arxiv_id: row.arxiv_id }
    this.journal.update('reader_paper_state', key, { ...values, updated_at: this.now })
    this.journal.update('library_reader', key, values)
  }

  /**
   * The row of the work in this source. Adds an empty one when the old Reader can hold it. An undo
   * leaves that empty row.
   */
  readerIn(scope: string | null, key: WorkKey): ReaderRow | null {
    if (scope === null) return null
    const row = this.tables.readers(key).find((reader) => reader.scope === scope)
    if (row) return row.skipped === 1 ? null : row
    const arxivId = key.startsWith('arxiv:') ? key.slice('arxiv:'.length) : null
    if (!arxivId || arxivId.includes('/')) return null
    const rows = this.tables
      .sql('SELECT count(*) FROM reader_paper_state WHERE scope = ?')
      .pluck()
      .get(scope) as number
    if (rows >= READER_STATE_MAX_PAPERS) return null
    const empty = [scope, arxivId, 0, 0, EMPTY_LIST, EMPTY_LIST] as const
    const added = this.tables
      .sql(
        `INSERT INTO reader_paper_state(
           scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(scope, arxiv_id) DO NOTHING`
      )
      .run(...empty, this.now)
    if (added.changes === 0) return null
    this.tables
      .sql(
        `INSERT INTO library_reader(
           scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, work_key
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(...empty, key)
    return this.tables.readers(key).find((reader) => reader.scope === scope) ?? null
  }

  addProject(row: ReaderRow | null, name: string): void {
    if (!row) return
    const projects = parseList('projects', row.projects_json)
    if (projects.length >= READER_PROJECTS_MAX || projects.includes(name)) return
    this.setReader(row, { projects_json: JSON.stringify([...projects, name]) })
  }

  addNote(row: ReaderRow | null, text: string): void {
    if (!row) return
    const notes = parseList('notes', row.notes_json)
    if (notes.length >= READER_NOTES_MAX) return
    this.setReader(row, { notes_json: JSON.stringify([...notes, text]) })
  }

  /** `name` is null for a removal. Without a work it changes each row that has the project. */
  replaceProject(old: string, name: string | null, key?: WorkKey): void {
    const rows = key
      ? this.tables.readers(key)
      : (this.tables
          .sql("SELECT * FROM library_reader WHERE projects_json <> '[]' ORDER BY scope, arxiv_id")
          .all() as ReaderRow[])
    for (const row of rows) {
      const projects = parseList('projects', row.projects_json)
      if (!projects.includes(old)) continue
      const changed =
        name === null || projects.includes(name)
          ? projects.filter((project) => project !== old)
          : projects.map((project) => (project === old ? name : project))
      this.setReader(row, { projects_json: JSON.stringify(changed) })
    }
  }

  /**
   * After a note changed or left: no old place keeps more copies of the old text than the work
   * has. The last copy goes first. `text` is null for a removal.
   */
  replaceNote(key: WorkKey, old: string, text: string | null): void {
    const bodies = this.tables.notes(key).map(({ body }) => body)
    const kept = countOf(bodies, old)
    const wanted = text === null ? 0 : countOf(bodies, text)
    for (const row of this.tables.readers(key)) {
      const notes = [...parseList('notes', row.notes_json)]
      if (countOf(notes, old) <= kept) continue
      while (countOf(notes, old) > kept) {
        const place = notes.lastIndexOf(old)
        if (text !== null && countOf(notes, text) < wanted) notes[place] = text
        else notes.splice(place, 1)
      }
      this.setReader(row, { notes_json: JSON.stringify(notes) })
    }
  }
}
