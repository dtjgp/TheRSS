import type { ReportRow } from '../core/storage/library/tables'
import type { ReportReaderResult } from '../shared/reportReader'

/** One edition that this run read and stored. The rows are those that a reply can show. */
export interface StoredEdition {
  readonly ticket: string
  readonly rows: ReadonlyMap<string, ReportRow>
}

/** These editions can still change, so they are read again in every run. */
export const RECENT_EDITIONS = 5

/**
 * What this run knows of the dates of one report source. Reads are numbered by their start.
 * Another source or another generation begins with a new object. Contract: M3_CONTRACT.md, 9.8.
 */
export class ReportDates {
  /** The dates of the newest list, and those that it could not take away yet. */
  list: readonly string[] = []
  #isListed = false
  /** The works that came while no row could be used have got their titles. */
  hasTitles = false
  #listOrder = 0
  /**
   * The dates of the newest list without a gap and all that later lists have named, and the number
   * of the last read that had started by the time of that list.
   */
  #complete: { readonly dates: ReadonlySet<string>; readonly floor: number } | null = null
  /** For a date that came back: the last read that had started while it was away. */
  #floors: ReadonlyMap<string, number> = new Map()
  /** The newest read of each date that has answered, also when nothing of it could be stored. */
  readonly #orders = new Map<string, number>()
  /** Listed dates that could not be read. */
  readonly #failed = new Set<string>()
  /** Dates whose rows are not known to be those of the last read. They must be read again. */
  readonly #pending = new Set<string>()
  /**
   * The last read of the newest edition that had no result, and the last one that had. Such a read
   * names no date. Until the newest edition is read again, the recent ones are not known.
   */
  #doubtOrder = 0
  #newestOrder = 0
  /** Null: the last read has failed. */
  readonly #editions = new Map<string, StoredEdition | null>()

  /**
   * The one condition for every use of a row of the index in a reply: the folder is listed, the
   * last read of the date was stored, and the row is that of the edition which the ticket names.
   */
  admit(row: ReportRow): string | null | undefined {
    const date = row.edition_date
    if (!this.isListed || !this.isKnown(date)) return null
    if (this.#complete && !this.#complete.dates.has(date)) return null
    const edition = this.#editions.get(date)
    if (!edition) return edition
    const known = edition.rows.get(row.arxiv_id)
    if (
      known?.title === row.title &&
      known.reason === row.reason &&
      known.priority === row.priority
    )
      return edition.ticket
    // Another process has stored another content of the file.
    this.#pending.add(date)
    return null
  }

  /** False when the folder could not be listed since. */
  get isListed(): boolean {
    return this.#isListed
  }
  set isListed(isListed: boolean) {
    this.#isListed = isListed
    if (!isListed) this.hasTitles = false
  }

  /** Nothing says that the rows of this date are out of date. */
  isKnown(date: string): boolean {
    return !this.#failed.has(date) && !this.#pending.has(date)
  }
  get pending(): Iterable<string> {
    return this.#pending
  }
  hasFailed(date: string): boolean {
    return this.#failed.has(date)
  }
  /** The newest edition must be confirmed. */
  get isInDoubt(): boolean {
    return this.#doubtOrder > this.#newestOrder
  }

  ticketOf(date: string): string | null | undefined {
    const edition = this.#editions.get(date)
    return edition ? edition.ticket : edition
  }

  /** A write from a row that was shown is still accepted while a later read of its date runs. */
  edition(date: string, ticket: string): StoredEdition | undefined {
    const edition = this.#editions.get(date)
    return edition?.ticket === ticket ? edition : undefined
  }

  /** False for a read that is older than another one, or than a time without this date. */
  accepts(date: string, order: number): boolean {
    return order > this.#floorOf(date) && order > (this.#orders.get(date) ?? 0)
  }
  #floorOf(date: string): number {
    if (this.#complete && !this.#complete.dates.has(date)) return this.#complete.floor
    return this.#floors.get(date) ?? 0
  }

  hasListSince(order: number): boolean {
    return this.#listOrder >= order
  }
  isNewestList(order: number): boolean {
    return order > this.#listOrder
  }

  /**
   * Notes what a read has seen before anything of it is stored, so that a locked database does not
   * let an older read come back. The rows of its date, and those of the dates that are gone, wait
   * for `store` and `settleList`. True when the content of the date is newer than all before. A
   * repeated call changes nothing. `latest`: no read with a higher number has started.
   */
  observe(
    order: number,
    { date, dates }: ReportReaderResult,
    isComplete: boolean,
    latest: number
  ): boolean {
    if (this.isNewestList(order)) this.#observeList(order, dates, isComplete, latest)
    // A folder that is not there says nothing about its newest edition.
    if (date === (dates[0] ?? null) && (isComplete || date !== null))
      this.#newestOrder = Math.max(this.#newestOrder, order)
    // The list of the same read can say that there is no such file. Then it did not fail.
    if (date === null || !this.accepts(date, order)) return false
    this.#orders.set(date, order)
    this.#pending.add(date)
    return true
  }
  #observeList(order: number, dates: readonly string[], isComplete: boolean, latest: number): void {
    this.#listOrder = order
    this.isListed = isComplete || dates.length > 0
    if (!this.isListed) return
    const listed = new Set(dates)
    // A list at the limit proves that its own dates are there, and nothing about the others.
    const known = isComplete ? listed : new Set([...(this.#complete?.dates ?? []), ...dates])
    if (isComplete || this.#complete) {
      this.#floors = new Map([...known].map((date) => [date, this.#floorOf(date)]))
      this.#complete = {
        dates: known,
        floor: isComplete ? latest : (this.#complete?.floor ?? latest)
      }
    }
    if (isComplete) for (const old of this.list) if (!listed.has(old)) this.#pending.add(old)
    this.list = [...new Set([...dates, ...this.list])].sort().reverse()
    if (this.isInDoubt)
      for (const date of dates.slice(0, RECENT_EDITIONS))
        if ((this.#orders.get(date) ?? 0) < this.#doubtOrder) this.#pending.add(date)
  }

  /** The rows of the dates that are gone are deleted. */
  settleList(dates: readonly string[], isComplete: boolean): void {
    if (!this.isListed) return
    this.list = dates
    if (!isComplete) return
    const listed = new Set(dates)
    for (const known of [this.#failed, this.#pending, this.#editions])
      for (const date of known.keys()) if (!listed.has(date)) known.delete(date)
  }

  /** Called in the transaction that writes the rows, after `observe` has accepted the read. */
  store(date: string, edition: StoredEdition | null): void {
    this.#pending.delete(date)
    this.#editions.set(date, edition)
    if (edition) this.#failed.delete(date)
    else this.#failed.add(date)
  }

  /** The transaction was not committed. A later read of the date still counts. */
  reopen(date: string | null, order: number): void {
    if (date !== null && this.#orders.get(date) === order) this.#pending.add(date)
  }

  /** The read had no result. False when that of a later read counts. */
  fail(date: string, order: number): boolean {
    if (order <= this.#floorOf(date) || order < (this.#orders.get(date) ?? 0)) return false
    this.#orders.set(date, order)
    this.#failed.add(date)
    this.#editions.set(date, null)
    return true
  }
  /** The database could not take the failure, so the next start would not know it. */
  retryLater(date: string): void {
    this.#failed.delete(date)
    this.#pending.add(date)
  }

  /** The folder could not be listed, so the list from before is not used any more. */
  failList(order: number): void {
    if (!this.isNewestList(order)) return
    this.#listOrder = order
    this.isListed = false
  }

  /**
   * The read of the newest edition had no result. The list from before cannot say which edition
   * that was, so it is not used any more. False when a later read has confirmed the newest one.
   */
  failNewest(order: number): boolean {
    if (order <= this.#newestOrder) return false
    this.#doubtOrder = Math.max(this.#doubtOrder, order)
    this.#listOrder = Math.max(this.#listOrder, order)
    this.isListed = false
    return true
  }
}
