import {
  isLibraryNoteText,
  isLibraryProjectName,
  type ChangeRefusal,
  type ChangeResult,
  type LibraryChange,
  type Project,
  type WorkNote,
  type WorkState
} from '../../../../shared/library'
import { libraryCopy, messageCopy } from '../copy/common'
import { isChosen, workOf } from './libraryLane'

export type Refused = Extract<ChangeResult, { result: 'refused' }>
type After = Pick<Refused, 'works' | 'projects' | 'notes'>

/** What the library has after a write whose reply was lost. */
export interface ReadAgain {
  readonly state: WorkState | null
  readonly projects: readonly Project[] | null
  readonly notes: readonly WorkNote[] | null
}

/** What a result says of the present. Nothing, when that is not known. */
export const afterOf = (now: ReadAgain | null): After => ({
  works: now?.state ? [now.state] : [],
  projects: now?.projects ?? null,
  notes: now?.notes ?? null
})

/**
 * Decides from the state alone what became of a write. The state was read after the call had
 * failed, so the write had ended by then or never arrived. An addition that is not there can still
 * have been stored and then removed elsewhere: only its number tells, when it is sent again.
 */
export function resultAfterLoss(change: LibraryChange, now: ReadAgain): ChangeResult | 'unknown' {
  const after = afterOf(now)
  const refused = (reason: ChangeRefusal): ChangeResult => ({ result: 'refused', reason, ...after })
  const decide = (isStored: boolean, reason: ChangeRefusal | false = false): ChangeResult => {
    if (isStored) return { result: 'done', changeId: null, ...after }
    return reason ? refused(reason) : { result: 'failed', problem: 'storage' }
  }
  const projects = now.projects ?? []
  const note = 'noteId' in change ? now.notes?.find(({ id }) => id === change.noteId) : undefined
  const project =
    'projectId' in change ? projects.find(({ id }) => id === change.projectId) : undefined
  switch (change.kind) {
    case 'mark':
    case 'member':
      return decide(now.state !== null && isChosen(now.state, change))
    case 'create-project':
      return project ? decide(true) : 'unknown'
    case 'rename-project':
      return decide(project?.name === change.name.trim(), !project && 'missing')
    case 'delete-project':
      return decide(!project)
    case 'add-note':
      return note ? decide(true) : 'unknown'
    case 'edit-note':
      return decide(
        note?.text === change.text,
        note ? note.text !== change.expected && 'conflict' : 'missing'
      )
    case 'delete-note':
      return decide(!note, note !== undefined && note.text !== change.expected && 'conflict')
  }
}

/** True when the state shows that an undo without a receipt took this change back. */
export function isTakenBack(change: LibraryChange, { state, projects, notes }: ReadAgain): boolean {
  if (change.kind === 'mark') return state !== null && !isChosen(state, change)
  if ('noteId' in change) {
    const note = notes?.find(({ id }) => id === change.noteId)
    return 'expected' in change && note?.text === change.expected
  }
  const project = projects?.find(({ id }) => id === change.projectId)
  switch (change.kind) {
    case 'member':
      return state !== null && project !== undefined && !isChosen(state, change)
    case 'create-project':
      return !project
    case 'rename-project':
      return project !== undefined && project.name !== change.name.trim()
    case 'delete-project':
      return project !== undefined
  }
}

/** False when the reply leaves open what became of the work, its notes or the projects. */
export function isStateOf(change: LibraryChange, { works, projects, notes }: After): boolean {
  const key = workOf(change)
  return (
    (key === null || works.some((state) => state.key === key)) &&
    (!('projectId' in change) || projects !== null) &&
    (!('noteId' in change) || notes !== null)
  )
}

/** Why a write was refused, in the words of the contract. Null when there is nothing to say. */
export function refusalText(change: LibraryChange, result: Refused): string | null {
  const { refused } = libraryCopy
  switch (result.reason) {
    case 'unchanged':
      return null
    case 'dismissed':
      return refused.dismissed
    case 'duplicate':
      return refused.duplicate
    case 'conflict':
    case 'stale':
      return refused.conflict
    case 'limit':
      if ('text' in change)
        return isLibraryNoteText(change.text) ? refused.noteLimit : refused.noteLength
      return 'name' in change && !isLibraryProjectName(change.name)
        ? refused.nameLimit
        : refused.projectLimit
    case 'missing': {
      if ('projectId' in change && change.kind !== 'create-project') {
        const { projectId } = change
        if (!result.projects?.some(({ id }) => id === projectId)) return refused.missingProject
      }
      const place = change.kind === 'create-project' ? change.first : change
      if (place && 'origin' in place && place.origin.kind === 'report') return refused.missingReport
      return change.kind === 'add-note' ? refused.missingNoteWork : refused.missingWork
    }
  }
}

/** For a change that was stored: what to say when the library does not have it any more. */
export function laterText(change: LibraryChange, now: ReadAgain): string | null {
  const found = resultAfterLoss(change, now)
  if (found !== 'unknown' && found.result === 'done') return null
  const isAddition = change.kind === 'add-note' || change.kind === 'create-project'
  return isAddition ? libraryCopy.deletedLater : libraryCopy.changedLater
}

/**
 * `names` finds the name that a project has now, also the last one of a project that this change
 * deleted. It is empty for an unknown project.
 */
export function doneText(change: LibraryChange, names: (projectId: string) => string): string {
  switch (change.kind) {
    case 'mark':
      return libraryCopy.marks[change.mark][change.value ? 'on' : 'off']
    case 'member':
      return libraryCopy.member(names(change.projectId), change.value)
    case 'create-project':
      // A creation that was sent again can end after its project got another name.
      return libraryCopy.projectCreated(names(change.projectId) || change.name.trim())
    case 'rename-project':
      return libraryCopy.projectRenamed(change.name.trim())
    case 'delete-project':
      return libraryCopy.projectDeleted(names(change.projectId))
    case 'delete-note':
      return libraryCopy.noteRemoved
    case 'add-note':
    case 'edit-note':
      return libraryCopy.noteSaved
  }
}

/** The end of a saved note. An undo asks for this very function, because its words are not unique. */
export const noteSavedText = (): string => libraryCopy.noteSaved

/**
 * The next two are kept for a message. They have the words of the language in which it is shown, but
 * the names of the time when it was made.
 */
type Names = Parameters<typeof doneText>[1]
const namesOf = (change: LibraryChange, names: Names): Names => {
  const name = 'projectId' in change ? names(change.projectId) : ''
  return () => name
}
export function doneMessage(change: LibraryChange, names: Names): () => string {
  if (change.kind === 'add-note' || change.kind === 'edit-note') return noteSavedText
  const kept = namesOf(change, names)
  return () => doneText(change, kept)
}
export function undoneMessage(change: LibraryChange, names: Names): () => string {
  const kept = namesOf(change, names)
  return () => undoneText(change, kept)
}

/** A text that can be missing, for a message. Whether it is missing does not depend on the language. */
export const liveText = (read: () => string | null): (() => string) | null =>
  read() === null ? null : () => read() ?? ''

/** The same without advice for later, for the message that it was taken back. */
export function undoneText(change: LibraryChange, names: (projectId: string) => string): string {
  if (change.kind === 'mark' && change.mark === 'dismissed' && change.value)
    return messageCopy.undone(libraryCopy.undoable.dismissed)
  if (change.kind === 'delete-project')
    return messageCopy.undone(libraryCopy.undoable.projectDeleted(names(change.projectId)))
  if (change.kind === 'edit-note') return messageCopy.undone(libraryCopy.undoable.noteEdited)
  return messageCopy.undone(doneText(change, names))
}
