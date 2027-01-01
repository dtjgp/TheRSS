import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { readReport } from '../core/integrations/reportReader'
import { dailyFile, dailyJson, makeRoot, put } from '../core/integrations/reportReader.fixtures'
import { Lab, day, work } from '../core/storage/library/lab.testSupport'
import type { SearchHit, WorkRecord } from '../shared/library'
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

/** Only rows of the source that is confirmed now can leave the index, and only it can change them. */
const Q = '2612.00002'
const [D, N] = [dateOf(0), dateOf(1)]
const ALL_SAVED = { type: 'all', view: 'saved', wiki: 'all', cursor: null }
const saved = (root: string, id = P): Lab => {
  const lab = new Lab().reader('elsewhere', id, { bookmarked: true })
  lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
  return lab
}
const works = (hits: readonly SearchHit[] | undefined) =>
  (hits ?? []).flatMap((hit) => (hit.kind === 'work' ? [hit] : []))

/** Everything that a page can receive about this paper, as text. */
async function repliesOf(app: App, library: Awaited<ReturnType<typeof serviceOf>>, query: string) {
  const { search, library: service } = library
  return JSON.stringify([
    await search(query),
    await search(P),
    await service.call('work', [work(P)]),
    await service.call('list', [ALL_SAVED])
  ])
}

describe('the source of the rows', () => {
  it('R01: shows nothing of the old folder after a restart with a folder that is not there', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'OldTitle')
    const { lab } = await start({ root, lab: saved(root, Q) })
    lab.repository.saveReaderSettings({
      ...lab.repository.getReaderSettings(),
      root: join(root, 'absent')
    })
    lab.restart()
    const next = await start({ lab, root, open: false })
    const service = await serviceOf(next)
    // Before the reader answered, and after it could not find the folder.
    expect(await repliesOf(next, service, 'OldTitle')).not.toContain('OldTitle')
    await next.index.settled()
    expect(await repliesOf(next, service, 'OldTitle')).not.toContain('OldTitle')
    expect((await service.search('OldTitle')).index).toEqual({ state: 'failed', done: 0, total: 0 })
  })

  it('R01: shows nothing of the old folder while the new one is read, and keeps the known title', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'IndexedOld')
    await writeDay(other, N, 'IndexedNew')
    const app = await start({ root, lab: saved(root), open: false })
    const service = await serviceOf(app)
    await service.library.call('open', [false])
    await app.index.settled()
    app.lab.sql("UPDATE library_work SET fallback_title = 'KnownBefore', fallback_kind = 'weekly'")
    expect(await repliesOf(app, service, 'IndexedOld')).toContain('IndexedOld')
    openElsewhere(app, { root: other })
    const during = await repliesOf(app, service, 'IndexedOld')
    expect(during).not.toContain('IndexedOld')
    expect(during).toContain('KnownBefore')
    await app.index.settled()
    const record = (await service.library.call('work', [work(P)])).value as WorkRecord
    expect(record).toMatchObject({ entry: { title: { text: 'IndexedNew' } }, editions: [N] })
  })

  it('R01: shows the rows of the same folder again when it is back', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Same')
    const { lab } = await start({ root })
    lab.restart()
    const app = await start({ root, lab, open: false })
    app.read.mockRejectedValue(new Error(PRIVATE_TEXT))
    const { library, search } = await serviceOf(app)
    await library.call('open', [false])
    await app.index.settled()
    // The folder is known, and only its files cannot be read.
    expect(app.index.isUsable).toBe(true)
    expect((await search('same')).index.state).toBe('failed')
    app.read.mockImplementation((...args) => readReport(...args))
    await library.call('retryIndex', [])
    await app.index.settled()
    expect(await search('same')).toMatchObject({ groups: [{}], index: { state: 'done' } })
  })

  it('R02: a late cleaning does not touch what another process wrote for the new folder', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'First')
    await writeDay(other, N, 'Second', Q)
    const app = await start({ root })
    const getConfig = app.editions.reader.getConfig.bind(app.editions.reader)
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    const config = vi.spyOn(app.editions.reader, 'getConfig').mockImplementationOnce(async () => {
      const value = await getConfig()
      await released
      return value
    })
    app.index.retry()
    const late = app.index.settled()
    await vi.waitFor(() => expect(config).toHaveBeenCalled())
    openElsewhere(app, { root: other })
    // What the index of the other process stores.
    const source = 'other-source'
    app.lab
      .sql('DELETE FROM library_report_edition')
      .sql("INSERT INTO library_report_edition VALUES (?, ?, 'completed', ?)", source, N, day(1))
      .sql(
        "INSERT INTO library_report_paper VALUES (?, ?, ?, 'Second', NULL, 'direct', NULL)",
        source,
        N,
        Q
      )
    release()
    await late
    expect(app.titles()).toEqual([`${N} Second`])
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Second`])
  })

  it('R02: checks the settings again after it waited for the lock', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'First')
    await writeDay(other, N, 'Second', Q)
    const app = await start({ root })
    const getConfig = app.editions.reader.getConfig.bind(app.editions.reader)
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    const config = vi.spyOn(app.editions.reader, 'getConfig')
    config.mockImplementationOnce(getConfig).mockImplementationOnce(async () => {
      await released
      return getConfig()
    })
    const lock = new Database(app.lab.path)
    lock.exec('BEGIN IMMEDIATE')
    app.pause.mockImplementationOnce(async () => {
      lock.exec(
        "INSERT INTO library_report_edition VALUES ('theirs', '2026-12-24', 'completed', '')"
      )
      lock.exec('COMMIT')
      lock.close()
      openElsewhere(app, { root: other })
      return undefined
    })
    app.index.retry()
    await vi.waitFor(() => expect(config).toHaveBeenCalledTimes(2))
    expect(app.editionRows()).toContainEqual({ edition_date: '2026-12-24', status: 'completed' })
    release()
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Second`])
  })

  it('R02: gives a work that came after the change no title of the earlier folder', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'TitleFromA')
    await writeDay(other, N, 'TitleFromB')
    const app = await start({ root, open: false })
    const { library, search } = await serviceOf(app)
    await library.call('open', [false])
    await app.index.settled()
    openElsewhere(app, { root: other })
    app.lab.reader('elsewhere', P, { bookmarked: true })
    await library.call('open', [false])
    await search(P)
    await app.index.settled()
    expect(app.lab.rows('SELECT fallback_title FROM library_work')).toEqual([
      { fallback_title: 'TitleFromB' }
    ])
    expect((await search('TitleFromA')).groups).toEqual([])
  })

  it('keeps a title for a work that is newer than the rows, in either order', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Of the index')
    const app = await start({ root })
    const titles = () => app.lab.rows('SELECT arxiv_id, fallback_title FROM library_work')
    app.lab.reader('elsewhere', P, { bookmarked: true })
    app.lab.library.takeOver()
    expect(titles()).toEqual([{ arxiv_id: P, fallback_title: 'Of the index' }])
    // While nothing confirms the source the work gets no title, and then it gets one.
    await writeDay(root, N, 'Later', Q)
    await app.daily(N)
    app.lab.restart()
    app.lab.reader('elsewhere', Q, { bookmarked: true })
    app.lab.library.takeOver()
    expect(titles()[1]).toEqual({ arxiv_id: Q, fallback_title: null })
    const next = await start({ root, lab: app.lab, open: false })
    next.read.mockRejectedValue(new Error(PRIVATE_TEXT))
    next.index.open(next.lab.library.tables)
    await next.index.settled()
    // Nothing has listed the folder yet, so no row can be used.
    expect(titles()[1]).toEqual({ arxiv_id: Q, fallback_title: null })
    next.read.mockImplementation(async (...args) => {
      if (args[1].date) throw new Error(PRIVATE_TEXT)
      return readReport(...args)
    })
    next.index.retry()
    await next.index.settled()
    expect(titles()[1]).toEqual({ arxiv_id: Q, fallback_title: 'Later' })
  })

  it('S02: refuses a ticket of the earlier folder without a read, and forgets it', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'First')
    await writeDay(other, D, 'Second')
    const app = await start({ root })
    const ticket = String((await app.daily(D)).ticket)
    expect(app.index.ticketOf(D)).toBe(ticket)
    await writeDay(root, N, 'Only here')
    await app.daily(N)
    await app.save({ root: other })
    await app.index.settled()
    expect(app.index.ticketOf(N)).toBeUndefined()
    expect(app.index.ticketOf(D)).not.toBe(ticket)
    app.read.mockClear()
    const origin = { kind: 'report', report: 'daily', date: D, ticket, arxivId: P } as const
    expect(await app.editions.verify(origin)).toBeNull()
    expect(app.read).not.toHaveBeenCalled()
  })
})

describe('the dates of the folder', () => {
  it('R03: does not bring a deleted date back with an older read', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Deleted')
    await writeDay(root, N, 'Stays', Q)
    const app = await start({ overlap: true, root })
    const held = hold(app, D)
    const page = app.daily(D)
    await held.reading
    await rm(join(root, dailyFile(D, 'json')))
    await app.daily(N)
    held.release()
    await page
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Stays`])
    expect(app.index.ticketOf(D)).toBeUndefined()
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
    // The file is back, so a newer read stores it.
    await writeDay(root, D, 'Back')
    await app.daily(D)
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Stays`, `${D} Back`])
  })

  it('R03: takes no read from before the folder was gone', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 7; index += 1) await writeDay(root, dateOf(index), `Day ${index}`)
    const app = await start({ overlap: true, root })
    const held = hold(app, D)
    const page = app.daily(D)
    await held.reading
    await writeDay(root, D, 'After')
    await app.daily(D)
    await rename(root, `${root}-away`)
    await app.daily(D)
    expect(app.index.isUsable).toBe(false)
    await rename(`${root}-away`, root)
    // This read finds the folder again. The oldest day still equals its rows and is not read.
    await app.daily(dateOf(6))
    await app.index.settled()
    held.release()
    await page
    await app.index.settled()
    expect(app.titles().at(-1)).toBe(`${D} After`)
  })

  it('R03: keeps the newer list of dates when an older one arrives after it', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'First')
    const app = await start({ overlap: true, root })
    const held = hold(app, D)
    const page = app.daily(D)
    await held.reading
    await writeDay(root, N, 'Second', Q)
    await app.daily(N)
    held.release()
    await page
    await app.index.settled()
    expect(app.titles()).toEqual([`${N} Second`, `${D} First`])
    expect(app.index.progress).toEqual({ state: 'done', done: 2, total: 2 })
  })

  it('R04: deletes the last date of an empty folder, and nothing when the folder is gone', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Last', P, 'Custom')
    const app = await start({ root, settings: { dailyDir: 'Custom' } })
    await rm(join(root, 'Custom'), { recursive: true })
    await app.daily()
    await app.index.settled()
    expect(app.titles()).toEqual([`${D} Last`])
    expect(app.index.progress.state).toBe('failed')
    await writeDay(root, D, 'Last', P, 'Custom')
    app.index.retry()
    await app.index.settled()
    await rm(join(root, dailyFile(D, 'json', 'Custom')))
    await app.daily()
    await app.index.settled()
    expect(app.titles()).toEqual([])
    expect(app.index.progress).toEqual({ state: 'done', done: 0, total: 0 })
  })
})

describe('the state of the index', () => {
  it('R05: follows a file that is damaged and repaired, without a new run', async () => {
    const root = await makeRoot()
    await writeDay(root, D, 'Before')
    const app = await start({ root })
    await put(root, dailyFile(D, 'json'), PRIVATE_TEXT)
    await app.daily(D)
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'failed', done: 0, total: 1 })
    await writeDay(root, D, 'Repaired')
    await app.daily(D)
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
    expect(app.titles()).toEqual([`${D} Repaired`])
  })

  it('R05: reads a damaged older file again in the next start', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 7; index += 1) await writeDay(root, dateOf(index), `Day ${index}`)
    const { lab, daily } = await start({ root })
    await put(root, dailyFile(D, 'json'), PRIVATE_TEXT)
    await daily(D)
    await writeDay(root, D, 'Repaired')
    lab.restart()
    const app = await start({ root, lab })
    expect(app.titles().at(-1)).toBe(`${D} Repaired`)
    expect(app.index.progress).toEqual({ state: 'done', done: 7, total: 7 })
  })

  it('continues with the other dates when a page finds the folder again during a run', async () => {
    const root = await makeRoot()
    for (const index of [0, 1, 2]) await writeDay(root, dateOf(index), `Day ${index}`)
    const app = await start({ overlap: true, root, open: false })
    const held = hold(app, N)
    app.index.open(app.lab.library.tables)
    await held.reading
    await rename(root, `${root}-away`)
    await app.daily(D)
    await rename(`${root}-away`, root)
    await app.daily(D)
    held.release()
    await app.index.settled()
    // The run that was left behind has started another one.
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 3, total: 3 })
  })

  it('R06: a run that waited while another one replaced it reads and writes nothing', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, D, 'First')
    await writeDay(other, N, 'Second', Q)
    const app = await start({ root, open: false })
    let release = () => {}
    const released = new Promise<undefined>((resolve) => (release = () => resolve(undefined)))
    app.pause.mockImplementationOnce(() => released)
    const { tables } = app.lab.library
    const lock = new Database(app.lab.path)
    app.read.mockImplementationOnce(async (...args) => {
      const result = await readReport(...args)
      lock.exec('BEGIN IMMEDIATE')
      return result
    })
    app.index.open(tables)
    const old = app.index.settled()
    await vi.waitFor(() => expect(app.pause).toHaveBeenCalled())
    lock.exec('COMMIT')
    lock.close()
    await app.save({ root: other })
    await app.index.settled()
    await writeDay(other, N, 'After', Q)
    app.read.mockClear()
    release()
    await old
    expect(app.read).not.toHaveBeenCalled()
    expect(app.titles()).toEqual([`${N} Second`])
    expect(app.index.progress.state).toBe('done')
  })
})

describe('R08: a paper that only a report has', () => {
  /** Twelve days in an earlier start. The five that every start reads again have another title. */
  async function twelveDays() {
    const root = await makeRoot()
    for (let index = 0; index < 12; index += 1)
      await writeDay(
        root,
        dateOf(index),
        index < 7 ? 'Needle' : 'Regular',
        `2612.${String(index + 1).padStart(5, '0')}`
      )
    const { lab } = await start({ root })
    lab.restart()
    const app = await start({ root, lab, open: false })
    const service = await serviceOf(app)
    await service.library.call('open', [false])
    await app.index.settled()
    return { root, app, ...service }
  }

  it('is offered only with an origin that a write accepts, also when the first hits change', async () => {
    const { root, search, library } = await twelveDays()
    for (let index = 2; index < 7; index += 1)
      await put(root, dailyFile(dateOf(index), 'json'), dailyJson(dateOf(index), []))
    const hits = works((await search('Needle')).groups[0]?.hits)
    expect(hits.map(({ found }) => found[0]?.date)).toEqual([dateOf(1), dateOf(0)])
    for (const { entry, origin } of hits) {
      const change = { kind: 'mark', key: entry.state.key, origin, mark: 'saved', value: true }
      expect((await library.call('change', [{ ...change, by: 'user' }])).value).toMatchObject({
        result: 'done'
      })
    }
  })

  it('is left out when its file cannot be read, and the state says so', async () => {
    const { root, app, search } = await twelveDays()
    for (let index = 0; index < 6; index += 1)
      await put(root, dailyFile(dateOf(index), 'json'), PRIVATE_TEXT)
    const found = await search('Needle')
    expect(works(found.groups[0]?.hits).map((hit) => hit.found[0]?.date)).toEqual([dateOf(6)])
    expect(found.groups[0]?.more).toBe(false)
    expect(found.index).toEqual({ state: 'failed', done: 6, total: 12 })
    // A damaged file is read once and not again for every search.
    app.read.mockClear()
    await search('Needle')
    expect(app.read).not.toHaveBeenCalled()
  })

  it('starts again with the days of the new folder when the folder changes in between', async () => {
    const { app, search } = await twelveDays()
    const other = await makeRoot()
    await writeDay(other, dateOf(3), 'Needle', Q)
    let isMoved = false
    app.read.mockImplementation(async (...args) => {
      const result = await readReport(...args)
      if (!isMoved) openElsewhere(app, { root: other })
      isMoved = true
      return result
    })
    await search('Needle')
    await app.index.settled()
    const hits = works((await search('Needle')).groups[0]?.hits)
    expect(hits.map(({ entry }) => entry.arxivId)).toEqual([Q])
  })
})
