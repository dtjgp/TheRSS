import type { TheRSSApi } from '../../../../shared/api'
import type { ReaderSettings } from '../../../../shared/readerState'
import type { ReaderConfigSnapshot } from '../../../../shared/readerWorkspace'
import { Published, type Observable } from './observable'
import type { SourceEpoch } from './sourceEpoch'

/** One stay at one source. The epoch differs when the source left and came back. */
export interface SourceTicket {
  readonly scope: string
  readonly epoch: number
}

export interface ReaderSourceSnapshot {
  /** The last configuration that was read; null before the first one. */
  readonly config: ReaderConfigSnapshot | null
  /** The source that may be read; null until the user accepted a changed one. */
  readonly ticket: SourceTicket | null
}

export interface ReaderSource extends Observable<ReaderSourceSnapshot> {
  readonly isCurrent: (ticket: SourceTicket) => boolean
}

/** The end of a pause. Reads that began before it have no result and are sent again. */
export interface SourceResume {
  /** The configuration was read again, not only saved. */
  readonly checked: boolean
  /** The configuration was saved, so the tickets of all reports from before it are void. */
  readonly saved: boolean
  /** Whose repeated request still named another source, so repeating it again cannot help. */
  readonly givenUpBy: ReadonlySet<object>
}

/** A report page. It joins when it starts and leaves when it is disposed. */
export interface SourcePage {
  /** The page shows content of the source and may read and write there. */
  readonly attached: boolean
  /** The settings: a source that is chosen or confirmed there is accepted for all pages. */
  readonly acceptsForAll?: boolean
  /** Null means that the configuration this page asked for could not be read. */
  readonly applyConfig: (
    config: ReaderConfigSnapshot | null,
    ticket: SourceTicket | null,
    requested: boolean
  ) => void
  readonly resume: (resume: SourceResume) => void
  /** Rebuilds the snapshot and returns the call that informs the listeners. */
  readonly refresh: () => (() => void) | null
}

/** What the report pages use. Other code sees only `ReaderSource`. */
export interface SharedReaderSource extends ReaderSource {
  /** While true, nothing is sent and replies have no meaning. */
  readonly paused: boolean
  /** A save or a confirmation has no answer yet. */
  readonly writing: boolean
  /** Runs one transition; all listeners are called once afterwards, when everything agrees. */
  readonly change: (step: () => void) => void
  readonly join: (page: SourcePage) => void
  readonly leave: (page: SourcePage) => void
  /**
   * Reads the configuration because the user asked for it on this page. When the user has just
   * chosen the source, `isChosen` tells whether this is it, and then it is accepted for all pages.
   */
  readonly request: (page: SourcePage, isChosen?: IsChosen) => void
  /** Reads the configuration because a reply does not fit the source. */
  readonly check: (by: object, giveUp?: boolean) => void
  /** Changes only the given fields of the newest settings. Rejects when nothing was saved. */
  readonly save: (changes: Partial<ReaderSettings>, page?: SourcePage) => Promise<void>
  /** True when the main process accepted the replaced folder. */
  readonly confirm: (token: string, page: SourcePage) => Promise<boolean>
}

export type ReaderSourceApi = Pick<
  TheRSSApi,
  'getReaderConfig' | 'saveReaderSettings' | 'confirmReaderRoot'
>

export interface ReaderSourceDeps {
  readonly api: ReaderSourceApi
  readonly store: SourceEpoch
}

/** Whether the configuration has the folder that the user chose, and not one from elsewhere. */
export type IsChosen = (config: ReaderConfigSnapshot) => boolean

interface Pending {
  readonly requesters: Set<SourcePage>
  isChosen: IsChosen | null
  givenUpBy: Set<object> | null
}

const nothingPending = (): Pending => ({ requesters: new Set(), isChosen: null, givenUpBy: null })

/** The scope that reports can be read from; null while the reader has a problem or is off. */
export function readableScope(config: ReaderConfigSnapshot): string | null {
  const { settings, status, rootConfirmationToken, sourceScope } = config
  return settings.enabled && status === 'ready' && !rootConfirmationToken ? sourceScope : null
}

/**
 * The only place that reads and saves the reader configuration and changes the source of the
 * store. Pages that each did this on their own cleared the reading state of one another.
 */
class DefaultReaderSource implements SharedReaderSource {
  private config: ReaderConfigSnapshot | null = null
  private ticket: SourceTicket | null = null
  /** The last read succeeded, so another page can use its result. */
  private known = false
  private lastId = 0
  /** Changes when the last page leaves; nothing that began in another round may commit. */
  private round = 0
  private pending = nothingPending()
  private due: {
    readonly checked: boolean
    readonly saved: boolean
    readonly givenUpBy: Set<object>
  } | null = null
  /** Saves that wait or run. The main process gives up every read that runs during a save. */
  private saving = 0
  private confirming = 0
  private turn: Promise<unknown> = Promise.resolve()

  private readonly pages = new Set<SourcePage>()
  private unsubscribeStore: (() => void) | null = null
  private depth = 0
  private readonly published = new Published<ReaderSourceSnapshot>({ config: null, ticket: null })
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot

  constructor(private readonly deps: ReaderSourceDeps) {}

  get paused(): boolean {
    return this.saving > 0 || this.pending.givenUpBy !== null
  }

  get writing(): boolean {
    return this.saving > 0 || this.confirming > 0
  }

  readonly isCurrent = ({ scope, epoch }: SourceTicket): boolean =>
    this.ticket?.scope === scope && this.ticket.epoch === epoch

  readonly change = (step: () => void): void => {
    this.depth++
    try {
      step()
    } finally {
      this.depth--
    }
    if (this.depth > 0) return
    const { config, ticket } = this
    const inform = [
      this.published.replace({ config, ticket }),
      ...[...this.pages].map((page) => page.refresh())
    ]
    for (const call of inform) call?.()
  }

  readonly join = (page: SourcePage): void =>
    this.change(() => {
      this.pages.add(page)
      this.unsubscribeStore ??= this.deps.store.subscribe(() => this.change(() => undefined))
      const { requesters, givenUpBy } = this.pending
      if (requesters.size > 0 || givenUpBy) requesters.add(page)
      else if (this.known && this.ticket) page.applyConfig(this.config, this.ticket, true)
      else this.request(page)
    })

  readonly leave = (page: SourcePage): void =>
    this.change(() => {
      this.pages.delete(page)
      this.pending.requesters.delete(page)
      if (this.pages.size > 0) return
      this.round++
      this.lastId++
      this.config = null
      this.ticket = null
      this.known = false
      this.pending = nothingPending()
      this.due = null
      this.unsubscribeStore?.()
      this.unsubscribeStore = null
    })

  readonly request = (page: SourcePage, isChosen?: IsChosen): void => {
    this.pending.requesters.add(page)
    if (isChosen) this.pending.isChosen = isChosen
    this.send()
  }

  readonly check = (by: object, giveUp = false): void => {
    const running = this.pending.givenUpBy !== null
    this.pending.givenUpBy ??= new Set()
    if (giveUp) this.pending.givenUpBy.add(by)
    // The end of a save reads the configuration for a check that began meanwhile.
    if (!running && this.saving === 0) this.send()
  }

  readonly save = (changes: Partial<ReaderSettings>, page?: SourcePage): Promise<void> => {
    this.change(() => {
      this.saving++
    })
    const run = this.turn.then(() => this.runSave(changes, page))
    this.turn = run.catch(() => undefined)
    return run
  }

  readonly confirm = async (token: string, page: SourcePage): Promise<boolean> => {
    const { round, lastId, config } = this
    this.confirming++
    const next = await Promise.resolve(this.deps.api.confirmReaderRoot?.(token)).finally(() => {
      this.confirming--
    })
    if (!next) return false
    const accepted = next.rootConfirmationAccepted === true
    if (round !== this.round) return accepted
    const isAlone =
      lastId === this.lastId &&
      config === this.config &&
      !this.paused &&
      this.pending.requesters.size === 0
    if (isAlone)
      this.change(() => {
        this.lastId++
        this.commit(next, accepted ? page : undefined)
        this.endPause()
      })
    // Another read or save may know more than this answer, or less: only a new read is certain.
    else if (accepted) void this.requestAfterSaves(page, round)
    return accepted
  }

  /** A read that runs during a save has no result, so it waits for the last one. */
  private async requestAfterSaves(page: SourcePage, round: number): Promise<void> {
    while (this.saving > 0) await this.turn
    if (round === this.round && this.pages.has(page)) this.change(() => this.request(page))
  }

  private async runSave(changes: Partial<ReaderSettings>, page?: SourcePage): Promise<void> {
    const { api } = this.deps
    const { round } = this
    let saved: ReaderConfigSnapshot | null = null
    try {
      const latest = await api.getReaderConfig?.()
      if (!latest || !api.saveReaderSettings) throw new Error('Reader interface unavailable')
      saved = await api.saveReaderSettings({ ...latest.settings, ...changes })
    } finally {
      this.change(() => {
        const { checked = false, givenUpBy = new Set<object>() } = this.due ?? {}
        this.due = { checked, saved: saved !== null || this.due?.saved === true, givenUpBy }
        if (saved && round === this.round) {
          this.lastId++
          this.commit(saved, page)
        } else if (this.pending.requesters.size > 0 || this.pending.givenUpBy) this.send()
        this.saving--
        this.endPause()
      })
    }
  }

  private send(): void {
    const id = ++this.lastId
    const run = async (): Promise<void> => {
      let config: ReaderConfigSnapshot | null = null
      try {
        config = (await this.deps.api.getReaderConfig?.()) ?? null
      } catch {
        // The raw error may contain a path. The pages only learn that nothing was read.
      }
      if (id !== this.lastId || this.saving > 0) return
      this.change(() => {
        if (config) this.commit(config)
        else this.failPending()
        this.endPause()
      })
    }
    void run()
  }

  /** The pause must still last here, so that new targets wait for its end and are sent once. */
  private commit(config: ReaderConfigSnapshot, by?: SourcePage): void {
    const { requesters, isChosen } = this.pending
    if (by && this.pages.has(by)) requesters.add(by)
    // A folder that was replaced at the same path has a question of its own.
    const isForAll = by ? by.acceptsForAll : !config.rootConfirmationToken && isChosen?.(config)
    if (isForAll) for (const page of this.pages) requesters.add(page)
    const { store } = this.deps
    store.syncScope(config.sourceScope)
    const scope = readableScope(config)
    const accepted = requesters.size > 0 || this.ticket?.scope === scope
    const next = scope !== null && accepted ? { scope, epoch: store.sourceEpoch } : null
    if (!next || !this.isCurrent(next)) this.ticket = next
    this.config = config
    this.known = true
    for (const page of this.pages) page.applyConfig(config, this.ticket, requesters.has(page))
    this.finishPending()
  }

  /** Nothing is known about the source, so the store keeps its state for the next attempt. */
  private failPending(): void {
    const { requesters, givenUpBy } = this.pending
    this.known = false
    for (const page of this.pages) {
      if (requesters.has(page) || (givenUpBy && page.attached)) page.applyConfig(null, null, true)
    }
    this.finishPending()
  }

  private finishPending(): void {
    const { givenUpBy } = this.pending
    this.pending = nothingPending()
    if (!givenUpBy) return
    const users = [...(this.due?.givenUpBy ?? []), ...givenUpBy]
    this.due = { checked: true, saved: this.due?.saved ?? false, givenUpBy: new Set(users) }
  }

  private endPause(): void {
    const { due } = this
    if (this.paused || !due) return
    this.due = null
    for (const page of this.pages) page.resume(due)
  }
}

export function createReaderSource(deps: ReaderSourceDeps): SharedReaderSource {
  return new DefaultReaderSource(deps)
}
