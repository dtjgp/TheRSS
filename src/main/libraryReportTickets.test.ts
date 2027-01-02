import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { readReport } from '../core/integrations/reportReader'
import {
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import { Lab, day, work } from '../core/storage/library/lab.testSupport'
import { LibraryTables } from '../core/storage/library/tables'
import { ResearchRepository } from '../core/storage/researchRepository'
import type { ReaderSettings } from '../shared/readerState'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import {
  P,
  PRIVATE_TEXT,
  dateOf,
  hold,
  openElsewhere,
  serviceOf,
  start,
  writeDay,
  type App
} from './libraryReportIndex.testSupport'

/**
 * The one condition for a paper that only a daily report has, and the check after every wait. The
 * names T1 to T13 are those of the second review of M3-A2. Contract: M3_CONTRACT.md, section 9.8.
 */
const Q = '2612.00002'
const [D, N] = [dateOf(0), dateOf(1)]

async function open(
  root: string,
  settings: Partial<ReaderSettings> = {},
  given?: Lab,
  overlap = false
) {
  const app = await start({
    root,
    settings,
    overlap,
    open: false,
    ...(given ? { lab: given } : {})
  })
  const { library, search } = await serviceOf(app)
  await library.call('open', [false])
  await app.index.settled()
  const find = async (query: string) =>
    (await search(query)).groups
      .flatMap(({ hits }) => hits)
      .flatMap((hit) => (hit.kind === 'work' ? [hit] : []))
  const save = async ({ entry, origin }: Awaited<ReturnType<typeof find>>[number]) =>
    (
      await library.call('change', [
        { kind: 'mark', key: entry.state.key, origin, mark: 'saved', value: true, by: 'user' }
      ])
    ).value
  const titles = () => app.lab.rows('SELECT arxiv_id, fallback_title FROM library_work')
  return { app, library, search, find, save, titles }
}

/** Another process with an index of its own on the same database. */
async function indexElsewhere(app: App): Promise<void> {
  const database = new Database(app.lab.path)
  try {
    const lab = { database, repository: new ResearchRepository(database) } as Lab
    const { index } = await start({ lab, root: '', open: false })
    index.open(new LibraryTables(database))
    await index.settled()
  } finally {
    database.close()
  }
}
/** Runs this while another connection holds the write lock. */
async function locked(app: App, during: () => Promise<unknown>): Promise<void> {
  const lock = new Database(app.lab.path)
  lock.exec('BEGIN IMMEDIATE')
  try {
    await during()
  } finally {
    lock.exec('COMMIT')
    lock.close()
  }
}
/** Which folder each read opened, and for which date. */
const readsOf = (app: App, other: string) =>
  app.read.mock.calls.map(([root, query]) => [root === other ? 'other' : 'first', query.date])

describe('N2: every state says whether the library has the work', () => {
  it('a report alone is not enough; a work whose marks were all removed stays one', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    const { library, find, titles } = await open(root)
    const later = async () => (await library.call('states', [[work(P)]])).value
    const record = async () => (await library.call('work', [work(P)])).value
    const has = (isStored: boolean) => [{ marks: { saved: false }, isStored }]
    const only = { editions: [D], versions: [], entry: { state: { isStored: false } } }
    expect(await record()).toMatchObject(only)
    expect(await later()).toMatchObject(has(false))
    const [hit] = await find('Alpha')
    expect(hit).toMatchObject({ origin: { kind: 'report' }, entry: only.entry })
    const mark = { ...{ kind: 'mark', key: work(P), mark: 'saved' }, by: 'user' } as const
    const byWork = { kind: 'work' } as const
    // Only the edition is accepted now.
    const early = await library.call('change', [{ ...mark, origin: byWork, value: true }])
    expect(early.value).toMatchObject({ result: 'refused', reason: 'missing' })

    const saved = (await library.call('change', [{ ...mark, origin: hit!.origin, value: true }]))
      .value as { changeId: string }
    expect(saved).toMatchObject({ result: 'done', works: [{ isStored: true }] })
    // The reply to the undo says the same as a later read, and the row stays.
    const undone = (await library.call('undo', [saved.changeId])).value
    expect(titles()).toHaveLength(1)
    expect(undone).toMatchObject({ result: 'done', works: has(true) })
    expect(await later()).toMatchObject(has(true))

    for (const value of [true, false])
      expect(
        (await library.call('change', [{ ...mark, origin: byWork, value }])).value
      ).toMatchObject({ result: 'done', works: [{ isStored: true }] })
    expect(await later()).toMatchObject(has(true))
    expect(await record()).toMatchObject({ entry: { state: { isStored: true } } })
    expect(await find('Alpha')).toMatchObject([{ origin: byWork }])
  })

  it('a version without a mark is enough, and an unknown paper is not stored', async () => {
    const lab = new Lab().item('v1', { externalId: `${P}v1` })
    const { library } = await open(await makeRoot(), {}, lab)
    expect((await library.call('states', [[work(P), work(Q)]])).value).toMatchObject([
      { isStored: true },
      { isStored: false }
    ])
  })
})

describe('the condition for a paper that only a report has', () => {
  it('T1: hides a row of another process until the file was read again', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    const { app, search, find, save, titles } = await open(root)
    await writeDay(root, D, 'Beta', Q)
    await indexElsewhere(app)
    expect(app.titles()).toEqual([`${D} Beta`])
    // The ticket of this process names the edition with Alpha.
    const first = await search('Beta')
    expect(first).toEqual({ groups: [], index: { state: 'running', done: 0, total: 1 } })
    expect(titles()).toEqual([])
    await app.index.settled()
    const [hit] = await find('Beta')
    expect(hit?.entry.title?.text).toBe('Beta')
    expect(await save(hit!)).toMatchObject({ result: 'done' })
    expect(titles()).toEqual([{ arxiv_id: Q, fallback_title: 'Beta' }])
    expect((await search('Beta')).index.state).toBe('done')
  })

  it.each(['title', 'reason', 'priority'])(
    'compares the %s that a reply shows, also in the details and for a new work',
    async (column) => {
      const root = await makeRoot()
      await writeDay(root, D, 'Alpha')
      const { app, library, titles } = await open(root)
      const elsewhere = new Database(app.lab.path)
      elsewhere.prepare(`UPDATE library_report_paper SET ${column} = 'mandatory'`).run()
      elsewhere.close()
      expect((await library.call('work', [work(P)])).value).toBeNull()
      expect(app.index.progress.state).toBe('running')
      app.lab.reader('elsewhere', P, { bookmarked: true })
      app.lab.library.takeOver()
      expect(titles()).toEqual([{ arxiv_id: P, fallback_title: null }])
      // The next read of the file gives it the title.
      await app.index.settled()
      expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Alpha' }])
      expect((await library.call('work', [work(P)])).value).toMatchObject({
        entry: { title: { text: 'Alpha' }, reason: 'Synthetic JSON reason', priority: 'adjacent' },
        editions: [D]
      })
    }
  )

  it('hides an edition that another process could not read, until it is read again', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    const { app, library, search, find } = await open(root)
    const elsewhere = new Database(app.lab.path)
    elsewhere.exec("UPDATE library_report_edition SET status = 'stale'")
    elsewhere.close()
    expect((await library.call('work', [work(P)])).value).toBeNull()
    await app.index.settled()
    expect(await find('Alpha')).toHaveLength(1)
    expect((await search('Alpha')).index.state).toBe('done')
  })

  it('T2: hides an edition whose last read could not be stored', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    const { app, search } = await open(root)
    await put(root, dailyFile(D, 'json'), PRIVATE_TEXT)
    await locked(app, async () => {
      await app.daily(D)
      expect((await search('Alpha')).groups).toEqual([])
      await app.index.settled()
    })
    expect(await search('Alpha')).toMatchObject({ groups: [], index: { state: 'failed' } })
    // The rows stay for the time when the file can be read again.
    expect(app.titles()).toEqual([`${D} Alpha`])
  })

  it('T12: hides every edition while the folder of the reports is gone', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha', P, 'Custom')
    const { app, library, search, find, save } = await open(root, { dailyDir: 'Custom' })
    const page = await app.daily(D)
    await rename(join(root, 'Custom'), join(root, 'Away'))
    await app.daily()
    await app.index.settled()
    expect((await search('Alpha')).groups).toEqual([])
    expect((await search('Alpha')).index.state).toBe('failed')
    expect(app.titles()).toEqual([`${D} Alpha`])
    // The report that the page has open is another matter.
    const origin = {
      kind: 'report',
      ticket: page.ticket,
      arxivId: P,
      report: 'daily',
      date: D
    }
    const change = { kind: 'mark', key: work(P), origin, mark: 'read', value: true, by: 'user' }
    expect((await library.call('change', [change])).value).toMatchObject({ result: 'done' })
    await rename(join(root, 'Away'), join(root, 'Custom'))
    await app.daily(D)
    await app.index.settled()
    const [hit] = await find('Alpha')
    expect(await save(hit!)).toMatchObject({ result: 'done' })
  })

  it('hides them also when the database was locked while the folder was gone', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha', P, 'Custom')
    const { app, search } = await open(root, { dailyDir: 'Custom' })
    await rm(join(root, 'Custom'), { recursive: true })
    await locked(app, () => app.daily())
    expect((await search('Alpha')).groups).toEqual([])
    expect((await search('Alpha')).index.state).toBe('failed')
  })

  it('hides a deleted day also when the database was locked', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    await writeDay(root, N, 'Stays', Q)
    const { app, search, find } = await open(root)
    await rm(join(root, dailyFile(D, 'json')))
    await locked(app, async () => {
      await app.daily(N)
      expect((await search('Alpha')).groups).toEqual([])
      await app.index.settled()
    })
    app.index.retry()
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Stays`])
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
    expect(await find('Stays')).toHaveLength(1)
  })

  it('accepts a save from a shown paper although its file changed or went away since', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    const { find, save, titles } = await open(root)
    const [hit] = await find('Alpha')
    await rm(root, { recursive: true })
    expect(await save(hit!)).toMatchObject({ result: 'done' })
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Alpha' }])
  })

  it('shows and stores the edition that matched, not a newer one with another title', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Earlier name')
    await writeDay(root, N, 'Later name')
    const { find, save, titles } = await open(root)
    const [hit] = await find('earlier')
    expect(hit?.entry).toMatchObject({ title: { text: 'Earlier name' }, date: D })
    expect(await save(hit!)).toMatchObject({ result: 'done' })
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Earlier name' }])
  })
})

describe('a day that was away', () => {
  it('T5: must be read again, and a read from before does not finish it', async () => {
    const root = await makeRoot()
    for (let index = 1; index < 7; index += 1) await writeDay(root, dateOf(index), 'Entry', Q)
    await writeDay(root, D, 'Alpha')
    const { app, find } = await open(root, {}, undefined, true)
    const held = hold(app, D)
    const page = app.daily(D)
    await held.reading
    await rm(join(root, dailyFile(D, 'json')))
    await app.daily(N)
    expect(app.titles()).not.toContain(`${D} Alpha`)
    await writeDay(root, D, 'Beta')
    await app.daily(N)
    await app.daily(N)
    held.release()
    expect((await page).result?.papers[0]?.title).toBe('Alpha')
    await app.index.settled()
    expect(app.titles()).toContain(`${D} Beta`)
    expect(app.index.progress).toEqual({ state: 'done', done: 7, total: 7 })
    expect(await find('Alpha')).toEqual([])
    expect(await find('Beta')).toHaveLength(1)
  })

  it('does not come back with a read that started later and saw an older folder', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    await writeDay(root, N, 'Stays', Q)
    const { app, find } = await open(root, {}, undefined, true)
    // The first page opens the folder only when the second one has read the file.
    let isRead = (): void => undefined
    const read = new Promise<void>((done) => (isRead = done))
    let release = (): void => undefined
    const released = new Promise<void>((done) => (release = done))
    app.read.mockImplementation(async (...args) => {
      if (args[1].date === N) {
        await read
        await rm(join(root, dailyFile(D, 'json')), { force: true })
        return readReport(...args)
      }
      const result = await readReport(...args)
      isRead()
      await released
      return result
    })
    const [first, second] = [app.daily(N), app.daily(D)]
    await first
    expect(app.titles()).toEqual([`${N} Stays`])
    release()
    expect((await second).result?.papers[0]?.title).toBe('Alpha')
    expect(await find('Alpha')).toEqual([])
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Stays`])
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
  })

  it('is read when a list has it, also after a page asked for it in vain', async () => {
    const root = await makeRoot()
    await writeDay(root, N, 'Stays', Q)
    const { app, find } = await open(root)
    await app.daily(D)
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
    await writeDay(root, D, 'New')
    await app.daily(N)
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 2, total: 2 })
    expect(await find('New')).toHaveLength(1)
  })

  it('is read again when a page asked for it while the folder was away', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha', P, 'Custom')
    await writeDay(root, N, 'Stays', Q, 'Custom')
    const { app, find } = await open(root, { dailyDir: 'Custom' })
    await rename(join(root, 'Custom'), join(root, 'Away'))
    await app.daily(D)
    await rename(join(root, 'Away'), join(root, 'Custom'))
    await app.daily(N)
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 2, total: 2 })
    expect(await find('Alpha')).toHaveLength(1)
  })

  it('is no failed one when a read from the time without it answers last', async () => {
    const root = await makeRoot()
    await writeDay(root, N, 'Stays', Q)
    const { app, find } = await open(root, {}, undefined, true)
    const held = hold(app, D)
    const page = app.daily(D)
    await held.reading
    await writeDay(root, D, 'New')
    await app.daily(N)
    await app.index.settled()
    held.release()
    await page
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 2, total: 2 })
    expect(await find('New')).toHaveLength(1)
  })
})

describe('reads that end in another order', () => {
  it('an error of an older read does not hide what a newer one has stored', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    await writeDay(root, N, 'Stays', Q)
    const app = await start({ overlap: true, root, open: false })
    const { library, search } = await serviceOf(app)
    let attempts = 0
    app.read.mockImplementation(async (...args) => {
      if (args[1].date !== D) return readReport(...args)
      attempts += 1
      if (attempts > 3) return readReport(...args)
      // A page reads the day while the last attempt of the run waits for its error.
      if (attempts === 3) await app.daily(D)
      throw new Error(PRIVATE_TEXT)
    })
    await library.call('open', [false])
    await app.index.settled()
    expect(attempts).toBe(4)
    expect(app.index.progress).toEqual({ state: 'done', done: 2, total: 2 })
    expect((await search('Alpha')).groups).toHaveLength(1)
  })

  it('a deleted day leaves no title that its last read did not have', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    await writeDay(root, N, 'Stays', Q)
    const { app, titles } = await open(root)
    const insert = (id: string) =>
      app.lab.sql(
        "INSERT INTO library_work(work_key, kind, arxiv_id, added_at) VALUES (?, 'paper', ?, ?)",
        ...[work(id), id, day(1)]
      )
    insert(P)
    app.lab.sql("UPDATE library_report_paper SET title = 'Foreign' WHERE edition_date = ?", D)
    await rm(join(root, dailyFile(D, 'json')))
    await app.daily(N)
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Stays`])
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: null }])
  })
})

describe('the settings after a wait', () => {
  it('T7: a run that waited for the lock reads nothing of the other folder', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'Alpha')
    await writeDay(other, N, 'Beta', Q)
    const app = await start({ root, open: false })
    const lock = new Database(app.lab.path)
    app.read.mockImplementationOnce(async (...args) => {
      const result = await readReport(...args)
      lock.exec('BEGIN IMMEDIATE')
      return result
    })
    app.pause.mockImplementationOnce(async () => {
      lock.exec('COMMIT')
      lock.close()
      openElsewhere(app, { root: other })
      return undefined
    })
    app.index.open(app.lab.library.tables)
    await app.index.settled()
    await app.index.settled()
    // Only the new run opens the other folder, and it does not know a date of the first one.
    expect(readsOf(app, other)).toEqual([
      ['first', undefined],
      ['other', undefined]
    ])
    expect(app.titles()).toEqual([`${N} Beta`])
  })

  it.each(['run', 'search'])(
    'T11: a %s never asks the other folder for an old date',
    async (by) => {
      const [root, other] = [await makeRoot(), await makeRoot()]
      await writeDay(root, D, 'Alpha')
      // The day of the search is not one of those that every start reads.
      for (let index = 1; index < 8; index += 1) await writeDay(root, dateOf(index), 'First', Q)
      await writeDay(other, N, 'Beta', Q)
      const lab = new Lab()
      if (by === 'search') {
        lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
        await start({ lab, root })
        lab.restart()
      }
      const app = await start({ root, open: false, ...(by === 'search' ? { lab } : {}) })
      const { library, search } = await serviceOf(app)
      const lock = new Database(app.lab.path)
      let isFirst = true
      app.read.mockImplementation(async (...args) => {
        const result = await readReport(...args)
        if (isFirst && args[1].date === D) {
          isFirst = false
          lock.exec('BEGIN IMMEDIATE')
        }
        return result
      })
      app.pause.mockImplementationOnce(async () => {
        lock.exec('COMMIT')
        lock.close()
        openElsewhere(app, { root: other })
        return undefined
      })
      await library.call('open', [false])
      await app.index.settled()
      expect((await search('Alpha')).groups).toEqual([])
      await app.index.settled()
      const reads = readsOf(app, other)
      expect(reads.filter(([folder, date]) => folder === 'first' && date === D)).toHaveLength(1)
      expect(reads).not.toContainEqual(['other', D])
      expect(app.titles()).toEqual([`${N} Beta`])
    }
  )

  it('a write that reads a report again stops at other settings', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'Alpha')
    await writeDay(other, D, 'Beta')
    const app = await start({ root })
    app.read.mockClear()
    app.read.mockImplementationOnce(async (...args) => {
      openElsewhere(app, { root: other })
      return readReport(...args)
    })
    const ticket = `${app.editions.generation}.${'a'.repeat(64)}`
    const origin = { kind: 'report', report: 'daily', date: D, ticket, arxivId: P } as const
    expect(await app.editions.verify(origin)).toBeNull()
    await app.index.settled()
    expect(readsOf(app, other)).toEqual([
      ['first', D],
      ['other', undefined]
    ])
  })

  it('T8: compares them again under the lock before it changes a title', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'Alpha')
    await writeDay(other, N, 'Beta', Q)
    const app = await start({ root })
    await writeDay(root, D, 'Late')
    const isCurrent = app.editions.isCurrent.bind(app.editions)
    const spy = vi.spyOn(app.editions, 'isCurrent').mockImplementationOnce((generation) => {
      const answer = isCurrent(generation)
      // Another process changes them right after the first comparison.
      expect(app.lab.database.inTransaction).toBe(false)
      openElsewhere(app, { root: other })
      app.lab.sql(
        "INSERT INTO library_work(work_key, kind, arxiv_id, added_at) VALUES (?, 'paper', ?, ?)",
        work(P),
        P,
        day(1)
      )
      return answer
    })
    await app.daily(D)
    expect(spy).toHaveBeenCalled()
    await app.index.settled()
    expect(app.lab.rows('SELECT fallback_title FROM library_work')).toEqual([
      { fallback_title: null }
    ])
  })

  it('T13: the first use sees those of another process', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'Alpha')
    await writeDay(other, N, 'Beta', Q)
    const { app, search } = await open(root)
    openElsewhere(app, { root: other })
    await app.index.settled()
    expect(app.titles()).toEqual([`${D} Alpha`])
    expect((await search('Alpha')).groups).toEqual([])
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Beta`])
  })

  it('T4: a saved work keeps its old title and shows nothing of a hidden index', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Alpha')
    const lab = new Lab().reader('scope', P, { bookmarked: true })
    lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
    const first = await start({ lab, root })
    lab.sql(
      `UPDATE library_work SET fallback_title = 'SavedBefore', fallback_kind = 'weekly',
              fallback_date = '2026-09-11'`
    )
    openElsewhere(first, { root: join(root, 'absent') })
    lab.restart()
    const { library, search } = await open(root, {}, lab)
    const list = { type: 'all', view: 'saved', wiki: 'all', cursor: null }
    const replies = JSON.stringify([
      await search(P),
      await search('Alpha'),
      await library.call('work', [work(P)]),
      await library.call('list', [list])
    ])
    expect(replies).not.toContain('Alpha')
    expect(replies).toContain('SavedBefore')
  })
})

describe('the titles of works that came while no row could be used', () => {
  it('come from an older day that no start reads again', async () => {
    const root = await makeRoot()
    await put(
      root,
      dailyFile(D, 'json'),
      dailyJson(D, [jsonPaper(P, { title: 'Old day' }), jsonPaper(Q, { title: 'Other' })])
    )
    for (let index = 1; index < 8; index += 1)
      await writeDay(root, dateOf(index), 'Entry', '2612.00003')
    const app = await start({ root })
    app.lab.restart()
    app.lab.reader('elsewhere', P, { bookmarked: true })
    app.lab.library.takeOver()
    const next = await start({ root, lab: app.lab })
    expect(next.read.mock.calls.map(([, query]) => query.date)).not.toContain(D)
    expect(app.lab.rows('SELECT arxiv_id, fallback_title FROM library_work')).toEqual([
      { arxiv_id: P, fallback_title: 'Old day' }
    ])
  })

  it('come also when the folder was away in between', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Old day', P, 'Custom')
    for (let index = 1; index < 8; index += 1)
      await writeDay(root, dateOf(index), 'Entry', Q, 'Custom')
    const { app, titles } = await open(root, { dailyDir: 'Custom' })
    await rename(join(root, 'Custom'), join(root, 'Away'))
    await app.daily()
    app.lab.reader('elsewhere', P, { bookmarked: true })
    app.lab.library.takeOver()
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: null }])
    await rename(join(root, 'Away'), join(root, 'Custom'))
    app.read.mockClear()
    await app.daily(N)
    await app.index.settled()
    expect(app.read.mock.calls.map(([, query]) => query.date)).not.toContain(D)
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Old day' }])
  })
})
