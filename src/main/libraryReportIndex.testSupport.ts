import Database from 'better-sqlite3'
import { afterAll, vi } from 'vitest'
import { readReport } from '../core/integrations/reportReader'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import type { VaultRootFs } from '../core/integrations/llmWikiVaultPaths'
import { Lab } from '../core/storage/library/lab.testSupport'
import { ResearchRepository } from '../core/storage/researchRepository'
import type { LibrarySearch, SearchScope } from '../shared/library'
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../shared/readerState'
import { LibraryService } from './libraryService'
import { createReaderWiring } from './readerWiring'
import {
  OneReadAtATime,
  ReportReadTimeout,
  type QueuedRead,
  type ReadFor,
  type ReportReadQueue
} from './reportReadQueue'

/** The real reader and storage on a synthetic database and synthetic report files. */
export const P = '2612.00001'
export const PRIVATE_TEXT = 'Private-marker-text'
afterAll(cleanupRoots)

export type Read = typeof readReport
export const dateOf = (index: number) =>
  new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10)
export const writeDay = (root: string, date: string, title: string, id = P, dir?: string) =>
  put(root, dailyFile(date, 'json', dir), dailyJson(date, [jsonPaper(id, { title })]))

/**
 * No queue. The numbers of the reads and what is known of deleted days do not rely on the order
 * that the queue gives, so these rules are also tested with reads that overlap.
 */
const OVERLAP: ReportReadQueue = {
  run: async (_who, { read, finish }) => finish(await read()),
  stop: () => undefined
}

/** The real queue. The read in progress takes too long when the test says so, not by the clock. */
export class ExpiringQueue extends OneReadAtATime {
  expire = (): void => undefined

  override run<Answer, Result>(who: ReadFor, work: QueuedRead<Answer, Result>): Promise<Result> {
    const read = () => {
      const limit = new Promise<never>((_, reject) => {
        this.expire = () => reject(new ReportReadTimeout())
      })
      return Promise.race([work.read(), limit])
    }
    return super.run(who, { ...work, read })
  }
}

export interface StartOptions {
  readonly root?: string
  readonly lab?: Lab
  readonly settings?: Partial<ReaderSettings>
  readonly open?: boolean
  readonly rootFs?: VaultRootFs
  /** Lets the daily reports be read at the same time. */
  readonly overlap?: boolean
  readonly queue?: ReportReadQueue
}
export async function start(options: StartOptions = {}) {
  const lab = options.lab ?? new Lab()
  const root = options.root ?? (await makeRoot())
  if (!options.lab)
    lab.repository.saveReaderSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      ...options.settings
    })
  const read = vi.fn<Read>((...args) => readReport(...args))
  const pause = vi.fn(async () => undefined)
  const wiring = createReaderWiring({
    repository: lab.repository,
    getEnvPath: () => undefined,
    openExternal: () => undefined,
    diagnoseWiki: vi.fn(),
    withTickets: true,
    readReport: read,
    pauseIndex: pause,
    ...(options.overlap ? { reportQueue: OVERLAP } : {}),
    ...(options.queue ? { reportQueue: options.queue } : {}),
    ...(options.rootFs ? { rootFs: options.rootFs } : {})
  })
  const { index, editions, reader } = wiring
  if (!index || !editions) throw new Error('Expected an index')
  const app = {
    lab,
    root,
    read,
    pause,
    index,
    editions,
    reader,
    settings: () => lab.repository.getReaderSettings(),
    save: (values: Partial<ReaderSettings>) =>
      reader.saveSettings({ ...lab.repository.getReaderSettings(), ...values }),
    editionRows: () =>
      lab.rows('SELECT edition_date, status FROM library_report_edition ORDER BY 1 DESC'),
    titles: () =>
      lab
        .rows('SELECT edition_date, title FROM library_report_paper ORDER BY 1 DESC, arxiv_id')
        .map(({ edition_date, title }) => `${edition_date} ${title}`),
    daily: (date?: string) => reader.readReport({ kind: 'daily', ...(date ? { date } : {}) })
  }
  if (options.open !== false) {
    index.open(lab.library.tables)
    await index.settled()
  }
  return app
}
export type App = Awaited<ReturnType<typeof start>>

/** Holds the next read of this date after the file was read. */
export function hold(app: App, date: string) {
  let release = () => {}
  const released = new Promise<void>((done) => (release = done))
  let arrived = () => {}
  const reading = new Promise<void>((done) => (arrived = done))
  let isHeld = false
  app.read.mockImplementation(async (...args) => {
    const result = await readReport(...args)
    if (!isHeld && args[1].date === date) {
      isHeld = true
      arrived()
      await released
    }
    return result
  })
  return { release, reading }
}

/** The service as the page uses it. Nothing is open yet. */
export async function serviceOf(app: App) {
  const library = new LibraryService({
    database: app.lab.database,
    userData: app.lab.userData,
    repository: app.lab.repository,
    editions: app.editions,
    index: app.index,
    recordedIds: async () => null,
    check: () => undefined
  })
  const search = async (query: string, scope: SearchScope | 'all' = 'all') =>
    (await library.call('search', [query, scope])).value as LibrarySearch
  return { library, search }
}

/** Another process opens another folder. Nothing in this process sees the commit. */
export function openElsewhere(app: App, values: Partial<ReaderSettings>): void {
  const database = new Database(app.lab.path)
  try {
    new ResearchRepository(database).saveReaderSettings({ ...app.settings(), ...values })
  } finally {
    database.close()
  }
}
