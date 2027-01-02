import { useCallback } from 'react'
import { canTakeFocus } from '../app/focus'
import { Button, LinkButton } from '../components/controls'
import { itemCopy } from '../copy/common'
import { useCanRetry } from './useCanRetry'

/** A press can end what the button is for. If it had the focus then, the title gets it. */
function useTitleAfterwards() {
  return useCallback((button: HTMLButtonElement) => {
    const title = button.closest('.tr-article')?.querySelector('h1') ?? null
    return () => {
      // React calls this while the button is still in the page.
      if (document.activeElement !== button) return
      queueMicrotask(() => {
        // The panel of a tab can have it already.
        if (!canTakeFocus(document.activeElement) && canTakeFocus(title))
          title.focus({ preventScroll: true })
      })
    }
  }, [])
}

/**
 * Every “retry” of a detail. It decides itself, so that no place can forget to ask. `isAlone`: it
 * stands in the place of the content, and not after a sentence.
 */
export function RetryButton({
  isAlone = false,
  onClick
}: {
  readonly isAlone?: boolean
  readonly onClick: () => void
}) {
  const buttonRef = useTitleAfterwards()
  if (!useCanRetry()) return null
  return isAlone ? (
    <div className="tr-state-actions">
      <Button buttonRef={buttonRef} onClick={onClick}>
        {itemCopy.retry}
      </Button>
    </div>
  ) : (
    <LinkButton buttonRef={buttonRef} onClick={onClick}>
      {itemCopy.retry}
    </LinkButton>
  )
}
