import { expect } from 'vitest'
import type {
  ChangeResult,
  LibraryChange,
  Reply,
  WorkKey,
  WorkMark,
  WorkNote
} from '../../../../shared/library'
import { textOf as messageText } from '../copy/language'
import { FakeReader } from '../today/fakeReader.testSupport'
import type { FakeMethod } from '../today/fakeMethod.testSupport'
import { arxivKey, type FakeLibrary } from './fakeLibrary.testSupport'
import type { LibrarySnapshot, SharedLibraryStore, StoreChange, WorkRef } from './library'
import { laneOf, RandomUser, searchOf, type Facts } from './randomUser.testSupport'
import { createServices, type AppServices } from './services'
import type { UndoAction } from './undo'
import { fakeApi } from './services.testSupport'

/**
 * A page and a main process that act in a random but repeatable order. The main process executes a
 * write at once and a read at once or only when its answer comes, so a read can begin before an
 * event and still have a later number. The answers come in any order, or not at all.
 */

export const KEYS: readonly WorkKey[] = [arxivKey('2612.00001'), arxivKey('2612.00002')]
/** What the notes tab shows; null while the notes are unknown. */
export const shownNotes = (
  { status, notes }: LibrarySnapshot,
  key: WorkKey
): readonly WorkNote[] | null => (status?.phase === 'ready' ? (notes.get(key) ?? null) : null)
export const refOf = (key: WorkKey): WorkRef => ({ key, origin: { kind: 'work' }, label: key })

/** Everything that was started before runs; no answer comes by itself. */
export const settle = (): Promise<void> => new Promise((done) => setImmediate(done))

/** The same numbers for the same seed (mulberry32). */
export function randomOf(seed: number) {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    chance: (part: number) => next() < part,
    pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  }
}
export type Random = ReturnType<typeof randomOf>

interface ModelWork {
  marks: Record<WorkMark, boolean>
  projects: string[]
  notes: { id: string; text: string }[]
}

/**
 * What must be stored, written without a look at the store or at the synthetic library: one plain
 * list of facts, and for the last change the one fact that its undo puts back.
 */
export class Model {
  readonly works = new Map<WorkKey, ModelWork>()
  readonly names = new Map<string, string>()
  last: { readonly id: string; readonly back: () => void } | null = null

  work(key: WorkKey): ModelWork {
    const known = this.works.get(key)
    if (known) return known
    const marks = { saved: false, queued: false, read: false, dismissed: false }
    const fresh: ModelWork = { marks, projects: [], notes: [] }
    this.works.set(key, fresh)
    return fresh
  }

  apply(change: LibraryChange, id: string | null): void {
    const back = this.write(change)
    if (id !== null) this.last = { id, back }
  }
  /** Another process wrote, so nothing can be taken back. */
  forget(): void {
    this.last = null
  }
  takeBack(id: string): boolean {
    if (this.last?.id !== id) return false
    this.last.back()
    this.last = null
    return true
  }

  /** The number beside each project, which leaves out the dismissed works. */
  counts(): ReadonlyMap<string, number> {
    const shown = KEYS.map((key) => this.work(key)).filter(({ marks }) => !marks.dismissed)
    const countOf = (id: string) => shown.filter(({ projects }) => projects.includes(id)).length
    return new Map([...this.names.keys()].map((id) => [id, countOf(id)]))
  }

  /** A copy of everything as it is now. */
  facts(): Facts {
    const works = KEYS.map((key) => {
      const { marks, projects, notes } = this.work(key)
      const copy = { marks: { ...marks }, projects: [...projects].sort() }
      return [key, { ...copy, notes: notes.map((note) => ({ ...note })) }] as const
    })
    return { works: new Map(works), names: new Map(this.names) }
  }

  private write(change: LibraryChange): () => void {
    switch (change.kind) {
      case 'mark': {
        const { marks } = this.work(change.key)
        const old = marks[change.mark]
        marks[change.mark] = change.value
        return () => void (marks[change.mark] = old)
      }
      case 'member': {
        const work = this.work(change.key)
        const old = work.projects
        const others = old.filter((id) => id !== change.projectId)
        work.projects = change.value ? [...others, change.projectId] : others
        return () => void (work.projects = old)
      }
      case 'create-project': {
        const { projectId, name, first } = change
        this.names.set(projectId, name)
        const work = first && this.work(first.key)
        work?.projects.push(projectId)
        return () => {
          this.names.delete(projectId)
          if (work) work.projects = work.projects.filter((id) => id !== projectId)
        }
      }
      case 'rename-project': {
        const old = this.names.get(change.projectId)!
        this.names.set(change.projectId, change.name)
        return () => void this.names.set(change.projectId, old)
      }
      case 'delete-project': {
        const old = this.names.get(change.projectId)!
        const members = [...this.works.values()].filter(({ projects }) =>
          projects.includes(change.projectId)
        )
        this.names.delete(change.projectId)
        for (const work of members)
          work.projects = work.projects.filter((id) => id !== change.projectId)
        return () => {
          this.names.set(change.projectId, old)
          for (const work of members) work.projects = [...work.projects, change.projectId]
        }
      }
      case 'add-note':
        this.work(change.key).notes.push({ id: change.noteId, text: change.text })
        return () => undefined
      case 'edit-note': {
        const note = this.work(change.key).notes.find(({ id }) => id === change.noteId)!
        const old = note.text
        note.text = change.text
        return () => void (note.text = old)
      }
      case 'delete-note': {
        const work = this.work(change.key)
        const at = work.notes.findIndex(({ id }) => id === change.noteId)
        const [old] = work.notes.splice(at, 1)
        return () => void work.notes.splice(at, 0, old!)
      }
    }
  }
}

interface Waiting {
  readonly release: () => void
}
interface Sent {
  readonly change: LibraryChange
  /** When it was asked for first. A repeated request gets the answer of that time. */
  asked: number | null
}
interface Held<T> {
  readonly execute: () => Reply<T>
  /** The answer never comes. */
  readonly isLost: boolean
  /** The main process begins only when the answer comes. */
  readonly isLate?: boolean
  readonly onLost: () => void
  readonly onAnswer: (reply: Reply<T>) => void
}

/** The part of the calls that have trouble. Each number is a part of all calls. */
export interface Trouble {
  readonly lost: number
  readonly busy: number
  readonly unread: number
}

export class RandomLibrary {
  readonly library: FakeLibrary
  readonly app: AppServices
  readonly model = new Model()
  readonly user = new RandomUser()
  private readonly waiting: Waiting[] = []
  /** The stored changes that had a number for an undo. */
  readonly sent = new Map<string, Sent>()
  /** The undos that the main process executed, and those that ended without that answer. */
  readonly takenBack = new Set<string>()
  readonly unanswered = new Set<string>()
  /** The notes and projects that were added, and the additions whose receipt was lost. */
  readonly added = new Set<string>()
  readonly lostAdditions = new Set<string>()
  /** The additions that were certainly stored or certainly refused. */
  readonly answeredAdditions = new Set<string>()
  /** Every text that a note ever had. */
  readonly everWritten = new Map<string, Set<string>>()
  /** Hears each change of the page when it reaches the main process. */
  onSend: (change: LibraryChange) => void = () => undefined

  constructor(
    readonly random: Random,
    private trouble: Trouble
  ) {
    const reader = new FakeReader()
    this.library = reader.library
    this.app = createServices(fakeApi(reader))
    const { library } = this
    library.search.auto = () => library.reply(searchOf(KEYS.map(library.entryOf)))
    const reads = {
      ...{ open: library.open, list: library.list, search: library.search },
      ...{ states: library.states, work: library.work, projects: library.projects }
    }
    for (const [kind, method] of Object.entries(reads) as [
      keyof typeof reads,
      FakeMethod<unknown, Reply<unknown>>
    ][])
      this.holdReads(kind, method)
    library.change.auto = (change) => this.note(() => this.write(change))
    library.undo.auto = (id) => this.note(() => this.takeBack(id))
    this.app.shell.subscribe(() => this.note(this.hearMessage))
    this.compare()
  }

  private holdReads(kind: string, method: FakeMethod<unknown, Reply<unknown>>): void {
    const { random, user } = this
    const execute = method.auto!
    method.auto = (args) => {
      const began = user.tick()
      const isLate = random.chance(0.4)
      if (kind === 'search') user.reached.add('a search')
      const about = {
        ...{ open: [], list: [], search: [], projects: ['projects'] },
        ...{ work: [`notes ${args as WorkKey}`, `state ${args as WorkKey}`] },
        states: kind === 'states' ? (args as WorkKey[]).map((key) => `state ${key}`) : []
      }[kind]!
      return this.hold({
        execute: () => execute(args) as Reply<unknown>,
        isLost: random.chance(this.trouble.unread),
        isLate,
        onLost: () => user.hearsNothing(about),
        onAnswer: (reply) => {
          if (isLate && user.isFromBefore(began))
            user.reached.add('a read from before an event with a number from after it')
          user.hears({ reply, began, about })
        }
      })
    }
  }

  /** The page would take an error of a call for a lost receipt, so `check` throws it. */
  private note<T>(call: () => T): T {
    try {
      return call()
    } catch (error) {
      this.problem ??= error
      throw error
    }
  }
  private problem: unknown = null

  /** A project that exists before the page opens. */
  addProject(id: string, name: string): void {
    this.library.projectNames.set(id, name)
    this.model.names.set(id, name)
    this.compare()
  }

  /** Another process changes a fact. The page hears of it with its next answer. */
  outside(change: LibraryChange): void {
    this.model.apply(change, null)
    // The library executes it like every other change; only its number is another one.
    this.library.changeOutside(() => this.library.commit(change))
    this.model.forget()
    this.compare()
  }

  changeSource(): void {
    this.user.reached.add('a change of the source')
    this.user.invalidate(false)
    this.app.library.sourceChanged()
  }

  /** One waiting answer arrives, not always the oldest. */
  async answer(): Promise<void> {
    if (this.waiting.length === 0) return
    const chosen = this.random.pick(this.waiting)
    this.waiting.splice(this.waiting.indexOf(chosen), 1)
    chosen.release()
    await settle()
  }

  // ---------- What the user does

  /** The user presses the button of the message, or the menu command. */
  undo(): void {
    const { undo, library, shell } = this.app
    // The button that the user aims at can be one that was replaced a moment ago.
    const [seen] = this.buttons
    if (seen?.id && this.random.chance(0.2)) {
      const isOwn = seen.id === undo.current()?.id
      if (isOwn) this.user.pressUndo(seen.id)
      const sends = this.library.undo.count
      void undo.run(seen)
      expect(isOwn || this.library.undo.count === sends, 'the undo of another change').toBe(true)
      return
    }
    // A lost note has a button of its own for its change.
    const row = this.random.chance(0.2) ? [...this.asked].at(-1) : null
    if (row) {
      this.pressUndo(row)
      void library.undoChange(row)
      return
    }
    const { message } = shell.getSnapshot()
    const button = message?.undo && undo.isCurrent(message.undo) ? message.undo : null
    const meant = button ?? undo.current()
    if (meant?.id) this.pressUndo(meant.id)
    void (button && this.random.chance(0.5) ? undo.run(button) : undo.run())
  }
  /** The user confirms a dialog about a project. */
  async change(change: StoreChange): Promise<ChangeResult | 'unknown'> {
    const press = this.user.press(change)
    // The order of all writes is tested here, so the check of the confirmed name is left out.
    const library = this.app.library as SharedLibraryStore
    const result = await library.change(change)
    this.note(() => this.user.hasEnded(press))
    return result
  }
  pressUndo(id: string): void {
    this.asked.add(id)
    this.user.pressUndo(id)
  }
  /** The numbers that the user asked to take back. */
  private readonly asked = new Set<string>()
  /** The newest buttons of the message bar, the oldest first. */
  private buttons: UndoAction[] = []

  /** The tab with the notes of a work is open until it is closed. */
  togglePage(key: WorkKey): void {
    const close = this.pages.get(key)
    if (close) {
      this.pages.delete(key)
      close()
    } else this.pages.set(key, this.app.records.follow(key))
  }
  isOpen(key: WorkKey): boolean {
    return this.pages.has(key)
  }
  private readonly pages = new Map<WorkKey, () => void>()

  /** No more trouble: every answer arrives, and what is missing is read again. */
  async finish(): Promise<void> {
    this.trouble = { lost: 0, busy: 0, unread: 0 }
    const drain = async () => {
      await settle()
      while (this.waiting.length > 0) {
        await this.answer()
        this.check()
      }
    }
    await drain()
    this.app.library.focused()
    await drain()
    for (let tries = 0; this.app.library.getSnapshot().unread && tries < 3; tries++) {
      this.app.library.retry()
      await drain()
    }
  }

  // ---------- What must be true

  private readonly hearMessage = (): void => {
    const { message } = this.app.shell.getSnapshot()
    if (!message || message.id === this.lastMessage) return
    this.lastMessage = message.id
    if (message.undo) this.buttons = [...this.buttons, message.undo].slice(-2)
    this.user.told(messageText(message.text), message.undo?.id ?? null)
  }
  private lastMessage: unknown = null

  /** After every step. */
  check(): void {
    if (this.problem) throw this.problem
    const { user } = this
    const { projects, status, unread, writing } = this.app.library.getSnapshot()
    for (const key of KEYS) {
      if (!writing.has(key)) user.isIdle(key)
      this.checkWork(key)
      this.checkNotes(key)
    }
    if (projects) this.isNew('projects', namesText(projects), ({ names }) => namesOf(names))
    user.goOn()
    user.checkUndo(this.app.undo.current()?.id ?? null)
    if (this.waiting.length > 0) return
    user.checkTold()
    if (unread || status?.phase !== 'ready') return
    if (status.outside === outsideOf(this.library)) this.checkSame()
  }

  private checkWork(key: WorkKey): void {
    const { works, writing } = this.app.library.getSnapshot()
    const { user } = this
    const shown = works.get(key)
    const isWriting = writing.has(key)
    // Under a choice on its way nobody sees when the state below it came.
    if (isWriting) {
      if (!this.writingFrom.has(key)) this.writingFrom.set(key, user.from)
      if (shown) this.checkChoices(key, shown)
      return
    }
    const before = this.writingFrom.get(key)
    this.writingFrom.delete(key)
    if (!shown) return
    const text = textOf({ marks: shown.marks, projects: shown.projectIds })
    const past = user.past.map(({ works: all }) => textOf(all.get(key)!))
    if (before !== undefined && text !== this.lastShown.get(key)) {
      expect(past.slice(before), `shown after a write: ${key}`).toContain(text)
      this.lastShown.set(key, text)
    }
    this.isNew(key, text, ({ works: all }) => textOf(all.get(key)!))
  }
  private readonly writingFrom = new Map<WorkKey, number>()

  /** What the user chose last is shown at once, whatever was read meanwhile. */
  private checkChoices(key: WorkKey, shown: LibraryState): void {
    for (const press of this.user.choicesOf(key)) {
      const { change } = press
      const value =
        change.kind === 'mark'
          ? shown.marks[change.mark]
          : change.kind === 'member' && shown.projectIds.includes(change.projectId)
      if ('value' in change && value !== change.value) this.user.isNotShown(press)
    }
  }

  private checkNotes(key: WorkKey): void {
    const snapshot = this.app.library.getSnapshot()
    const list = shownNotes(snapshot, key)
    if (!list) return
    this.isNew(`notes ${key}`, notesText(list), ({ works }) => notesText(works.get(key)!.notes))
    if (!this.isOpen(key)) this.user.reached.add('notes that nobody sees')
    if (!this.isOpen(key) && snapshot.unverified.has(key))
      expect(this.user.mayKeepNotes(key), `old notes that nobody sees: ${key}`).toBe(true)
  }

  /**
   * An old value stays until it is read again. But when the page shows another one, that was true
   * after the last event that made everything doubtful.
   */
  private isNew(name: string, shown: string, of: (facts: Facts) => string): void {
    if (this.lastShown.get(name) === shown) return
    this.lastShown.set(name, shown)
    const { past, from } = this.user
    expect(past.slice(from).map(of), `newly shown: ${name}`).toContain(shown)
  }
  private readonly lastShown = new Map<string, string>()

  /** At the end, when nothing is on its way. */
  checkEnd(): void {
    this.check()
    const { works, projects, unread, writing, status } = this.app.library.getSnapshot()
    expect({ unread, writing: writing.size, phase: status?.phase }).toEqual({
      ...{ unread: false, writing: 0, phase: 'ready' }
    })
    expect(status).toEqual(this.library.status)
    for (const key of KEYS) expect(works.has(key)).toBe(true)
    expect(projects).not.toBeNull()
    this.user.checkEnd()
  }

  /** Every answer arrived and nothing is missing, so the page has what the main process has. */
  private checkSame(): void {
    const { works, projects } = this.app.library.getSnapshot()
    for (const key of KEYS) {
      const { marks, projects: joined, notes: stored } = this.model.work(key)
      const shown = works.get(key)
      if (shown)
        expect({ ...shown, projectIds: [...shown.projectIds].sort() }).toEqual({
          ...{ key, marks, projectIds: [...joined].sort() },
          ...{ noteCount: stored.length, analysisCount: 0 },
          isStored: this.library.stateOf(key).isStored
        })
      const snapshot = this.app.library.getSnapshot()
      const known = snapshot.unverified.has(key) ? null : shownNotes(snapshot, key)
      if (known) expect(known.map(({ id, text }) => ({ id, text }))).toEqual(stored)
    }
    if (!projects) return
    expect(namesText(projects)).toEqual(namesOf(this.model.names))
    const counts = projects.map(({ id, count }) => [id, count])
    expect(new Map(counts as [string, number][])).toEqual(this.model.counts())
  }

  // ---------- The main process

  private write(change: LibraryChange): Promise<Reply<ChangeResult>> {
    const { library, random, trouble, user } = this
    this.onSend(change)
    const press = user.sends(change)
    user.stored.set(press, change)
    if (user.isRepeated(press)) user.reached.add('an addition that is sent again')
    const began = user.tick()
    const onLost = () => {
      if (change.kind === 'add-note') this.lostAdditions.add(change.noteId)
      user.hearsNoEnd(press)
    }
    const onAnswer = (reply: Reply<ChangeResult>) => {
      const { value } = reply
      user.hearsEnd(press, reply, user.hears({ reply, began }, value?.result !== 'failed'))
      if (change.kind === 'add-note' && value?.result !== 'failed')
        this.answeredAdditions.add(change.noteId)
    }
    const failed = () => library.reply<ChangeResult>({ result: 'failed', problem: 'busy' })
    if (random.chance(trouble.busy))
      return this.hold({ execute: failed, isLost: false, onLost, onAnswer })
    // An unknown addition is the case with the most rules.
    const isRisky = change.kind === 'add-note' || change.kind === 'create-project'
    const isLost = random.chance(isRisky ? trouble.lost * 2 : trouble.lost)
    // Half of the lost calls never arrived.
    if (isLost && random.chance(0.5))
      return this.hold({
        execute: () => library.reply<ChangeResult>(null),
        isLost,
        onLost,
        onAnswer
      })
    const execute = () => {
      const reply = library.commit(change)
      const { value } = reply
      if (value?.result === 'done') press.isStored = true
      if (value?.result === 'done' && !this.isRepeated(change)) {
        this.model.apply(change, value.changeId)
        if (value.changeId) this.sent.set(value.changeId, { change, asked: null })
      }
      this.compare()
      return reply
    }
    return this.hold({ execute, isLost, onLost, onAnswer })
  }
  private isRepeated(change: LibraryChange): boolean {
    const id =
      change.kind === 'add-note'
        ? change.noteId
        : change.kind === 'create-project'
          ? change.projectId
          : null
    if (id === null) return false
    const isKnown = this.added.has(id)
    this.added.add(id)
    return isKnown
  }

  private takeBack(id: string): Promise<Reply<ChangeResult>> {
    const { library, random, trouble, user } = this
    const sent = this.sent.get(id)!
    const { change } = sent
    user.sendsUndo(id, change)
    expect(this.undoing, 'one undo at a time').toBe(0)
    this.undoing += 1
    sent.asked ??= user.tick()
    const isWide = change.kind === 'create-project' || change.kind === 'delete-project'
    const isSecond = this.lostOnce === id
    const lost = () => {
      this.lostOnce = null
      user.endsUndo(change)
      const about = 'noteId' in change ? [`notes ${change.key}`] : []
      user.hearsLoss(laneOf(change), about, id, isWide)
      this.unanswered.add(id)
    }
    const onLost = () => {
      this.undoing -= 1
      // The page asks once more by itself, and that answer tells everything.
      if (isSecond || user.isVoid(id)) lost()
      else this.lostOnce = id
    }
    const onAnswer = (reply: Reply<ChangeResult>) => {
      this.undoing -= 1
      const { value } = reply
      user.hears({ reply, began: sent.asked! }, value?.result !== 'failed')
      // A second request that failed says nothing about the request before it.
      if (value?.result === 'failed' && isSecond) return lost()
      this.lostOnce = null
      user.endsUndo(change)
      const isRefused = 'projectId' in change && value?.result === 'refused'
      if (isRefused || (isWide && value?.result === 'done')) user.invalidate(true, true)
    }
    // A second request that is refused is rare, and the most difficult case.
    if (random.chance(isSecond ? trouble.busy * 3 : trouble.busy)) {
      const execute = () => library.reply<ChangeResult>({ result: 'failed', problem: 'busy' })
      return this.hold({ execute, isLost: false, onLost, onAnswer })
    }
    const execute = () => {
      const reply = library.takeBack(id)
      if (!this.takenBack.has(id)) {
        expect(this.model.takeBack(id)).toBe(reply.value?.result === 'done')
        if (reply.value?.result === 'done') this.takenBack.add(id)
      }
      if (reply.value?.result === 'refused') this.unanswered.add(id)
      this.compare()
      return reply
    }
    return this.hold({ execute, isLost: random.chance(trouble.lost), onLost, onAnswer })
  }
  private lostOnce: string | null = null
  private undoing = 0
  get isUndoing(): boolean {
    return this.undoing > 0
  }

  private hold<T>({ execute, isLost, isLate, onLost, onAnswer }: Held<T>): Promise<Reply<T>> {
    const early = isLate ? null : execute()
    return new Promise((resolve, reject) => {
      this.waiting.push({
        release: () => {
          const reply = early ?? execute()
          if (!isLost) {
            onAnswer(reply)
            return resolve(reply)
          }
          onLost()
          reject(new Error('lost'))
        }
      })
    })
  }

  /** The synthetic library must have what the model has, in every work. */
  private compare(): void {
    const { library, model, user } = this
    for (const key of KEYS) {
      const { marks, projectIds } = library.stateOf(key)
      const { notes } = library.works.get(key) ?? { notes: [] }
      expect({ marks, projects: [...projectIds].sort() }).toEqual({
        ...{ marks: model.work(key).marks, projects: [...model.work(key).projects].sort() }
      })
      expect(notes.map(({ id, text }) => ({ id, text }))).toEqual(model.work(key).notes)
      for (const { id, text } of model.work(key).notes)
        this.everWritten.set(id, (this.everWritten.get(id) ?? new Set()).add(text))
    }
    expect(library.projectNames).toEqual(model.names)
    for (const [id, name] of model.names)
      user.names.set(id, (user.names.get(id) ?? new Set()).add(name))
    user.past.push(model.facts())
  }
}
type LibraryState = NonNullable<ReturnType<LibrarySnapshot['works']['get']>>

const outsideOf = ({ status }: Pick<FakeLibrary, 'status'>): number =>
  status.phase === 'ready' ? status.outside : -1

const namesText = (projects: readonly { readonly id: string; readonly name: string }[]): string =>
  JSON.stringify(projects.map(({ id, name }) => `${id} ${name}`).sort())
const namesOf = (names: ReadonlyMap<string, string>): string =>
  namesText([...names].map(([id, name]) => ({ id, name })))
const notesText = (notes: readonly { readonly id: string; readonly text: string }[]): string =>
  JSON.stringify(notes.map(({ id, text }) => [id, text]))
const textOf = (work: {
  readonly marks: Readonly<Record<WorkMark, boolean>>
  readonly projects: readonly string[]
}): string => {
  const { saved, queued, read, dismissed } = work.marks
  return JSON.stringify([saved, queued, read, dismissed, [...work.projects].sort()])
}
