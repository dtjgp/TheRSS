import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { SavedSourceUpdateStatus } from '../../../shared/savedSourceUpdate'
import type {
  ChangeRefusal,
  ChangeResult,
  LibraryChange,
  LibraryStatus,
  Reply,
  WorkKey
} from '../../../shared/library'
import { absorbOldRows, type Takeover } from './absorb'
import { ChangeWriter, canUndo, namedBy, type WritePlace } from './changes'
import { contentHash, itemWorkKey, type ContentRow, type IdentityRow } from './content'
import type { OldWriteGuard } from '../oldWriteGuard'
import {
  hasSummary,
  insertFoundItem,
  judgeOldRows,
  sessionItem,
  type FoundItem,
  type WriteTimes
} from './items'
import { Journal } from './journal'
import { migrateLibrary, type MigrationPlace } from './migrate'
import { countOldChanges, oldChangeCount } from './oldChanges'
import { LibraryFailure, failureOf, isBusy } from './problems'
import { LIBRARY_VERSION, libraryVersion } from './schema'
import { readAfter, type Named } from './states'
import { LibraryTables } from './tables'

/** One action of the user waits this long for another process. The window does not respond then. */
const WRITE_WAIT_MS = 2_000
const REMEMBERED_CHANGES = 200
const REMEMBERED_UNDOS = 20

interface Undo {
  readonly id: string
  readonly journal: Journal
  /** The work whose marks it changes. A new content of that work ends it. */
  readonly marksOf: WorkKey | null
}

/** Keeps the newest entries only. */
function remember<T>(entries: Map<string, T>, id: string, value: T, most: number): void {
  entries.set(id, value)
  if (entries.size > most) entries.delete(entries.keys().next().value as string)
}

/** What a transaction decided. It takes effect only after the commit. */
interface Writing extends WriteTimes {
  /** True when the old interface or another process changed something. */
  readonly outside: boolean
  undo: Undo | null
  relist: boolean
  /** The count of the old changes before a write of the old interface, which stays an outside one. */
  oldChanges: number | null
}

export interface LibraryOptions extends MigrationPlace {
  readonly clock?: () => number
  /** Continues the numbers of the replies that were sent before the library was open. */
  readonly nextSeq?: () => number
}

/**
 * The only owner of saved, queued, read and dismissed works, projects and notes. Every write takes
 * over the old rows first, in the same transaction. Contract: M3_CONTRACT.md, section 9.
 */
export class Library {
  readonly tables: LibraryTables
  readonly #database: Database.Database
  readonly #options: LibraryOptions
  #seq = 0
  #outside = 0
  #skipped = 0
  readonly #run = randomUUID()
  #generation = 0
  /** The other writers up to this value are taken over. */
  #dataVersion: number | null = null
  /** The changes of this connection in the old tables that are taken over or are its own. */
  #oldChanges: number | null = null
  /** Our own connection wrote something else that belongs to the library, such as an analysis. */
  #isDirty = false
  #latest = 0
  #isWriting = false
  #undo: Undo | null = null
  /** The last answers to an undo, for a request that is repeated because its answer was lost. */
  readonly #undone = new Map<string, Reply<ChangeResult>>()
  readonly #names = new Map<string, Named>()
  /** The additions of this run, so that a repeated request adds nothing. */
  readonly #added = new Map<string, string>()
  /** Notes and projects that this run removed. An undo can need their numbers again. */
  readonly #removed = new Set<string>()

  private constructor(database: Database.Database, options: LibraryOptions) {
    this.#database = database
    this.#options = options
    this.tables = new LibraryTables(database)
  }

  /** Opens the library, with the migration when the file has none. Throws `LibraryFailure`. */
  static open(database: Database.Database, options: LibraryOptions): Library {
    const library = new Library(database, options)
    try {
      library.#open()
    } catch (error) {
      throw failureOf(error)
    }
    return library
  }

  #open(): void {
    this.#transaction(WRITE_WAIT_MS, (now) => {
      this.#options.check()
      countOldChanges(this.#database)
      const version = libraryVersion(this.#database)
      if (version !== null && version > LIBRARY_VERSION) throw new LibraryFailure('newer')
      return version === null
        ? migrateLibrary(this.#database, this.tables, this.#options, now)
        : absorbOldRows(this.tables, false, now)
    })
    this.#options.onStep?.('committed')
  }

  get status(): LibraryStatus {
    return { phase: 'ready', outside: this.#outside, skipped: this.#skipped }
  }
  /** Lists that started before the last change of this number are out of date. */
  get generation(): string {
    return `${this.#run}.${this.#generation}`
  }
  /** The set of recorded papers of the wiki changed. */
  relist(): void {
    this.#generation += 1
  }

  reply<T>(value: T): Reply<T> {
    const seq = this.#options.nextSeq?.() ?? (this.#seq += 1)
    return { seq, status: this.status, value }
  }

  /** Reads one state of the database. It first takes over the old rows, but never waits for it. */
  read<T>(get: () => T): Reply<T> {
    this.takeOver()
    return this.#database.transaction(() => this.reply(get())).deferred()
  }

  /** `changed` says that this connection wrote old rows. Without the lock the next read retries. */
  takeOver(changed = false): void {
    this.#isDirty ||= changed
    const version = this.#database.pragma('data_version', { simple: true }) as number
    const isTaken =
      version === this.#dataVersion && oldChangeCount(this.#database) === this.#oldChanges
    if (!this.#isDirty && isTaken) return
    try {
      this.#write(0, () => undefined)
    } catch (error) {
      if (!isBusy(error)) throw error
    }
  }

  /** `place` is asked under the write lock, where the settings behind it cannot change. */
  change(change: LibraryChange, place: () => WritePlace): Reply<ChangeResult> {
    const named = namedBy(change)
    const addition =
      change.kind === 'add-note'
        ? { id: change.noteId, content: JSON.stringify([change.kind, change.key, change.text]) }
        : change.kind === 'create-project'
          ? {
              id: change.projectId,
              content: JSON.stringify([change.kind, change.first?.key ?? null, change.name])
            }
          : null
    let removed: readonly string[] = []
    const result = this.#stored((writing): ChangeResult => {
      const known = addition && this.#added.get(addition.id)
      if (known !== null && known !== undefined)
        return known === addition?.content
          ? { result: 'done', changeId: null, ...readAfter(this.tables, named) }
          : this.#refused('conflict', named)
      if (addition && this.#removed.has(addition.id)) return this.#refused('conflict', named)
      const journal = new Journal(this.tables)
      const refusal = this.#inSavepoint(() =>
        new ChangeWriter(
          this.tables,
          journal,
          place(),
          writing,
          (key) => writing.undo?.journal.lastPosition(key) ?? -1
        ).write(change)
      )
      if (refusal !== null) return this.#refused(refusal, named)
      if (change.kind === 'mark' && change.mark === 'dismissed' && !change.value)
        writing.relist = true
      removed = journal.removedIds()
      const changeId = canUndo(change) ? randomUUID() : null
      if (changeId)
        writing.undo = {
          id: changeId,
          journal,
          marksOf: change.kind === 'mark' ? change.key : null
        }
      return { result: 'done', changeId, ...readAfter(this.tables, named) }
    })
    if (result.result === 'done') {
      if (addition) this.#added.set(addition.id, addition.content)
      for (const id of removed) this.#removed.add(id)
      if (result.changeId) remember(this.#names, result.changeId, named, REMEMBERED_CHANGES)
    }
    return this.reply(result)
  }

  undo(id: string): Reply<ChangeResult> {
    // The first reply was lost. The undo itself runs once, and a refusal stays the same too.
    const known = this.#undone.get(id)
    if (known) return known
    const named = this.#names.get(id) ?? { work: null, projects: false, notes: false }
    const result = this.#stored((writing): ChangeResult => {
      if (writing.undo?.id !== id) return this.#refused('stale', named)
      writing.undo.journal.restore()
      writing.undo = null
      writing.relist = true
      return { result: 'done', changeId: null, ...readAfter(this.tables, named) }
    })
    const reply = this.reply(result)
    if (result.result !== 'failed') remember(this.#undone, id, reply, REMEMBERED_UNDOS)
    return reply
  }

  /**
   * The one way for every write of the old interface: the takeover, the check of its rows and the
   * write itself under one lock. After a refusal or an error only the takeover stays. The next
   * takeover brings what it wrote into the library, as any other change of the old interface.
   */
  readonly oldWrite: OldWriteGuard = (rows, write) => {
    // A write of the library uses the old one inside, after its own check of the same row.
    if (this.#isWriting) return write(new Map())
    return this.#guarded((writing) => {
      writing.oldChanges = oldChangeCount(this.#database)
      const asked = rows()
      const left = judgeOldRows(this.tables, asked)
      if (!left)
        throw new Error('A stored row is damaged or belongs to another item. Nothing was saved.')
      const result = write(left)
      if (asked.table === 'discovery_item' && asked.obtainedAt)
        for (const [index, { id }] of asked.items.entries()) {
          const stored = left.has(index) ? undefined : this.tables.item(id)
          if (stored) this.#storeTime(id, stored, asked.obtainedAt)
        }
      return result
    })
  }

  /** One old write after the takeover. A refusal or an error takes back only the write itself. */
  #guarded<T>(work: (writing: Writing) => T): T {
    const answer = this.#write(WRITE_WAIT_MS, (writing) => {
      this.#database.exec('SAVEPOINT library_old_write')
      try {
        // What the write decided, such as the end of the undo, counts only when it is stored.
        const decided = { ...writing }
        const value = work(decided)
        this.#database.exec('RELEASE library_old_write')
        Object.assign(writing, decided)
        return { value }
      } catch (error) {
        // Some errors of SQLite already ended the transaction.
        if (!this.#database.inTransaction) throw error
        this.#database.exec('ROLLBACK TO library_old_write; RELEASE library_old_write')
        return { error }
      }
    })
    if ('error' in answer) throw answer.error
    return answer.value
  }

  /**
   * An analysis, a promotion or a capture uses a search result. It replaces the stored content,
   * except in a version that is saved, also while it is dismissed. `store` is the old write.
   */
  useSessionItem(sessionId: string, itemId: string, store: (now: string) => void): void {
    this.#guarded((writing) => {
      const found = sessionItem(this.tables, sessionId, itemId)
      // The old write says that this search does not have it.
      if (!found) return store(writing.now)
      const key = itemWorkKey(itemId, found)
      const verdict = this.tables.judge(itemId, found)
      if (verdict === 'other') throw new Error('The stored item is another one')
      if (key === null || verdict === 'invalid') throw new Error('The item has no valid ID')
      const item = this.tables.item(itemId)
      if (
        verdict === 'damaged' ||
        item?.triage_state === 'saved' ||
        item?.before_dismiss === 'saved'
      )
        return
      this.#replaceContent(writing, itemId, () => store(writing.now))
      this.#storeTime(itemId, found, found.retrieved_at)
    })
  }

  /**
   * Stores when `content` was obtained for this version, or that nobody knows it. A new version gets
   * its baseline too.
   */
  #storeTime(itemId: string, content: ContentRow & IdentityRow, at: string | null): void {
    const key = itemWorkKey(itemId, content)
    if (!key) throw new Error('The item has no valid ID')
    const isNew = !this.tables.item(itemId)?.work_key
    this.tables
      .sql(
        // SQLite checks the new row before the conflict, so it needs a state for a dismissed item.
        `INSERT INTO library_item(
             item_id, work_key, seen_triage, before_dismiss, obtained_at, obtained_hash)
           SELECT id, ?, triage_state, CASE triage_state WHEN 'dismissed' THEN 'viewed' END, ?, ?
           FROM discovery_item WHERE id = ?
           ON CONFLICT(item_id) DO UPDATE SET
             seen_triage = excluded.seen_triage, skipped = 0,
             before_dismiss = CASE excluded.seen_triage WHEN 'dismissed' THEN library_item.before_dismiss END,
             obtained_at = excluded.obtained_at, obtained_hash = excluded.obtained_hash`
      )
      .run(key, at, at && contentHash(content), itemId)
    if (isNew) this.tables.refreshDisplay(key)
  }

  /**
   * The saved source update. `store` writes the content and says when it was obtained, and only the
   * library stores that time. A row that was skipped or has no baseline stays as it is.
   */
  updateContent(
    itemId: string,
    store: (now: string, obtained: (at: string) => void) => SavedSourceUpdateStatus
  ): SavedSourceUpdateStatus {
    return this.#guarded((writing) => {
      if (!this.tables.item(itemId) || this.tables.judge(itemId) !== 'fits') return 'unavailable'
      return this.#replaceContent(writing, itemId, () =>
        store(writing.now, (at) => {
          const stored = this.tables.item(itemId)
          if (stored)
            this.tables
              .sql('UPDATE library_item SET obtained_at = ?, obtained_hash = ? WHERE item_id = ?')
              .run(at, contentHash(stored), itemId)
        })
      )
    })
  }

  /** Compares under the write lock. The undo ends also when a later write brings the text back. */
  #replaceContent<T>(writing: Writing, itemId: string, store: () => T): T {
    const before = this.tables.item(itemId)
    const result = store()
    const after = this.tables.item(itemId)
    if (
      before?.work_key &&
      after &&
      writing.undo?.marksOf === before.work_key &&
      contentHash(before) !== contentHash(after)
    )
      writing.undo = null
    return result
  }

  /**
   * Stores a paper that was looked up by its identifier. A record of the same version stays as it
   * is. Then the rows under the lock say whether the work has a summary: `kept` when it has none.
   */
  addPaper(key: WorkKey, paper: FoundItem, obtainedAt: string): 'done' | 'kept' {
    return this.#write(WRITE_WAIT_MS, (writing) => {
      const { tables } = this
      const known = tables.item(paper.item_id)
      // An ID that stands for another paper is refused by the insertion.
      if (known?.work_key === key && tables.judge(paper.item_id, paper) !== 'other')
        return hasSummary(tables, key) ? 'done' : 'kept'
      tables.ensureWork(key, 'paper', writing.now)
      insertFoundItem(tables, paper, key, obtainedAt, writing)
      return 'done'
    })
  }

  #refused(reason: ChangeRefusal, named: Named): ChangeResult {
    return { result: 'refused', reason, ...readAfter(this.tables, named) }
  }

  /** A refusal takes back the write and keeps the takeover. */
  #inSavepoint(write: () => ChangeRefusal | null): ChangeRefusal | null {
    this.#database.exec('SAVEPOINT library_change')
    const refusal = write()
    if (refusal !== null) this.#database.exec('ROLLBACK TO library_change')
    this.#database.exec('RELEASE library_change')
    return refusal
  }

  /** After an error the transaction is certainly rolled back, so the reply can say so. */
  #stored(work: (writing: Writing) => ChangeResult): ChangeResult {
    try {
      return this.#write(WRITE_WAIT_MS, work)
    } catch (error) {
      if (this.#database.inTransaction) throw error
      return { result: 'failed', problem: isBusy(error) ? 'busy' : 'storage' }
    }
  }

  /** One write: the takeover, the work, the commit, and only then the effect in memory. */
  #write<T>(wait: number, work: (writing: Writing) => T): T {
    return this.#transaction(wait, (now) => absorbOldRows(this.tables, false, now), work)
  }

  #transaction<T>(
    wait: number,
    takeOver: (now: string) => Takeover,
    work?: (writing: Writing) => T
  ): T {
    const database = this.#database
    const waited = database.pragma('busy_timeout', { simple: true }) as number
    database.pragma(`busy_timeout = ${wait}`)
    try {
      database.exec('BEGIN IMMEDIATE')
      try {
        // Read under the lock: a later value belongs to a write that this one did not see.
        const version = database.pragma('data_version', { simple: true }) as number
        // Also under the lock and before the takeover, which writes old rows itself.
        const isOldWrite =
          this.#oldChanges !== null && oldChangeCount(database) !== this.#oldChanges
        const taken = takeOver(this.#time(version !== this.#dataVersion))
        const outside =
          taken.changed ||
          isOldWrite ||
          (this.#dataVersion !== null && version !== this.#dataVersion)
        const writing: Writing = {
          now: this.#time(taken.changed),
          clock: new Date(this.#clock()).toISOString(),
          outside,
          undo: outside ? null : this.#undo,
          relist: outside,
          oldChanges: null
        }
        this.#isWriting = true
        const result = work?.(writing) as T
        const oldChanges = writing.oldChanges ?? oldChangeCount(database)
        database.exec('COMMIT')
        if (writing.relist) this.#generation += 1
        if (outside && this.#dataVersion !== null) this.#outside += 1
        this.#dataVersion = version
        this.#oldChanges = oldChanges
        this.#isDirty = false
        this.#skipped = taken.skipped
        this.#undo = writing.undo
        return result
      } catch (error) {
        if (database.inTransaction) database.exec('ROLLBACK')
        throw error
      }
    } finally {
      this.#isWriting = false
      database.pragma(`busy_timeout = ${waited}`)
    }
  }

  #clock(): number {
    return (this.#options.clock ?? Date.now)()
  }

  /** Strictly later than every time in the library, also when the clock of the system went back. */
  #time(isStale: boolean): string {
    if (isStale && libraryVersion(this.#database) !== null) {
      const stored = Date.parse(this.tables.latestTime())
      if (stored > this.#latest) this.#latest = stored
    }
    this.#latest = Math.max(this.#clock(), this.#latest + 1)
    return new Date(this.#latest).toISOString()
  }
}
