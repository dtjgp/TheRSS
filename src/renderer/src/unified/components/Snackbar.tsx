import { useEffect, useState } from 'react'
import { shellCopy } from '../copy/common'

const VISIBLE_MS = 5000

/**
 * A short result message. It closes after 5 seconds, but not while the pointer or the keyboard
 * focus is on it. Give each message its own key, so a repeated text is shown for its whole time. While
 * it is blocked, its button cannot be used, and a message with an action waits for the user. The same
 * is true while it is paused, but its button keeps the focus.
 */
export function Snackbar({
  text,
  action,
  blocked = false,
  paused = false,
  onClose
}: {
  readonly text: string
  /** Takes the place of the close button. */
  readonly action?: { readonly label: string; readonly run: () => void } | null
  readonly blocked?: boolean
  readonly paused?: boolean
  readonly onClose: () => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // A disabled button does not tell that it lost the focus.
  if (blocked && focused) setFocused(false)
  const held = hovered || focused || ((blocked || paused) && Boolean(action))
  useEffect(() => {
    if (held) return
    const timer = window.setTimeout(onClose, VISIBLE_MS)
    return () => window.clearTimeout(timer)
  }, [held, onClose])
  return (
    <div
      className="tr-snackbar"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <span>{text}</span>
      <button
        type="button"
        disabled={blocked}
        aria-disabled={paused || undefined}
        onClick={paused ? undefined : action ? action.run : onClose}
      >
        {action ? action.label : shellCopy.closeMessage}
      </button>
    </div>
  )
}
