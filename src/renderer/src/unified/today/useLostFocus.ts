import { useEffect, useRef, type RefObject } from 'react'
import { canTakeFocus, focusPageTitle } from '../app/focus'
import { useSurface } from '../app/surface'

const CONTROL = 'button, a, input, select, textarea, [tabindex]'

/**
 * A control can disappear together with the state that it belongs to, such as “retry”, “show more” or
 * “restore”. When it had the focus and nothing else has it now, the title of its page gets it. A
 * focus that is still there does not move, nor does one on another page, in a dialog or in a menu.
 * The parts of an open reader know where their focus goes, and some must wait for an answer first.
 *
 * `state` is what changes the whole page: a control can lose the focus with it and stay. `isWaiting`:
 * the page has not shown anything yet, so there was nothing to lose.
 */
export function useLostFocus(
  titleRef: RefObject<HTMLElement | null>,
  state: readonly unknown[],
  isWaiting = false
): void {
  const { active } = useSurface()
  /** The control of this page that had the focus last. */
  const used = useRef<Element | null>(null)
  const last = useRef<readonly unknown[] | null>(null)
  /** With a press on an empty place the user has left all controls, until one has the focus. */
  const hasLeft = useRef(false)

  useEffect(() => {
    if (!active) return
    const onFocus = ({ target }: FocusEvent) => {
      const page = titleRef.current?.closest('main')
      const isOfPage =
        target instanceof Element && page?.contains(target) && !target.closest('.tr-reader')
      used.current = isOfPage ? target : null
      hasLeft.current = false
    }
    const onPress = ({ target, defaultPrevented }: MouseEvent) => {
      if (defaultPrevented || (target as Element).closest(CONTROL)) return
      used.current = null
      hasLeft.current = true
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('mousedown', onPress)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('mousedown', onPress)
      used.current = null
      hasLeft.current = false
    }
  }, [active, titleRef])

  // After every change of the page. What a part of it does about its own focus comes first.
  useEffect(() => {
    if (!active) return
    const isGone = used.current?.isConnected === false
    if (isGone) used.current = null
    const isChanged = last.current?.some((value, index) => value !== state[index]) ?? false
    if (last.current || !isWaiting) last.current = state
    if (!isGone && (!isChanged || hasLeft.current)) return
    // A control that is disabled now still counts as the active one until the next frame.
    if (canTakeFocus(document.activeElement)) return
    titleRef.current?.focus({ preventScroll: true })
    // During focus reading the list is hidden, and only the reader has a title.
    if (!canTakeFocus(document.activeElement)) focusPageTitle()
  })
}
