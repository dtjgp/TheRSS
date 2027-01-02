import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type FocusEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { LIBRARY_WORK_NOTES_MAX } from '../../../../../shared/library'
import { canTakeFocus } from '../../app/focus'
import type { WorkRef } from '../../app/library'
import { useIsPaused, useObservable, useServices } from '../../app/services'
import { useSurface } from '../../app/surface'
import { Button, IconButton, LinkButton, Notice } from '../../components/controls'
import { FormulaText } from '../../components/FormulaText'
import { isComposing } from '../../components/keyboard'
import { detailCopy } from '../../copy/detail'
import { textOf } from '../../copy/language'
import { itemCopy } from '../../copy/common'
import { isTicketVoid, subjectWork, type DetailSubject } from '../subject'
import { useWorkRecord } from '../useWorkRecord'
import { categoryName } from './noteCategories'
import { NoteEditor } from './NoteEditor'
import { useOnePress } from '../../components/onePress'
import {
  isEditChanged,
  isNoteBlank,
  noteContent,
  storedNotes,
  type LostNote,
  type NoteEdit
} from './notes'

const copy = detailCopy.notes

/** Each of these closes itself. The search also has buttons outside its list. */
const LAYER = '[role="menu"], [role="dialog"], .tr-search-area'
const FIELD = 'input, textarea, select'

/** Escape belongs to a running edit before it belongs to the reader around it. */
function useEditEscape(
  boxRef: RefObject<HTMLElement | null>,
  edit: NoteEdit | null,
  onEnd: () => void
): void {
  const { active } = useSurface()
  const { modal } = useServices()
  useEffect(() => {
    if (!edit || !active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isComposing(event) || modal.getSnapshot().open) return
      const target = event.target as Element
      const reader = boxRef.current?.closest('.tr-reader') ?? boxRef.current
      if (target.closest(LAYER) || (target.matches(FIELD) && !reader?.contains(target))) return
      event.preventDefault()
      // An unchanged lost note is still in its list, but one in conflict is nowhere else.
      if (!isEditChanged(edit) && (edit.lost || !edit.conflict)) onEnd()
    }
    // The reader listens on the document too; the capture phase comes before it.
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [active, boxRef, edit, modal, onEnd])
}

/**
 * The field of an edit is another element when the answer of a write moves it to another list. The
 * caret or the selection goes with it, and the focus only if the old field still had it.
 */
function useKeptSelection(editId: number | undefined, fieldRef: RefObject<unknown>) {
  const last = useRef<{
    readonly editId: number | undefined
    readonly range: Parameters<HTMLTextAreaElement['setSelectionRange']>
    readonly hadFocus: boolean
  } | null>(null)
  return useCallback(
    (field: HTMLTextAreaElement) => {
      fieldRef.current = field
      const kept = last.current
      if (kept && kept.editId === editId) {
        if (kept.hadFocus) field.focus()
        field.setSelectionRange(...kept.range)
      }
      return () => {
        // React calls this while the old field is still in the page.
        const { selectionStart, selectionEnd, selectionDirection } = field
        const range = [selectionStart, selectionEnd, selectionDirection] as const
        last.current = { editId, range: [...range], hadFocus: document.activeElement === field }
        fieldRef.current = null
      }
    },
    [editId, fieldRef]
  )
}

type FindFocus = () => HTMLElement | null | undefined

/**
 * Where the focus goes when the control that had it is gone or disabled: to `nextRef` if the action
 * set it, else to the first of `others` that can take it. No other control loses the focus.
 */
function useNextFocus(
  nextRef: RefObject<FindFocus | null>,
  isWaiting: boolean,
  others: (noteIndex: number | null) => FindFocus[]
) {
  /** The control with the focus. The browser sends no `blur` when it only goes away. */
  const last = useRef<{ readonly noteIndex: number | null } | null>(null)
  useEffect(() => {
    if (isWaiting) return
    const wanted = nextRef.current
    nextRef.current = null
    const used = document.activeElement
    if (used !== document.body && !used?.matches(':disabled')) return
    if (!wanted && !last.current) return
    const found = [wanted, ...others(last.current?.noteIndex ?? null)]
      .map((find) => find?.())
      .find((control) => control && !control.matches(':disabled'))
    found?.focus()
  })
  return useMemo(
    () => ({
      onFocusCapture: ({ target }: FocusEvent) => {
        const line = target.closest('[data-note]')?.getAttribute('data-note')
        last.current = { noteIndex: line ? Number(line) : null }
      },
      onBlurCapture: () => {
        last.current = null
      }
    }),
    []
  )
}

/** Removed notes that the undo could not bring back, and edits that wait for a free place. */
function LostNotes({
  lost,
  openId,
  editor,
  canRestore,
  isBusy,
  isPaused,
  onRetry,
  onRestore,
  onDiscard
}: {
  readonly lost: readonly LostNote[]
  /** The one that is open in `editor`, which takes the place of its text and buttons. */
  readonly openId: number | undefined
  readonly editor: ReactNode
  readonly canRestore: boolean
  readonly isBusy: boolean
  readonly isPaused: boolean
  /** Takes the removal back again; the only offer while that is still possible. */
  readonly onRetry: (id: number) => void
  readonly onRestore: (id: number) => void
  readonly onDiscard: (id: number) => void
}) {
  if (lost.length === 0) return null
  return (
    <ul className="tr-lines" aria-label={copy.lost}>
      {lost.map(({ id, reason, text, category, changeId }) => (
        <li key={id} data-lost={id}>
          {id === openId ? (
            editor
          ) : (
            <>
              <div>
                <small>
                  {[copy.lostReasons[reason], ...(category ? [categoryName(category)] : [])].join(
                    ' · '
                  )}
                </small>
                <FormulaText text={text} />
              </div>
              {changeId === null ? (
                <>
                  <Button disabled={!canRestore} onClick={() => onRestore(id)}>
                    {copy.restore}
                  </Button>
                  <Button onClick={() => onDiscard(id)}>{copy.discard}</Button>
                </>
              ) : (
                <Button disabled={isBusy} paused={isPaused} onClick={() => onRetry(id)}>
                  {copy.retry}
                </Button>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * Shows the note that a search found, once, after the title of its paper took the focus. Its text can
 * come late, and then the focus goes to it only from that title, or when nothing has the focus.
 */
function useShownNote(
  boxRef: RefObject<HTMLElement | null>,
  noteId: string | undefined,
  isReady: boolean
): void {
  const shown = useRef<string>(undefined)
  useEffect(() => {
    if (noteId === undefined || !isReady || shown.current === noteId) return
    shown.current = noteId
    queueMicrotask(() => {
      const line = boxRef.current?.querySelector<HTMLElement>('[data-shown-note]')
      if (!line) return
      line.scrollIntoView({ block: 'center' })
      const used = document.activeElement
      const isFree = !used || used === document.body
      const isTitle = used?.matches('h1') === true && used.closest('.tr-reader')?.contains(line)
      // On a hidden page and behind a dialog the line takes nothing.
      if ((isFree || isTitle) && canTakeFocus(line)) line.focus({ preventScroll: true })
    })
  }, [boxRef, noteId, isReady])
}

function WorkNotesTab({
  work,
  canAdd,
  noteId
}: {
  readonly work: WorkRef
  /** False while a new note would need a ticket that is void. */
  readonly canAdd: boolean
  readonly noteId: string | undefined
}) {
  const { notes, library, records } = useServices()
  const known = useObservable(library)
  const { phase } = useWorkRecord(work.key)
  useObservable(notes)
  const { draft, edit, lost, busy, saving, problem } = notes.of(work.key)
  const isPaused = useIsPaused()
  const resultOf = (at: 'draft' | 'edit') => (problem?.of === at ? textOf(problem.text) : null)
  const now = storedNotes(known, work.key)
  const isReady = now !== null
  const stored = now ?? []
  const isFull = stored.length >= LIBRARY_WORK_NOTES_MAX
  /** What is shown can be old, so nothing that depends on it can be done. */
  const isDoubtful = isReady && phase === 'failed' && known.unverified.has(work.key)
  const canAct = !busy && edit === null
  /** The place of the note that is edited. One that changed elsewhere has its new text there. */
  const editIndex =
    edit && !edit.lost && !edit.conflict ? stored.findIndex(({ id }) => id === edit.noteId) : -1
  const isInPlace = editIndex >= 0

  const onePress = useOnePress()
  const boxRef = useRef<HTMLDivElement>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const editRef = useRef<HTMLTextAreaElement>(null)
  /** The harmless one of its two buttons, so that the next key press removes nothing. */
  const editButton = (index: number) => () =>
    boxRef.current?.querySelector<HTMLElement>(`[data-note="${index}"] button`)
  const newest = stored.length - 1
  const nextFocus = useRef<FindFocus | null>(null)
  const focusHandlers = useNextFocus(nextFocus, busy, (index) => [
    () => editRef.current,
    ...(index === null ? [] : [editButton(Math.min(index, newest))]),
    () => draftRef.current,
    editButton(newest)
  ])
  const editFieldRef = useKeptSelection(edit?.id, editRef)
  useShownNote(boxRef, noteId, isReady)

  const endEdit = () => {
    const id = edit?.lost?.id
    nextFocus.current =
      id === undefined
        ? editButton(Math.max(editIndex, 0))
        : () => boxRef.current?.querySelector<HTMLElement>(`[data-lost="${id}"] button`)
    notes.cancelEdit(work)
  }
  useEditEscape(boxRef, edit, endEdit)
  const isNewer = known.status?.phase === 'failed' && known.status.problem === 'newer'
  const retry = () => {
    library.retry()
    records.read(work.key)
  }

  const editor = edit && (
    <NoteEditor
      key={edit.id}
      label={copy.editField}
      content={edit}
      canSave={isReady && !busy && !(edit.conflict ? isFull || !canAdd : isDoubtful)}
      isSaving={saving === 'edit'}
      isPaused={isPaused}
      kind={edit.conflict ? 'copy' : 'edit'}
      saveLabel={edit.conflict ? copy.saveAsNew : copy.saveEdit}
      result={resultOf('edit')}
      fieldRef={editFieldRef}
      onChange={(content) => notes.changeEdit(work, content)}
      onSave={(options) => {
        const index = edit.conflict ? stored.length : editIndex
        nextFocus.current = () => editRef.current ?? editButton(index)()
        void (edit.conflict ? notes.saveEditAsNew(work, options) : notes.saveEdit(work, options))
      }}
    >
      <Button disabled={busy} onClick={endEdit}>
        {copy.cancel}
      </Button>
      {edit.conflict && isFull && (
        <Button
          disabled={busy || isNoteBlank(edit)}
          onClick={() => {
            nextFocus.current = editButton(newest)
            notes.setAside(work)
          }}
        >
          {copy.setAside}
        </Button>
      )}
    </NoteEditor>
  )

  return (
    <div ref={boxRef} {...onePress} {...focusHandlers}>
      <NoteEditor
        label={copy.field}
        content={draft}
        disabled={edit !== null || isFull}
        canSave={isReady && !busy && canAdd}
        isSaving={saving === 'draft'}
        isPaused={isPaused}
        kind="draft"
        saveLabel={copy.save}
        result={resultOf('draft')}
        fieldRef={draftRef}
        onChange={(content) => notes.change(work, content)}
        onSave={(options) => {
          nextFocus.current = () => draftRef.current
          void notes.saveDraft(work, options)
        }}
      />
      {isFull && <p className="tr-secondary">{copy.full}</p>}
      {!isReady && phase === 'loading' && (
        <p className="tr-secondary" role="status">
          {copy.loading}
        </p>
      )}
      {!isReady && phase !== 'loading' && (
        <Notice>
          {copy.failed}
          {!isNewer && <LinkButton onClick={retry}>{copy.retry}</LinkButton>}
        </Notice>
      )}
      {isDoubtful && (
        <Notice>
          {itemCopy.mayHaveChanged}
          <LinkButton onClick={retry}>{copy.retry}</LinkButton>
        </Notice>
      )}
      <LostNotes
        lost={lost}
        openId={edit?.lost?.id}
        editor={
          <div>
            {isFull && <Notice>{copy.restoreFull}</Notice>}
            {editor}
          </div>
        }
        canRestore={isReady && canAct}
        isBusy={busy}
        isPaused={isPaused}
        onRetry={(id) => {
          const back = lost.find((entry) => entry.id === id)?.noteId
          // The note that comes back, wherever it stands then.
          nextFocus.current = () =>
            boxRef.current?.querySelector<HTMLElement>(`[data-note-id="${back}"] button`) ??
            draftRef.current
          void notes.retryUndo(work, id)
        }}
        onRestore={(id) => {
          nextFocus.current = () => editRef.current
          notes.restore(work, id)
        }}
        onDiscard={(id) => {
          nextFocus.current = () => draftRef.current
          notes.discard(work, id)
        }}
      />
      {edit?.conflict && !edit.lost && (
        <Notice>{isFull ? copy.conflictFull : copy.conflict}</Notice>
      )}
      {!isInPlace && !edit?.lost && editor}
      {stored.length > 0 && (
        <ul className="tr-lines" aria-label={copy.list}>
          {stored
            .map((note, index) => ({ note, index, ...noteContent(note.text) }))
            .reverse()
            .map(({ note, index, text, category }) => (
              <li
                key={note.id}
                data-note={index}
                data-note-id={note.id}
                {...(note.id === noteId ? { 'data-shown-note': '', tabIndex: -1 } : {})}
              >
                {index === editIndex ? (
                  editor
                ) : (
                  // New buttons for another note, so that a press on this line cannot remove it.
                  <Fragment key={`${canAct} ${note.text}`}>
                    <div>
                      {category && <small>{categoryName(category)}</small>}
                      <FormulaText text={text} />
                    </div>
                    <IconButton
                      icon="edit"
                      label={copy.edit}
                      disabled={!canAct || isDoubtful}
                      onClick={() => {
                        nextFocus.current = () => editRef.current
                        notes.beginEdit(work, note.id)
                      }}
                    />
                    <IconButton
                      icon="delete"
                      label={copy.remove}
                      disabled={!canAct || isDoubtful}
                      paused={isPaused}
                      onClick={() => {
                        nextFocus.current = editButton(Math.max(index - 1, 0))
                        void notes.remove(work, note)
                      }}
                    />
                  </Fragment>
                )}
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}

/** The own notes of a work, the same on every page. */
export function NotesTab({
  subject,
  noteId
}: {
  readonly subject: DetailSubject
  /** The note to show first. */
  readonly noteId?: string
}) {
  const work = useMemo(() => subjectWork(subject), [subject])
  return work ? (
    <WorkNotesTab key={work.key} work={work} canAdd={!isTicketVoid(subject)} noteId={noteId} />
  ) : (
    <p>{copy.noWork}</p>
  )
}
