import { act, fireEvent } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { flush } from '../../today/fakeReader.testSupport'

export interface Hold {
  /** The key repeats while it stays down. */
  readonly goOn: () => void
  readonly release: () => Promise<void>
}
type Find = () => HTMLElement

/** The browser clicks on release only when that very button took the press and still has it. */
async function holdSpace(_user: UserEvent, find: Find): Promise<Hold> {
  let pressed: Element | null = null
  const down = (repeat: boolean) => {
    const target = document.activeElement!
    if (fireEvent.keyDown(target, { key: ' ', code: 'Space', repeat })) pressed = target
  }
  act(() => find().focus())
  down(false)
  return {
    goOn: () => down(true),
    release: async () => {
      const target = document.activeElement!
      fireEvent.keyUp(target, { key: ' ', code: 'Space' })
      if (target === pressed && target instanceof HTMLButtonElement) fireEvent.click(target)
      await act(flush)
    }
  }
}

async function holdMouse(user: UserEvent, find: Find): Promise<Hold> {
  await user.pointer({ keys: '[MouseLeft>]', target: find() })
  return {
    goOn: () => undefined,
    release: async () => {
      await user.pointer({ keys: '[/MouseLeft]', target: find() })
      await act(flush)
    }
  }
}

/** `e2e/unified-detail.spec.ts` checks the same with the clicks of a real window. */
export const HOLDS = [
  ['the mouse', holdMouse],
  ['the space bar', holdSpace]
] as const

/** One click of a double click; `detail` counts them. */
export async function clickNo(detail: number, button: HTMLElement): Promise<void> {
  fireEvent.click(button, { detail })
  await act(flush)
}

/** Enter clicks on every repeat, on the button that has the focus by then. */
export async function holdEnter(find: Find, repeats = 3): Promise<void> {
  act(() => find().focus())
  for (let count = 0; count <= repeats; count++) {
    const target = document.activeElement!
    const isTaken = fireEvent.keyDown(target, { key: 'Enter', repeat: count > 0 })
    if (isTaken && target instanceof HTMLButtonElement) fireEvent.click(target)
    await act(flush)
  }
}
