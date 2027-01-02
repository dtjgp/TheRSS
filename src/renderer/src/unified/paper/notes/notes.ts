import { parseReaderNote, READER_NOTE_CATEGORIES } from '../../../../../shared/readerDisplay'
import {
  LIBRARY_WORK_NOTES_MAX,
  libraryChangeSchema,
  type ChangeResult,
  type WorkKey,
  type WorkNote
} from '../../../../../shared/library'
import { READER_NOTE_MAX_LENGTH } from '../../../../../shared/readerState'
import type { LibrarySnapshot, NoteChange, WorkRef } from '../../app/library'
import { liveText, noteSavedText, refusalText } from '../../app/libraryResults'
import { Published, type Observable } from '../../app/observable'
import type { BaseServices } from '../../app/services'
import type { UndoOutcome } from '../../app/undo'
import { libraryCopy, messageCopy } from '../../copy/common'
import type { LiveText } from '../../copy/language'

export type NoteCategory = (typeof READER_NOTE_CATEGORIES)[number]

export interface NoteContent {
  readonly text: string
  readonly category: NoteCategory | null
}

/**
 * A removed note that did not come back, or an edit that waits for a free place. The text is kept
 * as it was typed: not trimmed, not checked, and no category is read from it.
 */
export interface LostNote extends NoteContent {
  readonly id: number
  readonly reason: 'undo' | 'edit'
  /**
   * The removal that may still be taken back, so nothing else is offered: a new note could then
   * exist beside the old one. Null when only a new note can keep the text.
   */
  readonly changeId: string | null
  /** The removed note, only as long as it can still come back. */
  readonly noteId?: string | undefined
}

/** Text in a field, with the stored note or the lost one that it began with. */
export interface UnsavedNote extends NoteContent {
  readonly original?: string
  readonly lost?: LostNote | null
}

export interface SaveOptions {
  /** The user accepts that the start of the text will be read as a category. */
  readonly asCategory?: boolean
}

export interface NoteDraft extends NoteContent {
  /** Grows with every change; a receipt only clears the revision that was sent. */
  readonly revision: number
}

/** A changed note that is not saved yet. Other notes of the work do not matter to it. */
export interface NoteEdit extends NoteDraft {
  readonly id: number
  /** The stored note and its text when the edit began; empty for a lost note. */
  readonly noteId: string
  readonly original: string
  readonly lost: LostNote | null
  /** The stored note is another one now or gone, so the text can only become a new note. */
  readonly conflict: boolean
}

export interface PaperNotes {
  readonly draft: NoteDraft
  readonly edit: NoteEdit | null
  readonly lost: readonly LostNote[]
  /** One write at a time for each work. */
  readonly busy: boolean
  /** What is being saved: its text is only in this window until then. */
  readonly saving: 'draft' | 'edit' | null
  /**
   * What the last save of this draft or edit came to, when the message bar already belonged to
   * something newer. It goes away with the next change of the text or the next save.
   */
  readonly problem: { readonly of: 'draft' | 'edit'; readonly text: LiveText } | null
}

/** The unsaved text of all works. It outlives the reader, its tabs, the pages and the source. */
export interface Notes extends Observable<ReadonlyMap<WorkKey, PaperNotes>> {
  readonly of: (key: WorkKey) => PaperNotes
  readonly change: (work: WorkRef, content: Partial<NoteContent>) => void
  readonly saveDraft: (work: WorkRef, options?: SaveOptions) => Promise<void>
  readonly beginEdit: (work: WorkRef, noteId: string) => void
  readonly changeEdit: (work: WorkRef, content: Partial<NoteContent>) => void
  readonly cancelEdit: (work: WorkRef) => void
  readonly saveEdit: (work: WorkRef, options?: SaveOptions) => Promise<void>
  /** Only after a conflict or for a lost note: adds the text as another note. */
  readonly saveEditAsNew: (work: WorkRef, options?: SaveOptions) => Promise<void>
  /** In the same cases: moves the text to `lost` as it is, so that other notes can be removed. */
  readonly setAside: (work: WorkRef) => void
  readonly remove: (work: WorkRef, note: WorkNote) => Promise<void>
  /** Takes the removal of a lost note back once more, with its own number. */
  readonly retryUndo: (work: WorkRef, id: number) => Promise<void>
  /** Opens a lost note as an edit; only `saveEditAsNew` stores it. */
  readonly restore: (work: WorkRef, id: number) => void
  readonly discard: (work: WorkRef, id: number) => void
}

const EMPTY: PaperNotes = {
  draft: { text: '', category: null, revision: 0 },
  edit: null,
  lost: [],
  busy: false,
  saving: null,
  problem: null
}
const ANY_ID = '00000000-0000-4000-8000-000000000000'

export function noteContent(note: string): NoteContent {
  const { category, text } = parseReaderNote(note)
  return { text, category: category as NoteCategory | null }
}

/**
 * Old notes may start or end with blank characters, so a text that was not edited stays as it is.
 * The same is true for a lost note, also when it is corrected.
 */
function bodyOf({ text, original, lost }: UnsavedNote): string {
  const isKept = original !== undefined && noteContent(original).text === text
  return lost || isKept ? text : text.trim()
}

/** What is stored: the category is a mark in front of the text, as in the old interfaces. */
export function noteText(content: UnsavedNote): string {
  const body = bodyOf(content)
  return content.category ? `[${content.category}] ${body}` : body
}

/** The category that every interface will read from the start of a text without one. */
export function misreadCategory(content: UnsavedNote): NoteCategory | null {
  return content.category ? null : noteContent(noteText(content)).category
}

export const isNoteTooLong = (content: UnsavedNote): boolean =>
  noteText(content).length > READER_NOTE_MAX_LENGTH

const isAccepted = (content: UnsavedNote, { asCategory = false }: SaveOptions): boolean =>
  asCategory || misreadCategory(content) === null

export const isNoteBlank = ({ text }: NoteContent): boolean => text.trim() === ''

/** The rule of the storage itself, so that a text is never sent that it refuses. */
const isStorable = (note: string): boolean =>
  libraryChangeSchema.safeParse({
    ...{ kind: 'add-note', key: `item:${ANY_ID}`, origin: { kind: 'work' }, noteId: ANY_ID },
    text: note
  }).success

/** The first line, from 1, with a character that cannot be stored; null for every other text. */
export function refusedLine(content: UnsavedNote): number | null {
  if (isNoteBlank(content) || isNoteTooLong(content) || isStorable(noteText(content))) return null
  const body = bodyOf(content)
  const before = content.text.slice(0, content.text.indexOf(body)).split('\n').length
  // A blank line would be refused too, so every line gets a letter.
  return before + body.split('\n').findIndex((line) => !isStorable(`x${line}`))
}

export const canSaveNote = (content: UnsavedNote): boolean =>
  !isNoteBlank(content) && !isNoteTooLong(content) && refusedLine(content) === null

export const isEditChanged = (edit: NoteEdit): boolean => {
  const { text, category } = edit.lost ?? noteContent(edit.original)
  return edit.text !== text || edit.category !== category
}

/** Text of a note that only this window has: a draft, a changed edit or a lost note. */
export const hasUnsavedNote = (notes: Pick<Notes, 'getSnapshot'>): boolean =>
  [...notes.getSnapshot().values()].some(
    ({ draft, edit, lost }) =>
      !isNoteBlank(draft) || (edit !== null && isEditChanged(edit)) || lost.length > 0
  )

/**
 * The stored notes of a work to show, the oldest first; null while they are unknown. Something newer
 * can exist, so whoever concludes something from them asks `certainNotes`.
 */
export const storedNotes = (
  { status, notes }: LibrarySnapshot,
  key: WorkKey
): readonly WorkNote[] | null => (status?.phase === 'ready' ? (notes.get(key) ?? null) : null)

/** The stored notes of a work, null also when something newer can exist. */
export const certainNotes = (library: LibrarySnapshot, key: WorkKey): readonly WorkNote[] | null =>
  library.unverified.has(key) ? null : storedNotes(library, key)

/**
 * A sent addition of which nobody knows whether it is stored. It belongs to one draft, one open edit
 * or one lost note, and to one text, so an equal text somewhere else is another request.
 */
interface Unconfirmed {
  readonly key: WorkKey
  readonly owner: string
  readonly text: string
  readonly noteId: string
  /** The action of the user that sent it, for the message. */
  readonly action: number
  /** What the unsaved text becomes when the note is there; null when another one was typed since. */
  readonly settle: () => Partial<PaperNotes> | null
}
const ownerOf = ({ id, lost }: NoteEdit): string => (lost ? `lost ${lost.id}` : `edit ${id}`)

const isSameContent = (one: NoteContent, other: NoteContent): boolean =>
  one.text === other.text && one.category === other.category

class DefaultNotes implements Notes {
  private readonly published = new Published<ReadonlyMap<WorkKey, PaperNotes>>(new Map())
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot
  private lastId = 0
  private unconfirmed: readonly Unconfirmed[] = []

  constructor(private readonly base: BaseServices) {
    base.library.subscribe(this.settleFound)
  }

  /** The library takes no writes now. A press is not kept for later, and the text stays. */
  private get isPaused(): boolean {
    return this.base.failedReadings.pause.getSnapshot().isOn
  }

  readonly of = (key: WorkKey): PaperNotes => this.getSnapshot().get(key) ?? EMPTY

  readonly change = ({ key }: WorkRef, content: Partial<NoteContent>): void => {
    const { draft } = this.of(key)
    this.put(key, {
      draft: { ...draft, ...content, revision: draft.revision + 1 },
      ...this.withoutProblem(key, 'draft')
    })
  }

  readonly saveDraft = async (work: WorkRef, options: SaveOptions = {}): Promise<void> => {
    const { key } = work
    const { draft, edit, busy } = this.of(key)
    if (busy || this.isPaused || edit) return
    if (!canSaveNote(draft) || !isAccepted(draft, options)) return
    await this.add(work, `draft ${key}`, noteText(draft), () => {
      const { revision } = this.of(key).draft
      return revision === draft.revision ? { draft: { ...EMPTY.draft, revision } } : null
    })
  }

  readonly beginEdit = ({ key }: WorkRef, noteId: string): void => {
    const { edit, busy } = this.of(key)
    const original = this.stored(key)?.find(({ id }) => id === noteId)?.text
    if (edit || busy || original === undefined) return
    this.put(key, {
      edit: {
        ...noteContent(original),
        ...{ id: ++this.lastId, revision: 0, noteId, original, lost: null, conflict: false }
      }
    })
  }

  readonly changeEdit = ({ key }: WorkRef, content: Partial<NoteContent>): void => {
    const { edit } = this.of(key)
    if (!edit) return
    this.put(key, {
      edit: { ...edit, ...content, revision: edit.revision + 1 },
      ...this.withoutProblem(key, 'edit')
    })
  }

  readonly cancelEdit = ({ key }: WorkRef): void => {
    const { edit, busy } = this.of(key)
    if (edit && !busy) this.put(key, { edit: null, ...this.withoutProblem(key, 'edit') })
  }

  readonly saveEdit = async (work: WorkRef, options: SaveOptions = {}): Promise<void> => {
    const { key } = work
    const { edit, busy } = this.of(key)
    if (!edit || busy || edit.conflict || !canSaveNote(edit) || !isAccepted(edit, options)) return
    if (!isEditChanged(edit)) {
      this.cancelEdit(work)
      return
    }
    if (this.isPaused) return
    const { noteId, original: expected } = edit
    const text = noteText(edit)
    const change = { kind: 'edit-note', key, noteId, expected, text } as const
    await this.write(change, this.base.beginAction(), (result) => {
      const isRefused = result !== 'unknown' && result.result === 'refused'
      if (isRefused && (result.reason === 'conflict' || result.reason === 'missing')) {
        const now = this.of(key).edit
        return now?.id === edit.id ? { edit: { ...now, conflict: true } } : {}
      }
      // Somebody else wrote the same text, so the note already is what the user wants.
      return isDone(result) || (isRefused && result.reason === 'unchanged')
        ? this.settledEdit(key, edit, { noteId, original: text })
        : {}
    })
  }

  readonly saveEditAsNew = async (work: WorkRef, options: SaveOptions = {}): Promise<void> => {
    const { key } = work
    const { edit, busy } = this.of(key)
    if (!edit?.conflict || busy || this.isPaused) return
    if (!canSaveNote(edit) || !isAccepted(edit, options)) return
    const original = noteText(edit)
    await this.add(work, ownerOf(edit), original, (noteId) =>
      this.settledAsNew(key, edit, { noteId, original }, edit.lost?.id)
    )
  }

  readonly setAside = ({ key }: WorkRef): void => {
    const { edit, lost, busy } = this.of(key)
    if (!edit?.conflict || busy || isNoteBlank(edit)) return
    const { text, category, lost: opened } = edit
    if (!opened) {
      this.put(key, { edit: null, ...this.withLost(key, { text, category }, 'edit') })
      this.moveRequests(edit, this.lastId)
      return
    }
    const reason = isEditChanged(edit) ? 'edit' : opened.reason
    const changed = { ...opened, text, category, reason }
    this.put(key, {
      edit: null,
      lost: lost.map((entry) => (entry.id === opened.id ? changed : entry))
    })
  }

  readonly remove = async ({ key }: WorkRef, { id, text }: WorkNote): Promise<void> => {
    const { edit, busy } = this.of(key)
    if (edit || busy || this.isPaused) return
    let changeId: string | null = null
    await this.write(
      { kind: 'delete-note', key, noteId: id, expected: text },
      this.base.beginAction(),
      (result) => {
        if (isDone(result)) changeId = result.changeId
        return {}
      },
      (outcome) => {
        if (changeId !== null) this.undone(key, { id, text }, changeId, outcome)
      }
    )
  }

  readonly retryUndo = async ({ key }: WorkRef, id: number): Promise<void> => {
    const changeId = this.of(key).lost.find((entry) => entry.id === id)?.changeId
    if (!changeId || this.of(key).busy || this.isPaused) return
    const action = this.base.beginAction()
    this.put(key, { busy: true })
    const outcome = await this.base.library.undoChange(changeId)
    this.put(key, { busy: false })
    this.settleFound()
    if (outcome === 'done') return
    const text = {
      busy: () => messageCopy.undoBusy,
      stale: () => libraryCopy.undoStale,
      retry: () => libraryCopy.undoFailed,
      failed: () => libraryCopy.undoFailed
    }[outcome]
    this.base.notify({ text }, action)
  }

  readonly restore = ({ key }: WorkRef, id: number): void => {
    const { edit, lost, busy } = this.of(key)
    const found = lost.find((entry) => entry.id === id)
    if (!found || found.changeId !== null || edit || busy || !this.stored(key)) return
    const { text, category } = found
    this.put(key, {
      edit: {
        ...{ id: ++this.lastId, revision: 0, text, category, lost: found },
        ...{ noteId: '', original: '', conflict: true }
      }
    })
  }

  readonly discard = ({ key }: WorkRef, id: number): void => {
    const { edit, lost } = this.of(key)
    const found = lost.find((entry) => entry.id === id)
    if (found?.changeId === null && edit?.lost?.id !== id) this.put(key, this.withoutLost(key, id))
  }

  private withLost(
    key: WorkKey,
    content: NoteContent,
    reason: LostNote['reason'],
    changeId: string | null = null,
    noteId?: string
  ): Partial<PaperNotes> {
    const { text, category } = content
    const entry = { id: ++this.lastId, text, category, reason, changeId, noteId }
    return { lost: [...this.of(key).lost, entry] }
  }

  private withoutLost(key: WorkKey, id: number): Partial<PaperNotes> {
    return { lost: this.of(key).lost.filter((entry) => entry.id !== id) }
  }

  /** The message goes away by itself, so a text that did not come back gets a place on the page. */
  private undone(
    key: WorkKey,
    note: Pick<WorkNote, 'id' | 'text'>,
    changeId: string,
    outcome: UndoOutcome
  ): void {
    const { lost } = this.of(key)
    const known = lost.find((entry) => entry.changeId === changeId)
    const now = this.certain(key)
    const isBack = outcome === 'done' || (outcome === 'stale' && now?.some(isNote(note.id)))
    if (isBack) {
      if (known) this.put(key, this.withoutLost(key, known.id))
      return
    }
    // Another undo or a write was on its way, so nothing was tried.
    if (outcome === 'busy') return
    // Without the present notes nobody knows whether the old one came back after all.
    const isOver = outcome === 'stale' && now !== null
    const next = isOver ? { changeId: null, noteId: undefined } : { changeId, noteId: note.id }
    this.put(
      key,
      known
        ? { lost: lost.map((entry) => (entry === known ? { ...entry, ...next } : entry)) }
        : this.withLost(key, noteContent(note.text), 'undo', next.changeId, next.noteId)
    )
    // The note can be among those that were read meanwhile.
    this.settleFound()
  }

  /**
   * What was read since can have the note of an unconfirmed addition, or one that was removed and
   * came back. During a write its own result decides.
   */
  private readonly settleFound = (): void => {
    const isStored = (key: WorkKey, noteId: string) =>
      !this.of(key).busy && this.certain(key)?.some(isNote(noteId)) === true
    const found = this.unconfirmed.filter(({ key, noteId }) => isStored(key, noteId))
    for (const request of found) {
      this.put(request.key, this.confirm(request))
      this.base.notify({ text: noteSavedText }, request.action)
    }
    for (const [key, { lost }] of this.getSnapshot())
      for (const { id, noteId } of lost)
        if (noteId !== undefined && isStored(key, noteId)) this.put(key, this.withoutLost(key, id))
  }

  /** What was sent from this edit belongs to the lost note that has its text now. */
  private moveRequests(edit: NoteEdit, lostId: number): void {
    this.unconfirmed = this.unconfirmed.map((sent) => {
      if (sent.owner !== ownerOf(edit)) return sent
      const { key, text: original, noteId } = sent
      const content = { ...edit, ...noteContent(original) }
      const settle = () => this.settledAsNew(key, content, { noteId, original }, lostId)
      return { ...sent, owner: `lost ${lostId}`, settle }
    })
  }

  /**
   * This request is stored. When that ends the draft or the edit, nothing else that was sent from it
   * matters any more. Else the user can still repeat another one.
   */
  private confirm({ owner, noteId, settle }: Unconfirmed): Partial<PaperNotes> {
    const settled = settle()
    this.unconfirmed = this.unconfirmed.filter(
      (other) => other.noteId !== noteId && (settled === null || other.owner !== owner)
    )
    return settled ?? {}
  }

  /**
   * Only when the user saves the same draft or edit with the same text again, an unconfirmed request
   * goes out with its number. Everything else is another note with its own.
   */
  private async add(
    { key, origin }: WorkRef,
    owner: string,
    text: string,
    onSaved: (noteId: string) => Partial<PaperNotes> | null
  ): Promise<void> {
    const last = this.unconfirmed.find((sent) => sent.owner === owner && sent.text === text)
    const now = this.stored(key)
    // An unconfirmed one can be among them already.
    const isFull = !last && now !== null && now.length >= LIBRARY_WORK_NOTES_MAX
    if (!now || isFull) {
      this.base.notify({
        text: () => (isFull ? libraryCopy.refused.noteLimit : libraryCopy.notSaved)
      })
      return
    }
    const noteId = last?.noteId ?? crypto.randomUUID()
    const settle = () => onSaved(noteId)
    const action = this.base.beginAction()
    const sent: Unconfirmed = { key, owner, text, noteId, action, settle }
    const others = () => this.unconfirmed.filter((other) => other.noteId !== noteId)
    const addition = { kind: 'add-note', key, origin, noteId, text } as const
    await this.write(addition, action, (result) => {
      // A failure of the repetition says nothing about the request before it, so it stays.
      if (result === 'unknown' || (last && result.result === 'failed'))
        this.unconfirmed = [...others(), sent]
      else if (result.result === 'refused') this.unconfirmed = others()
      else if (result.result === 'done') return this.confirm(sent)
      return {}
    })
  }

  /** What the result changes is shown at once with the end of the write. */
  private async write(
    change: NoteChange,
    action: number,
    settle: (result: ChangeResult | 'unknown') => Partial<PaperNotes>,
    onUndo?: (outcome: UndoOutcome) => void
  ): Promise<void> {
    const { key } = change
    const at = this.of(key).edit ? 'edit' : 'draft'
    const saving = change.kind === 'delete-note' ? null : at
    this.put(key, { busy: true, saving, ...this.withoutProblem(key, at) })
    const result = await this.base.library.change(change, onUndo)
    const settled = settle(result)
    this.put(key, { ...settled, busy: false, saving: null })
    const isOpen = this.isUnconfirmed(change)
    this.settleFound()
    // What was read meanwhile has the note, so the user was told that it is saved.
    if (settled.edit?.conflict === true || (isOpen && !this.isUnconfirmed(change))) return
    const isLost = this.isUnconfirmed(change)
    const isKnown = this.certain(change.key) !== null
    const text = liveText(() => explanation(change, result, isLost, isKnown))
    const isTold = text === null || this.base.notify({ text }, action)
    // The library tells a success, but its message can be suppressed too, and the text is gone.
    const own = isTold ? this.afterwards(change, result) : text
    // The note that was not removed is still in its list.
    if (own && change.kind !== 'delete-note')
      this.put(key, { problem: { of: this.of(key).edit ? at : 'draft', text: own } })
  }

  /** Nobody knows whether this addition is stored. */
  private isUnconfirmed({ kind, noteId }: NoteChange): boolean {
    return kind === 'add-note' && this.unconfirmed.some((sent) => sent.noteId === noteId)
  }

  /** The note was stored, and somebody has removed it since. */
  private afterwards(change: NoteChange, result: ChangeResult | 'unknown'): (() => string) | null {
    const isGone =
      isDone(result) && result.notes !== null && !result.notes.some(isNote(change.noteId))
    return change.kind === 'add-note' && isGone ? () => libraryCopy.deletedLater : null
  }

  private withoutProblem(key: WorkKey, at: 'draft' | 'edit'): Partial<PaperNotes> {
    return this.of(key).problem?.of === at ? { problem: null } : {}
  }

  /** Ends the edit that was sent. Text that was typed meanwhile goes on from the stored note. */
  private settledEdit(
    key: WorkKey,
    sent: NoteEdit,
    saved: Pick<NoteEdit, 'noteId' | 'original'>
  ): Partial<PaperNotes> {
    const { edit } = this.of(key)
    if (edit?.id !== sent.id) return {}
    const isUnchanged = edit.revision === sent.revision
    return { edit: isUnchanged ? null : { ...edit, ...saved, lost: null, conflict: false } }
  }

  /**
   * The text of an edit is another note now. Its lost note can be closed, open again or changed
   * since; only a text that was typed after that one was sent stays there.
   */
  private settledAsNew(
    key: WorkKey,
    sent: NoteEdit,
    saved: Pick<NoteEdit, 'noteId' | 'original'>,
    lostId: number | undefined
  ): Partial<PaperNotes> | null {
    if (lostId === undefined) return this.settledEdit(key, sent, saved)
    const { edit, lost } = this.of(key)
    if (edit?.lost?.id === lostId) {
      const next = isSameContent(edit, sent) ? null : { ...edit, ...saved }
      return {
        edit: next && { ...next, lost: null, conflict: false },
        ...this.withoutLost(key, lostId)
      }
    }
    const row = lost.find(({ id }) => id === lostId)
    const isStored =
      !row || isSameContent(row, sent) || (sent.lost !== null && isSameContent(row, sent.lost))
    return isStored ? this.withoutLost(key, lostId) : null
  }

  private stored(key: WorkKey): readonly WorkNote[] | null {
    return storedNotes(this.base.library.getSnapshot(), key)
  }
  private certain(key: WorkKey): readonly WorkNote[] | null {
    return certainNotes(this.base.library.getSnapshot(), key)
  }

  private put(key: WorkKey, change: Partial<PaperNotes>): void {
    const next = { ...this.of(key), ...change }
    this.published.publish(new Map(this.getSnapshot()).set(key, next))
  }
}

const isNote =
  (wanted: string) =>
  ({ id }: WorkNote): boolean =>
    id === wanted

const isDone = (
  result: ChangeResult | 'unknown'
): result is Extract<ChangeResult, { result: 'done' }> =>
  result !== 'unknown' && result.result === 'done'

/**
 * The library tells what was stored. A conflict of an edit is explained beside its field. `isLost`:
 * nobody knows whether this addition is stored. `isKnown`: the present notes are certain.
 */
function explanation(
  change: NoteChange,
  result: ChangeResult | 'unknown',
  isLost: boolean,
  isKnown: boolean
): string | null {
  if (isDone(result)) return null
  if (result !== 'unknown' && result.result === 'refused') return refusalText(change, result)
  // A failure does not change that the request before it can be stored.
  if (result !== 'unknown' && !isLost) return libraryCopy.notSaved
  return change.kind === 'add-note' && isKnown ? libraryCopy.unknownAddition : libraryCopy.unknown
}

export function createNotes(base: BaseServices): Notes {
  return new DefaultNotes(base)
}
