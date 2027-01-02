import {
  createContext,
  useContext,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from 'react'
import type { IconName } from '../icons/paths'

export interface MenuEntry {
  readonly id: string
  readonly label: string
  readonly icon?: IconName
  /** Set for an entry that is chosen or not. */
  readonly checked?: boolean
  /** The entry stands for the page on screen. */
  readonly current?: boolean
  /** Several entries can be checked at the same time. Otherwise there is one current choice. */
  readonly multiple?: boolean
  /** The menu stays open, because it shows something else next or takes another choice. */
  readonly keepOpen?: boolean
  readonly disabled?: boolean
  /** Off for a short time. It keeps the focus, and a press neither acts nor closes the menu. */
  readonly paused?: boolean
  /** Why the entry is not available, or what is still searched for. */
  readonly hint?: string
  readonly onSelect: () => void
}

export const MENU_MAX_HEIGHT = 380
/** Between the trigger and the menu, and between the menu and the end of the window. */
export const MENU_GAP = 4

/** Keeps a menu of this size inside the window. */
export const insideWindow = (start: number, size: number, end: number): number =>
  Math.max(MENU_GAP, Math.min(start, end - size - MENU_GAP))

export interface MenuContent {
  readonly entries: readonly MenuEntry[]
  /** A visible title. It also names the menu, in place of the name of its trigger. */
  readonly caption?: string
  /** After the entries, for example a field. It handles its own keys; Escape closes the menu. */
  readonly children?: ReactNode
}

export interface MenuListProps extends MenuContent {
  readonly label: string
  readonly className: string
  readonly style?: CSSProperties
  readonly listRef: RefObject<HTMLDivElement | null>
  /** Sets the size and the place. It is called again when the content or the window changes. */
  readonly place?: (list: HTMLDivElement) => void
  /** `restoreFocus` is false when the focus already moves elsewhere. */
  readonly onClose: (restoreFocus: boolean) => void
}

/** What the menu around a component knows of itself; null outside of one. */
export const OpenMenu = createContext<Omit<MenuListProps, keyof MenuContent> | null>(null)

const ignore = () => undefined

/** Closes the menu around this component; false when the focus already moves elsewhere. */
export function useCloseMenu(): (restoreFocus: boolean) => void {
  return useContext(OpenMenu)?.onClose ?? ignore
}
