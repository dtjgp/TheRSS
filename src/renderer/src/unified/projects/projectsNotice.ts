import type { LibrarySnapshot } from '../app/library'
import { projectCopy } from '../copy/projects'
import { libraryCopy } from '../copy/common'

/** What a list of projects says about itself, and whether reading again can help. */
export function projectsNotice({ status, projects, unread }: LibrarySnapshot): {
  readonly text: string | null
  readonly canRetry: boolean
} {
  if (status?.phase === 'failed')
    // A newer application created the library, and no repetition can change that.
    return { text: libraryCopy.notReady, canRetry: status.problem !== 'newer' }
  if (unread) return { text: projects ? projectCopy.mayBeOld : projectCopy.unknown, canRetry: true }
  return { text: projects?.length === 0 ? projectCopy.none : null, canRetry: false }
}
