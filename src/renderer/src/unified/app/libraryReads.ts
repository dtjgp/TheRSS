import {
  LIBRARY_STATES_MAX,
  type LibraryApi,
  type LibraryChange,
  type Reply,
  type WorkKey,
  type WorkRecord
} from '../../../../shared/library'
import { DETAIL, type KnownLibrary, type Resource } from './libraryKnown'
import { workOf } from './libraryLane'
import type { ReadAgain } from './libraryResults'

/**
 * `refused`: the reply is older than what is known, or nobody waits for it any more. Nothing of it
 * was used, and the same call can be made again. `failed`: no answer, or the library is not ready.
 */
export type ReadResult<T> = { readonly value: T } | 'refused' | 'failed'

/**
 * The only way of a reply into the store. It notes when the call begins and decides about the whole
 * reply when it comes. `isWanted` is asked before anything of it is used.
 */
export type ReadLibrary = <T>(
  channel: string,
  call: (api: LibraryApi) => Promise<Reply<T>>,
  isWanted?: () => boolean
) => Promise<ReadResult<T>>

export interface ReadsHost {
  readonly known: KnownLibrary
  readonly read: ReadLibrary
  /** False while the library is not open; a repeated start then reads everything. */
  readonly canRead: () => boolean
  /** Several steps are one change for the listeners. */
  readonly batch: (step: () => void) => void
}

/** An answer can be older than what is known by then. After this many times it is a failure. */
export const MOST_READS = 3

/** Projects count only the works that are not dismissed. */
const changesCounts = (change: LibraryChange): boolean =>
  change.kind === 'mark' && change.mark === 'dismissed'

/** Everything that a change can alter, so what is read again when its receipt is no proof. */
export const partsOf = (change: LibraryChange): Resource[] => [
  ...proofOf(change),
  ...(changesCounts(change) ? ['projects' as const] : [])
]

/** What a change names, so what must be known to tell its result. */
const proofOf = (change: LibraryChange): Resource[] => {
  const key = workOf(change)
  return [
    ...(key ? [`${'noteId' in change ? 'detail' : 'state'}:${key}` as const] : []),
    ...('projectId' in change ? ['projects' as const] : [])
  ]
}

/**
 * What must be certain before a change is sent, because the user chose it from what was shown. An
 * addition is stored once by its number, so it needs nothing.
 */
export const needsOf = (change: LibraryChange): Resource[] => {
  switch (change.kind) {
    case 'mark':
    case 'member':
      return [`state:${change.key}`]
    case 'edit-note':
    case 'delete-note':
      return [`detail:${change.key}`]
    case 'rename-project':
    case 'delete-project':
      return ['projects']
    case 'create-project':
    case 'add-note':
      return []
  }
}

/** The reads of the store itself, and the register of everything that could not be read. */
export class LibraryReads {
  /** Every work that a page asked for. */
  private readonly wanted = new Set<WorkKey>()
  private readonly next = new Set<WorkKey>()
  /** The newest attempt to read each of these, until somebody has read it completely. */
  private readonly attempts = new Map<Resource, number>()
  private lastAttempt = 0
  /** What had no answer in its newest attempt. Only a complete read takes it out again. */
  private readonly missing = new Set<Resource>()
  /** Who waits for the end of the newest attempt. False: it had no answer. */
  private readonly waiting = new Map<Resource, ((hasAnswer: boolean) => void)[]>()

  constructor(private readonly host: ReadsHost) {}

  get isMissing(): boolean {
    return this.missing.size > 0
  }

  /** These were read completely. */
  found(names: readonly Resource[]): void {
    for (const name of names) {
      this.missing.delete(name)
      this.end(name, true)
    }
  }

  request(keys: Iterable<WorkKey>, again = false): void {
    const isPlanned = this.next.size > 0
    for (const key of keys) {
      this.wanted.add(key)
      const name = `state:${key}` as const
      if (!again && (this.host.known.state(key) || this.attempts.has(name))) continue
      this.next.add(key)
      this.attempts.set(name, ++this.lastAttempt)
    }
    if (!isPlanned && this.next.size > 0) queueMicrotask(this.readNext)
  }

  /** In a new generation: what is known, what was asked for, and what is on its way. */
  readEverything(): void {
    const { known } = this.host
    const keys = new Set([...known.keys, ...this.wanted])
    this.request(
      [...keys].filter((key) => !known.isCurrent(`state:${key}`)),
      true
    )
    if (!known.isCurrent('projects')) void this.readProjects()
  }

  /** False when they stay unknown. */
  readProjects(): Promise<boolean> {
    return this.readAll(['projects'], 'projects', (api) => api.projects())
  }

  /**
   * The detail of one work, null when nothing is stored for it. Only a reply that was adopted
   * counts; an older one is asked for again, a few times.
   */
  async readWork(
    key: WorkKey,
    isWanted: () => boolean = () => true
  ): Promise<WorkRecord | null | 'failed'> {
    const name = `detail:${key}` as const
    const mine = this.attempt([name])
    for (let reads = 0; reads < MOST_READS && isWanted(); reads++) {
      const result = await this.host.read<WorkRecord | null>(
        `${DETAIL}${key}`,
        (api) => api.work(key),
        isWanted
      )
      if (typeof result === 'object') return result.value
      if (result === 'failed') break
    }
    if (this.attempts.get(name) !== mine) return 'failed'
    if (isWanted()) this.miss([name])
    else this.end(name, true)
    return 'failed'
  }

  /** Reads all of these until they are known in this generation. False when one stays unknown. */
  async ensure(names: readonly Resource[]): Promise<boolean> {
    const { known } = this.host
    const missing = () => names.filter((name) => !known.isCurrent(name))
    for (let reads = 0; reads < MOST_READS && missing().length > 0; reads++) {
      const answers = await Promise.all(missing().map(this.readOne))
      if (answers.includes(false)) break
    }
    // Of what somebody else is reading now, only that attempt can say that it failed.
    this.miss(missing().filter((name) => !this.attempts.has(name)))
    return missing().length === 0
  }

  /**
   * What the library has now of all that shows the result of this change, from what was adopted and
   * never from a reply. Null while some of it is not known in this generation.
   */
  now(change: LibraryChange): ReadAgain | null {
    const { known } = this.host
    if (!proofOf(change).every((name) => known.isCurrent(name))) return null
    const key = workOf(change)
    return {
      state: key && known.state(key),
      notes: key && 'noteId' in change ? known.notesOf(key) : null,
      projects: 'projectId' in change ? known.projectList : null
    }
  }

  /** The same, after it was read when that is necessary. Null when it stays unknown. */
  async look(change: LibraryChange): Promise<ReadAgain | null> {
    await this.ensure(partsOf(change))
    return this.now(change)
  }

  /** Reads everything that is registered here. */
  async readMissing(): Promise<void> {
    const states = [...this.missing].filter(isState)
    const others = [...this.missing].filter((name) => !isState(name))
    await Promise.all([
      ...chunks(states).map((some) =>
        Promise.race([this.readStates(some), Promise.all(some.map(this.endOf))])
      ),
      ...others.map(this.readOne)
    ])
  }

  /**
   * Somebody else can read the same meanwhile. Then the newest attempt decides, and nobody waits for
   * the answer to this one any more.
   */
  private readonly readOne = (name: Resource): Promise<boolean> =>
    Promise.race([this.start(name), this.endOf(name)])

  /** After the begin of an attempt: the end of the newest one. */
  private readonly endOf = (name: Resource): Promise<boolean> =>
    new Promise((resolve) => {
      this.waiting.set(name, [...(this.waiting.get(name) ?? []), resolve])
    })

  private end(name: Resource, hasAnswer: boolean): void {
    this.attempts.delete(name)
    const waiting = this.waiting.get(name) ?? []
    this.waiting.delete(name)
    for (const resolve of waiting) resolve(hasAnswer)
  }

  private async start(name: Resource): Promise<boolean> {
    if (name === 'projects') return this.readProjects()
    if (isState(name)) return this.readStates([name])
    return (await this.readWork(name.slice('detail:'.length) as WorkKey)) !== 'failed'
  }

  private readStates(names: readonly StateName[]): Promise<boolean> {
    return this.readAll(names, 'states', (api, left) => api.states(left.map(keyOfState)))
  }

  /**
   * One request for all of these, and again for those that are still unknown after a refused reply.
   * A newer attempt for one of them takes its place here. False without an answer.
   */
  private async readAll<N extends Resource>(
    names: readonly N[],
    channel: string,
    call: (api: LibraryApi, left: readonly N[]) => Promise<Reply<unknown>>
  ): Promise<boolean> {
    const mine = this.attempt(names)
    const left = () => names.filter((name) => this.attempts.get(name) === mine)
    for (let reads = 0; reads < MOST_READS && left().length > 0; reads++)
      if ((await this.host.read(channel, (api) => call(api, left()))) === 'failed') break
    const failed = left()
    this.miss(failed)
    return failed.length === 0
  }

  private attempt(names: readonly Resource[]): number {
    const mine = ++this.lastAttempt
    for (const name of names) this.attempts.set(name, mine)
    return mine
  }

  private miss(names: readonly Resource[]): void {
    if (names.length === 0) return
    for (const name of names) this.end(name, false)
    // Its status says why, and the repeated start reads everything.
    if (!this.host.canRead()) return
    this.host.batch(() => {
      for (const name of names) {
        this.host.known.expire(name)
        this.missing.add(name)
      }
    })
  }

  private readonly readNext = (): void => {
    const names = [...this.next].map((key) => `state:${key}` as const)
    this.next.clear()
    if (this.host.canRead()) for (const some of chunks(names)) void this.readStates(some)
    else for (const name of names) this.end(name, false)
  }
}

type StateName = `state:${WorkKey}`
const isState = (name: Resource): name is StateName => name.startsWith('state:')
const keyOfState = (name: StateName): WorkKey => name.slice('state:'.length) as WorkKey

const chunks = <T>(all: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(all.length / LIBRARY_STATES_MAX) }, (_, index) =>
    all.slice(index * LIBRARY_STATES_MAX, (index + 1) * LIBRARY_STATES_MAX)
  )
