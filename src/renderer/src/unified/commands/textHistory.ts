const NOT_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
])

export function isTextField(element: Element | null): element is HTMLElement {
  if (element instanceof HTMLInputElement) return !NOT_TEXT.has(element.type)
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

const isHistory = (event: Event): event is InputEvent =>
  event instanceof InputEvent && event.inputType.startsWith('history')

/**
 * The browser keeps one history for all text fields of the page. Undo and redo of the menu say
 * before a change which field it changes, so they are stopped unless that field has the focus.
 */
export function guardTextHistory(): () => void {
  const onBeforeInput = (event: Event) => {
    if (!isHistory(event)) return
    const focused = document.activeElement
    if (!isTextField(focused) || focused !== event.target) event.preventDefault()
  }
  window.addEventListener('beforeinput', onBeforeInput, true)
  return () => window.removeEventListener('beforeinput', onBeforeInput, true)
}
