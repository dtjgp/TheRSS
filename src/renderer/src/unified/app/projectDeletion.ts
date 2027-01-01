import type { ChangeResult, LibraryChange, Project } from '../../../../shared/library'
import { MOST_READS, type ReadLibrary } from './libraryReads'

/**
 * `renamed`: the project has another name than the user confirmed, so nothing was sent.
 * `unverified`: nobody could read the name that it has now, so nothing was sent either. An earlier
 * request can still be stored after `unknown`.
 */
export type DeletionResult = ChangeResult | 'unknown' | 'renamed' | 'unverified'

export interface ProjectDeletion {
  /**
   * Deletes the project that the user confirmed, with the name that it had in the question. It is
   * compared with a new read of the projects, when everything before this deletion has ended: writes
   * and an undo of the same project. A project that is gone is `missing`.
   */
  readonly deleteProject: (asked: Project) => Promise<DeletionResult>
}

export interface Condition {
  /** Reads what the condition is about. It begins when nothing before this write is on its way. */
  readonly verify?: (read: ReadLibrary) => Promise<boolean>
  /** Asked with the current projects, right before a request goes out. False: it does not. */
  readonly allows?: (projects: readonly Project[]) => boolean
}

/**
 * Reads the projects until one reply is adopted. False without one. The status alone is not enough:
 * while another process has the write lock, it does not tell that this one has written. Only the own
 * reply counts, because a read by somebody else can take the place of this one and then fail.
 */
async function readProjects(read: ReadLibrary): Promise<boolean> {
  for (let reads = 0; reads < MOST_READS; reads++) {
    const result = await read('projects', (api) => api.projects())
    if (result !== 'refused') return result !== 'failed'
  }
  return false
}

/** The write of `deleteProject`, which ends by `resolve`. */
export function confirmedDeletion(asked: Project, resolve: (result: DeletionResult) => void) {
  const { id: projectId, name } = asked
  const change: LibraryChange = { kind: 'delete-project', projectId }
  let isSent = false
  return {
    slot: null,
    change,
    verify: readProjects,
    allows: (projects: readonly Project[]): boolean => {
      const now = projects.find(({ id }) => id === projectId)
      isSent = now?.name === name
      if (!now) resolve({ result: 'refused', reason: 'missing', works: [], projects, notes: null })
      else if (!isSent) resolve('renamed')
      return isSent
    },
    settle: (result: ChangeResult | 'unknown') => resolve(isSent ? result : 'unverified')
  }
}
