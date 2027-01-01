import type {
  ChangeResult,
  LibraryChange,
  LibraryStatus,
  OnWork,
  Project,
  WorkKey,
  WorkMark,
  WorkNote,
  WorkRecord,
  WorkState
} from '../../../../shared/library'
import type { ReadLibrary } from './libraryReads'
import type { Observable } from './observable'
import type { ProjectDeletion } from './projectDeletion'
import type { UndoOutcome } from './undo'

export interface LibrarySnapshot {
  /** Null until the library has answered, also while a failed start is repeated. */
  readonly status: LibraryStatus | null
  /**
   * Something had no answer and is unknown until `retry`, also while the library is ready. All the
   * other values stay usable.
   */
  readonly unread: boolean
  /** With the choices that are not confirmed yet. A work that is not here is unknown. */
  readonly works: ReadonlyMap<WorkKey, WorkState>
  /** Only of the works whose notes are known. No key: unknown. An empty list: no notes. */
  readonly notes: ReadonlyMap<WorkKey, readonly WorkNote[]>
  /**
   * Works whose `notes` are only still shown. Something newer can exist, so nothing may be concluded
   * from them before they were read again.
   */
  readonly unverified: ReadonlySet<WorkKey>
  /** Null while they are unknown, which is not the same as no project. */
  readonly projects: readonly Project[] | null
  /** Grows when earlier rows may have come back. Every open list and detail is then read again. */
  readonly relist: number
  /** Grows when everything that was read before can be wrong. */
  readonly generation: number
  /** Works with a write or an undo on its way; their other records are read when it has ended. */
  readonly writing: ReadonlySet<WorkKey>
  /** Any write or undo has no answer yet, also one of a project alone. */
  readonly isWriting: boolean
}

/** `label` is only for messages. */
export interface WorkRef extends OnWork {
  readonly label: string
}
/** A page deletes a project only with `deleteProject`, which checks the confirmed name first. */
export type ProjectChange = Extract<LibraryChange, { kind: 'create-project' | 'rename-project' }>
/** With the deletion, which `deleteProject` sends when its check has passed. */
export type StoreChange =
  ProjectChange | NoteChange | Extract<LibraryChange, { kind: 'delete-project' }>
export type NoteChange = Extract<LibraryChange, { kind: 'add-note' | 'edit-note' | 'delete-note' }>

/**
 * The only source of marks, projects and the numbers of notes and analyses. Channels: `states`,
 * `projects`, `list:<query>`, `work:<key>`, `search:<query>` and `status`.
 */
export interface LibraryStore extends Observable<LibrarySnapshot>, ProjectDeletion {
  /** Asks for unknown works together. `again` also reads known works. */
  readonly request: (keys: readonly WorkKey[], again?: boolean) => void
  /**
   * Every read of a page goes through here. The page uses only `value`; after `refused` it makes the
   * call again, a few times.
   */
  readonly read: ReadLibrary
  readonly setMark: (work: WorkRef, mark: WorkMark, value: boolean, by: 'user' | 'opening') => void
  readonly setMember: (work: WorkRef, project: Project, value: boolean) => void
  /**
   * Success is told to the user here, with the undo. The caller explains a refusal and a failure
   * at its input. `failed`: certainly not stored, so the next attempt gets a new number. `unknown`:
   * the reply was lost, and nothing that was read since proves the result. Only when the user
   * repeats this same request, it is sent with the same number, and then it is stored at most once.
   * After `unknown`, a later `failed` of the same number changes nothing: it can still be stored, so
   * its number stays and the user is told that nobody knows. Only `done` and `refused` decide.
   * `works`, `projects` and `notes` of the result are what the library has now, also when somebody
   * changed it since. An empty `works`, and null for the others, means that this is not known.
   */
  readonly change: (change: ProjectChange | NoteChange) => Promise<ChangeResult | 'unknown'>
  /** Repeats a failed start and reads everything that had no answer. */
  readonly retry: () => void
}

/**
 * What `useServices` gives. A page cannot send the deletion of a project by itself, because then
 * nobody compares the confirmed name.
 */
export type ServiceLibrary = Omit<SharedLibraryStore, 'change'> & {
  readonly change: (
    change: ProjectChange | NoteChange,
    onUndo?: (outcome: UndoOutcome) => void
  ) => Promise<ChangeResult | 'unknown'>
}

/** The store itself, for `createServices`. */
export interface SharedLibraryStore extends LibraryStore {
  /** Reads the projects, which also opens the library. */
  readonly start: () => void
  /** The window has the focus again: another process may have changed something. */
  readonly focused: () => void
  /** `onUndo` hears every attempt to take this change back. */
  readonly change: (
    change: StoreChange,
    onUndo?: (outcome: UndoOutcome) => void
  ) => Promise<ChangeResult | 'unknown'>
  /**
   * Takes one change back; every button and command of this change ends here. All who ask while it
   * is on its way get the same result, and another change is `busy` meanwhile. A number that is not
   * valid any more is never sent: then only what is stored is read, and the result is `stale`.
   */
  readonly undoChange: (changeId: string) => Promise<UndoOutcome>
  /** The detail of a work, null when nothing is stored for it. Never an answer that is too old. */
  readonly readWork: (
    key: WorkKey,
    isWanted?: () => boolean
  ) => Promise<WorkRecord | null | 'failed'>
  /** A page shows the notes of this work until the returned function is called. */
  readonly keepNotes: (key: WorkKey) => () => void
  /** The reports come from another source now, and with them titles and editions. */
  readonly sourceChanged: () => void
  /** Nobody knows what is stored, so no earlier change can be taken back any more. */
  readonly withdrawUndo: () => void
}
