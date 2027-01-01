import { useEffect, useRef } from 'react'
import type { Project } from '../../../../shared/library'
import { libraryPhase } from '../app/libraryPhase'
import { useIsPaused, useObservable, useServices } from '../app/services'
import { Button } from '../components/controls'
import { useOnePress } from '../components/onePress'
import { projectCopy } from '../copy/projects'
import { useFocusInside, useProjectForm, useShownForm } from './useProjectForm'

/** The dialog before a project is deleted; its title asks the question. */
export function DeleteProject({
  asked,
  isRenamed,
  onRenamed,
  onCancel
}: {
  /** The project as the question names it. */
  readonly asked: Project
  /** The project got another name behind the question before this one. */
  readonly isRenamed: boolean
  /** Asks again, with the name that the project has now. */
  readonly onRenamed: (project: Project) => void
  readonly onCancel: () => void
}) {
  const known = useObservable(useServices().library)
  const { forms, form } = useProjectForm(`delete:${asked.id}`)
  const boxRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useShownForm(forms, `delete:${asked.id}`, boxRef)
  const onePress = useOnePress()
  const focusInside = useFocusInside(() => [() => cancelRef.current])

  const isPaused = useIsPaused()
  const isBusy = form?.busy === true
  const project = known.projects?.find(({ id }) => id === asked.id)
  const isOld = project !== undefined && project.name !== asked.name
  useEffect(() => {
    if (isOld && !isBusy) onRenamed(project)
  }, [project, isOld, isBusy, onRenamed])

  return (
    <div ref={boxRef} {...onePress} {...focusInside}>
      {isRenamed && <p>{projectCopy.renamed}</p>}
      <p>{projectCopy.removeText}</p>
      {form?.problem && (
        <p className="tr-field-error" role="alert">
          {form.problem()}
        </p>
      )}
      <div className="tr-project-actions">
        <Button buttonRef={cancelRef} onClick={onCancel}>
          {projectCopy.cancel}
        </Button>
        <Button
          primary
          disabled={isBusy || libraryPhase(known) !== 'ready'}
          paused={isPaused}
          onClick={() => void forms.remove(asked)}
        >
          {projectCopy.removeNow}
        </Button>
      </div>
    </div>
  )
}
