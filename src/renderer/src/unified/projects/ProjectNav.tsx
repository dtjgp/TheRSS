import { useRef } from 'react'
import { libraryPhase } from '../app/libraryPhase'
import { useObservable, useServices } from '../app/services'
import { IconButton, LinkButton } from '../components/controls'
import { MenuButton } from '../components/Menu'
import { useOnePress } from '../components/onePress'
import { projectCopy } from '../copy/projects'
import { libraryCopy } from '../copy/common'
import { Icon } from '../icons/Icon'
import { ProjectEntries } from './ProjectEntries'
import { ProjectNameField } from './ProjectNameField'
import { projectsNotice } from './projectsNotice'
import { useFocusInside, useProjectForm } from './useProjectForm'

export interface ProjectNavProps {
  /** The project on screen, or null on every other page. */
  readonly current: string | null
  readonly onOpen: (projectId: string) => void
}

const PLACE = 'navigation'

/** The heading with “new project”, the field for its name and all projects. */
function ProjectList({ current, onOpen }: ProjectNavProps) {
  const { library } = useServices()
  const known = useObservable(library)
  const { forms, form } = useProjectForm(PLACE)
  const phase = libraryPhase(known)
  const { text, canRetry } = projectsNotice(known)
  const boxRef = useRef<HTMLDivElement>(null)
  const newest = useRef<string>(undefined)
  const find = (selector: string) => () => boxRef.current?.querySelector<HTMLElement>(selector)
  const onePress = useOnePress()
  const focusInside = useFocusInside(() => [
    find('input'),
    find(`[data-project="${newest.current}"]`),
    find('.tr-project-heading button')
  ])
  return (
    <div className="tr-nav-projects" ref={boxRef} {...onePress} {...focusInside}>
      <div className="tr-project-heading">
        <h2>{projectCopy.projects}</h2>
        <IconButton
          icon="add"
          label={projectCopy.create}
          disabled={phase !== 'ready'}
          {...(phase === 'failed' ? { hint: libraryCopy.notReady } : {})}
          onClick={() => {
            newest.current = undefined
            forms.open(PLACE)
            // It can be open with a name that was typed before.
            find('input')()?.focus()
          }}
        />
      </div>
      {form && (
        <ProjectNameField
          forms={forms}
          place={PLACE}
          form={form}
          canSave={phase === 'ready'}
          onSave={() =>
            void forms.create(PLACE, null, (projectId) => {
              newest.current = projectId
            })
          }
        />
      )}
      {known.projects?.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          className="tr-nav-item"
          data-project={id}
          title={name}
          aria-current={id === current ? 'page' : undefined}
          onClick={() => onOpen(id)}
        >
          <Icon name={id === current ? 'folder_fill1' : 'folder'} />
          <span>{name}</span>
        </button>
      ))}
      {text !== null && (
        <p className="tr-project-notice" role="status">
          {text} {canRetry && <LinkButton onClick={library.retry}>{projectCopy.retry}</LinkButton>}
        </p>
      )}
    </div>
  )
}

/** The same in a menu, for a narrow navigation. */
function ProjectFolder({ current, onOpen }: ProjectNavProps) {
  const { projects } = useObservable(useServices().library)
  return (
    <div className="tr-nav-folder">
      <MenuButton
        label={projectCopy.projects}
        align="window"
        trigger={({ expanded, toggle }) => (
          // Like the pages above it, and not the smaller icon button.
          <button
            type="button"
            className="tr-nav-item"
            title={projectCopy.projects}
            aria-label={projectCopy.projects}
            aria-haspopup="menu"
            aria-expanded={expanded}
            aria-current={current === null ? undefined : 'page'}
            onClick={toggle}
          >
            <Icon name={current === null ? 'folder' : 'folder_fill1'} />
          </button>
        )}
      >
        <ProjectEntries
          caption={projectCopy.projects}
          place={PLACE}
          first={null}
          entries={(projects ?? []).map(({ id, name }) => ({
            id,
            icon: id === current ? 'folder_fill1' : 'folder',
            label: name,
            current: id === current,
            onSelect: () => onOpen(id)
          }))}
        />
      </MenuButton>
    </div>
  )
}

/**
 * All projects below the pages of the navigation. A narrow navigation has one button with a menu in
 * place of the list; the styles choose between them.
 */
export function ProjectNav(props: ProjectNavProps) {
  return (
    <>
      <ProjectList {...props} />
      <ProjectFolder {...props} />
    </>
  )
}
