import {
  createContext,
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
import { groupMove, isComposing } from '../components/keyboard'
import { MENU_GAP, MENU_MAX_HEIGHT } from '../components/menuContext'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/paths'

const MAX_WIDTH = 320

const itemsOf = (menu: HTMLElement | null) =>
  [...(menu?.querySelectorAll<HTMLButtonElement>('button') ?? [])].filter((item) => !item.disabled)

/** Closes the open menu around an entry and gives the focus back to its button. */
const ClosePicker = createContext<() => void>(() => undefined)

/** One entry of a `PickerMenu`; `closes` ends the choice. A caption or a hint is not an entry. */
export function PickerItem({
  role,
  checked,
  disabled = false,
  hint,
  closes = false,
  onSelect,
  children
}: {
  readonly role: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly hint?: string
  readonly closes?: boolean
  readonly onSelect: () => void
  readonly children: ReactNode
}) {
  const hintId = useId()
  const close = useContext(ClosePicker)
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      aria-describedby={hint ? hintId : undefined}
      tabIndex={-1}
      disabled={disabled}
      onClick={() => {
        onSelect()
        if (closes) close()
      }}
    >
      <span className="tr-menu-mark">{checked && <Icon name="check" />}</span>
      <span>
        {children}
        {hint && <small id={hintId}>{hint}</small>}
      </span>
    </button>
  )
}

/** The open menu: it takes the focus, ends inside the window and scrolls itself. */
function OpenMenu({
  label,
  note,
  noteFirst,
  onClose,
  children
}: {
  readonly label: string
  readonly note: string
  readonly noteFirst: boolean
  readonly onClose: (restoreFocus: boolean) => void
  readonly children: ReactNode
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const noteId = useId()
  useEffect(() => {
    const items = itemsOf(menuRef.current)
    const chosen = items.find(
      (item) =>
        item.getAttribute('role') === 'menuitemradio' &&
        item.getAttribute('aria-checked') === 'true'
    )
    const first = chosen ?? items[0]
    const menu = menuRef.current!
    ;(first ?? menu).focus({ preventScroll: true })
    // Only the menu scrolls to the entry, never the page behind it.
    if (first)
      menu.scrollTop = Math.max(0, first.offsetTop + first.offsetHeight - menu.clientHeight)
  }, [])
  useLayoutEffect(() => {
    // The page clips what is beside it, and its scroll bar takes some of its width.
    const fit = () => {
      const menu = menuRef.current!
      const page = menu.closest('.tr-pane') ?? document.documentElement
      const box = page.getBoundingClientRect()
      const anchor = menu.parentElement!.getBoundingClientRect()
      const below = Math.min(window.innerHeight, box.bottom) - anchor.bottom - 2 * MENU_GAP
      const above = anchor.top - Math.max(0, box.top) - 2 * MENU_GAP
      menu.style.maxWidth = `${Math.min(MAX_WIDTH, page.clientWidth - 2 * MENU_GAP)}px`
      menu.style.maxHeight = `${MENU_MAX_HEIGHT}px`
      menu.style.left = '0'
      const opensUp = menu.offsetHeight > below && above > below
      menu.style.top = opensUp ? 'auto' : ''
      menu.style.bottom = opensUp ? `calc(100% + ${MENU_GAP}px)` : ''
      menu.style.maxHeight = `${Math.min(MENU_MAX_HEIGHT, opensUp ? above : below)}px`
      // A lower menu can get a scroll bar and becomes wider, so its width is read after that.
      const { right } = menu.getBoundingClientRect()
      const end = box.left + page.clientLeft + page.clientWidth - MENU_GAP
      menu.style.left = `${Math.min(0, end - right)}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isComposing(event)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose(true)
      return
    }
    if (event.key === 'Tab') {
      onClose(false)
      return
    }
    const items = itemsOf(event.currentTarget)
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = groupMove(event.key, index, items.length, ['ArrowUp', 'ArrowDown'])
    if (next === null) return
    event.preventDefault()
    items[next]?.focus()
  }

  const noteLine = (
    <p className="tr-picker-note" id={noteId} role="presentation">
      {note}
    </p>
  )
  return (
    <div
      ref={menuRef}
      className="tr-menu tr-menu--left tr-picker"
      role="menu"
      aria-label={label}
      aria-describedby={noteId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {noteFirst && noteLine}
      <ClosePicker value={() => onClose(true)}>{children}</ClosePicker>
      {!noteFirst && noteLine}
    </div>
  )
}

/**
 * A chip that opens a menu with captions and a note. `MenuButton` closes after every choice; here
 * several entries can be chosen one after the other.
 */
export function PickerMenu({
  label,
  text,
  icon,
  note,
  noteFirst = false,
  disabled = false,
  onOpen,
  children
}: {
  readonly label: string
  readonly text: string
  readonly icon?: IconName
  readonly note: string
  /** A title above the entries; else the note is below them. */
  readonly noteFirst?: boolean
  readonly disabled?: boolean
  readonly onOpen?: () => void
  readonly children: ReactNode
}) {
  const [wanted, setWanted] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const { active } = useSurface()
  const usable = active && !disabled
  // It does not come back by itself when the button can be used again.
  if (wanted && !usable) setWanted(false)
  const open = wanted && usable

  const close = (restoreFocus: boolean) => {
    setWanted(false)
    if (restoreFocus) buttonRef.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setWanted(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [open])

  return (
    <div className="tr-menu-anchor" ref={anchorRef}>
      <button
        ref={buttonRef}
        type="button"
        className="tr-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!open) onOpen?.()
          setWanted(!open)
        }}
      >
        {icon && <Icon name={icon} />}
        <span className="tr-chip-text">{text}</span>
      </button>
      {open && (
        <OpenMenu label={label} note={note} noteFirst={noteFirst} onClose={close}>
          {children}
        </OpenMenu>
      )}
    </div>
  )
}
