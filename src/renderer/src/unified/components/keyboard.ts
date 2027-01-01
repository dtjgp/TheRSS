import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

/** True while an input method composes text; such a key never closes, submits or navigates. */
export function isComposing(event: KeyboardEvent | ReactKeyboardEvent): boolean {
  const native = 'nativeEvent' in event ? event.nativeEvent : event
  return native.isComposing || native.keyCode === 229
}

/** The next position for Home, End and one pair of arrow keys in a cyclic group, or null. */
export function groupMove(
  key: string,
  index: number,
  count: number,
  [back, forward]: readonly [string, string]
): number | null {
  if (key === back) return (index - 1 + count) % count
  if (key === forward) return (index + 1) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/**
 * For an element that a press can open or that a press can close. Its focus moves with that press,
 * so a key that stays down would press the next button too: the first entry of a new menu, or the
 * button behind a closed one. A field keeps its repeated keys.
 */
export function onHeldKey(event: ReactKeyboardEvent): void {
  const isPress = event.key === 'Enter' || event.key === ' '
  if (event.repeat && isPress && event.target instanceof HTMLButtonElement) event.preventDefault()
}
