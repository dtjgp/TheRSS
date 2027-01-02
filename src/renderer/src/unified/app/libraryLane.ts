import type { LibraryChange, OnWork, WorkOrigin, WorkState } from '../../../../shared/library'

/** One mark, or one project, of a work. Only the last choice of a slot is worth sending. */
export type Slot = `mark:${string}` | `project:${string}`
const DISMISSED: Slot = 'mark:dismissed'

/** A choice of the user, or a write that its caller waits for and that has no slot. */
export interface Entry {
  readonly change: LibraryChange
  readonly slot: Slot | null
  /** This change is taken back; what comes of it is known from the reply. */
  readonly isUndo?: boolean
}

/** Shows a choice before it is confirmed. */
export function withChoice(state: WorkState, { change, isUndo }: Entry): WorkState {
  if (isUndo) return state
  if (change.kind === 'mark')
    return { ...state, marks: { ...state.marks, [change.mark]: change.value } }
  if (change.kind !== 'member') return state
  const others = state.projectIds.filter((id) => id !== change.projectId)
  return { ...state, projectIds: change.value ? [...others, change.projectId] : others }
}

export function isChosen(state: WorkState, change: LibraryChange): boolean {
  if (change.kind === 'mark') return state.marks[change.mark] === change.value
  return change.kind === 'member' && state.projectIds.includes(change.projectId) === change.value
}

/** The key of the work that a change belongs to; a change of a project alone has none. */
export function workOf(change: LibraryChange): OnWork['key'] | null {
  if (change.kind === 'create-project') return change.first?.key ?? null
  return 'key' in change ? change.key : null
}

/** Where the user acted, for a change that names it. */
export function originOf(change: LibraryChange): WorkOrigin | null {
  if (change.kind === 'create-project') return change.first?.origin ?? null
  return 'origin' in change ? change.origin : null
}

/** The writes of one work, or of one project. They go one after another. */
export class Lane<E extends Entry> {
  running: E | null = null
  /** The first one waits for a reading. It can still be replaced, because it was not sent. */
  isPreparing = false
  waiting: readonly E[] = []

  get all(): readonly E[] {
    return this.running ? [this.running, ...this.waiting] : this.waiting
  }

  /**
   * A new choice takes the place of the waiting one. A dismissal keeps its order among the other
   * marks, because a dismissed work accepts none of them.
   */
  add(entry: E): void {
    const { slot } = entry
    const at = slot ? this.waiting.findLastIndex((other) => other.slot === slot) : -1
    const later = this.waiting.slice(at + 1)
    const isFree =
      slot === DISMISSED ? later.length === 0 : later.every((other) => other.slot !== DISMISSED)
    this.waiting = at >= 0 && isFree ? this.waiting.with(at, entry) : [...this.waiting, entry]
  }

  /** The next one to be sent; only of a lane in which something waits. */
  get first(): E {
    return this.waiting[0]!
  }

  start(): E {
    const { first } = this
    this.waiting = this.waiting.slice(1)
    this.running = first
    this.isPreparing = false
    return first
  }

  waitsFor(slot: Slot | null): boolean {
    return slot !== null && this.waiting.some((entry) => entry.slot === slot)
  }
}
