import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { useSurface } from '../app/surface'
import { useLanguage } from '../copy/useLanguage'
import { Icon } from '../icons/Icon'
import { groupMove, isComposing, onHeldKey } from './keyboard'
import {
  insideWindow,
  MENU_GAP,
  MENU_MAX_HEIGHT,
  OpenMenu,
  type MenuContent,
  type MenuEntry,
  type MenuListProps
} from './menuContext'

export type { MenuEntry } from './menuContext'

const enabledItems = (list: HTMLElement | null) =>
  [...(list?.querySelectorAll<HTMLButtonElement>('button') ?? [])].filter((item) => !item.disabled)

const roleOf = ({ checked, multiple }: MenuEntry): string =>
  checked === undefined ? 'menuitem' : multiple ? 'menuitemcheckbox' : 'menuitemradio'

/** The entries of an open menu. It takes the focus when it appears. */
export function MenuList({
  label,
  entries,
  caption,
  children,
  className,
  style,
  listRef,
  place,
  onClose
}: MenuListProps) {
  const hintId = useId()
  // Other words have another size, so the menu finds its place again.
  const parts = `${useLanguage()} ${entries.length} ${Boolean(children)}`
  useLayoutEffect(() => {
    if (!place) return
    const fit = () => place(listRef.current!)
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [place, listRef, parts])
  useEffect(() => {
    const items = enabledItems(listRef.current)
    const current = items.find((item) => item.matches('[role=menuitemradio][aria-checked=true]'))
    ;(current ?? items[0] ?? listRef.current)?.focus()
  }, [listRef])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isComposing(event)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose(true)
      return
    }
    if (event.key === 'Tab') {
      onClose(false)
      return
    }
    // The keys that move between entries move the cursor of a field.
    if (event.target instanceof HTMLInputElement) return
    const items = enabledItems(event.currentTarget)
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = groupMove(event.key, index, items.length, ['ArrowUp', 'ArrowDown'])
    if (next === null) return
    event.preventDefault()
    items[next]?.focus()
  }

  return (
    <div
      ref={listRef}
      className={`tr-menu ${className}`}
      style={style}
      role="menu"
      aria-label={caption ?? label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {caption && (
        <div className="tr-menu-caption" aria-hidden="true">
          {caption}
        </div>
      )}
      {entries.map((entry) => (
        <button
          key={entry.id}
          type="button"
          role={roleOf(entry)}
          aria-checked={entry.checked}
          aria-current={entry.current ? 'page' : undefined}
          aria-describedby={entry.hint ? `${hintId}-${entry.id}` : undefined}
          tabIndex={-1}
          disabled={entry.disabled}
          aria-disabled={entry.paused || undefined}
          onClick={() => {
            if (entry.paused) return
            if (!entry.keepOpen) onClose(true)
            entry.onSelect()
          }}
        >
          {entry.icon ? (
            <Icon name={entry.icon} />
          ) : (
            <span className="tr-menu-mark">{entry.checked && <Icon name="check" />}</span>
          )}
          <span>
            {entry.label}
            {entry.hint && <small id={`${hintId}-${entry.id}`}>{entry.hint}</small>}
          </span>
        </button>
      ))}
      {children}
    </div>
  )
}

/**
 * The list of the open `MenuButton` or `ContextMenu` around it. A list with a caption replaces the
 * menu without one in the same place, and its first entry gets the focus. The words of the caption
 * do not count: they change with the language, while the user can be typing in the menu.
 */
export function MenuEntries(content: MenuContent) {
  const menu = useContext(OpenMenu)
  return menu && <MenuList key={content.caption ? 'titled' : 'plain'} {...menu} {...content} />
}

/**
 * A menu and its trigger. The trigger gets focus back unless the user pressed elsewhere. The menu
 * closes when its page is left; give it a key when it belongs to an object that can change.
 */
export function MenuButton({
  label,
  entries,
  children,
  align = 'right',
  trigger
}: {
  readonly label: string
  readonly entries?: readonly MenuEntry[]
  /** A component with `MenuEntries`, for entries that are only looked up while the menu is open. */
  readonly children?: ReactNode
  /** `window`: below the trigger too, but not cut off by an area that scrolls. */
  readonly align?: 'left' | 'right' | 'window'
  readonly trigger: (state: {
    readonly expanded: boolean
    readonly toggle: () => void
  }) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const { active } = useSurface()
  if (!active && open) setOpen(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const close = (restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) anchorRef.current?.querySelector('button')?.focus()
  }

  // The menu ends inside the window and scrolls itself, so nothing behind it has to move.
  const place = useCallback(
    (list: HTMLDivElement) => {
      const { bottom, left } = anchorRef.current!.getBoundingClientRect()
      if (align === 'window') {
        list.style.maxHeight = `${Math.min(MENU_MAX_HEIGHT, window.innerHeight - 2 * MENU_GAP)}px`
        const { width, height } = list.getBoundingClientRect()
        list.style.left = `${insideWindow(left, width, window.innerWidth)}px`
        list.style.top = `${insideWindow(bottom + MENU_GAP, height, window.innerHeight)}px`
        return
      }
      const height = Math.min(MENU_MAX_HEIGHT, window.innerHeight - bottom - 2 * MENU_GAP)
      list.style.maxHeight = `${height}px`
      // A lower menu can hide the focused entry. Only the menu itself scrolls, never the page.
      const entry = document.activeElement
      if (!entry || !list.contains(entry)) return
      const [box, item] = [list.getBoundingClientRect(), entry.getBoundingClientRect()]
      if (item.bottom > box.bottom - MENU_GAP) list.scrollTop += item.bottom - box.bottom + MENU_GAP
      else if (item.top < box.top + MENU_GAP) list.scrollTop -= box.top + MENU_GAP - item.top
    },
    [align]
  )

  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [open])

  const menu = { label, className: `tr-menu--${align}`, listRef, place, onClose: close }
  return (
    <div className="tr-menu-anchor" ref={anchorRef} onKeyDownCapture={onHeldKey}>
      {trigger({ expanded: open, toggle: () => setOpen((value) => !value) })}
      {open && (
        <OpenMenu value={menu}>{entries ? <MenuEntries entries={entries} /> : children}</OpenMenu>
      )}
    </div>
  )
}
