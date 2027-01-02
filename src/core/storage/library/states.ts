import type { ChangeAfter, Project, WorkKey, WorkNote, WorkState } from '../../../shared/library'
import { IS_VERSION } from './identity'
import type { LibraryTables, WorkRow } from './tables'

/** The reads that every reply shares. An unknown work has the default state. */
export function readState(tables: LibraryTables, key: WorkKey): WorkState {
  const work = tables.work(key)
  const projectIds = tables
    .sql(
      `SELECT p.id FROM library_project_work m JOIN library_project p ON p.id = m.project_id
       WHERE m.work_key = ? ORDER BY p.name, p.id`
    )
    .pluck()
    .all(key) as string[]
  const noteCount = tables
    .sql('SELECT count(*) FROM library_note WHERE work_key = ?')
    .pluck()
    .get(key) as number
  const analysisCount = tables
    .sql(
      `SELECT count(*) FROM library_item l JOIN discovery_item d ON d.id = l.item_id
       JOIN analysis_artifact a ON a.item_id = l.item_id
       WHERE l.work_key = ? AND ${IS_VERSION}`
    )
    .pluck()
    .get(key) as number
  // The same question as before a write that names only the work.
  const isStored = work !== undefined || tables.items(key).length > 0
  return { key, marks: marksOf(work), projectIds, noteCount, analysisCount, isStored }
}

const marksOf = (work: WorkRow | undefined): WorkState['marks'] => ({
  saved: Boolean(work?.saved_at),
  queued: Boolean(work?.to_read_at),
  read: Boolean(work?.read_at),
  dismissed: Boolean(work?.dismissed_at)
})

/** A project counts the works that its page lists, so not the dismissed ones. */
export function readProjects(tables: LibraryTables): Project[] {
  return tables
    .sql(
      `SELECT p.id, p.name, count(w.work_key) AS count
       FROM library_project p
       LEFT JOIN library_project_work m ON m.project_id = p.id
       LEFT JOIN library_work w ON w.work_key = m.work_key AND w.dismissed_at IS NULL
       GROUP BY p.id ORDER BY p.name, p.id`
    )
    .all() as Project[]
}

export function readNotes(tables: LibraryTables, key: WorkKey): WorkNote[] {
  return tables.notes(key).map((note) => ({
    id: note.id,
    text: note.body,
    createdAt: note.created_at,
    updatedAt: note.updated_at
  }))
}

/** Which parts of a reply a change names. */
export interface Named {
  readonly work: WorkKey | null
  readonly projects: boolean
  readonly notes: boolean
}

export const readAfter = (tables: LibraryTables, named: Named): ChangeAfter => ({
  works: named.work ? [readState(tables, named.work)] : [],
  projects: named.projects ? readProjects(tables) : null,
  notes: named.notes && named.work ? readNotes(tables, named.work) : null
})
