import { LIBRARY_WORK_PROJECTS_MAX } from '../../../../shared/library'
import type { WorkRef } from '../app/library'
import { libraryPhase } from '../app/libraryPhase'
import { useIsPaused, useObservable, useServices } from '../app/services'
import { projectCopy } from '../copy/projects'
import { readerCopy } from '../copy/common'
import { ProjectEntries } from './ProjectEntries'

/** The projects of a work, for a `MenuButton` or a `ContextMenu` around it. */
export function ProjectMenu({
  work,
  paused = false
}: {
  readonly work: WorkRef
  /** Nothing of this work can be changed for a moment. The open menu, its focus and a name stay. */
  readonly paused?: boolean
}) {
  const { library } = useServices()
  const known = useObservable(library)
  const isPaused = useIsPaused() || paused
  const state = known.works.get(work.key)
  /** Without it nobody knows where the work belongs, which is not the same as nowhere. */
  const joined = state?.projectIds
  const isDismissed = state?.marks.dismissed === true
  const isFull = joined !== undefined && joined.length >= LIBRARY_WORK_PROJECTS_MAX
  const canSet = libraryPhase(known) === 'ready' && joined !== undefined && !isDismissed
  const reason = isDismissed ? readerCopy.restoreFirst : isFull ? projectCopy.full : ''
  return (
    <ProjectEntries
      caption={readerCopy.joinProject}
      place={`work:${work.key}`}
      first={work}
      blocked={canSet && !isFull ? null : reason}
      paused={paused}
      entries={(known.projects ?? []).map((project) => {
        const isJoined = joined?.includes(project.id) === true
        return {
          id: project.id,
          icon: isJoined ? 'check' : 'folder',
          label: project.name,
          ...(joined ? { checked: isJoined } : {}),
          multiple: true,
          keepOpen: true,
          disabled: !canSet || (isFull && !isJoined),
          paused: isPaused,
          onSelect: () => library.setMember(work, project, !isJoined)
        }
      })}
    />
  )
}
