import type { Ref } from 'react'
import { libraryPhase } from '../app/libraryPhase'
import { useObservable, useServices } from '../app/services'
import { libraryCopy, libraryProblem } from '../copy/common'
import { Button, LoadingLine, Notice, StateBlock } from './controls'

/** The pages of the library and of a project, before the library is ready. */
export function LibraryState({ headingRef }: { readonly headingRef?: Ref<HTMLHeadingElement> }) {
  const { library } = useServices()
  const known = useObservable(library)
  const phase = libraryPhase(known)
  if (phase === 'opening') return <LoadingLine>{libraryCopy.opening}</LoadingLine>
  if (phase === 'ready') return null
  const failure = known.status?.phase === 'failed' ? known.status : null
  return (
    <StateBlock
      heading={failure ? libraryCopy.notReady : libraryCopy.unread}
      {...(headingRef ? { headingRef } : {})}
    >
      {failure && (
        <>
          <p>{libraryProblem(failure)}</p>
          <p>{libraryCopy.untouched}</p>
        </>
      )}
      {/* A newer application created the library, and no repetition can change that. */}
      {failure?.problem !== 'newer' && (
        <div className="tr-state-actions">
          <Button onClick={library.retry}>{libraryCopy.retry}</Button>
        </div>
      )}
    </StateBlock>
  )
}

/** Above the lists of the library and of the projects. Nothing can be done about it here. */
export function SkippedNotice() {
  const { status } = useObservable(useServices().library)
  if (status?.phase !== 'ready' || status.skipped === 0) return null
  return <Notice>{libraryCopy.skipped(status.skipped)}</Notice>
}
