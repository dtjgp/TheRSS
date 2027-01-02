import type { RefObject } from 'react'
import { useObservable, useServices } from '../app/services'
import { LinkButton } from '../components/controls'
import { readerCopy } from '../copy/common'
import { offOf, type DetailActions } from './detailActions'

/** The parts of the information line that belong to the work and not to the shown content. */
export function WorkInfo({
  actions: { work, dismissed },
  titleRef
}: {
  readonly actions: DetailActions
  /** Gets the focus when the button that restores the work disappears with what it ends. */
  readonly titleRef: RefObject<HTMLElement | null>
}) {
  const { library, navigate } = useServices()
  const { works, projects } = useObservable(library)
  const joined = (work && works.get(work.key)?.projectIds) ?? []
  return (
    <>
      {dismissed?.value === true && (
        <span>
          {readerCopy.dismissed}{' '}
          <LinkButton
            {...offOf(dismissed)}
            onClick={() => {
              titleRef.current?.focus({ preventScroll: true })
              dismissed.set(false)
            }}
          >
            {readerCopy.restore}
          </LinkButton>
        </span>
      )}
      {projects
        ?.filter(({ id }) => joined.includes(id))
        .map(({ id, name }) => (
          <LinkButton key={id} onClick={() => navigate.openProject(id)}>
            {name}
          </LinkButton>
        ))}
    </>
  )
}
