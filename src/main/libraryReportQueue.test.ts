import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dailyFile, makeRoot } from '../core/integrations/reportReader.fixtures'
import { ReportSession } from '../core/integrations/reportReaderFiles'
import type { Lab } from '../core/storage/library/lab.testSupport'
import { dateOf, openElsewhere, start, writeDay, type App } from './libraryReportIndex.testSupport'
import {
  calm,
  change,
  D,
  damage,
  DAYS,
  DONE,
  gate,
  open,
  readsOf,
  stopNext,
  turns,
  type Change
} from './libraryReportQueue.testSupport'
import { OneReadAtATime, ReportReadTimeout } from './reportReadQueue'

/**
 * The daily reports are read one after the other, so that what a page shows and what the index says
 * cannot come from the file in another order. Contract: M3_CONTRACT.md, section 9.8. The names P1
 * to P7 are those of the review of the index.
 */
afterEach(() => vi.restoreAllMocks())

describe('two and more reads of one day', () => {
  it.each<[Change, 'before' | 'after']>([
    ['damaged', 'before'],
    ['rewritten', 'before'],
    ['repaired', 'before'],
    ['damaged', 'after'],
    ['rewritten', 'after'],
    ['repaired', 'after']
  ])('P1: the file is %s while the first one stops %s its work', async (what, where) => {
    const { app, root, expectDisk } = await open()
    if (what === 'repaired') await damage(root)
    const { arrived, release } = stopNext(app, where)
    const one = app.daily(D)
    await arrived
    const two = app.daily(D)
    await turns()
    expect(readsOf(app)).toBe(1)
    await change(root, what)
    release()
    const last = [(await one).result, (await two).result].at(-1)
    expect(last?.papers.map(({ title }) => title)).toEqual(what === 'damaged' ? [] : ['Beta'])
    expect(readsOf(app)).toBe(2)
    await expectDisk(what !== 'damaged')
  })

  it.each<Change>(['damaged', 'rewritten'])('P2: three reads, and it is %s', async (what) => {
    const { app, root, expectDisk } = await open()
    const { arrived, release } = stopNext(app, 'after')
    const pages = [app.daily(D)]
    await arrived
    pages.push(app.daily(D), app.daily(D))
    await turns()
    expect(readsOf(app)).toBe(1)
    await change(root, what)
    release()
    const [one, two, three] = await Promise.all(pages)
    expect(one?.result?.papers[0]?.title).toBe('Alpha')
    // No page shows something older than the page before it.
    expect(two?.result?.papers).toEqual(three?.result?.papers)
    await expectDisk(what !== 'damaged')
  })

  it('P3: the file changes before each of four reads', async () => {
    const { app, root, expectDisk } = await open()
    const pages = []
    for (const title of ['First', 'Second', 'Third', 'Beta']) {
      const { arrived, release } = stopNext(app, 'after')
      await writeDay(root, D, title)
      const page = app.daily(D)
      await arrived
      const waiting = app.daily(D)
      release()
      pages.push([title, (await page).result?.papers[0]?.title])
      await waiting
    }
    for (const [title, shown] of pages) expect(shown).toBe(title)
    expect(readsOf(app)).toBe(8)
    await expectDisk(true)
  })

  it.each<Change>(['damaged', 'rewritten', 'repaired'])(
    'P6: a search still closes its files when a page opens the day, and it is %s',
    async (what) => {
      const first = await open()
      const { root } = first
      first.app.lab.restart()
      if (what === 'repaired') await damage(root)
      const { app, titles, expectDisk } = await open({ lab: first.app.lab })
      expect(app.index.ticketOf(D)).toBeUndefined()
      const [closed, released] = [gate(), gate()]
      const verify = ReportSession.prototype.verify
      vi.spyOn(ReportSession.prototype, 'verify').mockImplementationOnce(async function (
        this: ReportSession
      ) {
        await verify.call(this)
        const close = this.close.bind(this)
        this.close = async () => {
          closed.resolve()
          await released.promise
          await close()
        }
      })
      const searching = titles('Alpha')
      // After a restart only the first one that asks for the day reads it: the search or the page.
      const page = what === 'repaired' ? app.daily(D) : undefined
      await closed.promise
      const late = app.daily(D)
      await turns()
      expect(readsOf(app)).toBe(1)
      await change(root, what)
      released.resolve()
      await Promise.all([searching, page, late])
      await expectDisk(what !== 'damaged')
    }
  )

  it.each<Change>(['damaged', 'rewritten'])(
    'P5, P7: a restart before the second read, and the file is %s',
    async (what) => {
      const { app, root } = await open()
      const first = stopNext(app, 'before')
      const page = app.daily(D)
      await first.arrived
      const waiting = app.daily(D).catch(() => undefined)
      await turns()
      expect(readsOf(app)).toBe(1)
      await change(root, what)
      const second = stopNext(app, 'before')
      first.release()
      await page
      await second.arrived
      app.lab.restart()
      const next = await open({ lab: app.lab })
      second.release()
      await waiting
      await next.expectDisk(what !== 'damaged')
      if (what !== 'damaged') return
      // A failure is remembered, so the repaired file is read again by the next start.
      await writeDay(root, D, 'Beta')
      next.app.lab.restart()
      await (await open({ lab: app.lab })).expectDisk(true)
    }
  )
})

describe('requests that wait', () => {
  it.each(['another folder', 'no daily reports', 'another folder of another process'])(
    'P4: end without a read at a change to %s',
    async (what) => {
      const { app, root, titles } = await open()
      const other = await makeRoot()
      await writeDay(other, D, 'Beta')
      const { arrived, release } = stopNext(app, 'after')
      const pages = [app.daily(D)]
      await arrived
      pages.push(app.daily(D), app.daily(dateOf(1)))
      const isOff = what === 'no daily reports'
      if (what.endsWith('process')) openElsewhere(app, { root: other })
      else await app.save(isOff ? { daily: false } : { root: other })
      release()
      for (const { sourceScope, result, moduleEnabled, readerEnabled } of await Promise.all(pages))
        expect([sourceScope, result, moduleEnabled, readerEnabled]).toEqual([
          null,
          null,
          !isOff,
          true
        ])
      expect(app.read.mock.calls.filter(([path]) => path === root)).toHaveLength(1)
      // Not in the new folder either. Nobody else asks for this day.
      expect(readsOf(app, dateOf(1))).toBe(0)
      await calm(app)
      expect(app.index.progress).toEqual(
        isOff ? { state: 'none', done: 0, total: 0 } : { state: 'done', done: 1, total: 1 }
      )
      expect(await titles('Alpha')).toEqual([])
      expect(await titles('Beta')).toEqual(isOff ? [] : ['Beta'])
    }
  )

  it('go on after a read with an error', async () => {
    const { app, root, expectDisk } = await open()
    app.read.mockRejectedValueOnce(new Error('EIO'))
    await writeDay(root, D, 'Beta')
    const [failed, next] = await Promise.allSettled([app.daily(D), app.daily(D)])
    expect([failed.status, next.status]).toEqual(['rejected', 'fulfilled'])
    await expectDisk(true)
  })

  it('a page goes before the days that the index still has to read', async () => {
    const root = await makeRoot()
    for (let index = 0; index < DAYS; index += 1) await writeDay(root, dateOf(index), 'Entry')
    const app = await start({ root, open: false })
    const { arrived, release } = stopNext(app, 'after')
    app.index.open(app.lab.library.tables)
    await arrived
    const pages = [app.daily(D), app.daily(dateOf(1))]
    await turns()
    expect(app.read).toHaveBeenCalledTimes(1)
    release()
    await Promise.all(pages)
    await calm(app)
    expect(app.read.mock.calls.slice(0, 3).map(([, query]) => query.date)).toEqual([
      undefined,
      D,
      dateOf(1)
    ])
    expect(app.index.progress).toEqual(DONE)
  })

  it('a search goes before them too', async () => {
    const first = await open()
    first.app.lab.restart()
    const { app, titles } = await open({ lab: first.app.lab })
    const { arrived, release } = stopNext(app, 'after')
    const page = app.daily(dateOf(1))
    await arrived
    app.index.retry()
    await turns()
    const found = titles('Alpha')
    await turns()
    release()
    await page
    expect(await found).toEqual(['Alpha'])
    await calm(app)
    expect(app.read.mock.calls.slice(0, 3).map(([, query]) => query.date)).toEqual([
      dateOf(1),
      D,
      undefined
    ])
  })

  it('a read of the background that a page has overtaken is still the newer one', async () => {
    const root = await makeRoot()
    const next = dateOf(DAYS - 2)
    for (let index = 0; index < DAYS; index += 1) await writeDay(root, dateOf(index), 'Entry')
    const app = await start({ root, open: false })
    const newest = stopNext(app, 'after')
    app.index.open(app.lab.library.tables)
    await newest.arrived
    const first = app.daily(D)
    const held = stopNext(app, 'after')
    newest.release()
    await held.arrived
    // The index waits with the next day, and then a page asks for the same one.
    await turns()
    const second = app.daily(next)
    const last = stopNext(app, 'before')
    held.release()
    await Promise.all([first, last.arrived])
    const background = stopNext(app, 'before')
    last.release()
    await second
    await background.arrived
    await writeDay(root, next, 'Beta')
    background.release()
    await calm(app)
    expect(app.read.mock.calls.slice(0, 4).map(([, query]) => query.date)).toEqual([
      undefined,
      D,
      next,
      next
    ])
    expect(app.titles()).toContain(`${next} Beta`)
  })

  it('a write that has to read a report again waits too', async () => {
    const { app, library, search } = await open()
    const [hit] = (await search('Alpha')).groups.flatMap(({ hits }) => hits)
    if (hit?.kind !== 'work' || hit.origin.kind !== 'report') throw new Error('Expected a report')
    // The index has read another content since, so the ticket is not known any more.
    app.editions.findKnown = () => undefined
    const { arrived, release } = stopNext(app, 'after')
    const page = app.daily(dateOf(1))
    await arrived
    const reads = app.read.mock.calls.length
    const { key } = hit.entry.state
    const save = { kind: 'mark', key, origin: hit.origin, mark: 'saved', value: true, by: 'user' }
    const saving = library.call('change', [save])
    await turns()
    expect(app.read.mock.calls.length).toBe(reads)
    release()
    await page
    expect((await saving).value).toMatchObject({ result: 'done' })
  })
})

describe('a read that never answers', () => {
  const limited = () => ({ queue: new OneReadAtATime(60) })
  const never = (app: App) => app.read.mockImplementationOnce(() => new Promise(() => undefined))

  it('ends for its page with an error, and the next page gets its report', async () => {
    const { app, root, expectDisk } = await open(limited())
    never(app)
    const stuck = app.daily(D)
    const next = app.daily(dateOf(1))
    await expect(stuck).rejects.toBeInstanceOf(ReportReadTimeout)
    expect((await next).result?.papers).toHaveLength(1)
    await writeDay(root, D, 'Beta')
    await app.daily(D)
    await expectDisk(true)
  })

  it('does not use an answer that comes too late', async () => {
    const { app, root, expectDisk } = await open(limited())
    const { arrived, release } = stopNext(app, 'after')
    const late = app.daily(D)
    await arrived
    await expect(late).rejects.toBeInstanceOf(ReportReadTimeout)
    await writeDay(root, D, 'Beta')
    await app.daily(D)
    release()
    await turns()
    await expectDisk(true)
  })

  it('ends the run of the index, which says so and continues on request', async () => {
    const { app } = await open(limited())
    never(app)
    app.index.retry()
    await app.index.settled()
    // One try only: each of them would keep the pages waiting.
    expect(app.read).toHaveBeenCalledTimes(1)
    expect(app.index.progress.state).toBe('failed')
    expect((await app.daily(D)).result?.papers).toHaveLength(1)
    app.index.retry()
    await calm(app)
    expect(app.index.progress).toEqual(DONE)
  })

  it('ends a search with what is known, although more days have to be read', async () => {
    const first = await open()
    const lab: Lab = first.app.lab
    await writeDay(first.root, dateOf(1), 'Second', '2612.00003')
    await first.app.daily(dateOf(1))
    lab.restart()
    const { app, search } = await open({ lab, ...limited() })
    never(app)
    // Both of the older days have a paper that only a report has.
    const { groups, index } = await search('2612.0000')
    const shown = JSON.stringify(groups)
    expect([shown.includes('Alpha'), shown.includes('Second'), index.state]).toEqual([
      false,
      false,
      'failed'
    ])
    expect(app.read).toHaveBeenCalledTimes(1)
  })

  it('does not keep the program from its end', async () => {
    const { app } = await open(limited())
    const { arrived } = stopNext(app, 'before')
    const waiting = [app.daily(D), app.daily(D), app.daily(dateOf(1))]
    await arrived
    app.index.retry()
    // The last step of `before-quit`, while something still waits. The orderly end is tested with
    // the windows, in `libraryReportFailures.test.ts`.
    app.lab.database.close()
    const ends = await Promise.allSettled(waiting)
    expect(ends.map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected'])
    await app.index.settled()
    expect(app.read).toHaveBeenCalledTimes(1)
  })
})

it('a deleted day does not come back', async () => {
  const { app, root, titles } = await open()
  const { arrived, release } = stopNext(app, 'after')
  const old = app.daily(D)
  await arrived
  await rm(join(root, dailyFile(D, 'json')))
  const next = app.daily(dateOf(1))
  release()
  await Promise.all([old, next])
  await calm(app)
  expect(app.index.progress).toEqual({ state: 'done', done: DAYS - 1, total: DAYS - 1 })
  expect(await titles('Alpha')).toEqual([])
})
