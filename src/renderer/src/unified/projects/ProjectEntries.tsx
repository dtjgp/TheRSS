import { useRef } from 'react'
import { libraryPhase } from '../app/libraryPhase'
import type { WorkRef } from '../app/library'
import { useObservable, useServices } from '../app/services'
import { MenuEntries, type MenuEntry } from '../components/Menu'
import { useOnePress } from '../components/onePress'
import { projectCopy } from '../copy/projects'
import type { FormPlace } from './projectForms'
import { ProjectNameField } from './ProjectNameField'
import { projectsNotice } from './projectsNotice'
import { useFocusInside, useProjectForm } from './useProjectForm'

const ITEMS = '[role^=menuitem]'

/**
 * An open menu with projects, “new project”, and the field for its name in place of that entry.
 * The menu stays open after a project was created, and the focus goes to it.
 */
export function ProjectEntries({
  caption,
  entries,
  place,
  first,
  blocked = null,
  paused = false
}: {
  readonly caption: string
  /** One for each project, with its number. */
  readonly entries: readonly MenuEntry[]
  readonly place: Extract<FormPlace, 'navigation' | `work:${string}`>
  /** This work joins the new project in the same write. */
  readonly first: WorkRef | null
  /** Why nothing can be created here, or an empty text without a reason. */
  readonly blocked?: string | null
  /** A new project waits for a moment, but its name can be typed. */
  readonly paused?: boolean
}) {
  const { library } = useServices()
  const known = useObservable(library)
  const { forms, form } = useProjectForm(place)
  const { text, canRetry } = projectsNotice(known)
  const canCreate = libraryPhase(known) === 'ready' && blocked === null
  const boxRef = useRef<HTMLDivElement>(null)
  const newest = useRef<string>(undefined)
  const items = () => [...(boxRef.current?.querySelectorAll<HTMLButtonElement>(ITEMS) ?? [])]
  const onePress = useOnePress(place)
  const focusInside = useFocusInside(() => [
    () => boxRef.current?.querySelector('input'),
    () => items()[entries.findIndex(({ id }) => id === newest.current)],
    () => items()[entries.length],
    () => items().find((item) => !item.disabled),
    () => boxRef.current?.querySelector<HTMLElement>('[role=menu]')
  ])
  const actions: MenuEntry[] = [
    ...(form
      ? []
      : [
          {
            id: 'new-project',
            icon: 'add',
            label: projectCopy.create,
            keepOpen: true,
            disabled: !canCreate,
            onSelect: () => {
              newest.current = undefined
              forms.open(place)
            }
          } as const
        ]),
    ...(canRetry
      ? [
          {
            id: 'retry',
            icon: 'refresh',
            label: projectCopy.retry,
            keepOpen: true,
            onSelect: library.retry
          } as const
        ]
      : [])
  ]
  const notes = [text, blocked].filter(Boolean)
  return (
    <div className="tr-project-menu" ref={boxRef} {...onePress} {...focusInside}>
      <MenuEntries caption={caption} entries={[...entries, ...actions]}>
        {(form || notes.length > 0) && (
          <>
            {form && (
              <ProjectNameField
                forms={forms}
                place={place}
                form={form}
                canSave={canCreate}
                paused={paused}
                onSave={() =>
                  void forms.create(place, first, (projectId) => {
                    newest.current = projectId
                  })
                }
              />
            )}
            {notes.map((note, index) => (
              <p key={index} className="tr-menu-text">
                {note}
              </p>
            ))}
          </>
        )}
      </MenuEntries>
    </div>
  )
}
