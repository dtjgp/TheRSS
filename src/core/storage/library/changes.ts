import {
  LIBRARY_WORK_NOTES_MAX,
  LIBRARY_WORK_PROJECTS_MAX,
  isLibraryNoteText,
  isLibraryProjectName,
  type ChangeRefusal,
  type LibraryChange,
  type OnWork,
  type ReportEdition,
  type WorkKey
} from '../../../shared/library'
import { insertFoundItem, sessionItem, type WriteTimes } from './items'
import { itemWorkKey } from './content'
import type { Journal } from './journal'
import { OldPlaces } from './oldWrites'
import type { Named } from './states'
import type { ItemRow, LibraryTables, WorkRow } from './tables'

/** A report edition that the main process verified for this write. */
export interface ReportPlace extends ReportEdition {
  readonly scope: string
  readonly arxivId: string
  readonly title: string
}
/** What the main process knows about the place of the user. */
export interface WritePlace {
  /** Null when the report of the origin could not be verified. */
  readonly report: ReportPlace | null
  /** The report source that is open now. */
  readonly openScope: string | null
}

type Of<K extends LibraryChange['kind']> = Extract<LibraryChange, { kind: K }>
type Outcome = ChangeRefusal | null

/** What the reply to a change contains, and whether the change belongs to the marks of a work. */
export function namedBy(change: LibraryChange): Named {
  switch (change.kind) {
    case 'mark':
      return { work: change.key, projects: change.mark === 'dismissed', notes: false }
    case 'member':
      return { work: change.key, projects: true, notes: false }
    case 'create-project':
      return { work: change.first?.key ?? null, projects: true, notes: false }
    case 'rename-project':
    case 'delete-project':
      return { work: null, projects: true, notes: false }
    default:
      return { work: change.key, projects: false, notes: true }
  }
}

/** Opening a paper and a new note do not take the place of the last undo. */
export const canUndo = (change: LibraryChange): boolean =>
  change.kind !== 'add-note' && !(change.kind === 'mark' && change.by === 'opening')

const sameName = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()

/**
 * One write of the user, inside its savepoint. A refusal leaves everything to the rollback of the
 * caller. Setting writes one old place and clearing writes all. Contract: section 9.5.
 */
export class ChangeWriter {
  readonly #old: OldPlaces
  private readonly now: string

  constructor(
    private readonly tables: LibraryTables,
    private readonly journal: Journal,
    private readonly place: WritePlace,
    private readonly times: WriteTimes,
    /** New notes stay behind the notes that the retained undo can bring back. */
    private readonly lastPosition: (key: WorkKey) => number
  ) {
    this.now = times.now
    this.#old = new OldPlaces(tables, journal, this.now)
  }

  write(change: LibraryChange): Outcome {
    switch (change.kind) {
      case 'mark':
        return this.#on(change, () => this.#mark(change))
      case 'member':
        return this.#on(change, () => this.#setMember(change))
      case 'create-project':
        return this.#createProject(change)
      case 'rename-project':
        return this.#renameProject(change)
      case 'delete-project':
        return this.#deleteProject(change)
      case 'add-note':
        return this.#on(change, () => this.#addNote(change))
      case 'edit-note':
      case 'delete-note':
        return this.#changeNote(change)
    }
  }

  /** Checks that the origin belongs to the work and stores what the work needs. */
  #on({ key, origin }: OnWork, write: () => Outcome): Outcome {
    const { tables } = this
    if (origin.kind === 'report') {
      const report = this.place.report
      if (!report || key !== `arxiv:${report.arxivId}`) return 'missing'
      tables.ensureWork(key, 'paper', this.now, report)
    } else if (origin.kind === 'session') {
      const found = sessionItem(tables, origin.sessionId, origin.itemId)
      if (!found || itemWorkKey(found.item_id, found) !== key) return 'missing'
      // A stored row that is damaged or another paper now cannot be written from this result.
      if (tables.judge(found.item_id, found) !== 'fits') return 'missing'
      insertFoundItem(tables, found, key, found.retrieved_at, this.times)
    } else if (origin.kind === 'item') {
      // The page showed this version, so no other one takes its place.
      if (!tables.usableItems(key).some(({ item_id }) => item_id === origin.itemId))
        return 'missing'
    }
    if (!tables.work(key)) {
      const kind = this.#items(key)[0]?.item_kind
      if (!kind) return 'missing'
      tables.ensureWork(key, kind, this.now)
    }
    return write()
  }

  #items(key: WorkKey): ItemRow[] {
    return this.tables.items(key)
  }

  #work(key: WorkKey): WorkRow {
    const work = this.tables.work(key)
    if (!work) throw new Error('The work is missing')
    return work
  }

  /** The source of the report, or the open one when it already has the work. */
  #scope(key: WorkKey, origin: OnWork['origin']): string | null {
    if (origin.kind === 'report') return this.place.report?.scope ?? null
    const { openScope } = this.place
    return this.tables.readers(key).some(({ scope }) => scope === openScope) ? openScope : null
  }

  #mark(change: Of<'mark'>): Outcome {
    const { key, mark, value } = change
    const work = this.#work(key)
    if (mark === 'dismissed') return this.#setDismissed(work, value)
    if (mark === 'read') return this.#setRead(change, work)
    if (work.dismissed_at !== null) return 'dismissed'
    if (mark === 'saved') return this.#setSaved(change, work)
    if ((work.to_read_at !== null) === value) return 'unchanged'
    this.#setWork(key, { to_read_at: value ? this.now : null })
    return null
  }

  #setWork(key: WorkKey, values: Partial<Record<keyof WorkRow, string | null>>): void {
    this.journal.update('library_work', { work_key: key }, values)
  }

  #setSaved({ key, origin, value }: Of<'mark'>, work: WorkRow): Outcome {
    if ((work.saved_at !== null) === value) return 'unchanged'
    this.#setWork(key, { saved_at: value ? this.now : null })
    const items = this.#items(key)
    if (!value) {
      for (const item of items) {
        if (item.triage_state === 'saved') this.#old.setTriage(item, 'viewed')
        else if (item.before_dismiss === 'saved') this.#old.setBeforeDismiss(item, 'viewed')
      }
      for (const row of this.tables.readers(key))
        if (row.bookmarked === 1) this.#old.setReader(row, { bookmarked: 0 })
      return null
    }
    const itemId =
      origin.kind === 'work'
        ? this.tables.usableItems(key)[0]?.item_id
        : origin.kind === 'report'
          ? null
          : origin.itemId
    const item = items.find(({ item_id }) => item_id === itemId)
    if (item) this.#old.setTriage(item, 'saved', true)
    else {
      const row = this.#old.readerIn(this.#scope(key, origin), key)
      if (row) this.#old.setReader(row, { bookmarked: 1 })
    }
    return null
  }

  #setRead({ key, origin, value }: Of<'mark'>, work: WorkRow): Outcome {
    // Only a paper can be read.
    if (work.kind !== 'paper' || (work.read_at !== null) === value) return 'unchanged'
    this.#setWork(key, { read_at: value ? this.now : null })
    if (value) {
      const row = this.#old.readerIn(this.#scope(key, origin), key)
      if (row) this.#old.setReader(row, { is_read: 1 })
    } else
      for (const row of this.tables.readers(key))
        if (row.is_read === 1) this.#old.setReader(row, { is_read: 0 })
    return null
  }

  #setDismissed(work: WorkRow, value: boolean): Outcome {
    if ((work.dismissed_at !== null) === value) return 'unchanged'
    this.#setWork(work.work_key, { dismissed_at: value ? this.now : null })
    for (const item of this.#items(work.work_key))
      if ((item.triage_state === 'dismissed') !== value)
        this.#old.setTriage(item, value ? 'dismissed' : (item.before_dismiss ?? 'viewed'))
    return null
  }

  #setMember({ key, origin, projectId, value }: Of<'member'>): Outcome {
    const project = this.tables.project(projectId)
    if (!project) return 'missing'
    if (this.#work(key).dismissed_at !== null) return 'dismissed'
    const isMember = this.#projectIds(key).includes(projectId)
    if (isMember === value) return 'unchanged'
    if (value) return this.#join(key, origin, projectId, project.name)
    this.journal.remove('library_project_work', { project_id: projectId, work_key: key })
    this.#old.replaceProject(project.name, null, key)
    return null
  }

  #projectIds(key: WorkKey): string[] {
    return this.tables
      .sql('SELECT project_id FROM library_project_work WHERE work_key = ?')
      .pluck()
      .all(key) as string[]
  }

  #join(key: WorkKey, origin: OnWork['origin'], projectId: string, name: string): Outcome {
    if (this.#work(key).dismissed_at !== null) return 'dismissed'
    if (this.#projectIds(key).length >= LIBRARY_WORK_PROJECTS_MAX) return 'limit'
    const scope = this.#scope(key, origin)
    this.journal.insert('library_project_work', {
      project_id: projectId,
      work_key: key,
      added_at: this.now,
      scopes_json: JSON.stringify(scope === null ? [] : [scope])
    })
    this.#old.addProject(this.#old.readerIn(scope, key), name)
    return null
  }

  #isTaken(name: string, exceptId: string): boolean {
    const projects = this.tables.sql('SELECT id, name FROM library_project').all() as {
      id: string
      name: string
    }[]
    return projects.some((project) => project.id !== exceptId && sameName(project.name, name))
  }

  #createProject({ projectId, name, first }: Of<'create-project'>): Outcome {
    if (this.tables.project(projectId)) return 'conflict'
    if (!isLibraryProjectName(name)) return 'limit'
    if (this.#isTaken(name, projectId)) return 'duplicate'
    this.journal.insert('library_project', { id: projectId, name, created_at: this.now })
    return first
      ? this.#on(first, () => this.#join(first.key, first.origin, projectId, name))
      : null
  }

  #renameProject({ projectId, name }: Of<'rename-project'>): Outcome {
    const project = this.tables.project(projectId)
    if (!project) return 'missing'
    if (project.name === name) return 'unchanged'
    if (!isLibraryProjectName(name)) return 'limit'
    if (this.#isTaken(name, projectId)) return 'duplicate'
    this.journal.update('library_project', { id: projectId }, { name })
    this.#old.replaceProject(project.name, name)
    return null
  }

  #deleteProject({ projectId }: Of<'delete-project'>): Outcome {
    const project = this.tables.project(projectId)
    if (!project) return 'missing'
    const members = this.tables
      .sql('SELECT work_key FROM library_project_work WHERE project_id = ? ORDER BY work_key')
      .pluck()
      .all(projectId) as WorkKey[]
    for (const key of members)
      this.journal.remove('library_project_work', { project_id: projectId, work_key: key })
    this.journal.remove('library_project', { id: projectId })
    this.#old.replaceProject(project.name, null)
    return null
  }

  #addNote({ key, origin, noteId, text }: Of<'add-note'>): Outcome {
    if (this.tables.sql('SELECT 1 FROM library_note WHERE id = ?').get(noteId)) return 'conflict'
    const notes = this.tables.notes(key)
    if (!isLibraryNoteText(text) || notes.length >= LIBRARY_WORK_NOTES_MAX) return 'limit'
    const scope = this.#scope(key, origin)
    const last = Math.max(this.lastPosition(key), ...notes.map(({ position }) => position))
    this.journal.insert('library_note', {
      id: noteId,
      work_key: key,
      body: text,
      position: last + 1,
      scopes_json: JSON.stringify(scope === null ? [] : [scope]),
      created_at: this.now,
      updated_at: null
    })
    this.#old.addNote(this.#old.readerIn(scope, key), text)
    return null
  }

  #changeNote(change: Of<'edit-note'> | Of<'delete-note'>): Outcome {
    const { key, noteId, expected } = change
    const note = this.tables.notes(key).find(({ id }) => id === noteId)
    if (!note) return 'missing'
    const text = change.kind === 'edit-note' ? change.text : null
    if (note.body === text) return 'unchanged'
    if (note.body !== expected) return 'conflict'
    if (text === null) this.journal.remove('library_note', { id: noteId })
    else {
      if (!isLibraryNoteText(text)) return 'limit'
      this.journal.update('library_note', { id: noteId }, { body: text, updated_at: this.now })
    }
    this.#old.replaceNote(key, note.body, text)
    return null
  }
}
