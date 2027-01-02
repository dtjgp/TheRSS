import { useEffect, useId, useState, type ReactNode, type Ref } from 'react'
import { READER_NOTE_CATEGORIES } from '../../../../../shared/readerDisplay'
import { Button, FilterChip, LinkButton, Notice } from '../../components/controls'
import { detailCopy } from '../../copy/detail'
import { categoryName } from './noteCategories'
import {
  canSaveNote,
  isNoteTooLong,
  misreadCategory,
  noteText,
  refusedLine,
  type NoteContent,
  type SaveOptions,
  type UnsavedNote
} from './notes'

const copy = detailCopy.notes

/** After this time a save is no longer something that has ended before the user can do anything. */
export const LONG_SAVE_MS = 1000

/**
 * Nothing asks when the window is closed, and the text of an unfinished save is only in the window.
 * The place for the words is always there, so that they are read aloud when they come. They have
 * their own line, so that no button moves.
 */
function LongSave({ isSaving }: { readonly isSaving: boolean }) {
  return (
    <p className="tr-note-saving" role="status">
      {isSaving && <LongSaveText />}
    </p>
  )
}
function LongSaveText() {
  const [isLong, setIsLong] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setIsLong(true), LONG_SAVE_MS)
    return () => window.clearTimeout(timer)
  }, [])
  return isLong && copy.saving
}

/** The field for a new note or an edit. The text is always the one that is stored. */
export function NoteEditor({
  label,
  content,
  disabled = false,
  canSave,
  isSaving,
  isPaused,
  kind,
  saveLabel,
  result = null,
  fieldRef,
  onChange,
  onSave,
  children
}: {
  readonly label: string
  readonly content: UnsavedNote
  readonly disabled?: boolean
  /** False while the reading state is unknown or a write runs; typing stays possible. */
  readonly canSave: boolean
  /** The save of this text has no answer yet. */
  readonly isSaving: boolean
  /** Nothing can be saved for a short time, so the button keeps the focus. */
  readonly isPaused: boolean
  /** What `onSave` does. Another kind gets another button, but another language does not. */
  readonly kind: 'draft' | 'edit' | 'copy'
  readonly saveLabel: string
  /** What the last save came to, when the message bar could not say it. */
  readonly result?: string | null
  readonly fieldRef?: Ref<HTMLTextAreaElement>
  readonly onChange: (content: Partial<NoteContent>) => void
  readonly onSave: (options?: SaveOptions) => void
  /** More buttons, before the one that saves. */
  readonly children?: ReactNode
}) {
  const problemId = useId()
  const line = refusedLine(content)
  const problem = isNoteTooLong(content)
    ? copy.tooLong(noteText(content).length)
    : line
      ? copy.refused(line)
      : result
  const misread = misreadCategory(content)
  const isReady = !disabled && canSave && canSaveNote(content)
  return (
    <div className="tr-note-editor">
      <textarea
        ref={fieldRef}
        className="tr-text-area"
        aria-label={label}
        aria-describedby={problem || misread ? problemId : undefined}
        aria-invalid={problem && problem !== result ? true : undefined}
        placeholder={copy.placeholder}
        value={content.text}
        disabled={disabled}
        onChange={(event) => onChange({ text: event.target.value })}
      />
      <div className="tr-note-controls">
        <div className="tr-note-categories" role="group" aria-label={copy.categories}>
          {READER_NOTE_CATEGORIES.map((name) => (
            <FilterChip
              key={name}
              pressed={content.category === name}
              disabled={disabled}
              onClick={() => onChange({ category: content.category === name ? null : name })}
            >
              {categoryName(name)}
            </FilterChip>
          ))}
        </div>
        <span className="tr-secondary">{copy.localOnly}</span>
        <span className="tr-spacer" />
        {children}
        {/* Another element for every other action, so that a press from before does not save. */}
        <Button
          key={kind}
          primary
          disabled={!isReady || misread !== null}
          paused={isPaused}
          onClick={() => onSave()}
        >
          {saveLabel}
        </Button>
      </div>
      <LongSave isSaving={isSaving} />
      {problem && (
        <p id={problemId} className="tr-field-error">
          {problem}
        </p>
      )}
      {misread && !problem && (
        <Notice>
          <span id={problemId}>{copy.misread(misread, categoryName(misread))}</span>
          <LinkButton
            key={kind}
            disabled={!isReady}
            paused={isPaused}
            onClick={() => onSave({ asCategory: true })}
          >
            {copy.saveAsCategory(categoryName(misread))}
          </LinkButton>
        </Notice>
      )}
    </div>
  )
}
