import { useId, type ReactNode, type Ref } from 'react'
import { providerCopy as copy } from '../../copy/analysisSettings'

/** One line of the form: its name, its control, and below it what it needs. */
export function FormField({
  name,
  state,
  children,
  texts
}: {
  readonly name: ReactNode
  /** What is stored, beside the name. */
  readonly state?: ReactNode
  readonly children: ReactNode
  readonly texts?: ReactNode
}) {
  return (
    <div className="tr-model-field">
      <div className="tr-model-name">
        {name}
        {state}
      </div>
      {children}
      {texts}
    </div>
  )
}

/**
 * The only place with a typed key. The box is not controlled, so React has no copy of the key, and
 * the form reads it once, at the press or when it is left. Contract: M4_CONTRACT.md, section 9.
 */
export function KeyField({
  boxRef,
  hasKey,
  readOnly,
  isInvalid,
  onTyped,
  children
}: {
  readonly boxRef: Ref<HTMLInputElement>
  readonly hasKey: boolean
  readonly readOnly: boolean
  readonly isInvalid: boolean
  /** Whether there is something in the box. */
  readonly onTyped: (isTyped: boolean) => void
  /** What is wrong with the key, or what it is needed for. */
  readonly children: ReactNode
}) {
  const id = useId()
  return (
    <FormField
      name={<label htmlFor={id}>{copy.fields.apiKey}</label>}
      state={
        <span id={`${id}-state`} role="status">
          {hasKey ? copy.hasKey : copy.noKey}
        </span>
      }
      texts={
        <div id={`${id}-text`}>
          {hasKey && <p>{copy.keyText}</p>}
          {children}
        </div>
      }
    >
      <input
        ref={boxRef}
        id={id}
        type="password"
        className="tr-model-input"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`${id}-state ${id}-text`}
        aria-invalid={isInvalid || undefined}
        readOnly={readOnly}
        onChange={({ target }) => onTyped(target.value.trim() !== '')}
      />
    </FormField>
  )
}
