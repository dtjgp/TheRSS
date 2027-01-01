import { useLayoutEffect, type RefObject } from 'react'
import { canTakeFocus } from '../../app/focus'

/**
 * For a part of a tab that goes away when its action is done. If it had the focus, the panel of the
 * tab gets it and never another button: the key that is still down would press that one.
 */
export function usePanelFocus(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const box = ref.current
    const panel = box?.closest<HTMLElement>('[role="tabpanel"]') ?? null
    return () => {
      if (!box?.contains(document.activeElement)) return
      queueMicrotask(() => {
        // The page can have chosen another place, or the whole reader has gone.
        if (!canTakeFocus(document.activeElement) && canTakeFocus(panel))
          panel.focus({ preventScroll: true })
      })
    }
  }, [ref])
}
