import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { canTakeFocus } from '../app/focus'
import { useObservable, useServices } from '../app/services'
import { useSurface } from '../app/surface'
import { focusAfterClose } from './paperList'

const idOf = (title: HTMLElement | null | undefined): string | null =>
  title?.dataset.paper ?? title?.dataset.result ?? null

/** The title button of a row, by the identifier of its paper or result. */
export const rowTitle = (list: HTMLElement | null, id: string | null): HTMLElement | undefined =>
  [...(list?.querySelectorAll<HTMLElement>('.tr-row-title') ?? [])].find(
    (title) => idOf(title) === id
  )

/** The row in this list that has the focus, on its title or on one of its buttons. */
export function focusedRow(list: HTMLElement | null): string | null {
  const row = document.activeElement?.closest('li')
  if (!row || !list?.contains(row)) return null
  return idOf(row.querySelector<HTMLElement>('.tr-row-title'))
}

export function focusRow(list: HTMLElement | null, id: string): void {
  const title = rowTitle(list, id)
  title?.focus({ preventScroll: true })
  title?.closest('li')?.scrollIntoView({ block: 'nearest' })
}

/**
 * A row that is dismissed can have the focus. The next row then gets it, else the one before, else
 * the page title. A focus at any other place does not move.
 */
export function useRowFocus(
  listRef: RefObject<HTMLElement | null>,
  titleRef: RefObject<HTMLElement | null>,
  ids: readonly string[],
  isDismissed: (id: string) => boolean
): void {
  const { library } = useServices()
  const { works } = useObservable(library)
  const { active } = useSurface()
  const shown = useRef(ids)
  const left = useRef<{ readonly id: string; readonly before: readonly string[] } | null>(null)
  // The rows are still the old ones when the library tells its listeners.
  useEffect(
    () =>
      library.subscribe(() => {
        const id = focusedRow(listRef.current)
        left.current = id === null ? null : { id, before: shown.current }
      }),
    [library, listRef]
  )
  useLayoutEffect(() => {
    const used = left.current
    shown.current = ids
    if (!active || !used || ids.includes(used.id)) return
    left.current = null
    if (!isDismissed(used.id) || canTakeFocus(document.activeElement)) return
    const next = focusAfterClose(used.before, ids, used.id, 'title')
    if (next.target === 'paper') focusRow(listRef.current, next.arxivId)
    else titleRef.current?.focus({ preventScroll: true })
  }, [works, ids, active, isDismissed, listRef, titleRef])
}
