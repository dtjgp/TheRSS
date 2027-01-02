import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { onHeldKey } from './keyboard'
import { MenuEntries } from './Menu'
import { insideWindow, MENU_GAP, MENU_MAX_HEIGHT, OpenMenu, type MenuEntry } from './menuContext'
import type { MenuPosition } from './useContextMenu'

/** A menu at one point of the window. Focus returns to where it was, unless the user moved it. */
export function ContextMenu({
  label,
  entries,
  children,
  position,
  onClose
}: {
  readonly label: string
  readonly entries?: readonly MenuEntry[]
  /** A component with `MenuEntries`, in place of `entries`. */
  readonly children?: ReactNode
  readonly position: MenuPosition
  readonly onClose: () => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [opener] = useState(() => document.activeElement)
  const { x, y } = position

  // Its size is known only now. The window is large enough for the largest menu.
  const place = useCallback(
    (list: HTMLDivElement) => {
      list.style.maxHeight = `${Math.min(MENU_MAX_HEIGHT, window.innerHeight - 2 * MENU_GAP)}px`
      const { width, height } = list.getBoundingClientRect()
      list.style.left = `${insideWindow(x, width, window.innerWidth)}px`
      list.style.top = `${insideWindow(y, height, window.innerHeight)}px`
    },
    [x, y]
  )

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) onClose()
    }
    // What is behind the menu would move away from it; the menu and a field in it may scroll.
    const onScroll = (event: Event) => {
      if (!listRef.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return (
    <div
      ref={boxRef}
      onKeyDownCapture={onHeldKey}
      // The menu is inside a row, and a row opens its paper on every click.
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <OpenMenu
        value={{
          label,
          className: 'tr-menu--context',
          listRef,
          place,
          onClose: (restoreFocus) => {
            onClose()
            if (restoreFocus && opener instanceof HTMLElement) opener.focus({ preventScroll: true })
          }
        }}
      >
        {entries ? <MenuEntries entries={entries} /> : children}
      </OpenMenu>
    </div>
  )
}
