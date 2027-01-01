import { describe, expect, it } from 'vitest'
import type { LibraryChange, WorkKey, WorkNote } from '../../../../../shared/library'
import { uuid } from '../../app/fakeLibrary.testSupport'
import {
  KEYS,
  randomOf,
  RandomLibrary,
  refOf,
  settle,
  shownNotes,
  type Trouble
} from '../../app/randomLibrary.testSupport'
import { libraryCopy } from '../../copy/common'
import type { LostNote, NoteEdit, PaperNotes } from './notes'

/**
 * The unsaved text of two works in a random order of typing, saves, removals, undos, changes of
 * another process and late, lost or refused answers. `RandomUser` decides what the page may send and
 * say; the ledger here follows every text of the user. The seeds never change.
 */

const STEPS = 200
/** So few that a draft, an edit and a stored note often have the same text. */
const TEXTS = ['same', 'alpha', 'beta'] as const

/**
 * The single numbers were found with a version that had one fault, which the others do not show.
 * 11293 and 11372 were false alarms of the model itself.
 */
const WORLDS: readonly (readonly [string, Trouble, readonly number[]])[] = [
  ['only late answers', { lost: 0, busy: 0, unread: 0 }, seeds(1, 12)],
  [
    'some lost and refused calls',
    { lost: 0.15, busy: 0.12, unread: 0.12 },
    [...seeds(101, 24), 2278, 2443, 2536, 2845, 20051, 11293]
  ],
  [
    'mostly lost calls',
    { lost: 0.4, busy: 0.1, unread: 0.4 },
    [...seeds(201, 12), 3012, 3558, 11372]
  ]
]
function seeds(first: number, count: number): readonly number[] {
  return Array.from({ length: count }, (_, index) => first + index)
}

/** What the user did in this step; null when an answer arrived. */
interface Act {
  readonly key: WorkKey
  readonly kind: 'type' | 'edit' | 'cancel' | 'aside' | 'discard' | 'other'
  readonly id?: number
}

interface Saving {
  readonly owner: string
  readonly place: string
  readonly text: string
  /** The text of the lost note that the edit began with. */
  readonly before: string | undefined
}
interface Sent extends Saving {
  readonly noteId: string
}

/**
 * A text leaves its place only when the user says so, or when its own request was stored. Written
 * from the rules for the user, without a look at how the page keeps its requests.
 */
class Ledger {
  private readonly last = new Map<WorkKey, PaperNotes>()
  /** The numbers of the additions of each text at one revision, and the owner of each. */
  private readonly sent = new Map<string, Set<string>>()
  private readonly owners = new Map<string, string>()
  /** The one note request that the user started for a work. */
  private readonly saving = new Map<WorkKey, Saving>()
  /** The lost note that an edit became when it was put aside. */
  private readonly became = new Map<string, string>()
  /** Every lost note as it was when it came, and what was sent from it. */
  private readonly rows = new Map<number, { readonly key: WorkKey; readonly first: LostNote }>()
  private readonly sentFrom = new Map<string, Sent[]>()

  constructor(private readonly world: RandomLibrary) {
    world.onSend = (change) => this.sends(change)
    for (const key of KEYS) this.last.set(key, this.now(key))
  }

  private now(key: WorkKey): PaperNotes {
    return this.world.app.notes.of(key)
  }

  /** Before the user saves the draft or adds the edit as a new note. */
  saves(key: WorkKey, from: 'draft' | 'edit'): void {
    const { draft, edit, busy } = this.now(key)
    if (busy || (from === 'edit' && !edit)) return
    const { revision, text } = from === 'draft' ? draft : edit!
    const owner = from === 'draft' ? `draft ${key}` : ownerOf(edit!)
    const place = `${owner} ${revision}`
    const before = from === 'edit' ? edit!.lost?.text : undefined
    this.saving.set(key, { owner, place, text, before })
  }

  private sends(change: LibraryChange): void {
    if (change.kind !== 'add-note') return
    const { noteId, key } = change
    const saving = this.saving.get(key)
    expect(saving, 'an addition that the user did not start').toBeDefined()
    this.saving.delete(key)
    const { owner, place, text } = saving!
    const { lostAdditions } = this.world
    if (this.owners.has(noteId)) {
      const first = this.owners.get(noteId)!
      expect([first, this.became.get(first)], 'the number of another request').toContain(owner)
      expect(lostAdditions, 'the number of a request that had an answer').toContain(noteId)
    }
    // The user repeats a request that nobody knows the result of, so it is the same one.
    const unknown = this.sentOf(owner).filter(
      (sent) => sent.text === text && lostAdditions.has(sent.noteId) && !this.isOver(sent)
    )
    if (unknown.length > 0) expect(unknown.map((sent) => sent.noteId)).toContain(noteId)
    this.owners.set(noteId, owner)
    this.sent.set(place, (this.sent.get(place) ?? new Set()).add(noteId))
    this.sentFrom.set(owner, [...(this.sentFrom.get(owner) ?? []), { ...saving!, noteId }])
  }

  private isAdded(place: string): boolean {
    return [...(this.sent.get(place) ?? [])].some((id) => this.world.added.has(id))
  }

  /** After every step; `isStep` is false after many answers at once. */
  check(act: Act | null, isStep = true): void {
    for (const key of KEYS) {
      const [old, now] = [this.last.get(key)!, this.now(key)]
      this.last.set(key, now)
      const did = act?.key === key ? act : null
      const { notes } = this.world.app.library.getSnapshot()
      for (const { id } of notes.get(key) ?? []) this.seen.add(id)
      this.checkDraft(key, old, now, did)
      this.checkEdit(old, now, did)
      this.checkRows(old, now, did)
      if (isStep) this.checkOffers(key, old, now)
      for (const { id, text } of now.lost)
        if (!this.rows.has(id)) {
          this.rows.set(id, { key, first: now.lost.find((row) => row.id === id)! })
          if (did?.kind === 'aside' && text === old.edit?.text)
            this.became.set(ownerOf(old.edit), `lost ${id}`)
        }
    }
  }

  private checkDraft(key: WorkKey, old: PaperNotes, now: PaperNotes, did: Act | null): void {
    if (did?.kind === 'type' || now.draft.text === old.draft.text) return
    expect(now.draft.text).toBe('')
    const isStored = this.isAdded(`draft ${key} ${old.draft.revision}`)
    expect(isStored, `the draft “${old.draft.text}” is gone`).toBe(true)
    // What the user types now is another note, also with an old text.
    this.sentFrom.delete(`draft ${key}`)
  }

  private checkEdit({ edit: old }: PaperNotes, now: PaperNotes, did: Act | null): void {
    if (!old || did?.kind === 'cancel') return
    const { edit } = now
    if (edit?.id === old.id) {
      if (did?.kind !== 'edit') expect(edit.text).toBe(old.text)
      return
    }
    if (did?.kind === 'aside') {
      expect(now.lost.map(({ text }) => text)).toContain(old.text)
      return
    }
    const isStored = old.conflict
      ? this.sentOf(ownerOf(old)).some((it) => it.text === old.text && this.isThere(it))
      : this.world.everWritten.get(old.noteId)!.has(old.text)
    expect(isStored, `the edit “${old.text}” is gone`).toBe(true)
  }

  private checkRows(old: PaperNotes, now: PaperNotes, did: Act | null): void {
    for (const row of old.lost) {
      const next = now.lost.find(({ id }) => id === row.id)
      if (next) {
        if (did?.kind !== 'aside') expect(next.text).toBe(row.text)
        continue
      }
      const isDiscarded = did?.kind === 'discard' && did.id === row.id
      expect(isDiscarded || this.isBack(row) || this.isAddedFrom(row, old), row.text).toBe(true)
    }
  }
  private isBack({ changeId }: LostNote): boolean {
    return changeId !== null && this.world.takenBack.has(changeId)
  }
  /** A new note is only offered for a removed one when the present notes show that it is gone. */
  private checkOffers(key: WorkKey, old: PaperNotes, now: PaperNotes): void {
    for (const { id, reason, changeId } of now.lost) {
      const before = old.lost.find((row) => row.id === id)
      if (reason !== 'undo' || changeId !== null || before?.changeId === null) continue
      const library = this.world.app.library.getSnapshot()
      const known = library.unverified.has(key) ? null : shownNotes(library, key)
      expect(known, 'an offer without a look at the notes').not.toBeNull()
      const change = before?.changeId && this.world.sent.get(before.changeId)?.change
      if (change && 'noteId' in change)
        expect(known!.map((note) => note.id)).not.toContain(change.noteId)
    }
  }

  /** What the user saved from this lost note is stored, and nothing newer goes away with it. */
  private isAddedFrom({ id, text }: LostNote, { edit }: PaperNotes): boolean {
    return this.sentOf(`lost ${id}`).some(
      (sent) =>
        this.isThere(sent) && (edit?.lost?.id === id || sent.text === text || sent.before === text)
    )
  }
  /** Its result is known: by an answer, or because the page read the note. */
  private isOver({ noteId }: Sent): boolean {
    return this.world.answeredAdditions.has(noteId) || this.seen.has(noteId)
  }
  private readonly seen = new Set<string>()
  private isThere({ noteId }: Sent): boolean {
    return this.world.added.has(noteId)
  }
  private sentOf(owner: string): readonly Sent[] {
    const before = [...this.became].flatMap(([edit, row]) => (row === owner ? [edit] : []))
    return [owner, ...before].flatMap((from) => this.sentFrom.get(from) ?? [])
  }

  /** At the end, when nothing is on its way and all notes are known. */
  checkEnd(): void {
    const { world } = this
    for (const key of KEYS) {
      const { busy, draft, lost } = this.now(key)
      expect(busy).toBe(false)
      const stored = shownNotes(world.app.library.getSnapshot(), key)
      expect(stored?.map(({ id, text }) => ({ id, text }))).toEqual(world.model.work(key).notes)
      const own = [...(this.sent.get(`draft ${key} ${draft.revision}`) ?? [])]
      const isStored = (id: string) => stored!.some((note) => note.id === id)
      if (own.some(isStored)) expect(draft.text, 'the note of this draft was read').toBe('')
      for (const { id, text } of lost) {
        const { changeId } = this.rows.get(id)!.first
        const removal = changeId !== null && world.sent.get(changeId)?.change
        const isBack = removal && 'noteId' in removal && isStored(removal.noteId)
        expect(isBack, 'the note is there again').toBeFalsy()
        const isAdded = this.sentOf(`lost ${id}`).some(
          (sent) => sent.text === text && isStored(sent.noteId)
        )
        expect(isAdded, `the lost “${text}” was stored`).toBe(false)
      }
      this.checkRemovals(key)
    }
  }

  /** Every removed text whose undo ended without success got a row. */
  private checkRemovals(key: WorkKey): void {
    const { unanswered, takenBack, sent, model } = this.world
    const isBack = (id: string) => model.work(key).notes.some((note) => note.id === id)
    for (const text of TEXTS) {
      const removed = [...unanswered].filter((id) => {
        const { change } = sent.get(id)!
        if (change.kind !== 'delete-note' || change.key !== key) return false
        return change.expected === text && !takenBack.has(id) && !isBack(change.noteId)
      })
      const rows = [...this.rows.values()].filter(
        (row) => row.key === key && row.first.reason === 'undo' && row.first.text === text
      )
      expect(rows.length, `removed “${text}”`).toBeGreaterThanOrEqual(removed.length)
    }
  }
}

const ownerOf = ({ id, lost }: NoteEdit): string => (lost ? `lost ${lost.id}` : `edit ${id}`)

async function play(seed: number, trouble: Trouble): Promise<RandomLibrary> {
  const random = randomOf(seed)
  const world = new RandomLibrary(random, trouble)
  const { app, model, user } = world
  const { library, notes } = app
  const ledger = new Ledger(world)
  let lastId = 800_000

  /** The notes that an open edit belongs to, and the texts of it that the user knows as stored. */
  const editing = new Map<WorkKey, { readonly ids: Set<string>; readonly saw: Set<string> }>()
  const hearSend = world.onSend
  world.onSend = (change) => {
    hearSend(change)
    const open = 'noteId' in change ? editing.get(change.key) : undefined
    if (!open || change.kind === 'delete-note' || !('text' in change)) return
    open.ids.add(change.noteId)
    open.saw.add(change.text)
  }
  /** The user saves this text as a new note. */
  const add = (key: WorkKey, from: 'draft' | 'edit', press: () => void) => {
    const { draft, edit, busy } = notes.of(key)
    const text = (from === 'draft' ? draft : edit!).text
    if (busy || text === '' || (from === 'draft' && edit)) return press()
    // The number of the notes has a limit, so nothing is added to notes that nobody knows.
    if (!shownNotes(library.getSnapshot(), key))
      return user.pressInVain([libraryCopy.notSaved], press, true)
    ledger.saves(key, from)
    user.press({ kind: 'add-note', key, origin: refOf(key).origin, noteId: '', text }, (sent) => {
      return sent.kind === 'add-note' && sent.key === key && sent.text === text
    })
    press()
  }
  const change = (key: WorkKey) => {
    const { edit, busy } = notes.of(key)
    const { text, original } = edit!
    // What the user knows now. The request itself must not add to it before it is judged.
    const ids = new Set(editing.get(key)!.ids)
    const saw = new Set(editing.get(key)!.saw)
    if (!busy && text !== original)
      user.press({ kind: 'edit-note', key, noteId: '', expected: '', text }, (sent) => {
        if (sent.kind !== 'edit-note' || sent.key !== key || sent.text !== text) return false
        return ids.has(sent.noteId) && saw.has(sent.expected)
      })
    void notes.saveEdit(refOf(key))
  }
  const removes = (key: WorkKey, note: WorkNote) => {
    const { edit, busy } = notes.of(key)
    const { id: noteId, text: expected } = note
    if (!edit && !busy) user.press({ kind: 'delete-note', key, noteId, expected })
    void notes.remove(refOf(key), note)
  }

  const outside = (key: WorkKey) => {
    const { origin } = refOf(key)
    const stored = model.work(key).notes
    const text = random.pick(TEXTS)
    if (stored.length === 0 || random.chance(0.3)) {
      world.outside({ kind: 'add-note', key, origin, noteId: uuid(++lastId), text })
      return
    }
    const { id: noteId, text: expected } = random.pick(stored)
    world.outside(
      expected === text
        ? { kind: 'delete-note', key, noteId, expected }
        : { kind: 'edit-note', key, noteId, expected, text }
    )
  }

  const act = (): Act => {
    const key = random.pick(KEYS)
    const work = refOf(key)
    const { edit, lost } = notes.of(key)
    const known = shownNotes(library.getSnapshot(), key) ?? []
    const text = random.pick(TEXTS)
    const did = (kind: Act['kind'] = 'other', id?: number): Act => ({
      ...{ key, kind },
      ...(id !== undefined && { id })
    })
    if (!world.isOpen(key)) {
      world.togglePage(key)
      return did()
    }
    const type = () => {
      notes.change(work, { text })
      return did('type')
    }
    const saveDraft = () => {
      if (notes.of(key).draft.text === '') return type()
      add(key, 'draft', () => void notes.saveDraft(work))
      return did()
    }
    const begin = () => {
      if (known.length === 0) return did()
      const { id, text: shown } = random.pick(known)
      notes.beginEdit(work, id)
      if (notes.of(key).edit !== edit)
        editing.set(key, { ids: new Set([id]), saw: new Set([shown]) })
      return did()
    }
    const edits = () => {
      notes.changeEdit(work, { text })
      return did('edit')
    }
    const saveEdit = () => {
      if (edit?.conflict) add(key, 'edit', () => void notes.saveEditAsNew(work))
      else change(key)
      return did()
    }
    const cancel = () => {
      notes.cancelEdit(work)
      return did('cancel')
    }
    const aside = () => {
      notes.setAside(work)
      return did('aside')
    }
    const remove = () => {
      if (known.length > 0) removes(key, random.pick(known))
      return did()
    }
    const row = () => {
      if (lost.length === 0) return did()
      const { id, changeId } = random.pick(lost)
      if (changeId !== null) {
        if (random.chance(0.8)) {
          if (!notes.of(key).busy) world.pressUndo(changeId)
          void notes.retryUndo(work, id)
          return did()
        }
      } else if (random.chance(0.7)) {
        notes.restore(work, id)
        if (notes.of(key).edit !== edit) editing.set(key, { ids: new Set(), saw: new Set() })
        return did()
      }
      notes.discard(work, id)
      return did('discard', id)
    }
    const other = (does: () => void) => () => {
      does()
      return did()
    }
    const undo = other(() => world.undo())
    const mark = other(() => {
      const marks = library.getSnapshot().works.get(key)?.marks
      const { origin } = work
      const value = !marks?.saved
      if (marks) user.press({ kind: 'mark', key, origin, mark: 'saved', value, by: 'user' })
      library.setMark(work, 'saved', value, 'user')
    })
    const read = other(() => void library.readWork(key))
    const around = [
      ...[
        undo,
        undo,
        undo,
        undo,
        undo,
        mark,
        read,
        read,
        other(() => outside(key)),
        other(() => library.focused())
      ],
      ...[other(() => library.retry()), other(() => world.changeSource())],
      other(() => world.togglePage(key))
    ]
    if (random.chance(0.35)) return random.pick(around)()
    if (lost.length > 0 && random.chance(0.4)) return row()
    if (edit) return random.pick([edits, edits, saveEdit, saveEdit, saveEdit, cancel, aside])()
    return random.pick([
      type,
      saveDraft,
      saveDraft,
      saveDraft,
      begin,
      begin,
      begin,
      remove,
      remove
    ])()
  }
  const end = async () => {
    await world.finish()
    ledger.check(null, false)
    for (const key of KEYS)
      if (world.isOpen(key)) app.records.read(key)
      else world.togglePage(key)
    await world.finish()
    ledger.check(null, false)
    world.checkEnd()
    ledger.checkEnd()
  }

  for (const key of KEYS) outside(key)
  library.start()
  library.request(KEYS)
  for (const key of KEYS) world.togglePage(key)
  await settle()
  for (let step = 0; step < STEPS; step++) {
    let did: Act | null = null
    if (random.chance(0.5)) await world.answer()
    else {
      did = act()
      await settle()
    }
    ledger.check(did)
    world.check()
  }
  await end()
  // Without more trouble, every draft is stored when the user saves it once more.
  for (const key of KEYS) {
    const work = refOf(key)
    if (notes.of(key).edit) notes.cancelEdit(work)
    ledger.check({ key, kind: 'cancel' })
    add(key, 'draft', () => void notes.saveDraft(work))
    await end()
    expect(notes.of(key).draft.text).toBe('')
  }
  return world
}

describe.each(WORLDS)('with %s', (_name, trouble, all) => {
  it.each(all)(`seed ${'%i'}: no text is lost in ${STEPS} steps`, async (seed) => {
    await play(seed, trouble)
  })
})

it('reaches the cases that it is for', async () => {
  let [lost, repeated, removals] = [0, 0, 0]
  for (const seed of seeds(101, 12)) {
    const { lostAdditions, library, takenBack, sent } = await play(seed, WORLDS[1]![1])
    lost += lostAdditions.size
    const ids = library.changes().flatMap((it) => (it.kind === 'add-note' ? [it.noteId] : []))
    repeated += ids.length - new Set(ids).size
    removals += [...takenBack].filter((id) => sent.get(id)!.change.kind === 'delete-note').length
  }
  expect(lost).toBeGreaterThan(5)
  expect(repeated).toBeGreaterThan(0)
  expect(removals).toBeGreaterThan(3)
})
