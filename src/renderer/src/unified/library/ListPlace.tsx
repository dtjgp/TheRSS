import { Component, createRef, type ReactNode, type RefObject } from 'react'
import type { WorkKey } from '../../../../shared/library'
import { canTakeFocus } from '../app/focus'
import { focusAfterClose } from '../today/paperList'

export interface ListPlaceProps {
  /** Another choice of the user starts at the top. */
  readonly listId: string
  readonly rowKeys: readonly WorkKey[]
  /** The same with the open work, which can be without a row. */
  readonly orderKeys: readonly WorkKey[]
  readonly openKey: WorkKey | null
  /** The next page is read. */
  readonly isReadingMore: boolean
  /** The list can be seen and used, unless the window is too narrow for it beside the reader. */
  readonly isShown: boolean
  readonly titleRef: RefObject<HTMLElement | null>
  readonly moreRef: RefObject<HTMLElement | null>
  /** Controls that go away when they were used, each with the one that gets the focus then. */
  readonly successors: readonly (readonly [
    from: RefObject<HTMLElement | null>,
    to: () => HTMLElement | null | undefined
  ])[]
  readonly panel?: { readonly id: string; readonly labelledBy: string } | undefined
  readonly children: ReactNode
}

/** Where the list was: its first visible row, and how far that was from the top edge. */
interface Place {
  readonly top: number
  readonly key: WorkKey
  readonly offset: number
  readonly keys: readonly WorkKey[]
}
/** What had the focus before the page changed. */
interface Used {
  readonly element: Element
  readonly row: WorkKey | null
  readonly isMore: boolean
  readonly isInList: boolean
  readonly successor: (() => HTMLElement | null | undefined) | null
}
interface Before {
  readonly place: Place | null
  readonly used: Used | null
}

const ROW = '[data-work]'

/**
 * The scrolling part of a list. Rows come and go while the user reads: the row at the top keeps its
 * place, also after the list was hidden, and a focus that went away with its row goes to the next
 * one. React has to be asked before it changes the page, which only a class can do.
 */
export class ListPlace extends Component<ListPlaceProps> {
  private readonly ref = createRef<HTMLDivElement>()
  private place: Place | null = null
  /** The focus was lost while the list could not take it. */
  private lost: (() => HTMLElement | null) | null = null

  private rows(): HTMLElement[] {
    return [...(this.ref.current?.querySelectorAll<HTMLElement>(ROW) ?? [])]
  }
  private row(key: WorkKey | undefined): HTMLElement | null {
    return this.rows().find((row) => row.dataset.work === key) ?? null
  }

  /** The keys that have to be there again after the list was read again. */
  keys(): WorkKey[] {
    const { key } = this.measure() ?? this.place ?? {}
    const used = document.activeElement?.closest('li')?.querySelector<HTMLElement>(ROW)
    const focused = this.ref.current?.contains(used ?? null) ? used?.dataset.work : undefined
    return [key, focused as WorkKey | undefined].filter((found) => found !== undefined)
  }

  /** Null while the list is hidden or empty. */
  private measure(): Place | null {
    const scroller = this.ref.current
    if (!scroller?.clientHeight) return null
    const top = scroller.scrollTop
    for (const row of this.rows()) {
      const { offsetTop, offsetHeight } = row.closest('li')!
      if (offsetTop + offsetHeight > top)
        return {
          top,
          key: row.dataset.work as WorkKey,
          offset: offsetTop - top,
          keys: this.props.rowKeys
        }
    }
    return null
  }

  override getSnapshotBeforeUpdate(before: Readonly<ListPlaceProps>): Before {
    const element = document.activeElement
    const main = this.ref.current?.closest('main')
    // The keys belong to the rows that are still in the page.
    const measured = this.measure()
    const place = measured && { ...measured, keys: before.rowKeys }
    if (!element || !main?.contains(element)) return { place, used: null }
    const row = element.closest('li')?.querySelector<HTMLElement>(ROW)?.dataset.work
    return {
      place,
      used: {
        element,
        row: (row as WorkKey | undefined) ?? null,
        isMore: element === before.moreRef.current,
        isInList: this.ref.current!.closest('section')!.contains(element),
        successor: before.successors.find(([from]) => from.current === element)?.[1] ?? null
      }
    }
  }

  override componentDidUpdate(
    before: Readonly<ListPlaceProps>,
    _state: unknown,
    { place, used }: Before
  ): void {
    const { listId, openKey, isShown } = this.props
    const scroller = this.ref.current!
    if (place) this.place = place
    if (before.listId !== listId) {
      this.place = null
      scroller.scrollTop = 0
    }
    if (isShown) this.scrollBack(scroller)
    // A row that was found later is shown only to a user who has not begun to scroll.
    const isNew = openKey !== null && !before.rowKeys.includes(openKey) && scroller.scrollTop === 0
    if (openKey !== null && (openKey !== before.openKey || isNew)) this.reveal(this.row(openKey))
    this.lost = this.nextFocus(before, used) ?? this.lost
    if (!isShown || !this.lost) return
    // Whoever moved on in the meantime keeps the focus.
    if (!canTakeFocus(document.activeElement)) {
      const target = this.lost() ?? this.props.titleRef.current
      target?.focus({ preventScroll: true })
      if (target?.matches(ROW)) this.reveal(target)
    }
    this.lost = null
  }

  /** At the very top the list stays at the top, so that new rows are seen. */
  private scrollBack(scroller: HTMLElement): void {
    const { place } = this
    if (!place || !scroller.clientHeight) return
    if (place.top === 0) {
      scroller.scrollTop = 0
      return
    }
    // The next row takes the place of one that has gone. Without one the list stays at its end, or
    // goes back there when it was hidden or empty meanwhile.
    const shown = new Set(this.props.rowKeys)
    const at = place.keys.indexOf(place.key)
    const isShown = (one: WorkKey) => shown.has(one)
    const last = scroller.scrollTop === 0 ? place.keys.slice(0, at).findLast(isShown) : undefined
    const key = place.keys.slice(at).find(isShown) ?? last
    const row = this.row(key)?.closest('li')
    // When all of them have gone, only the distance from the top is left, and the end limits it.
    const isOther = shown.size > 0 && !place.keys.some(isShown)
    if (!row && !isOther) return
    const top = row ? row.offsetTop - place.offset : place.top
    if (scroller.scrollTop !== top) scroller.scrollTop = top
  }

  private reveal(row: HTMLElement | null): void {
    const scroller = this.ref.current!
    const box = row?.closest('li')
    if (!box || !scroller.clientHeight) return
    const { offsetTop, offsetHeight } = box
    const lowest = offsetTop + offsetHeight - scroller.clientHeight
    if (offsetTop < scroller.scrollTop) scroller.scrollTop = offsetTop
    else if (lowest > scroller.scrollTop) scroller.scrollTop = Math.min(lowest, offsetTop)
  }

  /** Null when the focus is where it was, or when somebody else takes care of it. */
  private nextFocus(
    before: Readonly<ListPlaceProps>,
    used: Used | null
  ): (() => HTMLElement | null) | null {
    const { rowKeys, openKey, isReadingMore } = this.props
    const near = (key: WorkKey) => () => {
      const next = focusAfterClose(before.orderKeys, this.props.rowKeys, key)
      return next.target === 'paper' ? this.row(next.arxivId as WorkKey) : null
    }
    if (used?.isMore && before.isReadingMore && !isReadingMore) {
      const last = before.rowKeys.findLast((key) => rowKeys.includes(key))
      const first = rowKeys[last === undefined ? 0 : rowKeys.indexOf(last) + 1]
      if (first !== undefined && !before.rowKeys.includes(first)) {
        if (document.activeElement === used.element) (used.element as HTMLElement).blur()
        return () => this.row(first)
      }
    }
    if (before.openKey !== null && openKey === null && !used?.isInList) return near(before.openKey)
    if (!used?.isInList) return null
    // The browser takes the focus from a row that only got another place.
    if (used.element.isConnected)
      return canTakeFocus(used.element) && document.activeElement === document.body
        ? () => used.element as HTMLElement
        : null
    if (used.row !== null) return near(used.row)
    return () => used.successor?.() ?? null
  }

  override render(): ReactNode {
    const { panel, children } = this.props
    return (
      <div
        className="tr-scroll tr-work-scroll"
        ref={this.ref}
        {...(panel ? { id: panel.id, role: 'tabpanel', 'aria-labelledby': panel.labelledBy } : {})}
      >
        {children}
      </div>
    )
  }
}
