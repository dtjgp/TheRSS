import {
  useEffect,
  useId,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent
} from 'react'
import { useIsPaused } from '../app/services'
import { IconButton } from '../components/controls'
import { isComposing } from '../components/keyboard'
import { projectCopy } from '../copy/projects'
import { nameProblem, type FormPlace, type ProjectForm, type ProjectForms } from './projectForms'
import { useAfterPress, useShownForm } from './useProjectForm'

/**
 * The name of a new project, or another one for a project. Enter saves it. Escape ends it, and so
 * does leaving it before anything was typed.
 */
export function ProjectNameField({
  forms,
  place,
  form,
  canSave,
  paused = false,
  onSave
}: {
  readonly forms: ProjectForms
  readonly place: FormPlace
  readonly form: ProjectForm
  /** False while the library cannot be written. The name can still be typed. */
  readonly canSave: boolean
  /** The same for a moment, beside the pause of all writes. */
  readonly paused?: boolean
  readonly onSave: () => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const problemId = useId()
  const afterPress = useAfterPress()
  useShownForm(forms, place, boxRef)
  // A name that waited for its menu to open again does not take the focus.
  const isNew = useRef(!form.typed)
  useEffect(() => {
    if (!isNew.current) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const isPaused = useIsPaused() || paused
  const { name, busy } = form
  const isBlank = name.trim() === ''
  const problem = form.problem ?? (isBlank ? null : nameProblem(name))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isComposing(event)) return
    if (event.key === 'Escape') {
      // The menu or the reader around the field does not close with it.
      event.preventDefault()
      forms.close(place)
      return
    }
    if (event.key === 'Tab') {
      const parts = event.currentTarget.querySelectorAll(':is(input, button):not(:disabled)')
      // A menu closes when the focus leaves it, but not between the parts of the field.
      if (event.target !== parts[event.shiftKey ? 0 : parts.length - 1]) event.stopPropagation()
      return
    }
    if (event.key !== 'Enter' || event.target !== inputRef.current) return
    event.preventDefault()
    // The key can still be down from the button that opened the field.
    if (!event.repeat && canSave && !isPaused) onSave()
  }
  /** A press on “save” does nothing during a pause, so the user can go on typing the name. */
  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const { target } = event
    if (target instanceof Element && target.closest('[aria-disabled="true"]'))
      event.preventDefault()
  }
  const onBlur = ({ target, currentTarget, relatedTarget }: FocusEvent<HTMLDivElement>) => {
    // Another window has the focus now, for example to copy the name from there.
    if (target === document.activeElement || currentTarget.contains(relatedTarget)) return
    const box = currentTarget
    afterPress(() => {
      if (!box.contains(document.activeElement)) forms.leave(place)
    })
  }

  return (
    <div className="tr-project-field" ref={boxRef} onKeyDown={onKeyDown} onBlur={onBlur}>
      <div className="tr-project-input" onMouseDown={onMouseDown}>
        <input
          ref={inputRef}
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-label={projectCopy.name}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem === null ? undefined : problemId}
          placeholder={projectCopy.name}
          value={name}
          // It keeps the focus while the name is saved.
          readOnly={busy}
          onChange={(event) => forms.change(place, event.target.value)}
        />
        <IconButton
          icon="check"
          label={projectCopy.save}
          disabled={!canSave || busy || nameProblem(name) !== null}
          paused={isPaused}
          onClick={onSave}
        />
        <IconButton
          icon="close"
          label={projectCopy.cancel}
          disabled={busy}
          onClick={() => forms.close(place)}
        />
      </div>
      {problem !== null && (
        <p id={problemId} className="tr-field-error" role="alert">
          {problem()}
        </p>
      )}
    </div>
  )
}
