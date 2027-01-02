import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dailyFile, makeRoot } from '../core/integrations/reportReader.fixtures'
import { work } from '../core/storage/library/lab.testSupport'
import type { ReaderSettings } from '../shared/readerState'
import {
  P,
  dateOf,
  hold,
  serviceOf,
  start,
  writeDay,
  type App
} from './libraryReportIndex.testSupport'

/**
 * What a read has seen counts from its answer on, also when the database could not take it. The
 * names C1 to C9 are those of the third review of M3-A2. Contract: M3_CONTRACT.md, section 9.8.
 */
const limit = vi.hoisted(() => ({ dates: 1_000 }))
vi.mock('../shared/reportReader', async (original) => ({
  ...(await original<typeof import('../shared/reportReader')>()),
  get REPORT_READER_MAX_DATES() {
    return limit.dates
  }
}))
beforeEach(() => {
  limit.dates = 1_000
})

const Q = '2612.00002'
const [D, N] = [dateOf(0), dateOf(1)]
const DAYS = 7

/** The day D is older than the days that every run reads again. */
async function open(settings: Partial<ReaderSettings> = {}, days = DAYS, overlap = false) {
  const root = await makeRoot()
  const dir = settings.dailyDir ?? undefined
  await writeDay(root, D, 'Alpha', P, dir)
  for (let index = 1; index < days; index += 1) await writeDay(root, dateOf(index), 'Entry', Q, dir)
  const app = await start({ root, settings, overlap, open: false })
  const { library, search } = await serviceOf(app)
  await library.call('open', [false])
  await app.index.settled()
  const find = async (query: string) =>
    (await search(query)).groups
      .flatMap(({ hits }) => hits)
      .flatMap((hit) => (hit.kind === 'work' ? [hit] : []))
  const saveFirst = async (query: string) => {
    const [hit] = await find(query)
    if (!hit) throw new Error('Expected a hit')
    const change = { kind: 'mark', key: hit.entry.state.key, origin: hit.origin, mark: 'saved' }
    const reply = await library.call('change', [{ ...change, value: true, by: 'user' }])
    return reply.value
  }
  const titles = () => app.lab.rows('SELECT arxiv_id, fallback_title FROM library_work')
  return { app, root, library, search, find, saveFirst, titles }
}
type Opened = Awaited<ReturnType<typeof open>>

/**
 * A page reads this while another program holds the database. The run after it waits until
 * `resume`, and the database is free again when this returns.
 */
async function readLocked(app: App, date: string): Promise<() => void> {
  let resume = (): void => undefined
  let reach = (): void => undefined
  const wait = new Promise<void>((done) => (resume = done))
  const isPaused = new Promise<void>((done) => (reach = done))
  app.pause.mockImplementationOnce(async () => {
    reach()
    await wait
    return undefined
  })
  const lock = new Database(app.lab.path)
  lock.exec('BEGIN IMMEDIATE')
  try {
    await app.daily(date)
    await isPaused
  } finally {
    lock.exec('COMMIT')
    lock.close()
  }
  return resume
}

async function expectBeta({ app, find, saveFirst, titles }: Opened): Promise<void> {
  expect(app.titles()).toContain(`${D} Beta`)
  expect(app.index.progress).toEqual({ state: 'done', done: DAYS, total: DAYS })
  expect(await find('Alpha')).toEqual([])
  expect(await saveFirst('Beta')).toMatchObject({ result: 'done' })
  expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Beta' }])
}

describe('a list at the limit', () => {
  // Once with the real limit, because the others put a small one in its place.
  it.each([DAYS + 1, 1_000])(
    'C1: shows a new day that fills %i, and one after it',
    async (most) => {
      limit.dates = most
      const { app, root, find, search, saveFirst } = await open({}, most - 1)
      for (const [index, title] of [
        [most - 1, 'Fills'],
        [most, 'Exceeds']
      ] as const) {
        await writeDay(root, dateOf(index), title, `2612.0${1_000 + index}`)
        await app.daily(dateOf(index))
        await app.index.settled()
        expect(await find(title), title).toHaveLength(1)
        app.index.retry()
        await app.index.settled()
        expect(await saveFirst(title)).toMatchObject({ result: 'done' })
        expect((await search(title)).index).toMatchObject({ state: 'done', total: most })
      }
      // The list does not name the first day any more. That is no sign that its file is gone.
      expect(await find('Alpha')).toHaveLength(1)
    },
    60_000
  )

  it('shows all days when no list before it was whole', async () => {
    limit.dates = DAYS
    const { search } = await open()
    const { groups, index } = await search('Alpha')
    expect(index).toEqual({ state: 'done', done: DAYS, total: DAYS })
    expect(groups).toHaveLength(1)
  })

  it('takes no older read for a day that was away before the list was full', async () => {
    const opened = await open({}, DAYS, true)
    const { app, root, find } = opened
    const { release, reading } = hold(app, D)
    const old = app.daily(D)
    await reading
    await rm(join(root, dailyFile(D, 'json')))
    await app.daily(N)
    limit.dates = DAYS
    await writeDay(root, D, 'Beta')
    await app.daily(N)
    release()
    await old
    await app.index.settled()
    expect(await find('Alpha')).toEqual([])
    await expectBeta(opened)
  })
})

describe('an answer that the database could not take', () => {
  it('C2: a day that was deleted then does not come back with an older read', async () => {
    const opened = await open({}, DAYS, true)
    const { app, root, find } = opened
    const { release, reading } = hold(app, D)
    const old = app.daily(D)
    await reading
    await rm(join(root, dailyFile(D, 'json')))
    const resume = await readLocked(app, N)
    expect(await find('Alpha')).toEqual([])
    await writeDay(root, D, 'Beta')
    release()
    await old
    expect(await find('Alpha')).toEqual([])
    resume()
    await app.index.settled()
    await expectBeta(opened)
  })

  it('C7: an older read of the same day does not replace it', async () => {
    const opened = await open({}, DAYS, true)
    const { app, root, find } = opened
    const { release, reading } = hold(app, D)
    const old = app.daily(D)
    await reading
    await writeDay(root, D, 'Beta')
    const resume = await readLocked(app, D)
    expect(await find('Alpha')).toEqual([])
    release()
    await old
    expect(app.titles()).toContain(`${D} Alpha`)
    expect(await find('Alpha')).toEqual([])
    resume()
    await app.index.settled()
    await expectBeta(opened)
  })

  it('hides a day that is gone from a long list, and deletes it after the lock', async () => {
    const { app, root, find, search } = await open()
    await rm(join(root, dailyFile(D, 'json')))
    const resume = await readLocked(app, N)
    expect(await find('Alpha')).toEqual([])
    expect((await search('Entry')).index.state).toBe('running')
    resume()
    await app.index.settled()
    expect(app.titles()).toHaveLength(DAYS - 1)
    expect(app.index.progress).toEqual({ state: 'done', done: DAYS - 1, total: DAYS - 1 })
  })

  it('hides a day whose rows could not be written, and reads it again', async () => {
    const { app, root, find } = await open()
    await writeDay(root, D, 'Beta')
    app.lab.sql(`CREATE TRIGGER stop BEFORE INSERT ON library_report_paper
                 WHEN NEW.title = 'Beta' BEGIN SELECT RAISE(ABORT, 'full'); END`)
    await app.daily(D)
    await app.index.settled()
    expect(app.titles()).toContain(`${D} Alpha`)
    expect(await find('Alpha')).toEqual([])
    expect(app.index.progress.state).toBe('failed')
    app.lab.sql('DROP TRIGGER stop')
    app.index.retry()
    await app.index.settled()
    expect(await find('Beta')).toHaveLength(1)
  })
})

describe('a write that fails after the rows', () => {
  it('leaves the day unfinished, because nothing of it was stored', async () => {
    const { app, root, find, titles } = await open()
    app.lab.reader('other', P, { bookmarked: true })
    app.lab.library.takeOver()
    app.lab.sql('UPDATE library_work SET fallback_title = NULL')
    app.lab.sql(`CREATE TRIGGER stop BEFORE UPDATE OF fallback_title ON library_work
                 BEGIN SELECT RAISE(ABORT, 'full'); END`)
    await writeDay(root, D, 'Beta')
    await app.daily(D)
    expect(app.titles()).toContain(`${D} Alpha`)
    expect(app.index.progress.state).toBe('running')
    app.lab.sql('DROP TRIGGER stop')
    await app.index.settled()
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Beta' }])
    expect(await find('Beta')).toHaveLength(1)
  })
})

describe('a folder that cannot be listed', () => {
  it('C9: a late answer leaves no title, and the folder gives it when it is back', async () => {
    const { app, root, library, find, titles } = await open({ dailyDir: 'Custom' }, DAYS, true)
    await writeDay(root, D, 'Delayed', P, 'Custom')
    const { release, reading } = hold(app, D)
    const old = app.daily(D)
    await reading
    await rename(join(root, 'Custom'), join(root, 'Away'))
    await app.daily()
    await app.index.settled()
    app.lab.reader('other', P, { bookmarked: true })
    await library.call('work', [work(P)])
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: null }])
    release()
    await old
    await app.index.settled()
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: null }])
    expect(await find('Delayed')).toEqual([])
    expect(app.index.progress.state).toBe('failed')
    await rename(join(root, 'Away'), join(root, 'Custom'))
    await app.daily(N)
    await app.index.settled()
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Delayed' }])
  })
})
