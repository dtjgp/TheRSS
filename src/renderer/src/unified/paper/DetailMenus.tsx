import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { canTakeFocus, focusPageTitle } from '../app/focus'
import { IconButton } from '../components/controls'
import { ContextMenu } from '../components/ContextMenu'
import { MenuButton, MenuEntries, type MenuEntry } from '../components/Menu'
import type { MenuPosition } from '../components/useContextMenu'
import { libraryCopy, readerCopy } from '../copy/common'
import { ProjectMenu } from '../projects/ProjectMenu'
import {
  offOf,
  openOriginal,
  saveEntry,
  useDetailEntries,
  type DetailActions
} from './detailActions'
import { NO_UPDATE, useSavedUpdate } from './savedUpdate'
import type { DetailSubject } from './subject'

interface MenuObject {
  readonly subject: DetailSubject
  readonly actions: DetailActions
}

/** The entries exist only while the menu is open, so only an open menu asks for anything. */
function MoreEntries({
  subject,
  actions,
  update,
  before = []
}: MenuObject & {
  readonly update: MenuEntry | null
  /** What the context menu of a row shows first. */
  readonly before?: readonly MenuEntry[]
}) {
  const [showsProjects, setShowsProjects] = useState(false)
  const [hadUpdate, setHadUpdate] = useState(update !== null)
  if (update && !hadUpdate) setHadUpdate(true)
  const more = useDetailEntries(subject, actions, {
    update: update ?? (hadUpdate ? NO_UPDATE : null),
    onProjects: () => setShowsProjects(true)
  })
  return showsProjects && actions.work && !actions.isLocked ? (
    <ProjectMenu work={actions.work} paused={actions.isReadAgain ?? false} />
  ) : (
    <MenuEntries entries={[...before, ...more]} />
  )
}

/** The button for the projects in the toolbar of a reader. */
export function ProjectButton({ actions }: { readonly actions: DetailActions }) {
  const { work, queue, dismissed, isLocked = false, isReadAgain = false } = actions
  const isBlocked = dismissed?.value === true
  const isDisabled = !work || (queue !== null && offOf(queue).disabled) || isBlocked || isLocked
  return (
    <MenuButton
      // The menu belongs to one work and closes when that is dismissed or cannot be read.
      key={`${work?.key} ${isBlocked} ${isLocked}`}
      label={readerCopy.joinProject}
      trigger={({ expanded, toggle }) => (
        <IconButton
          icon="folder"
          label={readerCopy.joinProject}
          expanded={expanded}
          opensMenu
          disabled={isDisabled}
          paused={isReadAgain}
          {...(isBlocked
            ? { hint: readerCopy.restoreFirst }
            : work
              ? {}
              : { hint: libraryCopy.unknownWork })}
          onClick={toggle}
        />
      )}
    >
      {work && <ProjectMenu work={work} paused={isReadAgain} />}
    </MenuButton>
  )
}

/** The button “more” of a reader. */
export function MoreMenu(object: MenuObject & { readonly update: MenuEntry | null }) {
  return (
    <MenuButton
      label={readerCopy.more}
      trigger={({ expanded, toggle }) => (
        <IconButton
          icon="more_vert"
          label={readerCopy.more}
          expanded={expanded}
          opensMenu
          onClick={toggle}
        />
      )}
    >
      <MoreEntries {...object} />
    </MenuButton>
  )
}

/**
 * The context menu of a row. Show it inside the row, so that it goes away with its object. Its
 * entries act on this row, whatever the reader shows.
 */
export function RowMenu({
  subject,
  actions,
  position,
  onOpen,
  onClose
}: {
  readonly subject: DetailSubject
  readonly actions: DetailActions
  readonly position: MenuPosition
  readonly onOpen: () => void
  readonly onClose: () => void
}) {
  const { url } = actions
  const { entry: update } = useSavedUpdate(subject, true)
  const save = saveEntry(actions)
  const markRef = useRef<HTMLSpanElement>(null)
  useFocusAfterRemoval(markRef)
  const before: readonly MenuEntry[] = [
    { id: 'open', icon: 'article', label: readerCopy.open, onSelect: onOpen },
    ...(save ? [save] : []),
    ...(url
      ? [
          {
            id: 'original',
            icon: 'open_in_new',
            label: readerCopy.openOriginal,
            onSelect: () => openOriginal(url)
          } as const
        ]
      : [])
  ]
  return (
    <span ref={markRef}>
      <ContextMenu label={readerCopy.rowMenu} position={position} onClose={onClose}>
        <MoreEntries subject={subject} actions={actions} update={update} before={before} />
      </ContextMenu>
    </span>
  )
}

/** A row can leave its list while its menu is open. The focus then goes to the page title. */
function useFocusAfterRemoval(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const box = ref.current
    return () => {
      if (!box?.contains(document.activeElement)) return
      // The next page can have chosen another place meanwhile.
      queueMicrotask(() => {
        if (!canTakeFocus(document.activeElement)) focusPageTitle()
      })
    }
  }, [ref])
}
