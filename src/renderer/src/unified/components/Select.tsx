import { Icon } from '../icons/Icon'

/** A choice from a short list. The system draws the open list, so it also works at every zoom. */
export function Select<Value extends string>({
  label,
  value,
  options,
  disabled = false,
  paused = false,
  onChange
}: {
  readonly label: string
  readonly value: Value
  readonly options: readonly {
    readonly value: Value
    readonly label: string
    /** Of a label that is always in the same language. */
    readonly lang?: string
    readonly disabled?: boolean
  }[]
  readonly disabled?: boolean
  /** Off for a short time. It keeps the focus and its value. */
  readonly paused?: boolean
  readonly onChange: (value: Value) => void
}) {
  return (
    <span className="tr-select-box">
      <select
        className="tr-select"
        aria-label={label}
        value={value}
        disabled={disabled}
        aria-disabled={paused || undefined}
        onChange={(event) => {
          if (!paused) onChange(event.target.value as Value)
        }}
      >
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
            lang={option.lang}
            disabled={option.disabled}
          >
            {option.label}
          </option>
        ))}
      </select>
      <Icon name="keyboard_arrow_down" />
    </span>
  )
}
