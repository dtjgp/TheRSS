import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useAppServices, useObservable } from '../app/services'
import { useSurface } from '../app/surface'
import { focusAfterClose, type CloseFocus } from '../today/paperList'
import { useLostFocus } from '../today/useLostFocus'
import { focusRow, rowTitle, useRowFocus } from '../today/useRowFocus'

export interface PageParts {
  readonly titleRef: RefObject<HTMLHeadingElement | null>
  /** In a low window this whole part scrolls, else only the list in it. */
  readonly paneRef: RefObject<HTMLElement | null>
  readonly listRef: RefObject<HTMLDivElement | null>
  readonly clearRef: RefObject<HTMLButtonElement | null>
  readonly actionRef: RefObject<HTMLButtonElement | null>
}

/**
 * The scroll position of the list and the focus, around a result that opens and closes, around
 * more rows, and after a control that went away with its state. For `state` see `useLostFocus`.
 */
export function useResultReader(
  parts: PageParts,
  openId: string | null,
  rowIds: readonly string[],
  isDismissed: (itemId: string) => boolean,
  state: readonly unknown[]
) {
  const { titleRef, paneRef, listRef, clearRef, actionRef } = parts
  const { shell } = useAppServices()
  const { active } = useSurface()
  const { focusMode } = useObservable(shell)
  const tops = useRef<readonly number[]>([0, 0])
  const nextFocus = useRef<CloseFocus | null>(null)
  const firstNew = useRef<number | null>(null)
  const shownId = useRef<string | null>(null)

  /** Both parts that can scroll; the list is not there before the first result. */
  const scrolling = () => [paneRef.current, listRef.current]
  const scrollBack = (places: readonly number[]) =>
    scrolling().forEach((part, index) => {
      if (part) part.scrollTop = places[index]!
    })

  useRowFocus(listRef, titleRef, rowIds, isDismissed)
  useLayoutEffect(() => {
    // Nothing on a hidden page can scroll or take the focus; this runs again when it is shown.
    if (!active) return
    if (openId !== null) {
      if (shownId.current !== openId)
        rowTitle(listRef.current, openId)?.closest('li')?.scrollIntoView({ block: 'nearest' })
    } else if (shownId.current !== null) {
      if (focusMode) {
        // The list is hidden and cannot take the focus until focus reading has ended.
        shell.setFocusMode(false)
        return
      }
      scrollBack(tops.current)
      const target = nextFocus.current
      if (target?.target === 'paper') focusRow(listRef.current, target.arxivId)
      else if (target?.target === 'title') titleRef.current?.focus({ preventScroll: true })
      else if (target) (clearRef.current ?? titleRef.current)?.focus()
    }
    nextFocus.current = null
    shownId.current = openId
  })

  useLayoutEffect(() => {
    if (firstNew.current === null) return
    rowTitle(listRef.current, rowIds[firstNew.current] ?? null)?.focus({ preventScroll: true })
    firstNew.current = null
  })

  useLostFocus(titleRef, [openId, focusMode, ...state])

  return {
    beforeOpen: () => {
      if (openId === null) tops.current = scrolling().map((part) => part?.scrollTop ?? 0)
    },
    /** `after` are the rows that stay. Without one, the filters or the title get the focus. */
    beforeClose: (after: readonly string[], empty: 'unread-filter' | 'title') => {
      if (openId !== null) nextFocus.current = focusAfterClose(rowIds, after, openId, empty)
    },
    beforeMore: () => {
      firstNew.current = rowIds.length
    },
    /** For another search in the same list; what it reads and finds is written at the top. */
    toTop: () => scrollBack([0, 0]),
    /** For a control that starts a run and disappears: “cancel” is where the run can be ended. */
    focusAction: () => actionRef.current?.focus({ preventScroll: true })
  }
}
