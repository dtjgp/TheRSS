/** Shows what is stored, so it moves only when a change was saved. */
export function Switch({
  label,
  checked,
  disabled = false,
  paused = false,
  describedBy,
  onChange
}: {
  readonly label: string
  readonly checked: boolean
  readonly disabled?: boolean
  /** Off for a short time. It keeps the focus and its value. */
  readonly paused?: boolean
  readonly describedBy?: string
  readonly onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      className="tr-switch"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      aria-describedby={describedBy}
      aria-disabled={paused || undefined}
      disabled={disabled}
      onClick={() => {
        if (!paused) onChange(!checked)
      }}
    />
  )
}
