import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync } from 'node:fs'
import { lstat, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { expect } from 'vitest'
import { readReport, readReportWith } from '../core/integrations/reportReader'
import {
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import { simulateIo } from '../core/integrations/reportReaderIo.fixtures'
import { Lab } from '../core/storage/library/lab.testSupport'
import { LibraryTables } from '../core/storage/library/tables'
import { ResearchRepository } from '../core/storage/researchRepository'
import { AnsweredReads, generator, type Seen } from './libraryReportIndex.model.testSupport'
import {
  ExpiringQueue,
  PRIVATE_TEXT,
  dateOf,
  serviceOf,
  start,
  type App
} from './libraryReportIndex.testSupport'

export const PAPERS = Array.from(
  { length: 12 },
  (_, index) => `2612.${String(index + 1).padStart(5, '0')}`
)
/** Some days are only in one of the folders. */
export const DATES = {
  east: Array.from({ length: 8 }, (_, index) => dateOf(index)),
  west: Array.from({ length: 8 }, (_, index) => dateOf(index + 2))
} as const
/** Every start reads these again, whatever it knows. */
export const RECENT = 5
const MAX_TURNS = 20_000
const MAX_MILLISECONDS = 10_000
/**
 * Fails when something does not end. The turns alone do not show this: a fast event loop makes
 * all of them in less than 0.1 seconds, before the disk has answered.
 */
function endless(message: string): () => void {
  const since = performance.now()
  let turns = 0
  return () => {
    turns += 1
    if (turns > MAX_TURNS && performance.now() - since > MAX_MILLISECONDS) throw new Error(message)
  }
}
/** The number of the read that the present work belongs to. */
const started = new AsyncLocalStorage<number>()
export type Name = 'east' | 'west'
/** The last one is an error of the disk that the reader turns into a normal answer. */
export const FAILURES = ['takes too long', 'has an error', 'gives no result'] as const
type Papers = ReadonlyMap<string, string>
interface Folder {
  readonly root: string
  /** The titles of each day, or null for a file that nobody can read. */
  readonly days: Map<string, Papers | null>
  /** Every day that this folder ever had. */
  readonly known: Set<string>
  /** What is moved away now: nothing, the folder of the reports, or the whole root. */
  gone: 'nothing' | 'reports' | 'root'
}

/** They follow from the title, so that they need no random number. */
const detailsOf = (title: string) => ({
  reason: `why ${title}`,
  priority: (['direct', 'adjacent', 'weak'] as const)[title.length % 3] ?? 'direct'
})

type ReportResult = Awaited<ReturnType<typeof readReport>>
export const seenIn = (config: string, result: ReportResult): Omit<Seen, 'order'> => ({
  config,
  days: result.dates.length > 0 || result.emptyFolder ? result.dates : null,
  date: result.date,
  rows: result.editionToken
    ? result.papers.map(({ arxivId, title }) => `${result.date} ${arxivId} ${title}`).sort()
    : null
})

/** Two folders of reports, the settings and the time, and one started application on them. */
export class ReportWorld {
  readonly lab = new Lab()
  readonly random: ReturnType<typeof generator>
  readonly folders = {} as Record<Name, Folder>
  open: Name = 'east'
  isOn = true
  readonly works = new Set<string>()
  /** The first title that each work got. It stays forever. */
  readonly titles = new Map<string, string>()
  /** The folders that were open since each work was added. */
  readonly openSince = new Map<string, Set<Name>>()
  answered = new AnsweredReads(() => this.limit())
  /** A write was refused, or a folder was moved, so the index can be behind the reads. */
  isBehind = false
  /** Reads that have the content of the file and did not answer yet. */
  readonly late: (() => void)[] = []
  readonly pages = new Set<Promise<unknown>>()
  readonly seen = new Map<string, number>()
  app!: App
  service!: Awaited<ReturnType<typeof serviceOf>>
  /** For the message of a failure. */
  readonly last: string[] = []
  #count = 0
  isCalm = false
  isNextLate = false
  /** The next read has its number, but waits for this before it looks at the folder. */
  nextStart: Promise<void> | null = null
  /** What happens to the next read of the index or of a page. */
  nextFailure: (typeof FAILURES)[number] | null = null
  #lock: Database.Database | null = null
  #pauses = 0

  /** Counts the changes of each file on the disk. */
  readonly #versions = new Map<string, number>()
  /** The rows of a day when its file was damaged. They stay, whatever happens to other days. */
  readonly #kept = new Map<string, readonly string[]>()
  /** The version that a read or another process has put into the index, by folder and day. */
  readonly #indexed = new Map<string, number>()

  constructor(
    seed: number,
    /** How many days one list can name. */
    readonly limit: () => number,
    /** Reads the reports without the queue, so that the rules of the numbers are tested too. */
    readonly overlap = false
  ) {
    this.random = generator(seed)
  }

  count(what: string): void {
    this.seen.set(what, (this.seen.get(what) ?? 0) + 1)
  }

  async begin(): Promise<void> {
    for (const name of ['east', 'west'] as const) {
      this.folders[name] = {
        root: await makeRoot(),
        days: new Map(),
        known: new Set(),
        gone: 'nothing'
      }
      for (const date of DATES[name].slice(0, 6)) await this.writeDay(name, date)
    }
    this.lab.repository.saveReaderSettings({
      ...this.lab.repository.getReaderSettings(),
      enabled: true,
      root: this.folders.east.root
    })
    await this.launch()
  }

  async launch(): Promise<void> {
    this.answered = new AnsweredReads(() => this.limit())
    this.isBehind = false
    const queue = new ExpiringQueue()
    this.app = await start({
      lab: this.lab,
      root: '',
      open: false,
      ...(this.overlap ? { overlap: true } : { queue }),
      rootFs: {
        lstat: async (path) => {
          const wait = this.nextStart
          this.nextStart = null
          await wait
          return lstat(path, { bigint: true })
        },
        realpath: (path) => realpath(path)
      }
    })
    // The index numbers each read in the same turn in which it asks for it.
    const { editions } = this.app
    const { answered: model } = this
    const page = editions.readForPage.bind(editions)
    const background = editions.readInBackground.bind(editions)
    editions.readForPage = (...args) => started.run(model.start(), () => page(...args))
    editions.readInBackground = (...args) => started.run(model.start(), () => background(...args))
    this.app.read.mockImplementation(async (...args) => {
      const order = started.getStore()
      // A check of a ticket. The index does not get this answer.
      if (order === undefined) return readReport(...args)
      const { answered, app } = this
      const { reads } = answered
      const { generation } = app.editions
      const at = reads.length
      const nothing: Seen = { order, config: this.config, days: null, date: null, rows: null }
      const failure = this.nextFailure
      this.nextFailure = null
      if (failure) {
        const date = args[1].date ?? null
        this.count(`${date ? 'a named' : 'the newest'} day ${failure}`)
        const isWanted = () => app.editions.generation === generation
        if (failure === 'gives no result') {
          const before = ({ op }: { op: string }) => {
            if (op === 'listAt') throw new Error('EIO')
          }
          const result = await readReportWith(simulateIo({ before }).io, ...args)
          expect([result.status, result.date, result.dates]).toEqual(['unavailable', null, []])
          answered.answer({ ...nothing, date, isError: true, isUnlisted: true }, isWanted)
          return result
        }
        answered.answer({ ...nothing, date, isError: true }, isWanted)
        if (failure === 'has an error' || this.overlap) throw new Error('EIO')
        queue.expire()
        // The disk answers later, and nobody may use it.
        return readReport(...args)
      }
      reads.push(nothing)
      const versions = new Map(this.#versions)
      const isLocked = this.isLocked
      const result = await readReport(...args)
      const seen = (reads[at] = { order, ...seenIn(nothing.config, result) })
      const isLate = this.isNextLate || (!this.isCalm && this.random.chance(0.25))
      this.isNextLate = false
      if (isLate) await new Promise<void>((answer) => this.late.push(answer))
      answered.answer(seen, () => {
        const isWanted = app.editions.generation === generation
        // Under a lock the answer waits for the next read.
        if (isWanted && !isLocked && !this.isLocked) this.indexed(args[0], seen, versions)
        return isWanted
      })
      return result
    })
    this.app.pause.mockImplementation(async () => {
      this.#pauses -= 1
      if (this.#pauses <= 0) this.unlock()
      return undefined
    })
    this.service = await serviceOf(this.app)
    await this.service.library.call('open', [false])
  }

  /** The index has got this day as it was in `versions`. A file that changed since is not known. */
  indexed(root: string, { date, days }: Omit<Seen, 'order'>, versions = this.versions): void {
    const name = (['east', 'west'] as const).find((one) => this.folders[one].root === root)
    if (!name || !date || !days?.includes(date)) return
    const key = `${name} ${date}`
    this.#indexed.set(key, versions.get(key) ?? 0)
  }
  get versions(): ReadonlyMap<string, number> {
    return new Map(this.#versions)
  }
  /** Nobody has opened this day since its file has changed. */
  isUnopened(date: string): boolean {
    const key = `${this.open} ${date}`
    return this.#indexed.get(key) !== this.#versions.get(key)
  }
  #changed(name: Name, date: string): void {
    const key = `${name} ${date}`
    this.#versions.set(key, (this.#versions.get(key) ?? 0) + 1)
  }

  get config(): string {
    return this.isOn ? this.open : 'closed'
  }

  // ---------- The files

  async writeDay(name: Name, date: string): Promise<void> {
    await this.bringBack(name)
    this.#kept.delete(`${name} ${date}`)
    const papers = new Map<string, string>()
    for (const id of PAPERS)
      if (this.random.chance(0.2)) {
        this.#count += 1
        papers.set(id, `${name} Needle ${this.#count}`)
      }
    const { root, days } = this.folders[name]
    const list = [...papers].map(([id, title]) => jsonPaper(id, { title, ...detailsOf(title) }))
    await put(root, dailyFile(date, 'json'), dailyJson(date, list))
    days.set(date, papers)
    this.#changed(name, date)
    this.folders[name].known.add(date)
  }
  async damageDay(name: Name, date: string): Promise<void> {
    await this.bringBack(name)
    const isQuiet = this.pages.size === 0 && this.app.index.progress.state !== 'running'
    const rows = this.#rowsOf(date)
    if (isQuiet && this.isOn && name === this.open && rows.length > 0)
      this.#kept.set(`${name} ${date}`, rows)
    await put(this.folders[name].root, dailyFile(date, 'json'), PRIVATE_TEXT)
    this.folders[name].days.set(date, null)
    this.#changed(name, date)
  }
  async deleteDay(name: Name, date: string): Promise<void> {
    await this.bringBack(name)
    this.#kept.delete(`${name} ${date}`)
    await rm(join(this.folders[name].root, dailyFile(date, 'json')), { force: true })
    this.folders[name].days.delete(date)
    this.#changed(name, date)
  }
  async moveAway(name: Name, what: 'reports' | 'root'): Promise<void> {
    await this.bringBack(name)
    const path = this.pathOf(name, what)
    if (!existsSync(path)) return
    await rename(path, `${path}-away`)
    this.folders[name].gone = what
    this.isBehind = true
  }
  async bringBack(name: Name): Promise<void> {
    const { gone } = this.folders[name]
    if (gone === 'nothing') return
    const path = this.pathOf(name, gone)
    await rename(`${path}-away`, path)
    this.folders[name].gone = 'nothing'
    this.isBehind = true
  }
  pathOf(name: Name, what: 'reports' | 'root'): string {
    const { root } = this.folders[name]
    return what === 'root' ? root : join(root, dirname(dailyFile(dateOf(0), 'json')))
  }

  // ---------- The settings

  choose(values: { open?: Name; isOn?: boolean }) {
    // The rows of another source are deleted.
    this.#kept.clear()
    this.open = values.open ?? this.open
    this.isOn = values.isOn ?? this.isOn
    if (this.isOn) for (const names of this.openSince.values()) names.add(this.open)
    return { root: this.folders[this.open].root, daily: this.isOn }
  }

  // ---------- Time

  /** Answers the waiting reads, in any order, until this is done. */
  async finish<T>(work: Promise<T>): Promise<T> {
    let isDone = false
    const watched = work.finally(() => (isDone = true))
    watched.catch(() => undefined)
    const check = endless('This never ends')
    while (!isDone) {
      check()
      this.answerOne()
      await new Promise((next) => setImmediate(next))
    }
    return watched
  }
  answerOne(): void {
    if (this.late.length === 0) return
    const at = this.late.indexOf(this.random.pick(this.late))
    this.late.splice(at, 1)[0]?.()
  }
  readPage(date?: string): void {
    const page = this.app
      .daily(date)
      .catch(() => undefined)
      .finally(() => this.pages.delete(page))
    this.pages.add(page)
  }
  lock(pauses: number): void {
    this.#pauses = pauses
    this.isBehind = true
    this.#lock = new Database(this.lab.path)
    this.#lock.exec('BEGIN IMMEDIATE')
  }
  get isLocked(): boolean {
    return this.#lock !== null
  }
  unlock(): void {
    this.#lock?.close()
    this.#lock = null
  }
  /** Nothing waits and nothing runs. */
  async calm(): Promise<void> {
    this.isCalm = true
    const check = endless('The pages never end')
    while (this.pages.size > 0 || this.late.length > 0) {
      check()
      this.answerOne()
      await new Promise((next) => setImmediate(next))
    }
    // The end of one run can start the next one.
    for (let turn = 0; turn < 5; turn += 1) await this.finish(this.app.index.settled())
    this.isCalm = false
  }

  /** Another process with an index of its own, for the same folder. */
  async indexElsewhere(): Promise<void> {
    this.isBehind = true
    const database = new Database(this.lab.path)
    try {
      const lab = { database, repository: new ResearchRepository(database) } as Lab
      const { index, read } = await start({ lab, root: '', open: false })
      // It has read a day only when its rows are committed. This is seen in one of the next turns.
      let isCommitted = () => {}
      read.mockImplementation(async (...args) => {
        isCommitted()
        const versions = this.versions
        const result = await readReport(...args)
        const seen = seenIn(this.config, result)
        isCommitted = () => {
          isCommitted = () => {}
          const { date, rows } = seen
          const isStored = this.app
            .editionRows()
            .some((row) => row['edition_date'] === date && row['status'] !== 'stale')
          if (!date || !rows || !isStored) return
          expect(this.stored(date)).toEqual(rows)
          this.answered.answerElsewhere(seen)
          this.indexed(args[0], seen, versions)
        }
        return result
      })
      index.open(new LibraryTables(database))
      for (let turn = 0; turn < 3; turn += 1) await index.settled()
      isCommitted()
    } finally {
      database.close()
    }
  }

  addPaper(id: string): void {
    this.works.add(id)
    this.openSince.set(id, new Set(this.isOn ? [this.open] : []))
    this.lab.reader('elsewhere', id, { bookmarked: true })
  }

  // ---------- The files and the index

  stored(date?: string): string[] {
    return this.lab
      .rows('SELECT edition_date, arxiv_id, title FROM library_report_paper')
      .filter((row) => date === undefined || row['edition_date'] === date)
      .map((row) => [row['edition_date'], row['arxiv_id'], row['title']].join(' '))
      .sort()
  }

  /** Everything that a reply can show of a day. */
  #rowsOf(date: string): string[] {
    return this.lab
      .rows('SELECT * FROM library_report_paper WHERE edition_date = ?', date)
      .map((row) => ['arxiv_id', 'title', 'reason', 'priority'].map((key) => row[key]).join(' | '))
      .sort()
  }

  /** The days that a list of the open folder names. */
  get listed(): string[] {
    return [...this.folders[this.open].days.keys()].sort().reverse().slice(0, this.limit())
  }

  /**
   * The files alone decide. This knows no numbers and no order of reads: at the end each day has the
   * state and the rows of its last file, except an older one that nobody opened since it changed.
   */
  checkDisk(listed: readonly string[]): void {
    const { days } = this.folders[this.open]
    const known = listed.filter((date, index) => index < RECENT || !this.isUnopened(date))
    for (const date of known) this.checkDay(date)
    const damaged = known.filter((date) => !days.get(date)).length
    const { state, done, total } = this.app.index.progress
    expect(total).toBe(listed.length)
    expect(done).toBeLessThanOrEqual(total - damaged)
    expect(done).toBeGreaterThanOrEqual(known.length - damaged)
    if (damaged > 0) expect(state).toBe('failed')
  }

  checkDay(date: string): void {
    const papers = this.folders[this.open].days.get(date)
    const row = this.app.editionRows().find((edition) => edition['edition_date'] === date)
    this.count(`the disk has a ${papers ? 'readable' : 'damaged'} day`)
    const isGood = row !== undefined && row['status'] !== 'stale'
    expect([date, isGood]).toEqual([date, Boolean(papers)])
    if (papers)
      expect(this.#rowsOf(date)).toEqual(
        [...papers]
          .map(([id, title]) => {
            const { reason, priority } = detailsOf(title)
            return [id, title, reason, priority].join(' | ')
          })
          .sort()
      )
    const kept = this.#kept.get(`${this.open} ${date}`)
    if (papers || !kept) return
    expect([date, row?.['status'], this.#rowsOf(date)]).toEqual([date, 'stale', kept])
    this.count('the old rows of a damaged day')
  }
}
