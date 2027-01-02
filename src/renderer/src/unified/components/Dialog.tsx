import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { componentCopy } from '../copy/common'
import { IconButton } from './controls'
import { isComposing } from './keyboard'

const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex="0"]'

const reachable = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.matches(':disabled') && !element.closest('[hidden], [inert]')
  )

/**
 * A modal surface. The page shows one at a time and makes everything behind it inert. While
 * `canClose` returns false, neither Escape nor the close button does anything.
 */
export function Dialog({
  label,
  canClose = () => true,
  onClose,
  children
}: {
  readonly label: string
  readonly canClose?: () => boolean
  readonly onClose: () => void
  readonly children: ReactNode
}) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), [])
  const close = () => {
    if (canClose()) onClose()
  }
  // Escape must close the dialog wherever the focus is.
  useEffect(() => {
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || isComposing(event) || event.defaultPrevented) return
      // Nothing behind the dialog may use the key, also when the dialog must stay open.
      event.preventDefault()
      close()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  })

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || isComposing(event) || event.defaultPrevented) return
    const items = reachable(event.currentTarget)
    const index = items.indexOf(document.activeElement as HTMLElement)
    if (event.shiftKey ? index > 0 : index !== -1 && index < items.length - 1) return
    if (!event.shiftKey && index === -1 && document.activeElement !== titleRef.current) return
    event.preventDefault()
    items.at(event.shiftKey ? -1 : 0)?.focus()
  }

  return (
    <div
      className="tr-dialog-area"
      // A press beside the dialog would take the focus off it.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault()
      }}
    >
      <div
        className="tr-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // A press on its text keeps the focus inside.
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="tr-dialog-title">
          <h2 id={titleId} ref={titleRef} tabIndex={-1}>
            {label}
          </h2>
          <IconButton icon="close" label={componentCopy.closeDialog} onClick={close} />
        </div>
        <div className="tr-dialog-content">{children}</div>
      </div>
    </div>
  )
}
