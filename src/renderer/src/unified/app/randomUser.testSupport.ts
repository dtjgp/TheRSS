import { expect } from 'vitest'
import type {
  ChangeResult,
  LibraryChange,
  LibraryEntry,
  Reply,
  WorkKey,
  WorkMark
} from '../../../../shared/library'
import { libraryCopy, messageCopy } from '../copy/common'

/**
 * What the page must do for what the user pressed. Written from the rules for the user: which
 * request may go out, for which work, what may be concluded from an answer, which message may be
 * shown and which change may be taken back. It never asks the page and calls no part of the store.
 */

/** Everything that is stored at one moment. */
export interface Facts {
  readonly works: ReadonlyMap<
    WorkKey,
    {
      readonly marks: Readonly<Record<WorkMark, boolean>>
      readonly projects: readonly string[]
      readonly notes: readonly { readonly id: string; readonly text: string }[]
    }
  >
  readonly names: ReadonlyMap<string, string>
}

/** One press of the user that means a change. `noteId` is empty for a new note. */
export interface Press {
  readonly change: LibraryChange
  readonly at: number
  /** The press whose place in the lane this one has; its own `at` for a new place. */
  place: number
  /** The other place that it can have, because the choice before it can be gone. 0: there is none. */
  otherPlace: number
  /** True for the request of this press. */
  readonly isFor: (change: LibraryChange) => boolean
  end: 'waiting' | 'sent' | 'stored' | 'busy' | 'lost' | 'over' | Refusal
  sentAt: number
  /** The number of the state from before the request. */
  from: number
  changeId: string | null
  /** The main process executed it, whether the page knows that or not. */
  isStored: boolean
}
type Refusal = Extract<ChangeResult, { result: 'refused' }>['reason']
interface UndoPress {
  readonly id: string
  readonly at: number
}

const REFUSED: Readonly<Record<Refusal, readonly string[]>> = {
  unchanged: [],
  dismissed: [libraryCopy.refused.dismissed],
  duplicate: [libraryCopy.refused.duplicate],
  conflict: [libraryCopy.refused.conflict],
  stale: [libraryCopy.refused.conflict],
  limit: [libraryCopy.refused.noteLimit, libraryCopy.refused.projectLimit],
  missing: [
    libraryCopy.refused.missingProject,
    libraryCopy.refused.missingWork,
    libraryCopy.refused.missingNoteWork
  ]
}
const UNKNOWN = [libraryCopy.unknown, libraryCopy.unknownAddition]
const UNDO_FAILED = [
  ...[libraryCopy.undoFailed, libraryCopy.undoLost, libraryCopy.undoStale, messageCopy.undoBusy]
]

/** The writes of one work go one after another, and so do those of a project alone. */
export const laneOf = (change: LibraryChange): string => {
  if (change.kind === 'create-project') return change.first?.key ?? change.projectId
  return 'key' in change ? change.key : change.projectId
}
/** The user has one choice for each of these, and only the last one counts. */
const slotOf = (change: LibraryChange): string | null =>
  change.kind === 'mark'
    ? change.mark
    : change.kind === 'member'
      ? `project ${change.projectId}`
      : null
const isDismissal = ({ change }: Press) => change.kind === 'mark' && change.mark === 'dismissed'
const isAddition = ({ kind }: LibraryChange) => kind === 'add-note' || kind === 'create-project'

const stateName = (key: string) => `state ${key}`
const notesName = (key: string) => `notes ${key}`
const PROJECTS = 'projects'

/** What the user looked at when choosing this. An addition is stored once in any case. */
function basisOf(change: LibraryChange): string | null {
  if (isAddition(change)) return null
  if ('noteId' in change) return notesName(change.key)
  return 'key' in change ? stateName(change.key) : PROJECTS
}

/** What must be read to know what became of a change. */
function partsOf(change: LibraryChange): string[] {
  const { first = null } = change.kind === 'create-project' ? change : {}
  const key = first?.key ?? ('key' in change ? change.key : null)
  return [
    ...(key ? [stateName(key)] : []),
    ...(key && 'noteId' in change ? [notesName(key)] : []),
    ...('projectId' in change ? [PROJECTS] : [])
  ]
}

/** Everything that an answer of the main process tells about. */
function namesIn(value: unknown): Set<string> {
  const names = new Set<string>()
  const visit = (part: unknown, name = ''): void => {
    if (name === 'projects' && Array.isArray(part)) names.add(PROJECTS)
    if (typeof part !== 'object' || part === null) return
    if ('marks' in part && 'key' in part) names.add(stateName(String(part.key)))
    // Without a note there is nothing more to read about them.
    if ('noteCount' in part && 'key' in part && part.noteCount === 0)
      names.add(notesName(String(part.key)))
    if ('count' in part && 'name' in part) names.add(PROJECTS)
    for (const [inner, content] of Object.entries(part)) visit(content, inner)
  }
  visit(value)
  if (typeof value === 'object' && value !== null && 'notes' in value && value.notes !== null)
    for (const name of [...names])
      if (name.startsWith('state ')) names.add(notesName(name.slice('state '.length)))
  return names
}

/** Does the library have what this change wants? */
export function isTrueIn(facts: Facts, change: LibraryChange): boolean {
  const name = 'projectId' in change ? facts.names.get(change.projectId) : undefined
  if (!('key' in change)) {
    if (change.kind === 'delete-project') return name === undefined
    return change.kind === 'rename-project' ? name === change.name : name !== undefined
  }
  const { marks, projects, notes } = facts.works.get(change.key)!
  if (change.kind === 'mark') return marks[change.mark] === change.value
  if (change.kind === 'member') return projects.includes(change.projectId) === change.value
  const note = notes.find(({ id }) => id === change.noteId)
  if (change.kind === 'delete-note') return note === undefined
  return change.kind === 'edit-note' ? note?.text === change.text : note !== undefined
}

export interface Answer {
  readonly reply: Reply<unknown>
  /** When its call began. */
  readonly began: number
  /** What was asked for. An empty answer tells about it too. */
  readonly about?: readonly string[]
}

export class RandomUser {
  /** Everything that was ever true, in its order. */
  readonly past: Facts[] = []
  readonly names = new Map<string, Set<string>>()
  /** From this place in `past` on, a value counts now. */
  from = 0
  /** The same since the last change of everything. */
  private clock = 0
  private countsSince = 0
  private wideSince = 0
  private outside: number | null = null
  /** The number of the newest answer about each thing that counted. */
  private readonly numbers = new Map<string, number>()
  /** When the last call began whose answer could count, also if the page wanted a newer one. */
  private readonly looks = new Map<string, number>()
  /** The last time that a read or a write of this had no useful answer. */
  private readonly trouble = new Map<string, number>()

  presses: Press[] = []
  private undoPresses: UndoPress[] = []
  /** The lanes with a request on its way. */
  private readonly sending = new Set<string>()
  /** The last write of a lane has its answer, and the page can still read what became of it. */
  private readonly closing = new Map<string, Press>()
  /** The last write of a busy lane that had no answer. */
  private readonly lost = new Map<string, Press>()
  /** Answers to a press that sends nothing. */
  private aside: readonly string[] = []

  /**
   * The action that the message bar belongs to. Two actions can have the same text, so this is the
   * oldest and the newest that it can be.
   */
  private toldAt = 0
  private toldUntil = 0
  private newestSeq = 0
  private readonly voided = new Set<string>()
  /** The change that must be offered now, because nothing speaks against it. */
  private due: string | null = null

  /** The rare cases that really happened, so that a test can ask for them. */
  readonly reached = new Set<
    | 'a read from before an event with a number from after it'
    | 'a choice that waits while its work becomes unknown'
    | 'an addition that is sent again'
    | 'an undo that is sent again'
    | 'a receipt that is older than what is known'
    | 'a change of the source'
    | 'notes that nobody sees'
    | 'a search'
    | 'a project with its first paper'
    | 'a newer press that was stored first'
  >()

  tick = (): number => ++this.clock

  // ---------- What counts

  /**
   * Nothing from before this moment counts any more. With `isAfterUse` the answer that brought it was
   * used before, so what it says can still be shown now.
   */
  invalidate(isWide: boolean, isAfterUse = false): void {
    this.countsSince = this.tick()
    if (this.presses.some(({ end, change }) => end === 'waiting' && slotOf(change)))
      this.reached.add('a choice that waits while its work becomes unknown')
    if (isWide) this.wideSince = this.clock
    this.nextFrom = Math.max(0, this.past.length - 1)
    if (!isAfterUse) this.from = this.nextFrom
  }
  /** The next step begins. */
  goOn(): void {
    this.from = this.nextFrom
  }
  private nextFrom = 0

  hearsLoss(lane: string, about: readonly string[], kept: string | null, isWide: boolean): void {
    this.voidAll(kept)
    this.invalidate(isWide)
    for (const name of [lane, ...about]) this.trouble.set(name, this.clock)
  }

  /**
   * An answer reaches the page. True when all of it may be used. With `isStored` it is the receipt
   * of a write or of an undo, so everything older is out of date in any case.
   */
  hears({ reply, began, about = [] }: Answer, isStored = false): boolean {
    const { seq, status, value } = reply
    const names = new Set([...about, ...namesIn(value)])
    if (status.phase === 'ready') {
      if (this.outside !== null && status.outside > this.outside) {
        this.voidAll(null)
        this.invalidate(true)
      }
      this.outside = Math.max(this.outside ?? 0, status.outside)
    }
    const isOfNow =
      status.phase === 'ready' && status.outside === this.outside && began >= this.countsSince
    const isUseful = isOfNow && [...names].every((name) => seq >= (this.numbers.get(name) ?? 0))
    for (const name of names) {
      if (isOfNow) this.looks.set(name, Math.max(began, this.looks.get(name) ?? 0))
      if (isUseful || isStored) this.numbers.set(name, Math.max(seq, this.numbers.get(name) ?? 0))
      if (!isUseful) this.trouble.set(name, this.tick())
    }
    return isUseful
  }
  hearsNothing(names: readonly string[]): void {
    for (const name of names) this.trouble.set(name, this.tick())
  }

  isFromBefore = (began: number): boolean => began < this.countsSince
  private isCertain(name: string, since = this.countsSince): boolean {
    return (this.looks.get(name) ?? -1) >= since
  }
  /** Notes that nobody looks at are kept only while nobody else can have changed them. */
  mayKeepNotes(key: WorkKey): boolean {
    return [notesName(key), stateName(key)].some((name) => this.isCertain(name, this.wideSince))
  }

  // ---------- What the user does

  press(change: LibraryChange, isFor?: Press['isFor']): Press {
    const text = JSON.stringify(change)
    const at = this.tick()
    const pressed: Press = {
      ...{ change, at, place: at, otherPlace: 0 },
      ...{ end: 'waiting', sentAt: 0, from: 0, changeId: null },
      ...{
        isStored: false,
        isFor: isFor ?? ((sent) => JSON.stringify(sent) === text)
      }
    }
    const lane = laneOf(change)
    const waiting = this.waitingIn(lane)
    const slot = slotOf(change)
    const old = slot && waiting.findLast((other) => slotOf(other.change) === slot)
    const after = old ? waiting.slice(waiting.indexOf(old) + 1) : []
    // Nothing of it was sent yet, so the new one has the place of the old one. A dismissed work takes no other choice, so nothing moves across a dismissal.
    if (old && !after.some(isDismissal) && (!isDismissal(pressed) || after.length === 0)) {
      old.end = 'over'
      pressed.place = old.place
      // With nothing on its way, the page leaves out what is stored already and says nothing. Then
      // the new one has a place of its own, and nobody can see that from outside.
      const first = waiting.slice(0, waiting.indexOf(old) + 1)
      const canBeGone = !this.sending.has(lane) && first.every((it) => this.isTrueNow(it.change))
      pressed.otherPlace = canBeGone ? at : old.otherPlace
      this.presses[this.presses.indexOf(old)] = pressed
    } else this.presses.push(pressed)
    return pressed
  }
  /** A press that sends nothing, with the answer that the user may get at once. */
  pressInVain(texts: readonly string[], press: () => void, isAction = false): void {
    this.aside = texts
    press()
    this.aside = []
    // Its message is the newest one now, so the end of an earlier action stays away from the bar.
    if (isAction) this.toldUntil = this.tick()
  }
  pressUndo(id: string): void {
    this.undoPresses.push({ id, at: this.tick() })
  }

  private waitingIn(lane: string): Press[] {
    return this.presses.filter(({ end, change }) => end === 'waiting' && laneOf(change) === lane)
  }

  // ---------- What the page sends

  sends(change: LibraryChange): Press {
    const lane = laneOf(change)
    expect(this.sending, 'two writes of one work at a time').not.toContain(lane)
    if (change.kind === 'create-project' && change.first)
      this.reached.add('a project with its first paper')
    const waiting = this.waitingIn(lane)
    const sent = waiting.find(({ isFor }) => isFor(change))
    expect(sent, `a request that nobody made: ${JSON.stringify(change)}`).toBeDefined()
    for (const other of waiting.slice(0, waiting.indexOf(sent!)))
      if (other.otherPlace > sent!.place) this.moveBack(other)
      else this.giveUp(other)
    const basis = basisOf(change)
    if (basis) expect(this.isCertain(basis), `sent without a look at ${basis}`).toBe(true)
    this.sending.add(lane)
    this.closing.delete(lane)
    Object.assign(sent!, { end: 'sent', sentAt: this.tick(), from: this.past.length - 1 })
    return sent!
  }

  /** What was sent first shows that this one has its other place. It must still be sent. */
  private moveBack(press: Press): void {
    Object.assign(press, { place: press.otherPlace, otherPlace: 0 })
    const others = this.presses.filter((other) => other !== press)
    const next = others.findIndex(({ place }) => place > press.place)
    this.presses = others.toSpliced(next < 0 ? others.length : next, 0, press)
  }
  private isTrueNow(change: LibraryChange): boolean {
    return slotOf(change) !== null && this.past.slice(this.from).some((it) => isTrueIn(it, change))
  }
  /** A choice that is not sent is either true already, or the user was told of a failure. */
  private giveUp(press: Press): void {
    const { change, at } = press
    if (!this.isTrueNow(change)) {
      const before = this.lost.get(laneOf(change))
      const names = [laneOf(change), stateName(laneOf(change)), basisOf(change) ?? '']
      // Nobody could read what became of the write before it.
      const isUnknown =
        before !== undefined &&
        partsOf(before.change).some((name) => (this.trouble.get(name) ?? 0) > before.sentAt)
      const what = JSON.stringify(change)
      expect(
        isUnknown || names.some((name) => (this.trouble.get(name) ?? 0) > at),
        `not sent without a reason: ${what}`
      ).toBe(true)
      const isSilent = change.kind === 'mark' && change.by === 'opening'
      if (slotOf(change) && !isSilent)
        expect(this.toldUntil, `not sent without a word: ${what}`).toBeGreaterThanOrEqual(at)
    }
    press.end = 'over'
  }
  /** The choices for this work that the page must show, because their end is not known. */
  choicesOf(key: WorkKey): readonly Press[] {
    return this.presses.filter(({ end, change }, at) => {
      if (laneOf(change) !== key || (end !== 'waiting' && end !== 'sent')) return false
      const slot = slotOf(change)
      const isLast = !this.presses.slice(at + 1).some((later) => {
        return (
          later.end === 'waiting' && laneOf(later.change) === key && slotOf(later.change) === slot
        )
      })
      return slot !== null && isLast
    })
  }
  /** The user has just decided about this mark, and the end of that is not known yet. */
  isDeciding(key: WorkKey, mark: WorkMark): boolean {
    const last = this.closing.get(key)
    return [...this.choicesOf(key), ...(last ? [last] : [])].some(
      ({ change }) => change.kind === 'mark' && change.mark === mark
    )
  }
  /** Nobody can say from outside which of two choices the page still has. */
  isUnclear(key: WorkKey): boolean {
    const waiting = this.waitingIn(key)
    // After a write without an answer the page can also have given up what waited behind it.
    return (this.closing.has(key) || this.lost.has(key)) && waiting.length > 0
  }
  /** The page gave this choice up although something else of the work is still on its way. */
  isNotShown(press: Press): void {
    expect(press.end, `not shown, but sent: ${JSON.stringify(press.change)}`).toBe('waiting')
    this.giveUp(press)
  }

  /** The page has told the caller how this ended. */
  hasEnded(press: Press): void {
    if (press.end === 'waiting') this.giveUp(press)
  }
  /** Nothing of this lane is on its way, so nothing may still wait there. */
  isIdle(lane: string): void {
    expect(this.sending, 'the page forgot its request').not.toContain(lane)
    for (const press of this.waitingIn(lane)) this.giveUp(press)
    this.closing.delete(lane)
    this.lost.delete(lane)
  }

  sendsUndo(id: string, change: LibraryChange): void {
    expect(
      this.undoPresses.map((press) => press.id),
      'an undo that nobody asked for'
    ).toContain(id)
    expect(this.voided, 'the number of an undo that is gone').not.toContain(id)
    if (this.undoing === id) this.reached.add('an undo that is sent again')
    const lane = laneOf(change)
    if (this.sending.has(lane)) expect(this.undoing, 'two writes of one work at a time').toBe(id)
    this.sending.add(lane)
    this.undoing = id
  }
  private undoing: string | null = null
  endsUndo(change: LibraryChange): void {
    this.sending.delete(laneOf(change))
    this.undoing = null
  }
  isVoid = (id: string): boolean => this.voided.has(id)

  // ---------- What the page hears of its writes

  /** The receipt of a write arrives; `isUseful` when what it says of the library may be used. */
  hearsEnd(press: Press, { seq, value }: Reply<ChangeResult>, isUseful: boolean): void {
    if (!isUseful) this.reached.add('a receipt that is older than what is known')
    this.closing.set(laneOf(press.change), press)
    this.sending.delete(laneOf(press.change))
    if (!value || value.result === 'failed') {
      press.end = 'busy'
      this.trouble.set(laneOf(press.change), this.tick())
      return
    }
    if (value.result === 'refused') {
      press.end = value.reason
      return
    }
    press.end = 'stored'
    const { changeId } = value
    press.changeId = changeId
    if (press.change.kind === 'delete-project') this.invalidate(true, true)
    if (changeId === null) return
    if (seq < this.newestSeq) {
      this.voided.add(changeId)
      return
    }
    this.newestSeq = seq
    this.voidAll(changeId)
    this.voided.delete(changeId)
    this.received.add(changeId)
    this.due = isUseful && press.at >= this.toldUntil ? changeId : null
  }
  private readonly received = new Set<string>()
  hearsNoEnd(press: Press): void {
    const { change } = press
    press.end = 'lost'
    this.closing.set(laneOf(change), press)
    this.lost.set(laneOf(change), press)
    this.sending.delete(laneOf(change))
    const isWide = change.kind === 'delete-project' || change.kind === 'create-project'
    this.hearsLoss(laneOf(change), [basisOf(change) ?? ''], null, isWide)
  }

  private voidAll(kept: string | null): void {
    for (const id of this.received) if (id !== kept) this.voided.add(id)
    if (this.due !== kept) this.due = null
  }

  // ---------- What the page shows

  /** A new message. Its button takes back `undoId`. */
  told(text: string, undoId: string | null): void {
    if (this.aside.includes(text)) return
    const orders = [
      ...this.presses.flatMap((press) => (this.maySay(press, text) ? [press.at] : [])),
      ...this.undoPresses.flatMap(({ id, at }) => (this.mayTellUndo(id, text) ? [at] : []))
    ].filter((order) => order >= this.toldAt)
    expect(orders.length, `a message of nothing or of an old action: “${text}”`).toBeGreaterThan(0)
    this.toldAt = Math.min(...orders)
    this.toldUntil = Math.max(...orders)
    if (undoId === null) {
      const pressed = this.presses.filter((it) => orders.includes(it.at))
      const [only, ...others] = pressed
      const last = this.presses.find(({ changeId }) => changeId === this.due)
      // The only good reason to take the undo of the last change away: a later press is told whose
      // change was stored before it. No failure and no new note is one, whatever its words are.
      const isStoredFirst = ({ at, changeId }: Press) =>
        last !== undefined && at > last.at && changeId !== null && this.voided.has(changeId)
      if (pressed.some(isStoredFirst)) this.due = null
      if (others.length > 0 || !only?.changeId || !this.voided.has(only.changeId)) return
      // Certainly the message of a press whose change was stored first. The undo of every older
      // press goes with it; a newer press can have its receipt already, and it is told next.
      this.reached.add('a newer press that was stored first')
      const older = this.presses.filter(({ at }) => at < only.at).map(({ changeId }) => changeId)
      for (const id of this.received) if (older.includes(id)) this.voided.add(id)
      return
    }
    expect(this.voided, 'the button of a change that is gone').not.toContain(undoId)
    const press = this.presses.find(({ changeId }) => changeId === undoId)
    if (UNDO_FAILED.includes(text)) return
    expect(press && this.maySay(press, text), `“${text}” with the button of another change`).toBe(
      true
    )
    this.announced.add(press!)
  }
  /** The presses whose own message was shown with its button. Their end is told only once. */
  private readonly announced = new Set<Press>()

  /** An undo that was done names the change of its own number, and no other one. */
  private mayTellUndo(id: string, text: string): boolean {
    if (UNDO_FAILED.includes(text)) return true
    const press = this.presses.find(({ changeId }) => changeId === id)
    return press !== undefined && this.undoneTexts(press).includes(text)
  }
  private undoneTexts(press: Press): string[] {
    const { change } = press
    const named = (id: string) => [...(this.names.get(id) ?? [])]
    if (change.kind === 'mark' && change.mark === 'dismissed' && change.value)
      return ['已撤销：已忽略']
    if (change.kind === 'edit-note') return ['已撤销：已修改摘记']
    if (change.kind === 'delete-project')
      return named(change.projectId).map((name) => `已撤销：已删除项目 ${name}`)
    return this.doneTexts(press).map((text) => `已撤销：${text}`)
  }

  private maySay(press: Press, text: string): boolean {
    const { end, change, from } = press
    if (this.announced.has(press)) return false
    const isStored = this.presses.some(
      (other) => other.isStored && (other === press || this.isSameAddition(other, press))
    )
    // What came true after the request, by whomever.
    const later = this.past.slice(from + (isStored ? 1 : 0))
    const wanted = this.stored.get(press) ?? change
    const isTrue = isStored || (!isAddition(change) && later.some((it) => isTrueIn(it, wanted)))
    const isLeft = later.some((it) => !isTrueIn(it, wanted))
    const done = [
      ...(isTrue ? this.doneTexts(press) : []),
      ...(isTrue && isLeft
        ? [isAddition(change) ? libraryCopy.deletedLater : libraryCopy.changedLater]
        : [])
    ]
    const isRepeated = this.isRepeated(press)
    switch (end) {
      case 'waiting':
        // The message can be about the write before it, and then it is about both.
        return (
          text === libraryCopy.notSaved ||
          (this.closing.get(laneOf(change))?.end === 'lost' && UNKNOWN.includes(text))
        )
      case 'sent':
      case 'over':
        return false
      case 'stored':
        // A creation that was stored before changed nothing now. Only a deletion after it is news.
        if (change.kind === 'create-project' && press.changeId === null)
          return isLeft && text === libraryCopy.deletedLater
        return done.includes(text)
      case 'busy':
        return isRepeated
          ? [...UNKNOWN, ...done].includes(text)
          : text === libraryCopy.notSaved || (isAddition(change) && UNKNOWN.includes(text))
      case 'lost':
        // It was looked for, and that was told, before the same request went out again.
        if (this.wasSentAgain(press)) return false
        return (
          [...done, ...UNKNOWN].includes(text) ||
          ((!isStored || isLeft) &&
            [libraryCopy.notSaved, ...REFUSED.conflict, ...REFUSED.missing].includes(text))
        )
      default:
        return REFUSED[end].includes(text)
    }
  }
  /** The same note was sent before, and nobody knows what became of that request. */
  isRepeated(press: Press): boolean {
    const { at } = press
    return this.presses.some((other) => other.at < at && this.isSameAddition(other, press))
  }
  private wasSentAgain(press: Press): boolean {
    return this.presses.some(
      (other) =>
        other.at > press.at &&
        !['waiting', 'over'].includes(other.end) &&
        this.isSameAddition(other, press)
    )
  }
  private isSameAddition(one: Press, other: Press): boolean {
    return isAddition(other.change) && this.idOf(one) !== '' && this.idOf(one) === this.idOf(other)
  }
  private idOf(press: Press): string {
    const change = this.stored.get(press) ?? press.change
    if (change.kind === 'add-note') return change.noteId
    return change.kind === 'create-project' ? change.projectId : ''
  }
  /** The request with the number that the page chose. */
  readonly stored = new Map<Press, LibraryChange>()

  private doneTexts({ change, from }: Press): string[] {
    const named = (id: string) => [...(this.names.get(id) ?? [])]
    switch (change.kind) {
      case 'mark':
        return [libraryCopy.marks[change.mark][change.value ? 'on' : 'off']]
      case 'member':
        return named(change.projectId).map((name) => libraryCopy.member(name, change.value))
      case 'create-project':
        // Without a receipt it can find its project with another name. It says none from before that.
        return this.past.slice(from).flatMap(({ names }) => {
          const name = names.get(change.projectId)
          return name === undefined ? [] : [libraryCopy.projectCreated(name)]
        })
      case 'rename-project':
        return [libraryCopy.projectRenamed(change.name)]
      case 'delete-project':
        return named(change.projectId).map(libraryCopy.projectDeleted)
      case 'delete-note':
        return [libraryCopy.noteRemoved]
      default:
        return [libraryCopy.noteSaved]
    }
  }

  /** After every step. `offered` is the change that the button and the command take back. */
  checkUndo(offered: string | null): void {
    const { due } = this
    if (due && !this.undoPresses.some(({ id }) => id === due))
      expect(offered, 'the last change can be taken back').toBe(due)
    if (offered === null) return
    expect(this.received, 'offered without a receipt').toContain(offered)
    expect(this.voided, 'offered, but gone').not.toContain(offered)
  }

  checkEnd(): void {
    for (const { change } of this.presses.filter(({ end }) => end === 'waiting'))
      this.isIdle(laneOf(change))
    expect([...this.sending]).toEqual([])
  }

  /** Every answer arrived. The last thing that the user did has been answered on the page. */
  checkTold(): void {
    const last = this.presses.findLast(({ end }) => end !== 'over' && end !== 'waiting')
    if (!last) return
    const { change, end, changeId, at } = last
    const isSilent =
      (change.kind === 'mark' && change.by === 'opening') ||
      ['unchanged', 'conflict', 'missing'].includes(end) ||
      (end === 'stored' && changeId === null) ||
      end === 'lost' ||
      !('key' in change)
    const isReplaced = this.presses.some(
      (other) => other.at > at && slotOf(other.change) === slotOf(change)
    )
    if (!isSilent && !isReplaced)
      expect(this.toldUntil, `no word about ${JSON.stringify(change)}`).toBeGreaterThanOrEqual(at)
  }
}

/** The places of a search that show a saved record. */
export const searchOf = (entries: readonly LibraryEntry[]) => ({
  groups: [
    {
      group: 'saved' as const,
      hits: entries.map((entry) => ({
        ...{ kind: 'work' as const, entry, origin: { kind: 'work' as const }, found: [] }
      })),
      more: false
    }
  ],
  index: { state: 'done' as const, done: 0, total: 0 }
})
