import { rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { dailyFile, makeRoot, put } from '../core/integrations/reportReader.fixtures'
import { work, type Lab } from '../core/storage/library/lab.testSupport'
import type { LibraryService } from './libraryService'
import {
  dateOf,
  ExpiringQueue,
  openElsewhere,
  P,
  start,
  writeDay,
  type App
} from './libraryReportIndex.testSupport'
import {
  calm,
  D,
  damage,
  DAYS,
  DONE,
  FAILED,
  open as openWith,
  readsOf,
  stopNext,
  turns
} from './libraryReportQueue.testSupport'
import { OneReadAtATime, ReportReadTimeout } from './reportReadQueue'
import { WindowApplication, type ApplicationServices } from './windowApplication'

/**
 * A read of a daily report without a usable result: it took too long, or it had an error. The index
 * may not go on with what it knew before. Contract: M3_CONTRACT.md, section 9.8. The names Q1 to Q7
 * are those of the second review of the queue.
 */
const NEWEST = dateOf(DAYS - 1)
const OTHER = dateOf(2)
const R = '2612.00007'
async function open(lab?: Lab) {
  const queue = new ExpiringQueue()
  return { ...(await openWith({ queue, ...(lab ? { lab } : {}) })), queue }
}
type Opened = Pick<Awaited<ReturnType<typeof open>>, 'app' | 'queue'>
/** The next read of the index or a page gets no answer at all. */
const hangNext = ({ app, queue }: Opened) =>
  app.read.mockImplementationOnce(() => {
    queue.expire()
    return new Promise(() => undefined)
  })
const newestIs = (root: string, title: string, date = NEWEST) => writeDay(root, date, title, R)
const statusOf = (app: App, date = D) =>
  app.editionRows().find((row) => row['edition_date'] === date)?.['status']
const failNext = (app: App) =>
  app.read.mockRejectedValueOnce(Object.assign(new Error('EIO'), { code: 'EIO' }))

/** The next read has read its file, and answers only when the test says so. */
async function timeOut({ app, queue }: Opened, date?: string): Promise<() => void> {
  const { arrived, release } = stopNext(app, 'after')
  const page = app.daily(date)
  await arrived
  queue.expire()
  await expect(page).rejects.toBeInstanceOf(ReportReadTimeout)
  return release
}
/** Saves whatever the search shows, so that a wrong title would stay for ever. */
async function saveAll(library: LibraryService, app: App, query: string): Promise<unknown[]> {
  const { groups } = (await library.call('search', [query, 'daily'])).value as {
    groups: { hits: { kind: string; entry: { state: { key: string } }; origin: unknown }[] }[]
  }
  for (const { entry, origin } of groups.flatMap(({ hits }) => hits))
    await library.call('change', [
      { kind: 'mark', key: entry.state.key, origin, mark: 'saved', value: true, by: 'user' }
    ])
  return app.lab.rows('SELECT fallback_title FROM library_work')
}

describe('a page whose read has no result', () => {
  it.each([
    ['a named day', 'takes too long'],
    ['a named day', 'has an error'],
    ['the newest day', 'takes too long'],
    ['the newest day', 'has an error']
  ])('Q1: %s that %s is not complete any more', async (which, how) => {
    const opened = await open()
    const { app, root, library, titles } = opened
    const isNewest = which === 'the newest day'
    const [date, title] = isNewest ? [NEWEST, 'Newest'] : [D, 'Alpha']
    if (isNewest) await newestIs(root, title)
    await app.daily(date)
    await calm(app)
    expect(await titles(title)).toEqual([title])
    await put(root, dailyFile(date, 'json'), 'no report')
    const asked = isNewest ? undefined : date
    let release = () => {}
    if (how === 'takes too long') release = await timeOut(opened, asked)
    else {
      failNext(app)
      await expect(app.daily(asked)).rejects.toThrow('EIO')
    }
    expect(app.index.progress.state).not.toBe('done')
    expect(await titles(title)).toEqual([])
    expect((await app.daily(OTHER)).result?.papers).toHaveLength(1)
    release()
    await turns()
    await calm(app)
    expect(app.index.progress).toEqual(FAILED)
    expect(statusOf(app, date)).toBe('stale')
    expect(await saveAll(library, app, title)).toEqual([])
    // The old rows are kept until the file can be read again.
    expect(app.titles()).toContain(`${date} ${title}`)
    if (isNewest) await newestIs(root, 'Beta')
    else await writeDay(root, date, 'Beta')
    await app.daily(asked)
    await calm(app)
    expect(app.index.progress).toEqual(DONE)
    expect(await titles('Beta')).toEqual(['Beta'])
  })

  it('Q2: a late answer does not push out the report of another page', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 51; index += 1) await writeDay(root, dateOf(index), `Entry${index}`)
    const queue = new ExpiringQueue()
    const app = await start({ root, queue })
    const { ticket } = await app.daily(D)
    const origin = { kind: 'report', report: 'daily', date: D, arxivId: P } as const
    for (let index = 1; index < 50; index += 1) await app.daily(dateOf(index))
    await rm(join(root, dailyFile(D, 'json')))
    await app.daily(dateOf(49))
    await calm(app)
    const verify = () => app.editions.verify({ ...origin, ticket: ticket as string })
    // Only the page still knows it.
    expect(app.index.ticketOf(D)).toBeUndefined()
    const release = await timeOut({ app, queue }, dateOf(50))
    expect((await verify())?.title).toBe('Entry0')
    release()
    await turns()
    expect((await verify())?.title).toBe('Entry0')
  })

  it('Q5: a report of the old format does not reach the page', async () => {
    const { app } = await open()
    const { arrived, release } = stopNext(app, 'after')
    const [page, waiting] = [app.daily(D), app.daily(D)]
    await arrived
    openElsewhere(app, { format: 'markdown' })
    release()
    for (const { result, sourceScope, detail } of await Promise.all([page, waiting]))
      expect([result, sourceScope, detail]).toEqual([
        null,
        null,
        expect.stringContaining('configuration changed')
      ])
  })

  it('a page with another format says nothing about the index', async () => {
    const { app } = await open()
    failNext(app)
    const page = app.reader.readReport({ kind: 'daily', date: D, format: 'markdown' })
    await expect(page).rejects.toThrow('EIO')
    await calm(app)
    expect([app.index.progress, statusOf(app)]).toEqual([DONE, 'completed'])
  })

  it('an error that belongs to another folder changes nothing', async () => {
    const { app, queue } = await open()
    const { arrived, release } = stopNext(app, 'before')
    const page = app.daily(D)
    await arrived
    const next = await makeRoot()
    await writeDay(next, D, 'Beta')
    openElsewhere(app, { root: next })
    queue.expire()
    await expect(page).rejects.toBeInstanceOf(ReportReadTimeout)
    release()
    app.index.check()
    await calm(app)
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
    expect(app.titles()).toEqual([`${D} Beta`])
  })
})

describe('a search whose read has no result', () => {
  it('Q3: the day is still not complete after a restart', async () => {
    const first = await openWith()
    await damage(first.root)
    first.app.lab.restart()
    const opened = await open(first.app.lab)
    const { app, titles } = opened
    hangNext(opened)
    expect(await titles('Alpha')).toEqual([])
    expect([app.index.progress, statusOf(app)]).toEqual([FAILED, 'stale'])
    app.lab.restart()
    const next = await start({ lab: app.lab, open: false })
    next.index.open(next.lab.library.tables)
    await calm(next)
    expect(readsOf(next)).toBe(1)
    expect(next.index.progress).toEqual(FAILED)
  })
})

describe('a run whose first read has no result', () => {
  it.each([true, false])('Q7: the list is not trusted (another page: %s)', async (hasPage) => {
    const { app, root, queue, titles } = await open()
    await newestIs(root, 'Latest')
    await app.daily(NEWEST)
    await calm(app)
    const { arrived, release } = stopNext(app, 'before')
    const first = app.daily(D)
    await arrived
    app.index.retry()
    const pages = [first, ...(hasPage ? [app.daily(OTHER)] : [])]
    await put(root, dailyFile(NEWEST, 'json'), 'no report')
    await turns()
    const { read } = app
    // The page reads its report. The run asks for the newest day and gets no answer.
    const real = read.getMockImplementation()!
    read.mockImplementation((...args) => {
      if (args[1].date !== undefined) return real(...args)
      queue.expire()
      return new Promise(() => undefined)
    })
    release()
    await Promise.all(pages)
    await calm(app)
    expect(app.index.progress).toEqual(FAILED)
    expect(await titles('Latest')).toEqual([])
    // Another day brings a list. That does not confirm the newest day.
    await app.daily(OTHER)
    await calm(app)
    expect(app.index.progress.state).toBe('failed')
    expect(await titles('Latest')).toEqual([])
    read.mockImplementation(real)
    app.index.retry()
    await calm(app)
    expect([app.index.progress, statusOf(app, NEWEST)]).toEqual([FAILED, 'stale'])
  })
})

describe('after a read that took too long', () => {
  it('a new day that came in the meantime is the newest one', async () => {
    const { app, root, queue, titles } = await open()
    await newestIs(root, 'Latest')
    await app.daily(NEWEST)
    await calm(app)
    const { arrived, release } = stopNext(app, 'before')
    const page = app.daily()
    await arrived
    // The failure cannot say which day it was.
    await newestIs(root, 'Added', dateOf(DAYS))
    await newestIs(root, 'Changed')
    queue.expire()
    await expect(page).rejects.toBeInstanceOf(ReportReadTimeout)
    release()
    await calm(app)
    expect(app.index.progress).toEqual({ state: 'done', done: DAYS + 1, total: DAYS + 1 })
    expect(await titles('Latest')).toEqual([])
    expect(app.titles().slice(0, 2)).toEqual([`${dateOf(DAYS)} Added`, `${NEWEST} Changed`])
  })

  it('the day before a new one is read again too', async () => {
    const opened = await open()
    const { app, root, titles } = opened
    await newestIs(root, 'Latest')
    await app.daily(NEWEST)
    await calm(app)
    // The page and the run that has to confirm the newest day both get no answer.
    hangNext(opened)
    hangNext(opened)
    await newestIs(root, 'Changed')
    await expect(app.daily()).rejects.toBeInstanceOf(ReportReadTimeout)
    await calm(app)
    expect(app.index.progress.state).toBe('failed')
    await writeDay(root, dateOf(DAYS), 'Added')
    expect((await app.daily()).result?.date).toBe(dateOf(DAYS))
    await calm(app)
    expect(app.index.progress).toEqual({ state: 'done', done: DAYS + 1, total: DAYS + 1 })
    expect(await titles('Latest')).toEqual([])
    expect(await titles('Changed')).toEqual(['Changed'])
  })

  it('twice, the same day is complete after its next answer', async () => {
    const opened = await open()
    const { app, titles } = opened
    for (let time = 0; time < 2; time += 1) {
      const release = await timeOut(opened, D)
      release()
      await calm(app)
      expect(app.index.progress).toEqual(FAILED)
      expect(await titles('Alpha')).toEqual([])
    }
    expect((await app.daily(D)).result?.papers).toHaveLength(1)
    await calm(app)
    expect([app.index.progress, statusOf(app)]).toEqual([DONE, 'completed'])
    expect(await titles('Alpha')).toEqual(['Alpha'])
  })

  it('a newest day that never answers does not keep the queue busy', async () => {
    const { app, queue } = await open()
    const real = app.read.getMockImplementation()!
    app.read.mockImplementation((...args) => {
      if (args[1].date !== undefined) return real(...args)
      queue.expire()
      return new Promise(() => undefined)
    })
    const unnamed = () => app.read.mock.calls.filter(([, { date }]) => date === undefined).length
    await expect(app.daily()).rejects.toBeInstanceOf(ReportReadTimeout)
    await calm(app)
    // The page, and one try of the index.
    expect(unnamed()).toBe(2)
    for (const index of [1, 2, 3]) await app.daily(dateOf(index))
    await calm(app)
    expect(unnamed()).toBe(2)
    expect(app.index.progress.state).toBe('failed')
  })

  it('the day waits for the database, and is read again when it is free', async () => {
    const opened = await open()
    const { app, root, titles } = opened
    const other = new Database(app.lab.path)
    await writeDay(root, D, 'Beta')
    other.exec('BEGIN IMMEDIATE')
    try {
      const release = await timeOut(opened, D)
      release()
      await calm(app)
      expect(app.index.progress).toEqual(FAILED)
      expect(statusOf(app)).toBe('completed')
      expect(await titles('Alpha')).toEqual([])
      await calm(app)
    } finally {
      other.close()
    }
    // As after every write that the database refused, the next page that is read continues.
    await app.daily(OTHER)
    await calm(app)
    expect(app.index.progress).toEqual(DONE)
    expect(await titles('Beta')).toEqual(['Beta'])
  })

  it('a folder that was away does not confirm the newest day', async () => {
    const opened = await open()
    const { app, root, titles } = opened
    await newestIs(root, 'Latest')
    await app.daily(NEWEST)
    await calm(app)
    await put(root, dailyFile(NEWEST, 'json'), 'no report')
    hangNext(opened)
    hangNext(opened)
    await expect(app.daily()).rejects.toBeInstanceOf(ReportReadTimeout)
    await calm(app)
    const folder = join(root, dirname(dailyFile(D, 'json')))
    await rename(folder, `${folder}-away`)
    await app.daily()
    await calm(app)
    await rename(`${folder}-away`, folder)
    await app.daily(OTHER)
    // At once: no run has to come first.
    expect(app.index.progress.state).not.toBe('done')
    expect(await titles('Latest')).toEqual([])
    await calm(app)
    expect(app.index.progress.state).toBe('failed')
  })

  it('a root that was away and is the same again still has the failed day', async () => {
    const { app, root, queue } = await open()
    const { arrived, release } = stopNext(app, 'before')
    const page = app.daily(D)
    await arrived
    await damage(root)
    await rename(root, `${root}-away`)
    app.index.retry()
    await app.index.settled()
    expect(app.index.isUsable).toBe(false)
    await rename(`${root}-away`, root)
    app.index.retry()
    await vi.waitFor(() => expect(app.index.isUsable).toBe(true))
    queue.expire()
    await expect(page).rejects.toBeInstanceOf(ReportReadTimeout)
    release()
    await calm(app)
    expect(app.index.progress).toEqual(FAILED)
  })

  it('another folder starts from the beginning', async () => {
    const opened = await open()
    const { app } = opened
    hangNext(opened)
    await expect(app.daily()).rejects.toBeInstanceOf(ReportReadTimeout)
    const root = await makeRoot()
    await writeDay(root, D, 'Beta')
    await app.save({ root })
    await calm(app)
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
    expect(app.titles()).toEqual([`${D} Beta`])
  })
})

describe('Q6: the end of the program', () => {
  /** What `before-quit` does with the windows and the reports. */
  async function quit(app: App, window: WindowApplication) {
    app.editions.queue.stop()
    await window.shutdown()
  }
  const windowOf = (app: App, library: LibraryService) =>
    new WindowApplication(
      {
        reader: app.reader,
        library,
        promotion: { disposeOwner: async () => undefined }
      } as unknown as ApplicationServices,
      { ownerId: 'window', isAvailable: () => true } as ConstructorParameters<
        typeof WindowApplication
      >[1]
    )

  it('waits for the read in progress, and starts none of those that wait', async () => {
    // By the clock, as in the program.
    const { app, library } = await openWith({ queue: new OneReadAtATime(300) })
    const window = windowOf(app, library)
    const { arrived } = stopNext(app, 'before')
    const pages = [D, OTHER, D].map((date) => window.api.readReaderReport!({ kind: 'daily', date }))
    await arrived
    app.index.retry()
    const ends = Promise.allSettled(pages)
    const from = performance.now()
    await quit(app, window)
    expect(performance.now() - from).toBeLessThan(590)
    expect((await ends).map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected'])
    await app.index.settled()
    expect(app.read).toHaveBeenCalledTimes(1)
    app.lab.database.close()
    await turns()
  })

  it('still finishes a write that has to read its report', async () => {
    const { app, root, library } = await open()
    const { ticket } = await app.daily(D)
    for (let index = 0; index < 51; index += 1) await writeDay(root, dateOf(20 + index), 'More')
    for (let index = 0; index < 51; index += 1) await app.daily(dateOf(20 + index))
    failNext(app)
    await expect(app.daily(D)).rejects.toThrow('EIO')
    await calm(app)
    const window = windowOf(app, library)
    const { arrived, release } = stopNext(app, 'after')
    const page = window.api.readReaderReport!({ kind: 'daily', date: OTHER })
    await arrived
    const origin = {
      kind: 'report',
      report: 'daily',
      date: D,
      arxivId: P,
      ticket: ticket!
    } as const
    const change = { kind: 'mark', key: work(P), origin, mark: 'saved', value: true } as const
    const write = window.api.library!.change({ ...change, by: 'user' })
    const next = window.api.readReaderReport!({ kind: 'daily', date: D })
    const search = window.api.library!.search('Common', 'daily')
    void next.catch(() => undefined)
    await turns()
    const ending = quit(app, window)
    release()
    await ending
    expect((await page).result?.date).toBe(OTHER)
    expect((await write).value).toMatchObject({ result: 'done' })
    await expect(next).rejects.toThrow('closing')
    await search
  })
})
