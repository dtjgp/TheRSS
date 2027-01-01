import { act, fireEvent } from '@testing-library/react'

/**
 * One click of the mouse as the browser makes it; `detail` counts the clicks of a series. The mouse
 * going down moves the focus, unless a handler stops it. Returns whether it was free to do so.
 */
export function pressNo(detail: number, target: HTMLElement, button = 0): boolean {
  const isFree = fireEvent.mouseDown(target, { detail, button })
  if (isFree) {
    const place = target.closest<HTMLElement>('button:enabled, input, select, [tabindex]')
    act(() => (place ? place.focus() : (document.activeElement as HTMLElement).blur()))
  }
  fireEvent.mouseUp(target, { detail, button })
  if (button === 0) fireEvent.click(target, { detail })
  return isFree
}

/** The second and the third click of a series that did its work already: the focus stays. */
export async function pressOn(find: () => HTMLElement, settle: () => Promise<void>): Promise<void> {
  await settle()
  const used = document.activeElement
  const target = find()
  for (const detail of [2, 3]) {
    pressNo(detail, target)
    if (document.activeElement !== used) throw new Error('The rest of the clicks moved the focus')
    await settle()
  }
}
