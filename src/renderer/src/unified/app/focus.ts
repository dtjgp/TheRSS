/** False for an element that has gone, or that is on a hidden page or behind a dialog. */
export function canTakeFocus(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    element.isConnected &&
    element !== document.body &&
    !element.closest('[hidden], [inert]') &&
    !element.matches(':disabled')
  )
}

/** The place for the focus when the control that had it does not exist any more. */
export function focusPageTitle(): void {
  const page = document.querySelector('.tr-surface:not([hidden])')
  const titles = [
    ...(page?.querySelectorAll<HTMLElement>('h1') ?? []),
    ...(page?.querySelectorAll<HTMLElement>('h2') ?? [])
  ]
  for (const title of titles) {
    title.tabIndex = -1
    title.focus({ preventScroll: true })
    // During focus reading the list is hidden, and its title cannot take the focus.
    if (document.activeElement === title) return
  }
}
