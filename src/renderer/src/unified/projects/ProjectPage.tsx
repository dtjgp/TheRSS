import { useMemo, useRef, type RefObject } from 'react'
import type { Project } from '../../../../shared/library'
import { libraryPhase } from '../app/libraryPhase'
import { useObservable, useServices } from '../app/services'
import { useTitleFocus } from '../app/titleFocus'
import { Button, IconButton, StateBlock } from '../components/controls'
import { MenuButton } from '../components/Menu'
import { useOnePress } from '../components/onePress'
import { projectCopy } from '../copy/projects'
import { libraryCopy } from '../copy/common'
import { WorkList, type WorkListSummary } from '../library/WorkList'
import { askToDelete } from './askToDelete'
import { ProjectNameField } from './ProjectNameField'
import { useFocusInside, useProjectForm } from './useProjectForm'

/** The name, the number of its works, and what can be done with the project itself. */
function ProjectHeader({
  projectId,
  project,
  summary,
  titleRef
}: {
  readonly projectId: string
  /** Undefined while the projects are unknown. */
  readonly project: Project | undefined
  readonly summary: WorkListSummary
  readonly titleRef: RefObject<HTMLHeadingElement | null>
}) {
  const services = useServices()
  const phase = libraryPhase(useObservable(services.library))
  const place = `project:${projectId}` as const
  const { forms, form } = useProjectForm(place)
  const isDeleting = useProjectForm(`delete:${projectId}`).form?.busy === true
  const boxRef = useRef<HTMLDivElement>(null)
  const onePress = useOnePress()
  const focusInside = useFocusInside(() => [
    () => boxRef.current?.querySelector('input'),
    () => boxRef.current?.querySelector<HTMLElement>('[aria-haspopup]'),
    () => titleRef.current
  ])
  const name = project?.name ?? projectCopy.projects
  return (
    <div
      className="tr-page-header tr-page-header--plain tr-project-header"
      ref={boxRef}
      {...onePress}
      {...focusInside}
    >
      <div className="tr-page-title">
        <h1 ref={titleRef} tabIndex={-1} title={name} className={form ? 'tr-hidden' : undefined}>
          {name}
        </h1>
        {form && (
          <ProjectNameField
            forms={forms}
            place={place}
            form={form}
            canSave={phase === 'ready' && project !== undefined && !isDeleting}
            onSave={() => void forms.rename(projectId)}
          />
        )}
        <MenuButton
          label={projectCopy.more}
          entries={
            project
              ? [
                  {
                    id: 'rename',
                    icon: 'edit',
                    label: projectCopy.rename,
                    disabled: isDeleting,
                    onSelect: () => {
                      forms.open(place, project.name)
                      // It can be open already, with another name.
                      boxRef.current?.querySelector('input')?.focus()
                    }
                  },
                  {
                    id: 'delete',
                    icon: 'delete',
                    label: projectCopy.remove,
                    disabled: form?.busy === true,
                    onSelect: () => askToDelete(services, project)
                  }
                ]
              : []
          }
          trigger={({ expanded, toggle }) => (
            <IconButton
              icon="more_vert"
              label={projectCopy.more}
              expanded={expanded}
              opensMenu
              disabled={phase !== 'ready' || !project}
              {...(phase === 'failed' ? { hint: libraryCopy.notReady } : {})}
              onClick={toggle}
            />
          )}
        />
      </div>
      <p className="tr-project-count">{projectCopy.count(summary)}</p>
    </div>
  )
}

/** Another place deleted the project, or its creation was taken back. */
function ProjectGone({ projectId }: { readonly projectId: string }) {
  const { navigate } = useServices()
  const headingRef = useRef<HTMLHeadingElement>(null)
  useTitleFocus(headingRef, { object: projectId, state: null, from: 'lost' })
  return (
    <main className="tr-main">
      <section className="tr-pane" aria-label={projectCopy.projects}>
        <StateBlock heading={projectCopy.gone} headingRef={headingRef}>
          <div className="tr-state-actions">
            <Button onClick={() => navigate.openPage('library')}>{projectCopy.toLibrary}</Button>
          </div>
        </StateBlock>
      </section>
    </main>
  )
}

/** The works of one project. Each project has its own instance. */
export function ProjectPage({ projectId }: { readonly projectId: string }) {
  const { projects } = useObservable(useServices().library)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const view = useMemo(() => ({ projectId }), [projectId])
  const project = projects?.find(({ id }) => id === projectId)
  if (projects && !project) return <ProjectGone projectId={projectId} />
  return (
    <WorkList
      view={view}
      label={projectCopy.list}
      titleRef={titleRef}
      header={(summary) => (
        <ProjectHeader
          projectId={projectId}
          project={project}
          summary={summary}
          titleRef={titleRef}
        />
      )}
      empty={projectCopy.empty}
    />
  )
}
