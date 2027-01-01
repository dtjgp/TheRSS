import { useObservable, useServices } from '../app/services'
import { libraryCopy, listCopy } from '../copy/common'
import { LinkButton, Notice } from './controls'

/** One line above a list while its marks cannot be read or changed. */
export function LibraryNotice() {
  const { library } = useServices()
  const { status, unread } = useObservable(library)
  const isFailed = status?.phase === 'failed'
  if (!isFailed && !unread) return null
  // A newer application created the library, and no repetition can change that.
  const canRetry = !isFailed || status.problem !== 'newer'
  return (
    <Notice>
      {isFailed ? libraryCopy.paused : listCopy.stateFailed}
      {canRetry && <LinkButton onClick={library.retry}>{listCopy.retry}</LinkButton>}
    </Notice>
  )
}
