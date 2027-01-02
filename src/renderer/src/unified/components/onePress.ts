import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type MouseEvent
} from 'react'

const isPressKey = ({ key }: KeyboardEvent): boolean => key === 'Enter' || key === ' '
const buttonOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest('button') : null

/**
 * The present series of clicks: whether it began on a button, and the button that got all of them,
 * else null. A series can begin in a menu, a message or a reader that is gone by the next click, so
 * all clicks of the window count.
 */
let series: { readonly beganOnButton: boolean; readonly button: Element | null } = {
  beganOnButton: false,
  button: null
}
function watchClick({ target, detail }: globalThis.MouseEvent): void {
  const button = buttonOf(target)
  if (detail <= 1) series = { beganOnButton: button !== null, button }
  else if (series.button !== button) series = { ...series, button: null }
}

/**
 * One press is one action for all buttons in an element with these handlers. The page can move
 * another button under the pointer or give it the focus before a press is over. So a key that
 * stays down does nothing more, and neither does the rest of a double click: it does not even take
 * the focus from where the first click has put it. A button that only switches something
 * (`aria-pressed`, `aria-checked`) takes every click of a series that began on it, as long as it
 * stands for the same `subject`; leave that out when the button never changes its subject.
 */
export function useOnePress(subject?: string) {
  const beganOnButton = useRef(false)
  const beganWith = useRef(subject)
  // The same listener is added only once, and it stays: the next series can begin anywhere.
  useLayoutEffect(() => window.addEventListener('click', watchClick, true), [])
  return useMemo(() => {
    /** The rest of a series that did something already. Its button goes down before it clicks. */
    const isRest = ({ detail, target }: MouseEvent): boolean => {
      if (detail <= 1) return false
      const button = buttonOf(target)
      // Two clicks on a text select a word.
      if (!button) return series.beganOnButton
      const isSwitch = button.matches('[aria-pressed], [aria-checked]')
      const isSwitched = isSwitch && series.button === button
      return !(isSwitched && beganWith.current === subject)
    }
    return {
      onKeyDownCapture: (event: KeyboardEvent) => {
        const isButton = buttonOf(event.target) !== null
        if (!event.repeat) beganOnButton.current = isButton
        else if (isPressKey(event) && (isButton || beganOnButton.current)) event.preventDefault()
      },
      onMouseDownCapture: (event: MouseEvent) => {
        // The browser would now move the focus. Only the first mouse button makes clicks.
        if (event.button === 0 && isRest(event)) event.preventDefault()
      },
      onClickCapture: (event: MouseEvent) => {
        if (event.detail <= 1) beganWith.current = subject
        else if (isRest(event)) event.stopPropagation()
      }
    }
  }, [subject])
}

/**
 * For a button that becomes another element (by its `key`) when its action changes: the browser
 * makes no click of a press that began before. The new element takes over the focus.
 */
export function useKeptFocus() {
  const hadFocus = useRef(false)
  return useCallback((button: HTMLButtonElement) => {
    if (hadFocus.current) button.focus({ preventScroll: true })
    return () => {
      // React calls this while the old element is still in the page.
      hadFocus.current = document.activeElement === button
    }
  }, [])
}
