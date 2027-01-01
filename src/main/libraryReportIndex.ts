import {
  addMissingTitles,
  deleteMissingDates,
  freshDates,
  isCompleteList,
  keepAsStale,
  keepOnlySource,
  recordEdition,
  rememberTitles,
  reportSource,
  writeIndex
} from '../core/storage/library/reportIndex'
import type { LibraryTables, ReportRow } from '../core/storage/library/tables'
import { isWanted, requireWanted, type StillWanted } from '../core/stillWanted'
import type { LibrarySearch } from '../shared/library'
import type { ReaderSettings } from '../shared/readerState'
import type { ReportReaderResult } from '../shared/reportReader'
import {
  readerReportEnvelopeSchema,
  readerReportRequestSchema,
  type ReaderReportEnvelope,
  type ReaderReportRequest
} from '../shared/readerWorkspace'
import type { LibraryEditions } from './libraryEditions'
import { RECENT_EDITIONS, ReportDates } from './libraryReportDates'
import type { ReaderService } from './readerService'
import { ReportReadsStopped, ReportReadTimeout } from './reportReadQueue'

/**
 * Follows the daily reports for the search. It stands outside of the reader and stores only final
 * results, those of the pages and its own. A result that belongs to an earlier configuration is
 * dropped in the turn of the write. After every wait the settings are compared first, and work
 * that is out of date ends there. Contract: M3_CONTRACT.md, section 9.8.
 */
/** Another process can hold the database for a moment. */
const WRITE_ATTEMPTS = 3
const WRITE_PAUSE_MS = 1_000

type Progress = LibrarySearch['index']

export interface LibraryReportIndexOptions {
  readonly editions: LibraryEditions
  readonly settings: () => ReaderSettings
  readonly pause?: (milliseconds: number) => Promise<void>
}

/** What was true when a read started. */
interface Started {
  readonly generation: number
  readonly settings: ReaderSettings
  readonly source: Source | null
  readonly order: number
  /** The run that asked for it. It stores nothing after its end. */
  readonly run?: object | undefined
}

/** Who waits for a read, and for how long its answer is of use. */
interface Asked extends Pick<Started, 'generation' | 'run'> {
  readonly stillWanted?: StillWanted | undefined
}

export class LibraryReportIndex {
  /** The reports for the pages. Each daily edition that a page reads also updates the index. */
  readonly reader: ReaderService
  #tables: LibraryTables | null = null
  /** The run in progress, or null. A new object ends the older run at its next step. */
  #run: object | null = null
  #settled: Promise<void> = Promise.resolve()
  /** The source that the reader named last. Every row of another one stays out of all replies. */
  #source: Source | null = null
  /** The number of the read that decided about `#source`. */
  #sourceOrder = 0
  /** Nothing of a read before this one is stored, because what was known of its order is gone. */
  #firstOrder = 0
  /** The settings changed in this process since the rows were written. */
  #isChanged = false
  /** The reader said that no daily report is open. */
  #isClosed = false
  /** What is known of the dates of `#source`. */
  #dates = new ReportDates()
  /** Dates to read again when a source is confirmed. Nothing is written for them before that. */
  #unread: ReadonlySet<string> = new Set()
  /** A reply met a row that must be read again. The run begins after that transaction. */
  #isDue = false
  /** A page could not read the newest edition. One run tries to confirm it. */
  #mustConfirm = false
  /** Reads are numbered, so that an older one never replaces a newer one. */
  #order = 0

  constructor(private readonly options: LibraryReportIndexOptions) {
    const { reader } = options.editions
    options.editions.onChange = () => this.sourceChanged()
    options.editions.findKnown = (date, ticket) => {
      const edition = this.#dates.edition(date, ticket)
      return edition && this.#source
        ? { scope: this.#source.scope, kind: 'daily', date, papers: edition.rows }
        : undefined
    }
    this.reader = {
      ...reader,
      readReport: (request, stillWanted) => {
        const asked = readerReportRequestSchema.safeParse(request)
        if (!asked.success || asked.data.kind !== 'daily')
          return reader.readReport(request, stillWanted)
        return this.#readForPage(asked.data, stillWanted)
      }
    }
  }

  /** The library is open. Its tables exist only from now on. */
  open(tables: LibraryTables): void {
    this.#tables = tables
    tables.openReports = () => this.source()
    tables.admitReport = (row) => this.admit(row)
    this.#begin()
  }

  /** Runs in the turn of the commit of new report settings. */
  sourceChanged(): void {
    this.#isChanged = true
    this.#isClosed = false
    this.#sourceOrder = this.#order
    this.#forgetSource()
    if (this.#tables) this.#begin()
  }

  retry(): void {
    if (this.#tables && this.#run === null) this.#begin()
  }

  /** Before a read of the library: follows other settings and fills in dates that nobody tried. */
  check(): void {
    if (!this.#tables) return
    try {
      this.options.editions.sync()
    } catch {
      // Then `source` answers null too.
      return
    }
    this.#continue()
  }

  /**
   * The source whose rows can be used in this transaction. Null while none is confirmed, and after
   * any change of the settings, also one of another process that nothing here has seen yet.
   */
  source(): string | null {
    const source = this.#source
    if (!source) return null
    try {
      return this.options.editions.isCurrent(source.generation) ? source.name : null
    } catch {
      return null
    }
  }

  /** For a row of `source` in the same transaction. A row that is refused is read again. */
  admit(row: ReportRow): string | null | undefined {
    const wasKnown = this.#dates.isKnown(row.edition_date)
    const ticket = this.#dates.admit(row)
    if (wasKnown && !this.#dates.isKnown(row.edition_date) && !this.#isDue) {
      this.#isDue = true
      queueMicrotask(() => {
        this.#isDue = false
        this.check()
      })
    }
    return ticket
  }

  /** Follows from the list, the rows and the failed dates, so that it cannot be out of date. */
  get progress(): Progress {
    const isRunning = this.#run !== null || this.#isDue
    const fresh = this.#fresh()
    if (!fresh) {
      const state = isRunning ? 'running' : !this.#tables || this.#isClosed ? 'none' : 'failed'
      return { state, done: 0, total: 0 }
    }
    const { list, isListed, isInDoubt } = this.#dates
    const total = list.length
    const known = list.filter((date) => fresh.has(date)).length
    // One of them is the newest edition, and nobody knows which one.
    const done = isInDoubt ? Math.min(known, Math.max(total - 1, 0)) : known
    const isDone = isListed && !isInDoubt && done === total
    return { state: isRunning ? 'running' : isDone ? 'done' : 'failed', done, total }
  }
  get isUsable(): boolean {
    return this.source() !== null
  }
  settled(): Promise<void> {
    return this.#settled
  }

  /** The edition of the last read of a day. Undefined: not read yet. Null: that read failed. */
  ticketOf(date: string): string | null | undefined {
    return this.#dates.ticketOf(date)
  }

  /** Reads the editions that a search needs, only while its source is open. */
  async findTickets(dates: readonly string[], stillWanted?: StillWanted): Promise<void> {
    const { generation } = this.options.editions
    for (const date of dates) {
      const read = await this.#readFor({ generation, stillWanted }, date)
      if (!read || isFinal(read.error)) return
    }
  }

  // ---------- The run

  #begin(): void {
    const run = {}
    const first = this.#order + 1
    this.#run = run
    this.#mustConfirm = false
    const settled = this.#fill(run)
      .then(
        () => true,
        () => false
      )
      .then((isWhole) => {
        if (this.#run !== run) return
        this.#run = null
        // The run had an error before it saw the folder.
        if (!isWhole && !this.#dates.hasListSince(first)) this.#dates.isListed = false
        // The run can have stopped at settings that another process changed.
        this.options.editions.sync()
        // Or at a folder that a page found again later. After an error the next read continues.
        if (isWhole || this.#mustConfirm) this.#continue()
      })
      .catch(() => undefined)
    // The first step can already have found other settings and replaced this run.
    if (this.#run === run) this.#settled = settled
  }

  async #fill(run: object): Promise<void> {
    const { editions } = this.options
    // Another process can have changed the settings. Then this starts a run of its own.
    editions.sync()
    if (this.#run !== run) return
    const started = this.#start(run)
    const { settings, sourceScope, origin } = await editions.reader.getConfig()
    if (!this.#goesOn(started)) return
    const isClosed = !settings.enabled || !settings.daily || origin === 'unconfigured'
    if (isClosed || sourceScope === null) {
      this.#isClosed = isClosed
      if (isClosed) this.#forgetSource()
      else this.#loseSource()
      // A folder that cannot be read now may be the same one as before. Its rows stay hidden.
      if (isClosed || this.#isChanged)
        await this.#write(started, (tables) => keepOnlySource(tables, null))
      return
    }
    this.#confirm(sourceScope, started)
    const source = this.#source?.name
    if (source === undefined) return
    await this.#write(started, (tables) => keepOnlySource(tables, source))
    if (!this.#goesOn(started)) return
    this.#isChanged = false

    // The newest edition comes with the list of all dates.
    const tried = new Set<string>()
    let date: string | undefined
    do {
      const read = await this.#readFor(started, date)
      if (!this.#goesOn(started)) return
      if (read?.error) throw read.error
      const found = date ?? read?.result?.date
      if (found) tried.add(found)
      if (this.#dates.isListed && !this.#dates.hasTitles) {
        await this.#write(started, (tables) => addMissingTitles(tables, source))
        if (!this.#goesOn(started)) return
        this.#dates.hasTitles = true
      }
      date = this.#next(tried)
    } while (date !== undefined)
  }

  /** New dates can come with every read, so the next one is chosen only now, the newest first. */
  #next(tried: ReadonlySet<string>): string | undefined {
    const fresh = this.#fresh()
    const { list, isListed } = this.#dates
    if (!fresh || !isListed) return undefined
    const isRecent = new Set(list.slice(0, RECENT_EDITIONS))
    return list.find((date) => !tried.has(date) && (!fresh.has(date) || isRecent.has(date)))
  }

  /** The dates whose rows equal the file that was read last. Null without a confirmed source. */
  #fresh(): Set<string> | null {
    const source = this.source()
    if (source === null || !this.#tables) return null
    return new Set(freshDates(this.#tables, source).filter((date) => this.#dates.isKnown(date)))
  }

  /** Begins a run when the confirmed source has rows or titles to correct, or untried dates. */
  #continue(): void {
    const fresh = this.#run === null ? this.#fresh() : null
    if (!fresh) return
    const { list, isListed, hasTitles, isInDoubt } = this.#dates
    const isUntried = (date: string) => !fresh.has(date) && !this.#dates.hasFailed(date)
    // Every run begins with the newest edition. When that has failed, only `#mustConfirm`, a page
    // that has read it or the user begins the next one.
    if (isInDoubt && !this.#isChanged && !this.#mustConfirm) return
    if (this.#mustConfirm || this.#isChanged || (isListed && (!hasTitles || list.some(isUntried))))
      this.#begin()
  }

  /** A page asks. What it asked for ends with the settings of that time, also while it waits. */
  async #readForPage(
    request: ReaderReportRequest,
    stillWanted: StillWanted | undefined
  ): Promise<ReaderReportEnvelope> {
    const { editions } = this.options
    editions.sync()
    const { generation } = editions
    const asked = { generation, stillWanted }
    let started: Started | undefined
    try {
      return await editions.queue.run('page', {
        read: async () => {
          if (!this.#goesOn(asked)) return null
          started = this.#start()
          return editions.readForPage(request, generation, stillWanted)
        },
        // The only place that gives a report to the page and to the index.
        finish: (read) => {
          requireWanted(stillWanted)
          if (!started || !read || !this.#goesOn(asked)) return this.#superseded()
          const envelope = editions.publish(read)
          this.#follow(request, started, () =>
            this.#record(started as Started, envelope, request.date)
          )
          return envelope
        }
      })
    } catch (error) {
      const failed = isWanted(stillWanted) ? started : undefined
      if (failed) this.#follow(request, failed, () => this.#fail(failed, request.date))
      throw error
    }
  }

  /** The answer of the reader to a request whose settings are gone. */
  #superseded(): ReaderReportEnvelope {
    const { enabled, daily, obsidian } = this.options.settings()
    return readerReportEnvelopeSchema.parse({
      sourceScope: null,
      readerEnabled: enabled,
      moduleEnabled: enabled && daily,
      obsidianEnabled: obsidian,
      result: null,
      detail: enabled
        ? 'Reader configuration changed while reading; refresh to load the active source.'
        : 'Paper Reader is off. Enable it and choose a local folder to start reading.'
    })
  }

  /**
   * Reads and stores one edition, again after an error. Null when the work that asked for it ended.
   * A run repeats after an error of the disk or the database, a search only after that of a locked
   * database, and nothing after a timeout.
   */
  async #readFor(
    asked: Asked,
    date: string | undefined
  ): Promise<{ readonly result: ReportReaderResult | null; readonly error?: unknown } | null> {
    const { editions } = this.options
    for (let attempt = 1; this.#goesOn(asked); attempt += 1) {
      let started: Started | undefined
      try {
        return await editions.queue.run(asked.run ? 'background' : 'page', {
          read: async () => {
            // The read has its number only now, when no other one is in progress.
            if (!this.#goesOn(asked)) return null
            started = this.#start(asked.run)
            const request = { kind: 'daily' as const, ...(date ? { date } : {}) }
            return editions.readInBackground(request, asked.generation, asked.stillWanted)
          },
          finish: (envelope) => {
            if (!started || !envelope || !this.#goesOn(asked)) return null
            return { result: this.#record(started, envelope, date) ? envelope.result : null }
          }
        })
      } catch (error) {
        if (!this.#goesOn(asked)) return null
        if (started) this.#fail(started, date)
        const isLast = attempt === WRITE_ATTEMPTS || isFinal(error)
        if (isLast || (!asked.run && !isBusy(error))) return { result: null, error }
        await this.#pause()
      }
    }
    return null
  }

  /** Writes under the lock, and only while the run and the settings are still the same. */
  async #write(started: Started, write: (tables: LibraryTables) => void): Promise<void> {
    for (let attempt = 1; this.#goesOn(started) && this.#tables; attempt += 1) {
      const tables = this.#tables
      try {
        return writeIndex(tables, () => {
          if (this.#isCurrent(started)) write(tables)
        })
      } catch (error) {
        if (attempt === WRITE_ATTEMPTS) throw error
        await this.#pause()
      }
    }
  }

  /** After every wait: follows the settings of now, and says whether this work goes on. */
  #goesOn(work: Asked): boolean {
    if (!isWanted(work.stillWanted)) return false
    this.options.editions.sync()
    return this.#isCurrent(work)
  }

  #pause(): Promise<void> {
    const wait = (time: number) => new Promise<void>((done) => setTimeout(done, time))
    return (this.options.pause ?? wait)(WRITE_PAUSE_MS)
  }

  // ---------- The results

  #start(run?: object): Started {
    this.#order += 1
    return {
      generation: this.options.editions.generation,
      settings: this.options.settings(),
      source: this.#source,
      order: this.#order,
      ...(run ? { run } : {})
    }
  }

  #isCurrent({ run, generation }: Pick<Started, 'generation' | 'run'>): boolean {
    return (run === undefined || run === this.#run) && this.options.editions.isCurrent(generation)
  }

  /** Nothing of the source is used from now on. What belongs to it must be read again. */
  #forgetSource(): void {
    this.#source = null
    this.#dates = new ReportDates()
    this.#unread = new Set()
  }

  /** The root is not there now, under the same settings. What nobody could read is still unread. */
  #loseSource(asked?: string): void {
    const unread = [...this.#unread, ...this.#dates.pending, ...(asked ? [asked] : [])]
    this.#forgetSource()
    this.#unread = new Set(unread)
  }

  /** The folder itself can be replaced while the settings stay the same. The newest read decides. */
  #confirm(scope: string, { generation, order, settings }: Started): string {
    const name = reportSource(scope, settings)
    if (order < this.#sourceOrder) return name
    if (this.#source?.name !== name || this.#source.generation !== generation) {
      this.#source = { name, scope, generation }
      this.#dates = new ReportDates()
      for (const date of this.#unread) this.#dates.retryLater(date)
      this.#unread = new Set()
    }
    this.#sourceOrder = order
    this.#isClosed = false
    return name
  }

  /** What a page has read, or could not read. An error of the index must not reach the page. */
  #follow(request: ReaderReportRequest, started: Started, note: () => void): void {
    if (!this.#tables) return
    // Another format has other dates and another content.
    if ((request.format ?? started.settings.format) !== started.settings.format) return
    try {
      const wasConfirmed = this.#source !== null
      note()
      // The folder is gone, or it is back.
      if (this.#run === null && wasConfirmed !== (this.#source !== null)) this.#begin()
    } catch {
      // `#record` has noted what must be read again.
    }
    this.check()
  }

  /**
   * A read for the index had no usable result: it took too long, it had an error, or the reader
   * said so. This is the only place that follows from it. The next result is stored as always.
   */
  #fail(started: Started, date: string | undefined): void {
    const { order, run } = started
    const tables = this.#tables
    if (!tables || order < this.#firstOrder || !this.#goesOn(started)) return
    const source = this.#source
    if (!source) {
      if (date !== undefined) this.#unread = new Set([...this.#unread, date])
      return
    }
    // Another folder can have come under the same settings.
    if (started.source && started.source.name !== source.name) return
    if (date === undefined) {
      if (this.#dates.failNewest(order) && !run) this.#mustConfirm = true
      return
    }
    if (!this.#dates.fail(date, order)) return
    try {
      writeIndex(tables, () => {
        if (this.#isCurrent(started)) keepAsStale(tables, source.name, date)
      })
    } catch {
      this.#dates.retryLater(date)
    }
  }

  /** Stores one final result. False when it does not belong to the source that is open now. */
  #record(started: Started, envelope: ReaderReportEnvelope, asked: string | undefined): boolean {
    const { generation, order } = started
    const { result, sourceScope } = envelope
    const tables = this.#tables
    if (!tables || order < this.#firstOrder || !this.#isCurrent(started)) return false
    if (sourceScope === null) {
      if (order < this.#sourceOrder) return false
      this.#sourceOrder = order
      this.#firstOrder = order
      this.#loseSource(asked)
      return false
    }
    if (!result || result.kind !== 'daily') return false
    const source = this.#confirm(sourceScope, started)
    if (this.#source?.name !== source) return false

    const known = this.#dates
    if (isUnusable(result)) {
      known.failList(order)
      this.#fail(started, asked)
      return true
    }
    const { date, dates } = result
    const isNewestList = known.isNewestList(order)
    const isComplete = isNewestList && isCompleteList(result)
    const observe = () => known.observe(order, result, isComplete, this.#order)
    try {
      const isStored = writeIndex(tables, () => {
        // Checked under the lock, so that nothing can change between the check and the write.
        if (!this.#isCurrent(started)) return false
        // The works keep the titles that the replies have shown until now.
        if (isComplete) deleteMissingDates(tables, source, dates)
        if (!observe() || date === null) return true
        const rows = recordEdition(tables, source, result, new Date().toISOString())
        known.store(date, rows && { ticket: `${generation}.${result.editionToken}`, rows })
        rememberTitles(tables, source, date)
        return true
      })
      if (isStored && isNewestList) known.settleList(dates, isComplete)
      return isStored
    } catch (error) {
      observe()
      known.reopen(date, order)
      throw error
    }
  }
}

interface Source {
  readonly name: string
  readonly scope: string
  readonly generation: number
}

/** The reader could not open or list the folder, so it says nothing about any day. */
const isUnusable = ({ status, date, dates }: ReportReaderResult): boolean =>
  status === 'unavailable' && date === null && dates.length === 0

/** Another try would only keep the pages waiting, or the program from its end. */
const isFinal = (error: unknown): boolean =>
  error instanceof ReportReadTimeout || error instanceof ReportReadsStopped

const isBusy = (error: unknown): boolean =>
  String((error as { code?: unknown } | null)?.code).startsWith('SQLITE_BUSY')
