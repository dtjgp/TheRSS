import type {
  ChangeResult,
  LibraryEntry,
  LibraryPage,
  LibrarySearch,
  LibraryStatus,
  Project,
  Reply,
  WorkKey,
  WorkNote,
  WorkRecord,
  WorkState
} from '../../../../shared/library'

interface Seen<T> {
  /** The number of the reply that this came with. An older reply changes nothing. */
  readonly seq: number
  /** The generation that it was read in, or `DOUBTFUL`. */
  readonly generation: number
  /** Null when it is unknown now. The number still keeps older replies away. */
  readonly value: T | null
}
const NOTHING: Seen<never> = { seq: 0, generation: 0, value: null }
/** The generation of a value of which something newer exists. */
const DOUBTFUL = -1

export interface Content {
  readonly works?: readonly WorkState[]
  readonly projects?: readonly Project[] | null
  readonly notes?: { readonly key: WorkKey; readonly notes: readonly WorkNote[] } | null
}

/**
 * One thing that is read by itself. What could not be read is registered under this name. A detail
 * has the notes of the work, and its state too.
 */
export type Resource = `state:${WorkKey}` | `detail:${WorkKey}` | 'projects'

const isSame = (one: unknown, other: unknown): boolean =>
  one === other || JSON.stringify(one) === JSON.stringify(other)

/** The channel of the detail of a work. */
export const DETAIL = 'work:'
/** The rows of these depend on every write, also when it does not name one of them. */
const ROWS = /^(?:list|search):/u

/** Everything that a ready reply says about works, projects and notes, whatever page asked for it. */
export function contentOf(channel: string, value: unknown): Content {
  if (channel === 'projects') return { projects: value as readonly Project[] }
  if (value === null && channel.startsWith(DETAIL))
    return nothingStored(channel.slice(DETAIL.length) as WorkKey)
  if (typeof value !== 'object' || value === null) return {}
  if (Array.isArray(value)) {
    const works = value as readonly WorkState[]
    return works[0] && 'marks' in works[0] ? { works } : {}
  }
  const content = value as Partial<LibraryPage & LibrarySearch & WorkRecord> &
    Partial<Extract<ChangeResult, { result: 'done' }>>
  if (content.entries) return { works: content.entries.map(({ state }) => state) }
  if (content.groups) {
    const entries = content.groups.flatMap(({ hits }) =>
      hits.flatMap((hit): LibraryEntry[] => ('entry' in hit && hit.entry ? [hit.entry] : []))
    )
    return { works: entries.map(({ state }) => state) }
  }
  if (content.entry) {
    const { state } = content.entry
    return { works: [state], notes: { key: state.key, notes: content.notes ?? [] } }
  }
  const { works, projects, notes } = content
  if (!works) return {}
  const key = works[0]?.key
  return { works, projects: projects ?? null, notes: notes && key ? { key, notes } : null }
}

/** What a ready library means by no record of a work. */
const nothingStored = (key: WorkKey): Content => ({
  works: [
    {
      key,
      marks: { saved: false, queued: false, read: false, dismissed: false },
      projectIds: [],
      noteCount: 0,
      analysisCount: 0,
      isStored: false
    }
  ],
  notes: { key, notes: [] }
})

/**
 * The confirmed state of the library: the status, each work, the projects and the notes, each with
 * the number of its reply.
 *
 * A generation ends when something was changed that no reply names completely: by another process,
 * by a deleted project, by a write without a receipt, or by another source of the reports. A reply
 * counts only in the generation in which its call began. A value of an earlier one can be shown until
 * it was read again, but nothing is concluded from it.
 */
export class KnownLibrary {
  private readonly works = new Map<WorkKey, Seen<WorkState>>()
  private readonly notes = new Map<WorkKey, Seen<readonly WorkNote[]>>()
  /** How many pages show the notes of a work. */
  private readonly shown = new Map<WorkKey, number>()
  private projects: Seen<readonly Project[]> = NOTHING
  /** The newest reply of each list and search. */
  private readonly rows = new Map<string, number>()
  private current = 0
  /** Values from before this generation are unknown when they cannot be read again. */
  private doubted = 0
  private last: LibraryStatus | null
  private statusSeq = 0
  private outside: number | null = null
  private lastWrite = 0
  /** The library has not opened again since it had failed. */
  hasFailed = false

  constructor(status: LibraryStatus | null) {
    this.last = status
  }

  get generation(): number {
    return this.current
  }
  get status(): LibraryStatus | null {
    return this.last
  }

  // ---------- Signals. They only make something doubtful and never bring a value.

  /** Every reply is heard, also a refused one. True when another process has written. */
  hears(status: LibraryStatus): boolean {
    if (status.phase !== 'ready') return false
    const { outside } = this
    this.outside = Math.max(outside ?? 0, status.outside)
    return outside !== null && status.outside > outside
  }

  /**
   * `isWide`: the change may be about every value. Without it a value that cannot be read again
   * stays on screen, except the ones that the caller doubts; but nothing is sent because of it.
   */
  begin(isWide: boolean): void {
    this.current += 1
    if (isWide) this.doubted = this.current
    this.rows.clear()
    // Doubtful notes that nobody sees are of no use.
    for (const key of this.notes.keys()) this.expire(`detail:${key}`)
  }

  /** Something newer than this value exists, and only a reply from `seq` on has it. */
  doubt(name: Resource, seq: number): void {
    this.replace(name, (seen) => ({
      ...seen,
      seq: Math.max(seen.seq, seq),
      generation: DOUBTFUL
    }))
    if (name.startsWith('detail:')) this.expire(name)
  }

  /** Lists from before this write are out of date. */
  wrote(seq: number): void {
    this.lastWrite = Math.max(this.lastWrite, seq)
  }

  /** The value could not be read again. Notes on screen stay, and they stay doubtful. */
  expire(name: Resource): void {
    if (name.startsWith('detail:') && this.shown.has(keyOf(name))) return
    this.replace(name, (seen) => (seen.generation < this.doubted ? { ...seen, value: null } : seen))
  }

  /** The start is repeated, so nobody knows yet whether the library is open. */
  restart(): void {
    if (this.last?.phase === 'failed') this.last = null
  }

  // ---------- Replies

  /**
   * Decides about a whole reply and changes nothing. `since` is the generation in which its call
   * began. One part that is older than what is known makes all of it too old. A state also says
   * whether there are notes, so it must not be older than the notes of its work either.
   */
  canAdopt(channel: string, reply: Reply<unknown>, since: number, content: Content): boolean {
    const { seq, status } = reply
    if (since !== this.current) return false
    if (status.phase !== 'ready') return seq >= this.statusSeq
    if (status.outside !== this.outside) return false
    if (ROWS.test(channel) && seq < Math.max(this.lastWrite, this.rows.get(channel) ?? 0))
      return false
    const { works = [], projects, notes } = content
    return (
      works.every(({ key }) =>
        [this.works, this.notes].every((known) => seq >= (known.get(key)?.seq ?? 0))
      ) &&
      (!projects || seq >= this.projects.seq) &&
      (!notes || seq >= (this.notes.get(notes.key)?.seq ?? 0))
    )
  }

  /** Only after `canAdopt`. */
  adopt(channel: string, { seq, status }: Reply<unknown>, content: Content): void {
    if (seq >= this.statusSeq) {
      this.statusSeq = seq
      this.last = status
      this.hasFailed = status.phase !== 'ready'
      if (this.hasFailed) this.outside = null
    }
    if (ROWS.test(channel)) this.rows.set(channel, seq)
    const next = <T>(old: Seen<T> = NOTHING, value: T): Seen<T> => ({
      ...{ seq, generation: this.current },
      value: isSame(old.value, value) ? old.value : value
    })
    const { works = [], projects, notes } = content
    if (projects) this.projects = next(this.projects, projects)
    for (const state of works) {
      const { key, noteCount } = state
      this.works.set(key, next(this.works.get(key), state))
      if (key === notes?.key) continue
      if (noteCount === 0) this.notes.set(key, next(this.notes.get(key), []))
      else if (noteCount !== this.notesOf(key)?.length) this.doubt(`detail:${key}`, seq)
    }
    if (notes) this.notes.set(notes.key, next(this.notes.get(notes.key), notes.notes))
  }

  // ---------- Values

  /** True when the value is known in this generation. Only then something follows from it. */
  isCurrent(name: Resource): boolean {
    const { value, generation } = this.seen(name)
    return value !== null && generation === this.current
  }

  /** A page shows the notes of this work until the returned function is called. */
  keepNotes(key: WorkKey): () => void {
    this.shown.set(key, (this.shown.get(key) ?? 0) + 1)
    return () => {
      const count = this.shown.get(key)! - 1
      if (count > 0) this.shown.set(key, count)
      else this.shown.delete(key)
      this.expire(`detail:${key}`)
    }
  }

  /** The number of the reply that a work is known from. */
  seqOf(key: WorkKey): number {
    return this.works.get(key)?.seq ?? 0
  }

  readonly state = (key: WorkKey): WorkState | null => this.works.get(key)?.value ?? null
  readonly notesOf = (key: WorkKey): readonly WorkNote[] | null =>
    this.notes.get(key)?.value ?? null
  get projectList(): readonly Project[] | null {
    return this.projects.value
  }
  get keys(): WorkKey[] {
    return [...this.works.keys()].filter((key) => this.state(key))
  }
  get keysWithNotes(): WorkKey[] {
    return [...this.notes.keys()].filter((key) => this.notesOf(key))
  }

  private seen(name: Resource): Seen<unknown> {
    if (name === 'projects') return this.projects
    return (name.startsWith('state:') ? this.works : this.notes).get(keyOf(name)) ?? NOTHING
  }

  private replace(name: Resource, change: <T>(seen: Seen<T>) => Seen<T>): void {
    if (name === 'projects') this.projects = change(this.projects)
    else {
      const key = keyOf(name)
      const map = (name.startsWith('state:') ? this.works : this.notes) as Map<WorkKey, Seen<never>>
      map.set(key, change(map.get(key) ?? NOTHING))
    }
  }
}

const keyOf = (name: Resource): WorkKey => name.slice(name.indexOf(':') + 1) as WorkKey
