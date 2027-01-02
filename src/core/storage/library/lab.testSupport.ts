import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach } from 'vitest'
import type {
  ChangeResult,
  LibraryChange,
  WorkKey,
  WorkMark,
  WorkNote,
  WorkOrigin,
  WorkState
} from '../../../shared/library'
import { ResearchRepository } from '../researchRepository'
import type { WritePlace } from './changes'
import { Library, type LibraryOptions } from './library'
import type { Triage } from './oldRows'
import { readNotes, readState } from './states'

/** One synthetic database in a temporary folder, with the edits of the old interface as calls. */
type Row = Record<string, string | number | null>
export interface ItemValues {
  source: string
  kind: string
  externalId: string
  title: string
  summary: string
  authors: readonly string[]
  published: string
  triage: Triage
  at: string
  score: number
  seenAt: string
  excluded: number
}
export interface ReaderValues {
  bookmarked?: boolean
  read?: boolean
  projects?: readonly string[]
  notes?: readonly string[]
  at?: string
}

export const T0 = '2026-12-01T00:00:00.000Z'
export const A = 'scope-a'
export const B = 'scope-b'
export const day = (number: number): string =>
  `2026-12-${String(number).padStart(2, '0')}T08:00:00.000Z`
export const work = (id: string): WorkKey =>
  (/^\d/u.test(id) ? `arxiv:${id}` : `item:${id}`) as WorkKey

const labs: Lab[] = []
afterEach(() => {
  for (const lab of labs.splice(0)) lab.remove()
})

export class Lab {
  readonly userData = mkdtempSync(join(tmpdir(), 'therss-library-'))
  readonly path = join(this.userData, 'therss.sqlite')
  database = this.#connect()
  repository = new ResearchRepository(this.database)
  #library: Library | null = null
  place: WritePlace = { report: null, openScope: null }

  constructor() {
    labs.push(this)
  }

  #connect(): Database.Database {
    const database = new Database(this.path)
    database.pragma('journal_mode = WAL')
    database.pragma('foreign_keys = ON')
    return database
  }

  remove(): void {
    this.database.close()
    rmSync(this.userData, { recursive: true, force: true })
  }

  // ---------- The old interface

  item(id: string, values: Partial<ItemValues> = {}): this {
    const all = {
      source: 'arxiv',
      kind: 'paper',
      externalId: id,
      title: `Title of ${id}`,
      summary: `Summary of ${id}`,
      authors: ['A. Author'],
      published: T0,
      triage: 'new',
      at: T0,
      score: 5,
      seenAt: T0,
      excluded: 0,
      ...values
    }
    this.database
      .prepare(
        `INSERT INTO discovery_item(
           id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
           authors_json, categories_json, topics_json, language, stars, score, excluded,
           reasons_json, in_daily_inbox, triage_state, triage_updated_at, first_seen_at, last_seen_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', NULL, NULL, ?, ?, '["match"]', 1,
                   ?, ?, ?, ?)`
      )
      .run(
        id,
        all.source,
        all.kind,
        all.externalId,
        all.title,
        all.summary,
        `https://example.test/${id}`,
        all.published,
        all.published,
        JSON.stringify(all.authors),
        all.score,
        all.excluded,
        all.triage,
        all.at,
        all.seenAt,
        all.seenAt
      )
    return this
  }

  triage(id: string, state: Triage, at = day(20)): this {
    this.repository.setTriageState(id, state, at)
    return this
  }

  reader(scope: string, arxivId: string, values: ReaderValues): this {
    this.database
      .prepare(
        `INSERT INTO reader_paper_state(
           scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, updated_at
         ) VALUES (@scope, @arxivId, ifnull(@bookmarked, 0), ifnull(@read, 0),
                   ifnull(@projects, '[]'), ifnull(@notes, '[]'), @at)
         ON CONFLICT(scope, arxiv_id) DO UPDATE SET
           bookmarked = ifnull(@bookmarked, bookmarked), is_read = ifnull(@read, is_read),
           projects_json = ifnull(@projects, projects_json),
           notes_json = ifnull(@notes, notes_json), updated_at = @at`
      )
      .run({
        scope,
        arxivId,
        bookmarked: values.bookmarked === undefined ? null : Number(values.bookmarked),
        read: values.read === undefined ? null : Number(values.read),
        projects: values.projects === undefined ? null : JSON.stringify(values.projects),
        notes: values.notes === undefined ? null : JSON.stringify(values.notes),
        at: values.at ?? day(20)
      })
    return this
  }

  analysis(id: string, itemId: string): this {
    this.database
      .prepare(
        `INSERT INTO analysis_artifact(
           id, item_id, provider_id, provider_name, model, prompt_version, source_hash, content,
           created_at
         ) VALUES (?, ?, 'local', 'Local', 'fixture', 'v1', ?, 'Synthetic', ?)`
      )
      .run(id, itemId, 'a'.repeat(64), T0)
    return this
  }

  /**
   * A stored search with the given items, which get the summary of this search. It says when it
   * asked their sources, unless it is of an earlier version.
   */
  session(
    id: string,
    at: string,
    items: readonly (Partial<ItemValues> & { id: string })[],
    isEarlier = false
  ): this {
    const asked = items.map(({ source = 'arxiv' }) => [source, at])
    const provenance = isEarlier ? '{}' : JSON.stringify({ obtainedAt: Object.fromEntries(asked) })
    this.database
      .prepare(
        `INSERT INTO discover_session(
           id, intent, runner, status, plan_json, provenance_json, created_at
         ) VALUES (?, 'Synthetic', 'codex', 'completed', '{}', ?, ?)`
      )
      .run(id, provenance, at)
    items.forEach((item, rank) =>
      this.database
        .prepare(
          `INSERT INTO discover_result(
             session_id, item_id, source, item_kind, external_id, title, summary, url,
             published_at, updated_at, authors_json, categories_json, topics_json, score,
             reasons_json, result_rank
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, '["found"]', ?)`
        )
        .run(
          id,
          item.id,
          item.source ?? 'arxiv',
          item.kind ?? 'paper',
          item.externalId ?? item.id,
          item.title ?? `Title of ${item.id}`,
          item.summary ?? `Summary of ${item.id}`,
          `https://example.test/${item.id}`,
          item.published ?? T0,
          item.published ?? T0,
          JSON.stringify(item.authors ?? ['A. Author']),
          item.score ?? 7,
          rank
        )
    )
    return this
  }

  sql(text: string, ...values: (string | number | null)[]): this {
    this.database.prepare(text).run(...values)
    return this
  }
  rows(text: string, ...values: (string | number | null)[]): Row[] {
    return this.database.prepare(text).all(...values) as Row[]
  }

  // ---------- The new interface

  get library(): Library {
    this.#library ??= Library.open(this.database, { userData: this.userData, check: () => {} })
    return this.#library
  }
  open(options: Partial<LibraryOptions> = {}): Library {
    this.#library = Library.open(this.database, {
      userData: this.userData,
      check: () => {},
      ...options
    })
    return this.#library
  }
  restart(): this {
    this.reconnect()
    this.open()
    return this
  }
  /** A new connection that does not open the library yet. */
  reconnect(): void {
    this.#library = null
    this.database.close()
    this.database = this.#connect()
    this.repository = new ResearchRepository(this.database)
  }

  /** Reads after a takeover, as every reply does. */
  state(id: string): WorkState {
    return this.library.read(() => readState(this.library.tables, work(id))).value as WorkState
  }
  marks(id: string): string {
    const { marks } = this.state(id)
    return Object.entries(marks)
      .filter(([, value]) => value)
      .map(([mark]) => mark)
      .join(' ')
  }
  notes(id: string): string[] {
    return this.noteRows(id).map(({ text }) => text)
  }
  noteRows(id: string): WorkNote[] {
    return this.library.read(() => readNotes(this.library.tables, work(id))).value as WorkNote[]
  }
  projects(id: string): string[] {
    this.library.takeOver()
    return this.rows(
      `SELECT p.name FROM library_project_work m JOIN library_project p ON p.id = m.project_id
       WHERE m.work_key = ? ORDER BY p.name`,
      work(id)
    ).map(({ name }) => String(name))
  }

  change(change: LibraryChange, place: Partial<WritePlace> = {}): ChangeResult {
    return this.library.change(change, () => ({ ...this.place, ...place })).value as ChangeResult
  }
  mark(id: string, mark: WorkMark, value: boolean, origin: WorkOrigin = { kind: 'work' }) {
    return this.change({ kind: 'mark', key: work(id), origin, mark, value, by: 'user' })
  }
  addNote(id: string, text: string, noteId: string = randomUUID()): string {
    done(this.change({ kind: 'add-note', key: work(id), origin: { kind: 'work' }, noteId, text }))
    return noteId
  }
  undo(result: ChangeResult): ChangeResult {
    return this.library.undo(changeIdOf(result)).value as ChangeResult
  }

  // ---------- Comparisons

  /** Every row of the old tables, for "nothing changed there". */
  oldRows(): string {
    const names = this.rows(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'library_%'
         AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    return JSON.stringify(
      names.map(({ name }) => [name, this.rows(`SELECT * FROM ${String(name)} ORDER BY 1, 2`)])
    )
  }
  oldPlaces(): Row[][] {
    return [
      this.rows(
        'SELECT id, triage_state, triage_updated_at, excluded FROM discovery_item ORDER BY id'
      ),
      this.rows('SELECT * FROM reader_paper_state ORDER BY scope, arxiv_id')
    ]
  }
  /** Every row of the new tables. `library_meta` is left out: it has the time and a random name. */
  newRows(): Row[][] {
    return NEW_TABLES.map((table) => this.rows(`SELECT * FROM ${table} ORDER BY 1, 2`))
  }
  hasLibrary(): boolean {
    return this.rows("SELECT 1 FROM sqlite_master WHERE name LIKE 'library_%'").length > 0
  }
}

const NEW_TABLES = [
  'library_work',
  'library_item',
  'library_note',
  'library_project',
  'library_project_work',
  'library_reader'
]

export function done(result: ChangeResult): ChangeResult {
  if (result.result !== 'done')
    throw new Error(`Expected a stored change: ${JSON.stringify(result)}`)
  return result
}
export function changeIdOf(result: ChangeResult): string {
  if (result.result !== 'done' || !result.changeId) throw new Error('This change has no undo')
  return result.changeId
}
export const refusal = (result: ChangeResult): string =>
  result.result === 'refused' ? result.reason : result.result
