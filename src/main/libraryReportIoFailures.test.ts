import { rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { readReport, readReportWith } from '../core/integrations/reportReader'
import { dailyFile, makeRoot } from '../core/integrations/reportReader.fixtures'
import { simulateIo, type IoOp } from '../core/integrations/reportReaderIo.fixtures'
import type { Lab } from '../core/storage/library/lab.testSupport'
import {
  dateOf,
  ExpiringQueue,
  serviceOf,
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
  gate,
  open,
  readsOf
} from './libraryReportQueue.testSupport'

/**
 * Errors of the disk itself. The reader answers most of them with a result that says nothing about
 * the day. Then the index knows only what was asked for. Contract: M3_CONTRACT.md, section 9.8. The
 * names F1 to F8 are those of the third review of the queue.
 */
const OTHER = dateOf(1)
const RECENT = dateOf(5)
const REPORTS = dirname(dailyFile(D, 'json'))

/** The real reader on a disk where this operation always has an error. */
const broken =
  (op: IoOp): typeof readReport =>
  (...args) => {
    const before = (event: { op: IoOp }) => {
      if (event.op === op) throw Object.assign(new Error('EIO'), { code: 'EIO' })
    }
    return readReportWith(simulateIo({ before }).io, ...args)
  }
const breakNext = (app: App, op: IoOp = 'listAt') => app.read.mockImplementationOnce(broken(op))
const statusOf = (app: App, date = D) =>
  app.editionRows().find((row) => row['edition_date'] === date)?.['status']

type Opened = Pick<Awaited<ReturnType<typeof open>>, 'app' | 'library' | 'search'>
/** Saves what the search shows, so that a wrong title would stay for ever. */
async function saveAll({ app, library, search }: Opened, query: string): Promise<unknown[]> {
  for (const { hits } of (await search(query)).groups)
    for (const hit of hits) {
      if (hit.kind !== 'work') continue
      const { key } = hit.entry.state
      const mark = { kind: 'mark', key, origin: hit.origin, mark: 'saved', value: true }
      await library.call('change', [{ ...mark, by: 'user' }])
    }
  return app.lab.rows('SELECT fallback_title FROM library_work')
}

/** A start whose first question for the source waits until `confirm`. */
async function openUnconfirmed(lab: Lab) {
  const queue = new ExpiringQueue()
  const app = await start({ lab, queue, open: false })
  const { library } = await serviceOf(app)
  const [asked, confirmed] = [gate(), gate()]
  const { reader } = app.editions
  const getConfig = reader.getConfig.bind(reader)
  Object.assign(reader, {
    getConfig: async () => {
      asked.resolve()
      await confirmed.promise
      return getConfig()
    }
  })
  await library.call('open', [false])
  await asked.promise
  return { app, queue, confirm: confirmed.resolve }
}

describe('a reader that answers without a result', () => {
  it.each<IoOp>(['listAt', 'openRoot', 'fstat', 'read'])(
    'F1: a page with an error of %s says that its day has failed',
    async (op) => {
      const opened = await open()
      const { app, root } = opened
      await damage(root)
      breakNext(app, op)
      const { result } = await app.daily(D)
      // The page still receives what the reader has said.
      expect([result?.status, result?.date]).toEqual(['unavailable', op === 'read' ? D : null])
      expect(app.index.progress.state).not.toBe('done')
      await calm(app)
      expect(statusOf(app)).toBe('stale')
      await app.daily(OTHER)
      await calm(app)
      expect(app.index.progress).toEqual(FAILED)
      expect(await saveAll(opened, 'Alpha')).toEqual([])
      expect(app.titles()).toContain(`${D} Alpha`)
    }
  )

  it('F7: a newer file gives its own title after the error', async () => {
    const opened = await open()
    const { app, root } = opened
    await writeDay(root, D, 'Beta')
    breakNext(app)
    await app.daily(D)
    await app.daily(OTHER)
    await calm(app)
    expect(await saveAll(opened, 'Alpha')).toEqual([])
    await app.daily(D)
    await calm(app)
    expect(app.index.progress).toEqual(DONE)
    expect(await saveAll(opened, 'Beta')).toEqual([{ fallback_title: 'Beta' }])
  })

  it('F5: a search notes the day that it could not read', async () => {
    const first = await open()
    await damage(first.root)
    first.app.lab.restart()
    const { app, titles } = await open({ lab: first.app.lab })
    breakNext(app)
    expect(await titles('Alpha')).toEqual([])
    expect(statusOf(app)).toBe('stale')
    await app.daily(OTHER)
    await calm(app)
    expect(app.index.progress).toEqual(FAILED)
  })

  it('F5: a run notes the day that it could not read', async () => {
    const { app: first } = await open()
    first.lab.restart()
    const app = await start({ lab: first.lab, open: false })
    let isBroken = true
    app.read.mockImplementation((...args) => {
      const isNow = isBroken && args[1].date === RECENT
      if (isNow) isBroken = false
      return (isNow ? broken('listAt') : readReport)(...args)
    })
    app.index.open(app.lab.library.tables)
    await calm(app)
    expect([app.index.progress.state, statusOf(app, RECENT)]).toEqual(['failed', 'stale'])
    await app.daily(OTHER)
    await calm(app)
    expect([app.index.progress, statusOf(app, RECENT)]).toEqual([DONE, 'completed'])
  })

  it('F5: a page without a day lets the index confirm the newest one, once', async () => {
    const { app } = await open()
    const unnamed = () => app.read.mock.calls.filter(([, { date }]) => date === undefined).length
    breakNext(app)
    expect((await app.daily()).result?.status).toBe('unavailable')
    expect(app.index.progress.state).not.toBe('done')
    await calm(app)
    expect([app.index.progress, unnamed()]).toEqual([DONE, 2])
    // When the run has the same error, nothing begins another one.
    app.read.mockClear()
    breakNext(app)
    breakNext(app)
    await app.daily()
    await calm(app)
    expect([app.index.progress.state, unnamed()]).toEqual(['failed', 2])
    await app.daily(OTHER)
    await calm(app)
    expect([app.index.progress.state, unnamed()]).toEqual(['failed', 2])
  })

  it('an empty folder and a deleted day are no errors', async () => {
    const { app, root } = await open()
    await rm(join(root, dailyFile(D, 'json')))
    await app.daily(D)
    await calm(app)
    const total = DAYS - 1
    expect(app.index.progress).toEqual({ state: 'done', done: total, total })
    for (let index = 1; index < DAYS; index += 1)
      await rm(join(root, dailyFile(dateOf(index), 'json')))
    await app.daily()
    await calm(app)
    expect(app.index.progress).toEqual({ state: 'done', done: 0, total: 0 })
    expect(app.editionRows()).toEqual([])
  })
})

describe('a day that was asked for without a confirmed source', () => {
  it.each(['the reports', 'the root'])('F2: is read again when %s are back', async (what) => {
    const { app, root, titles } = await open()
    const folder = what === 'the root' ? root : join(root, REPORTS)
    await damage(root)
    await rename(folder, `${folder}-away`)
    await app.daily(D)
    await calm(app)
    expect(app.index.progress.state).toBe('failed')
    await rename(`${folder}-away`, folder)
    await app.daily(OTHER)
    await calm(app)
    expect([app.index.progress, statusOf(app)]).toEqual([FAILED, 'stale'])
    expect(await titles('Alpha')).toEqual([])
    await writeDay(root, D, 'Beta')
    await app.daily(D)
    await calm(app)
    expect(app.index.progress).toEqual(DONE)
    expect(await titles('Beta')).toEqual(['Beta'])
  })

  it.each(['F6: has an error', 'F8: takes too long'])('%s before the first answer', async (how) => {
    const first = await open()
    await damage(first.root)
    first.app.lab.restart()
    const { app, queue, confirm } = await openUnconfirmed(first.app.lab)
    app.read.mockImplementationOnce(() => {
      if (how.startsWith('F6')) return Promise.reject(new Error('EIO'))
      queue.expire()
      return new Promise(() => undefined)
    })
    await expect(app.daily(D)).rejects.toThrow()
    // Nothing is written for a source that nobody has confirmed.
    expect(statusOf(app)).toBe('completed')
    confirm()
    await calm(app)
    expect([app.index.progress, statusOf(app), readsOf(app)]).toEqual([FAILED, 'stale', 2])
  })

  it('is forgotten when the settings change, also with the same folder', async () => {
    const first = await open()
    first.app.lab.restart()
    const { app, confirm } = await openUnconfirmed(first.app.lab)
    app.read.mockImplementationOnce(() => Promise.reject(new Error('EIO')))
    await expect(app.daily(D)).rejects.toThrow()
    const saved = app.save({ obsidian: true })
    confirm()
    await saved
    await calm(app)
    // As in every start, an older day is read when somebody opens it.
    expect([app.index.progress, readsOf(app)]).toEqual([DONE, 1])
  })

  it('is read again when the root goes away before the database was free', async () => {
    const { app, root } = await open()
    await damage(root)
    const other = new Database(app.lab.path)
    other.exec('BEGIN IMMEDIATE')
    try {
      breakNext(app)
      await app.daily(D)
      await calm(app)
    } finally {
      other.close()
    }
    expect(statusOf(app)).toBe('completed')
    await rename(root, `${root}-away`)
    await app.daily(OTHER)
    await calm(app)
    await rename(`${root}-away`, root)
    await app.daily(OTHER)
    await calm(app)
    expect([app.index.progress, statusOf(app)]).toEqual([FAILED, 'stale'])
  })

  it('is not read when its file is gone', async () => {
    const { app, root } = await open()
    await rename(root, `${root}-away`)
    await app.daily(D)
    await calm(app)
    await rm(join(`${root}-away`, dailyFile(D, 'json')))
    await rename(`${root}-away`, root)
    app.read.mockClear()
    await app.daily(OTHER)
    await calm(app)
    const total = DAYS - 1
    expect([app.index.progress, readsOf(app)]).toEqual([{ state: 'done', done: total, total }, 0])
  })

  it.each(['another folder', 'no daily reports'])('is forgotten with %s', async (what) => {
    const { app, root } = await open()
    const next = await makeRoot()
    for (let index = 0; index < DAYS; index += 1) await writeDay(next, dateOf(index), 'Next')
    await rename(root, `${root}-away`)
    await app.daily(D)
    await calm(app)
    await rename(`${root}-away`, root)
    await app.save(what === 'another folder' ? { root: next } : { daily: false })
    await calm(app)
    if (what === 'no daily reports') {
      expect(app.index.progress).toEqual({ state: 'none', done: 0, total: 0 })
      expect(app.editionRows()).toEqual([])
      await app.save({ daily: true })
      await calm(app)
    }
    expect(app.index.progress).toEqual(DONE)
    expect(app.titles()).toContain(`${D} ${what === 'another folder' ? 'Next' : 'Alpha'}`)
    if (what === 'another folder')
      expect(app.read.mock.calls.filter(([path]) => path === next)).toHaveLength(DAYS)
  })
})
