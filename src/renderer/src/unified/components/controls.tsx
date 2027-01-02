import type { MouseEvent, ReactNode, Ref } from 'react'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/paths'

/** For a control that is off for a short time: it does not lose the focus, as a disabled one does. */
const pausable = <E,>(paused: boolean, onClick: (event: E) => void) => ({
  'aria-disabled': paused || undefined,
  onClick: (event: E) => {
    if (!paused) onClick(event)
  }
})

/** An icon button: the label is its accessible name and its tooltip. */
export function IconButton({
  icon,
  label,
  pressed,
  expanded,
  opensMenu = false,
  disabled = false,
  paused = false,
  isUnknown = false,
  hint,
  tone,
  buttonRef,
  onClick
}: {
  readonly icon: IconName
  readonly label: string
  readonly pressed?: boolean
  /** Set for a button that shows and hides something. */
  readonly expanded?: boolean
  readonly opensMenu?: boolean
  readonly disabled?: boolean
  /** Off for a short time. It keeps the focus and its place, and a press does nothing. */
  readonly paused?: boolean
  /** The button switches something, and nobody knows whether it is on. Leave out `pressed` then. */
  readonly isUnknown?: boolean
  /** Why the button cannot be used now. */
  readonly hint?: string
  readonly tone?: 'star'
  readonly buttonRef?: Ref<HTMLButtonElement>
  readonly onClick: () => void
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={tone ? `tr-icon-button tr-icon-button--${tone}` : 'tr-icon-button'}
      // The name is the label, so another title is read as the description.
      title={hint ?? label}
      data-hint={hint === undefined ? undefined : ''}
      data-unknown={isUnknown ? '' : undefined}
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={opensMenu ? 'menu' : undefined}
      aria-expanded={expanded}
      disabled={disabled}
      {...pausable(paused, onClick)}
    >
      <Icon name={icon} />
    </button>
  )
}

export function Button({
  children,
  primary = false,
  disabled = false,
  paused = false,
  buttonRef,
  onClick
}: {
  readonly children: ReactNode
  readonly primary?: boolean
  readonly disabled?: boolean
  /** Off for a short time. It keeps the focus and its place, and a press does nothing. */
  readonly paused?: boolean
  readonly buttonRef?: Ref<HTMLButtonElement>
  readonly onClick: () => void
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={primary ? 'tr-button tr-button--primary' : 'tr-button'}
      disabled={disabled}
      {...pausable(paused, onClick)}
    >
      {children}
    </button>
  )
}

/** Text that acts, inside a summary line or a notice. */
export function LinkButton({
  children,
  disabled = false,
  paused = false,
  buttonRef,
  onClick
}: {
  readonly children: ReactNode
  readonly disabled?: boolean
  /** Off for a short time. It keeps the focus and its place, and a press does nothing. */
  readonly paused?: boolean
  readonly buttonRef?: Ref<HTMLButtonElement>
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="tr-link"
      disabled={disabled}
      {...pausable(paused, onClick)}
    >
      {children}
    </button>
  )
}

/** A filter: the check icon and the pressed state repeat what the color says. */
export function FilterChip({
  children,
  pressed,
  disabled = false,
  buttonRef,
  onClick
}: {
  readonly children: ReactNode
  readonly pressed: boolean
  readonly disabled?: boolean
  readonly buttonRef?: Ref<HTMLButtonElement>
  readonly onClick: () => void
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="tr-chip"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {pressed && <Icon name="check" />}
      {children}
    </button>
  )
}

/** A short message next to the content it describes. */
export function Notice({ children }: { readonly children: ReactNode }) {
  return (
    <div className="tr-notice" role="status">
      <Icon name="info" />
      <span>{children}</span>
    </div>
  )
}

/** An empty, failed or unfinished state: one heading, one explanation, one action. */
export function StateBlock({
  heading,
  text,
  headingRef,
  children
}: {
  readonly heading: string
  readonly text?: string | undefined
  readonly headingRef?: Ref<HTMLHeadingElement>
  readonly children?: ReactNode
}) {
  return (
    <div className="tr-state">
      <h2 ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      {text && <p>{text}</p>}
      {children}
    </div>
  )
}

/** A running read. The text states what happens; there is no invented progress. */
export function LoadingLine({ children }: { readonly children: ReactNode }) {
  return (
    <div className="tr-loading" role="status">
      <div className="tr-progress" />
      <p>{children}</p>
    </div>
  )
}
