import type { ReactNode } from 'react'

/** Content that is closed at first, such as provenance or technical details. */
export function Disclosure({
  label,
  onToggle,
  children
}: {
  readonly label: string
  readonly onToggle?: (open: boolean) => void
  readonly children: ReactNode
}) {
  return (
    <details className="tr-disclosure" onToggle={(event) => onToggle?.(event.currentTarget.open)}>
      <summary>{label}</summary>
      {children}
    </details>
  )
}
