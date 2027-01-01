import { useEffect, useRef, type RefObject } from 'react'
import { canTakeFocus } from './focus'

/**
 * From where the title of a new object takes the focus. `page`: from a control of the same page,
 * such as a row. `lost`: it came after a wait, so only when no control has the focus.
 */
export type TitleFocus = 'page' | 'lost'

function mayTakeFocus(title: HTMLElement, from: TitleFocus | 'reply'): boolean {
  if (!canTakeFocus(title)) return false
  const used = document.activeElement
  if (!canTakeFocus(used)) return true
  // A reply never takes the focus from a control that can still be used, also not in this pane.
  if (from === 'reply') return false
  // The previous and next buttons keep the focus, so that they can be used again.
  if (title.closest('.tr-pane')?.contains(used)) return !used.closest('.tr-reader-steps')
  const surface = title.closest('.tr-surface')
  if (surface && !surface.contains(used)) return false
  // The title of the page has the focus only when the control that had it has gone.
  return from === 'page' ? !used.matches('input, textarea') : used.matches('h1, h2')
}

/**
 * Gives the focus to the title of a pane when its object or the state of that object changes. A new
 * object is an act of the user, see `from`. A new state is the answer to a request: its title takes
 * the focus only when the title or the control that had it has gone.
 */
export function useTitleFocus(
  titleRef: RefObject<HTMLElement | null>,
  {
    object,
    state,
    from = 'page'
  }: { readonly object: string; readonly state: unknown; readonly from?: TitleFocus }
): void {
  const last = useRef<{ readonly object: string; readonly state: unknown } | null>(null)
  useEffect(() => {
    const before = last.current
    last.current = { object, state }
    const isSame = before?.object === object
    if (isSame && before.state === state) return
    const title = titleRef.current
    if (title && mayTakeFocus(title, isSame ? 'reply' : from)) title.focus({ preventScroll: true })
  }, [titleRef, object, state, from])
}
