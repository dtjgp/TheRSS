import type {
  ChangeResult,
  LibraryApi,
  LibraryChange,
  LibraryStatus,
  Project,
  Reply,
  WorkKey,
  WorkMark,
  WorkState
} from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { contentOf, KnownLibrary } from './libraryKnown'
import { Lane, isChosen, withChoice, workOf, type Entry } from './libraryLane'
import { LibraryReads, needsOf, partsOf, type ReadLibrary } from './libraryReads'
import {
  afterOf,
  doneMessage,
  isStateOf,
  isTakenBack,
  laterText,
  liveText,
  refusalText,
  resultAfterLoss,
  undoneMessage,
  type ReadAgain
} from './libraryResults'
import { Reversals, type Reversal } from './libraryUndo'
import type { LibrarySnapshot, LibraryStore, SharedLibraryStore, WorkRef } from './libraryStore'
import type { Messenger } from './messages'
import { Published, type Observable } from './observable'
import { confirmedDeletion, type Condition } from './projectDeletion'
import type { UndoOutcome, UndoSlot } from './undo'

export type {
  LibrarySnapshot,
  LibraryStore,
  NoteChange,
  ProjectChange,
  ServiceLibrary,
  SharedLibraryStore,
  StoreChange,
  WorkRef
} from './libraryStore'

export interface LibraryDeps extends Messenger {
  readonly api: LibraryApi | undefined
  readonly undo: UndoSlot
  /** Hears the begin of every write and, by the returned function, its end. An undo is a write. */
  readonly watch?: (change: LibraryChange) => (result: ChangeResult | 'unknown') => void
  /** Another operation reads the saved record of this work and acts on it; a mark waits for it. */
  readonly checking?: (key: WorkKey) => Promise<unknown> | null
  /** Nothing may be written now. The controls are off then, so this only holds what they miss. */
  readonly isPaused?: () => boolean
}

interface Write extends Entry, Condition {
  /** Which action of the user this is, for its message. */
  readonly action: number
  readonly project?: Project
  readonly onUndo?: ((outcome: UndoOutcome) => void) | undefined
  readonly settle?: (result: ChangeResult | 'unknown') => void
}
interface Outcome {
  readonly result: ChangeResult | 'unknown'
  /** What the library has now of all that the change names; null when that is unknown. */
  readonly now: ReadAgain | null
  /** Nothing else has happened since the request went out. */
  readonly isTaken: boolean
}

const OWNER = 'library'
/** The channel of the answers to writes and undos. */
const RECEIPT = 'receipt'
const NO_WORKS: ReadonlySet<WorkKey> = new Set()
const FAILED: ChangeResult = { result: 'failed', problem: 'storage' }
const NO_INTERFACE: LibraryStatus = { phase: 'failed', problem: 'other', fault: null }

/**
 * Three parts hold the state. `known` has the confirmed values and decides which reply is too old.
 * `reads` reads them and registers what had no answer. `reversals` has the changes that can be taken
 * back, by their numbers. This class sends the writes and draws the conclusions. Every reply, also a
 * receipt, enters by `take`.
 */
class DefaultLibraryStore implements SharedLibraryStore {
  private readonly known: KnownLibrary
  private readonly reads: LibraryReads
  private readonly reversals = new Reversals()
  private readonly lanes = new Map<string, Lane<Write>>()
  /** Certain failures by lane and slot: the state is only confirmed again by a later reply. */
  private readonly failures = new Map<string, number>()
  private relist = 0
  /** What a new generation needs. It runs after the reply that brought it was handled. */
  private follow: (() => void) | null = null
  /**
   * The repetition that the user asked for. A new generation ends it, because the answers that it
   * waits for do not count any more; but not when its own answer to the start began that generation.
   */
  private retrying: { isStarting: boolean } | null = null
  private isRetryLost = false
  /** The number of the newest change that had an undo. */
  private undoSeq = 0
  private depth = 0
  private readonly published: Published<LibrarySnapshot>
  readonly subscribe: Observable<LibrarySnapshot>['subscribe']
  readonly getSnapshot: Observable<LibrarySnapshot>['getSnapshot']

  constructor(private readonly deps: LibraryDeps) {
    this.known = new KnownLibrary(deps.api ? null : NO_INTERFACE)
    this.reads = new LibraryReads({
      known: this.known,
      read: this.read,
      canRead: () => this.known.status?.phase !== 'failed',
      batch: (step) => this.batch(step)
    })
    this.published = new Published<LibrarySnapshot>({
      status: this.known.status,
      unread: false,
      works: new Map(),
      notes: new Map(),
      unverified: NO_WORKS,
      projects: null,
      relist: 0,
      generation: 0,
      writing: NO_WORKS,
      isWriting: false
    })
    this.subscribe = this.published.subscribe
    this.getSnapshot = this.published.getSnapshot
  }

  readonly start = (): void => void this.reads.readProjects()

  /** Without an answer nothing is lost: the next focus or the next call asks again. */
  readonly focused = (): void => void this.read('status', (api) => api.open(false))

  readonly sourceChanged = (): void => this.batch(() => this.begin(false))

  readonly keepNotes = (key: WorkKey): (() => void) => {
    const release = this.known.keepNotes(key)
    return () => this.batch(release)
  }

  // ---------- Replies

  readonly read: ReadLibrary = async (channel, call, isWanted) => {
    const { api } = this.deps
    if (!api) return 'failed'
    const since = this.known.generation
    const reply = await call(api).catch(() => null)
    if (!reply) return 'failed'
    let isAdopted = false
    this.batch(() => (isAdopted = this.take(channel, reply, since, isWanted)))
    if (!isAdopted) return 'refused'
    // Null stands for “not ready” in every reply, but for “nothing stored” in a ready detail.
    return reply.status.phase === 'ready' ? { value: reply.value! } : 'failed'
  }

  /**
   * The only entrance of a reply. First comes the signal that another process has written, which
   * brings no value. Then the whole reply is adopted or nothing of it.
   */
  private take(
    channel: string,
    reply: Reply<unknown>,
    since: number,
    isWanted: () => boolean = () => true
  ): boolean {
    const { known } = this
    if (known.hears(reply.status)) {
      this.withdrawUndo()
      this.begin()
    }
    const content = reply.status.phase === 'ready' ? contentOf(channel, reply.value) : {}
    if (!known.canAdopt(channel, reply, since, content) || !isWanted()) return false
    const { hasFailed } = known
    known.adopt(channel, reply, content)
    if (known.status?.phase === 'ready') this.isRetryLost = false
    this.reads.found([
      ...(content.works ?? []).map(({ key }) => `state:${key}` as const),
      ...(content.projects ? ['projects' as const] : []),
      ...(content.notes && channel !== RECEIPT ? [`detail:${content.notes.key}` as const] : [])
    ])
    // Nothing that was read before the failure counts any more.
    if (hasFailed && !known.hasFailed) this.begin()
    return true
  }

  /**
   * A receipt proves that its change happened. What it says of the library counts only like a read
   * that began with the request, else the named parts are read again. False: they are.
   */
  private takeReceipt(change: LibraryChange, reply: Reply<ChangeResult>, since: number): boolean {
    const { value } = reply
    const isTaken = this.take(RECEIPT, reply, since)
    if (!value || value.result === 'failed' || (isTaken && isStateOf(change, value))) return isTaken
    for (const name of partsOf(change)) this.known.doubt(name, reply.seq)
    return false
  }

  /** Ends the generation, and everything is read again. For `isWide` see `KnownLibrary`. */
  private begin(isWide = true): void {
    this.known.begin(isWide)
    this.relist += 1
    if (!this.retrying?.isStarting) this.retrying = null
    this.follow = () => this.reads.readEverything()
  }

  // ---------- What the pages ask for

  readonly request = (keys: readonly WorkKey[], again = false): void =>
    this.reads.request(keys, again)

  readonly readWork: SharedLibraryStore['readWork'] = (key, isWanted) =>
    this.reads.readWork(key, isWanted)

  readonly setMark = (
    { key, origin }: WorkRef,
    mark: WorkMark,
    value: boolean,
    by: 'user' | 'opening'
  ): void => {
    const state = this.stateToChange(key)
    if (!state) return
    const slot = `mark:${mark}` as const
    if (by === 'opening') {
      // A choice of the user that is still on its way decides.
      if (state.marks[mark] || this.lanes.get(key)?.all.some((entry) => entry.slot === slot)) return
    } else if (state.marks.dismissed && (mark === 'saved' || mark === 'queued')) {
      this.refuseDismissed()
      return
    }
    this.add(key, { slot, change: { kind: 'mark', key, origin, mark, value, by } })
  }

  readonly setMember = ({ key, origin }: WorkRef, project: Project, value: boolean): void => {
    const state = this.stateToChange(key)
    if (!state) return
    if (state.marks.dismissed) {
      this.refuseDismissed()
      return
    }
    const { id: projectId } = project
    this.add(key, {
      slot: `project:${projectId}`,
      project,
      change: { kind: 'member', key, origin, projectId, value }
    })
  }

  readonly change: SharedLibraryStore['change'] = (change, onUndo) =>
    new Promise((settle) => {
      if (this.deps.isPaused?.()) settle(FAILED)
      else this.add(laneOf(change), { slot: null, change, onUndo, settle })
    })

  readonly deleteProject: LibraryStore['deleteProject'] = (asked) =>
    new Promise((resolve) => {
      if (this.deps.isPaused?.()) resolve(FAILED)
      else this.add(asked.id, confirmedDeletion(asked, resolve))
    })

  readonly retry = (): void => {
    if (!this.deps.api || this.retrying) return
    const mine = { isStarting: false }
    this.retrying = mine
    this.batch(() => this.known.restart())
    void this.readAllAgain(mine).finally(() =>
      this.batch(() => {
        if (this.retrying === mine) this.retrying = null
      })
    )
  }

  private async readAllAgain(mine: { isStarting: boolean }): Promise<void> {
    const { relist } = this
    await this.read('status', (api) => api.open(true).finally(() => (mine.isStarting = true)))
    mine.isStarting = false
    const { status } = this.known
    this.isRetryLost = status === null
    if (status?.phase !== 'ready') return
    // The pages read their own lists and details again.
    if (this.relist === relist) this.batch(() => (this.relist += 1))
    await this.reads.readMissing()
    await Promise.all(this.reversals.voided.map(({ changeId }) => this.undoChange(changeId)))
  }

  // ---------- Undo

  readonly undoChange = (changeId: string): Promise<UndoOutcome> => {
    const entry = this.reversals.find(changeId)
    // It was used, or a later change took its place.
    if (!entry) return Promise.resolve('stale')
    if (entry.running) return entry.running
    const isVoid = entry.phase === 'void'
    const name = laneOf(entry.change)
    // A later write of the same work can be the one that the user means.
    const isBusy =
      this.deps.isPaused?.() || this.lanes.has(name) || this.checkOf(entry.change) !== null
    if (!isVoid && (this.reversals.isRunning || isBusy)) return Promise.resolve('busy')
    const { generation } = this.known
    const running = isVoid ? this.readVoid(entry) : this.takeBack(entry, name)
    this.reversals.begin(changeId, running, generation)
    return running
  }

  /** It takes the place of a write of this work, so a later one waits for its end. */
  private async takeBack(entry: Reversal, name: string): Promise<UndoOutcome> {
    const { changeId, change, onUndo } = entry
    const lane = new Lane<Write>()
    lane.running = { change, slot: null, isUndo: true, action: 0 }
    this.batch(() => this.lanes.set(name, lane))
    const end = this.deps.watch?.(change)
    const api = this.deps.api!
    // The answer to a repeated request is as old as the first one.
    const since = entry.since ?? this.known.generation
    // A number that is void is never sent again.
    const isReplaced = () => this.reversals.find(changeId)?.phase === 'void'
    const attempt = () => api.undo(changeId).catch(() => null)
    const first = await attempt()
    // The number is good once, so asking again tells what became of the lost request. A failure of
    // that second request says nothing about the first one.
    const last = first ?? (isReplaced() ? null : await attempt())
    const isAnswered = first !== null || (last?.value && last.value.result !== 'failed')
    const reply = isAnswered ? last : null
    const value = reply?.value ?? null
    let outcome: UndoOutcome =
      value?.result === 'done' ? 'done' : value?.result === 'refused' ? 'stale' : 'retry'
    let now: ReadAgain | null = null
    this.batch(() => {
      // It says nothing about the undo, but it can say that another process has written.
      if (!reply && last) this.take(RECEIPT, last, since)
      if (!reply) return this.loseReceipt(change, changeId)
      if (this.takeReceipt(change, reply, since)) now = this.reads.now(change)
      if (outcome === 'done') this.takenBack(change, reply.seq)
      // Another change made it impossible, and it can be one of every work of the project.
      else if (outcome === 'stale' && 'projectId' in change) this.begin()
    })
    // After a certain failure the same number is good again, and nothing else must be known.
    if (!now && (!reply || outcome !== 'retry' || isReplaced())) now = await this.reads.look(change)
    if (!reply && now && isTakenBack(change, now)) outcome = 'done'
    // The number is of no use any more, and what was read shows what is there.
    if (outcome === 'retry' && now && isReplaced()) outcome = 'stale'
    end?.(outcome === 'retry' || !value ? 'unknown' : value)
    this.batch(() => {
      if (!reply) this.follow = () => this.reads.readEverything()
      this.reversals.end(changeId, outcome === 'stale' && !now ? 'void' : outcome)
      if (outcome !== 'retry') this.deps.undo.expire(OWNER, (id) => id === changeId)
      lane.running = null
      this.pump(name, lane)
    })
    onUndo?.(outcome)
    return outcome
  }

  private takenBack(change: LibraryChange, seq: number): void {
    this.known.wrote(seq)
    this.undoSeq = Math.max(this.undoSeq, seq)
    // The reply does not name the members of a project that went or came back.
    if (change.kind === 'create-project' || change.kind === 'delete-project') this.begin()
    else this.relist += 1
  }

  /** The number cannot be used any more. Only what is stored tells how it ended. */
  private async readVoid({ changeId, change, onUndo }: Reversal): Promise<UndoOutcome> {
    const outcome = (await this.reads.look(change)) ? 'stale' : 'retry'
    this.batch(() => this.reversals.end(changeId, outcome))
    onUndo?.(outcome)
    return outcome
  }

  /** Somebody else read what a void number was waiting for. */
  private settleVoid(): void {
    for (const { changeId, change, onUndo } of this.reversals.voided) {
      if (!this.reads.now(change)) continue
      this.reversals.end(changeId, 'stale')
      onUndo?.('stale')
    }
  }

  // ---------- Writes

  /** Null while the state is unknown or nothing may be written; the control is disabled then. */
  private stateToChange(key: WorkKey): WorkState | null {
    if (this.deps.isPaused?.()) return null
    return this.known.status?.phase === 'ready' ? (this.getSnapshot().works.get(key) ?? null) : null
  }

  private refuseDismissed(): void {
    this.deps.notify({ text: () => libraryCopy.refused.dismissed }, 'aside')
  }

  private add(name: string, given: Omit<Write, 'action'>): void {
    const write = { ...given, action: this.deps.beginAction() }
    const lane = this.lanes.get(name) ?? new Lane<Write>()
    this.lanes.set(name, lane)
    this.batch(() => {
      lane.add(write)
      this.pump(name, lane)
    })
  }

  private pump(name: string, lane: Lane<Write>): void {
    if (lane.running || lane.isPreparing) return
    if (lane.waiting.length > 0) void this.send(name, lane)
    else this.lanes.delete(name)
  }

  /**
   * The confirmed state already has this choice. After a certain failure the old state is no proof,
   * so the choice is sent, unless the state was read again since.
   */
  private isStored(name: string, { slot, change }: Write): boolean {
    const key = workOf(change)
    const state = key && this.known.state(key)
    if (!slot || !state || !isChosen(state, change)) return false
    return this.known.seqOf(key) > (this.failures.get(`${name} ${slot}`) ?? -1)
  }

  /**
   * What must end before this can be sent: the check of another operation, or the read of something
   * that is not certain any more. False: it stays unknown. Null: nothing.
   */
  private waitFor(change: LibraryChange): Promise<boolean> | null {
    const check = this.checkOf(change)
    if (check) return check.then(() => true)
    const needs = needsOf(change)
    return needs.every((name) => this.known.isCurrent(name)) ? null : this.reads.ensure(needs)
  }

  /** Until the request goes out, a newer choice can still take the place of the first one. */
  private async send(name: string, lane: Lane<Write>): Promise<void> {
    lane.isPreparing = true
    // A condition is about what is stored now, so what is known already is no answer to it.
    const first = lane.first.verify?.(this.read) ?? this.waitFor(lane.first.change)
    // Something else can happen during each of them, so all is asked again in the end.
    for (let wait = first; wait; wait = this.waitFor(lane.first.change))
      if (!(await wait)) {
        this.batch(() => {
          const write = lane.start()
          this.finish(name, lane, write, FAILED, this.dropWaiting(lane))
        })
        return
      }
    const write = lane.start()
    const { change, slot } = write
    if (this.isStored(name, write) || write.allows?.(this.known.projectList!) === false) {
      this.batch(() => {
        lane.running = null
        this.pump(name, lane)
      })
      return
    }
    const since = this.known.generation
    const end = this.deps.watch?.(change)
    const reply = await this.call(change)
    const outcome = reply
      ? await this.receive(change, reply, since)
      : await this.lookForLost(change)
    const { result } = outcome
    end?.(result)
    this.batch(() => {
      if (!reply) this.follow = () => this.reads.readEverything()
      else if (slot && reply.value?.result === 'failed')
        this.failures.set(`${name} ${slot}`, reply.seq)
      if (result !== 'unknown' && result.result === 'done')
        this.stored(write, result.changeId, reply?.seq ?? null, outcome)
      const dropped = result === 'unknown' ? this.dropWaiting(lane) : null
      this.finish(name, lane, write, result, dropped)
    })
  }

  /**
   * The user is told, and the next write of this lane goes on. `dropped` is the newest choice that
   * is not sent because of this result, so the message is about that one too.
   */
  private finish(
    name: string,
    lane: Lane<Write>,
    write: Write,
    result: ChangeResult | 'unknown',
    dropped: Write | null = null
  ): void {
    // The newest one of the two, so that nothing newer is on screen.
    const isDropped = dropped && (!isChoice(write) || dropped.action > write.action)
    const { change, slot, action } = isDropped ? dropped : write
    lane.running = null
    if (slot && !lane.waitsFor(slot)) this.explain(change, result, action)
    write.settle?.(result)
    this.pump(name, lane)
  }

  /** What became of a change, from the receipt and from what the library has now. */
  private async receive(
    change: LibraryChange,
    reply: Reply<ChangeResult>,
    since: number
  ): Promise<Outcome> {
    const result = reply.value ?? FAILED
    let isTaken = false
    let taken: ReadAgain | null = null
    this.batch(() => {
      isTaken = this.takeReceipt(change, reply, since)
      if (result.result !== 'done') return
      taken = isTaken ? this.reads.now(change) : null
      this.known.wrote(reply.seq)
      // The reply does not name the members, so every known work is read again.
      if (change.kind === 'delete-project') this.begin()
      // The main process keeps one undo, so every earlier one is gone.
      if (result.changeId === null || reply.seq < this.undoSeq) return
      this.undoSeq = reply.seq
      this.withdrawUndo()
    })
    if (result.result === 'failed') return { result, now: null, isTaken }
    if (isTaken) return { result, now: taken, isTaken }
    const now = await this.reads.look(change)
    // A newer answer about the same work does not end the undo; another write does.
    return { result: { ...result, ...afterOf(now) }, now, isTaken: since === this.known.generation }
  }

  /** Without a receipt only the library itself can tell. */
  private async lookForLost(change: LibraryChange): Promise<Outcome> {
    this.batch(() => this.loseReceipt(change))
    const now = await this.reads.look(change)
    return { result: now ? resultAfterLoss(change, now) : 'unknown', now, isTaken: false }
  }

  private checkOf(change: LibraryChange): Promise<unknown> | null {
    return change.kind === 'mark' ? (this.deps.checking?.(change.key) ?? null) : null
  }

  private async call(change: LibraryChange): Promise<Reply<ChangeResult> | null> {
    const { api } = this.deps
    if (!api) return { seq: 0, status: NO_INTERFACE, value: null }
    try {
      return await api.change(change)
    } catch {
      // The raw error may contain paths or SQL. Only the state tells what was stored.
      return null
    }
  }

  /**
   * What was chosen from something that stayed unknown is not sent later by itself. Returns the
   * newest choice of the user among them.
   */
  private dropWaiting(lane: Lane<Write>): Write | null {
    const isDropped = ({ change }: Write) =>
      needsOf(change).some((name) => !this.known.isCurrent(name))
    const dropped = lane.waiting.filter(isDropped)
    lane.waiting = lane.waiting.filter((write) => !isDropped(write))
    for (const { settle } of dropped) settle?.(FAILED)
    // A choice can have the place of an earlier one, so the order says nothing.
    return dropped.filter(isChoice).sort((one, other) => other.action - one.action)[0] ?? null
  }

  private stored(
    { change, project, onUndo, action }: Write,
    changeId: string | null,
    seq: number | null,
    { now, isTaken }: Outcome
  ): void {
    const { undo, notify, canTell } = this.deps
    const later = now && liveText(() => laterText(change, now))
    const names = (id: string) => project?.name ?? this.nameOf(id)
    const text = later ?? doneMessage(change, names)
    if (change.kind === 'mark' && change.mark === 'dismissed' && !change.value) this.relist += 1
    if (isOpening(change)) return
    // It was stored before, and this request changed nothing, so it covers no other message.
    if (change.kind === 'create-project' && changeId === null && seq !== null && later === null)
      return
    if (changeId === null || seq === null) {
      // Without an undo of its own, it does not cover the message of a change that has one. A new
      // note never has one, and its user waits for an answer.
      if (later !== null || change.kind === 'add-note' || !undo.getSnapshot().available)
        notify({ text }, action)
      return
    }
    // It has no undo, because another change was stored after it. When it was pressed later, it is
    // told, and the undo of the other change goes with the message of that one.
    if (seq < this.undoSeq) {
      if (notify({ text }, action)) this.withdrawUndo()
      return
    }
    // The undo is always about the message on screen, so what was stored late has none.
    if (!isTaken || later !== null || !canTell(action)) {
      notify({ text }, action)
      return
    }
    this.reversals.offer({ changeId, change, onUndo })
    undo.set({
      owner: OWNER,
      id: changeId,
      done: undoneMessage(change, names),
      isValid: () => true,
      run: () => this.undoChange(changeId)
    })
    notify({ text, action: 'undo' }, action)
  }

  /** The name stays known after a deletion, because the reply is adopted before the message. */
  private nameOf(projectId: string): string {
    return this.names.get(projectId) ?? ''
  }
  private readonly names = new Map<string, string>()

  /** Why a choice did not become the state. Opening a paper is no choice, so it stays silent. */
  private explain(change: LibraryChange, result: ChangeResult | 'unknown', action: number): void {
    if (isOpening(change)) return
    const text = liveText(() =>
      result === 'unknown'
        ? libraryCopy.unknown
        : result.result === 'failed'
          ? libraryCopy.notSaved
          : result.result === 'refused'
            ? refusalText(change, result)
            : null
    )
    if (text) this.deps.notify({ text }, action)
  }

  // ---------- What is known

  /**
   * Nobody knows which change is the last one now, so no earlier one is offered to be taken back.
   * The works are read again after the lost change itself was looked for.
   */
  private loseReceipt(change: LibraryChange, undoId: string | null = null): void {
    // Deleting a project changes all of its works, and so does its undo or that of a creation.
    const isWide = change.kind === 'delete-project' || change.kind === 'create-project'
    this.begin(isWide)
    this.follow = null
    for (const name of partsOf(change)) this.known.doubt(name, 0)
    this.withdrawUndo(undoId)
  }

  withdrawUndo(kept: string | null = null): void {
    this.reversals.withdraw(kept)
    this.deps.undo.expire(OWNER, (id) => id !== kept)
  }

  /** Several steps are one change for the listeners. */
  private batch(step: () => void): void {
    this.depth += 1
    try {
      step()
    } finally {
      this.depth -= 1
    }
    if (this.depth > 0) return
    const { follow } = this
    this.follow = null
    follow?.()
    this.publish()
    this.settleVoid()
  }

  private publish(): void {
    const last = this.getSnapshot()
    const { known, relist } = this
    const { status } = known
    const projects = known.projectList
    for (const { id, name } of projects ?? []) this.names.set(id, name)
    this.published.publish({
      status: JSON.stringify(status) === JSON.stringify(last.status) ? last.status : status,
      unread: (this.reads.isMissing || this.isRetryLost) && !this.retrying,
      relist,
      generation: known.generation,
      projects,
      writing: this.writingWorks(last.writing),
      isWriting: this.lanes.size > 0,
      works: sameOr(last.works, known.keys, this.shownState),
      notes: sameOr(last.notes, known.keysWithNotes, known.notesOf),
      unverified: sameSet(
        last.unverified,
        known.keysWithNotes.filter((key) => !known.isCurrent(`detail:${key}`))
      )
    })
  }

  private writingWorks(last: ReadonlySet<WorkKey>): ReadonlySet<WorkKey> {
    const keys = [...this.lanes.values()].flatMap(({ all: [first] }) => {
      const key = first && workOf(first.change)
      return key ? [key] : []
    })
    return sameSet(last, keys)
  }

  /** Confirmed, then what is on its way, then what waits. */
  private readonly shownState = (key: WorkKey): WorkState | null => {
    const state = this.known.state(key)
    const lane = this.lanes.get(key)
    if (!state || !lane) return state
    const shown = lane.all.reduce(withChoice, state)
    const last = this.getSnapshot().works.get(key)
    return last && JSON.stringify(last) === JSON.stringify(shown) ? last : shown
  }
}

/** The writes of one work go one after another, and those of a project without a work too. */
const laneOf = (change: LibraryChange): string =>
  workOf(change) ?? ('projectId' in change ? change.projectId : '')

/** Opening a paper marks it as read, but it is no choice of the user. */
const isOpening = (change: LibraryChange): boolean =>
  change.kind === 'mark' && change.by === 'opening'
const isChoice = ({ slot, change }: Write): boolean => slot !== null && !isOpening(change)

/** The same set as long as it has the same keys. */
const sameSet = (last: ReadonlySet<WorkKey>, keys: readonly WorkKey[]): ReadonlySet<WorkKey> =>
  keys.length === last.size && keys.every((key) => last.has(key)) ? last : new Set(keys)

/** The same map as long as every value is the same. */
function sameOr<T>(
  last: ReadonlyMap<WorkKey, T>,
  keys: readonly WorkKey[],
  find: (key: WorkKey) => T | null
): ReadonlyMap<WorkKey, T> {
  const next = new Map<WorkKey, T>()
  let isSame = true
  for (const key of keys) {
    const value = find(key)
    if (value === null) continue
    next.set(key, value)
    isSame &&= last.get(key) === value
  }
  return isSame && next.size === last.size ? last : next
}

export function createLibraryStore(deps: LibraryDeps): SharedLibraryStore {
  return new DefaultLibraryStore(deps)
}
