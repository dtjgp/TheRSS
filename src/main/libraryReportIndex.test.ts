import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readReport } from '../core/integrations/reportReader'
import {
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import { Lab, work } from '../core/storage/library/lab.testSupport'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import type { ReportReaderResult } from '../shared/reportReader'
import {
  P,
  PRIVATE_TEXT,
  dateOf,
  hold,
  serviceOf,
  start,
  writeDay,
  type Read
} from './libraryReportIndex.testSupport'

describe('D18: the index of the daily reports', () => {
  it('fills in every date, the newest first, and stores no text', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 8; index += 1)
      await put(
        root,
        dailyFile(dateOf(index), 'json'),
        dailyJson(dateOf(index), [
          jsonPaper(P, { title: `Day ${index}`, reason: 'Why', priority: 'direct', score: 9 })
        ])
      )
    const app = await start({ root })
    expect(app.index.progress).toEqual({ state: 'done', done: 8, total: 8 })
    expect(app.read.mock.calls.map(([, query]) => query.date)).toEqual([
      undefined,
      ...[6, 5, 4, 3, 2, 1, 0].map(dateOf)
    ])
    expect(app.titles()[0]).toBe(`${dateOf(7)} Day 7`)
    expect(
      app.lab.rows('SELECT DISTINCT reason, priority, score FROM library_report_paper')
    ).toEqual([{ reason: 'Why', priority: 'direct', score: 9 }])
    const columns = app.lab.rows("SELECT name FROM pragma_table_info('library_report_paper')")
    expect(columns.map(({ name }) => name)).toEqual([
      'source',
      'edition_date',
      'arxiv_id',
      'title',
      'reason',
      'priority',
      'score'
    ])
  })

  it('reads only new and recent dates again in the next start', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 8; index += 1) await writeDay(root, dateOf(index), `Day ${index}`)
    const { lab } = await start({ root })
    await writeDay(root, dateOf(8), 'Day 8')
    await writeDay(root, dateOf(7), 'Changed 7')
    await writeDay(root, dateOf(0), 'Changed 0')
    lab.restart()
    const app = await start({ root, lab })
    expect(app.read.mock.calls.map(([, query]) => query.date)).toEqual([
      undefined,
      ...[7, 6, 5, 4].map(dateOf)
    ])
    expect(app.titles().slice(0, 2)).toEqual([`${dateOf(8)} Day 8`, `${dateOf(7)} Changed 7`])
    expect(app.titles().at(-1)).toBe(`${dateOf(0)} Day 0`)
    // An older edition follows when the user opens it.
    await app.daily(dateOf(0))
    expect(app.titles().at(-1)).toBe(`${dateOf(0)} Changed 0`)
  })

  it('replaces an edition with a partial one and with one without papers', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Old')
    const app = await start({ root })
    await put(
      root,
      dailyFile(dateOf(0), 'json'),
      dailyJson(dateOf(0), [jsonPaper('2612.00002', { title: 'New' })], { runStatus: 'partial' })
    )
    await app.daily()
    expect(app.titles()).toEqual([`${dateOf(0)} New`])
    expect(app.editionRows()).toEqual([{ edition_date: dateOf(0), status: 'partial' }])
    await put(root, dailyFile(dateOf(0), 'json'), dailyJson(dateOf(0), []))
    expect((await app.daily()).result?.status).toBe('no-results')
    expect(app.titles()).toEqual([])
    expect(app.editionRows()).toEqual([{ edition_date: dateOf(0), status: 'completed' }])
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
  })

  it('keeps the old rows of a damaged file, says so, and repeats on request', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Old')
    await writeDay(root, dateOf(1), 'Newer')
    const app = await start({ root })
    await put(root, dailyFile(dateOf(0), 'json'), PRIVATE_TEXT)
    await app.daily(dateOf(0))
    expect(app.titles()).toEqual([`${dateOf(1)} Newer`, `${dateOf(0)} Old`])
    expect(app.editionRows()[1]).toEqual({ edition_date: dateOf(0), status: 'stale' })
    expect(app.index.progress).toMatchObject({ done: 1, total: 2 })
    app.index.retry()
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'failed', done: 1, total: 2 })
    // A damaged file does not start a run for each report that a page reads.
    app.read.mockClear()
    await app.daily()
    await app.index.settled()
    expect(app.read).toHaveBeenCalledOnce()
    await writeDay(root, dateOf(0), 'Repaired')
    app.index.retry()
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 2, total: 2 })
    expect(app.titles()).toEqual([`${dateOf(1)} Newer`, `${dateOf(0)} Repaired`])
  })

  it('keeps every row while the folder cannot be read', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Old')
    const { lab } = await start({ root })
    lab.restart()
    const unread = await start({ root, lab })
    unread.read.mockRejectedValue(new Error(PRIVATE_TEXT))
    unread.index.retry()
    await unread.index.settled()
    expect(unread.index.progress.state).toBe('failed')
    expect(unread.titles()).toEqual([`${dateOf(0)} Old`])
    await rm(root, { recursive: true, force: true })
    lab.restart()
    const app = await start({ root, lab })
    expect(app.index.progress.state).toBe('failed')
    // The rows stay, but no reply uses them while nothing confirms their source.
    expect(app.index.isUsable).toBe(false)
    expect(app.titles()).toEqual([`${dateOf(0)} Old`])
  })

  it('deletes an edition whose file is gone, and keeps the title of its work', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Gone')
    await writeDay(root, dateOf(1), 'Stays', '2612.00002')
    const lab = new Lab().reader('elsewhere', P, { bookmarked: true })
    lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
    const app = await start({ root, lab })
    expect(
      lab.rows('SELECT fallback_title, fallback_kind, fallback_date FROM library_work')
    ).toEqual([{ fallback_title: 'Gone', fallback_kind: 'daily', fallback_date: dateOf(0) }])
    // Without a title, as for a work that is newer than the index.
    lab.sql(
      'UPDATE library_work SET fallback_title = NULL, fallback_kind = NULL, fallback_date = NULL'
    )
    await rm(join(root, dailyFile(dateOf(0), 'json')))
    await app.daily()
    expect(app.titles()).toEqual([`${dateOf(1)} Stays`])
    expect(lab.rows('SELECT fallback_title FROM library_work')).toEqual([
      { fallback_title: 'Gone' }
    ])
    await rm(join(root, dailyFile(dateOf(1), 'json')))
    await app.daily()
    expect(app.editionRows()).toEqual([])
    app.index.retry()
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 0, total: 0 })
  })

  it('deletes no date when the list has 1,000 dates', async () => {
    const root = await makeRoot()
    await writeDay(root, '2020-01-01', 'Old')
    const app = await start({ root })
    await writeDay(root, dateOf(0), 'New')
    const long = async (...args: Parameters<Read>): Promise<ReportReaderResult> => {
      const result = await readReport(...args)
      const older = Array.from({ length: 999 }, (_, index) =>
        new Date(Date.UTC(2026, 8, 30 - index)).toISOString().slice(0, 10)
      )
      return { ...result, dates: [dateOf(0), ...older] }
    }
    app.read.mockImplementationOnce(long)
    await app.reader.readReport({ kind: 'daily' })
    expect(app.titles()).toEqual([`${dateOf(0)} New`, '2020-01-01 Old'])
  })
})

describe('D18: a result that arrives late', () => {
  it.each([
    ['another folder', 'root'],
    ['another daily folder below the same root', 'dailyDir'],
    ['a report source that was turned off and on again', 'off']
  ])('is not stored after a change to %s', async (_name, kind) => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'First')
    await writeDay(root, dateOf(1), 'First newest')
    const other = kind === 'root' ? await makeRoot() : root
    await writeDay(other, dateOf(2), 'Second', P, kind === 'dailyDir' ? 'Other' : undefined)
    if (kind === 'off') await rm(join(root, dailyFile(dateOf(2), 'json')))
    const app = await start({ overlap: true, root, open: false })
    // One read of a page and one in the background, both from the first configuration.
    const background = hold(app, dateOf(0))
    app.index.open(app.lab.library.tables)
    await background.reading
    let releasePage = () => {}
    const actual = app.read.getMockImplementation() as Read
    app.read.mockImplementationOnce(async (...args) => {
      const result = await actual(...args)
      await new Promise<void>((done) => (releasePage = done))
      return result
    })
    const page = app.daily(dateOf(1))
    await vi.waitFor(() => expect(app.read.mock.calls.length).toBeGreaterThanOrEqual(3))
    if (kind === 'root') await app.save({ root: other })
    else if (kind === 'dailyDir') await app.save({ dailyDir: 'Other' })
    else {
      await app.save({ enabled: false })
      await app.index.settled()
      expect(app.editionRows()).toEqual([])
      await writeDay(root, dateOf(0), 'After')
      await writeDay(root, dateOf(1), 'After newest')
      await app.save({ enabled: true })
    }
    await app.index.settled()
    const expected =
      kind === 'off' ? [`${dateOf(1)} After newest`, `${dateOf(0)} After`] : [`${dateOf(2)} Second`]
    expect(app.titles()).toEqual(expected)
    releasePage()
    background.release()
    await page
    await new Promise((done) => setTimeout(done, 20))
    expect(app.titles()).toEqual(expected)
    expect(app.index.progress).toMatchObject({ state: 'done', done: expected.length })
  })

  it.each(['this process', 'another process'])(
    'is not stored when %s opens another folder after the reader answered',
    async (who) => {
      const [root, other] = [await makeRoot(), await makeRoot()]
      await writeDay(root, dateOf(0), 'First')
      await writeDay(other, dateOf(1), 'Second')
      const app = await start({ overlap: true, root })
      const { editions } = app
      const request = { kind: 'daily', date: dateOf(0) } as const
      const answer = await editions.readForPage(request, editions.generation)
      vi.spyOn(editions, 'readForPage').mockImplementationOnce(async () => {
        if (who === 'this process') await app.save({ root: other })
        else app.lab.repository.saveReaderSettings({ ...app.settings(), root: other })
        app.lab.sql('DELETE FROM library_report_edition')
        await app.index.settled()
        return answer
      })
      await app.daily(dateOf(0))
      expect(app.titles()).toEqual(who === 'this process' ? [`${dateOf(1)} Second`] : [])
    }
  )

  it('does not replace a newer read of the same day', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Old')
    const app = await start({ overlap: true, root })
    const held = hold(app, dateOf(0))
    const slow = app.daily(dateOf(0))
    await held.reading
    await writeDay(root, dateOf(0), 'New')
    await app.daily(dateOf(0))
    held.release()
    await slow
    expect(app.titles()).toEqual([`${dateOf(0)} New`])
  })

  it('clears the rows of a source that is closed, and keeps the titles of works', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Kept title')
    const lab = new Lab().reader('elsewhere', P, { bookmarked: true })
    lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
    const app = await start({ root, lab })
    const saved = app.save({ daily: false })
    expect(app.index.isUsable).toBe(false)
    await saved
    await app.index.settled()
    expect(app.editionRows()).toEqual([])
    expect(app.index.progress).toEqual({ state: 'none', done: 0, total: 0 })
    expect(lab.state(P).key).toBe(work(P))
    expect(lab.rows('SELECT fallback_title FROM library_work')).toEqual([
      { fallback_title: 'Kept title' }
    ])
    // A change to a folder that cannot be read also leaves nothing of the earlier one.
    await app.save({ daily: true })
    await app.index.settled()
    expect(app.titles()).toHaveLength(1)
    await app.save({ root: join(root, 'missing') })
    await app.index.settled()
    expect(app.editionRows()).toEqual([])
    expect(app.index.progress.state).toBe('failed')
  })

  it('clears at the start what an earlier start wrote for another source', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'First')
    const { lab } = await start({ root })
    lab.repository.saveReaderSettings({
      ...lab.repository.getReaderSettings(),
      dailyDir: 'Other'
    })
    await writeDay(root, dateOf(1), 'Second', P, 'Other')
    lab.restart()
    expect((await start({ root, lab })).titles()).toEqual([`${dateOf(1)} Second`])
  })
})

describe('the reads of the pages', () => {
  it('ignores a weekly report and another format', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'JSON')
    const app = await start({ root })
    await app.reader.readReport({ kind: 'daily', format: 'markdown' })
    await app.reader.readReport({ kind: 'weekly' })
    expect(app.titles()).toEqual([`${dateOf(0)} JSON`])
    expect(app.index.progress).toEqual({ state: 'done', done: 1, total: 1 })
  })

  it('answers before the library is open and while it is locked', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'First')
    const app = await start({ root, open: false })
    app.index.retry()
    expect((await app.daily()).result?.papers).toHaveLength(1)
    expect(app.lab.hasLibrary()).toBe(false)
    app.index.open(app.lab.library.tables)
    await app.index.settled()
    const other = new (app.lab.database.constructor as typeof import('better-sqlite3'))(
      app.lab.path
    )
    other.exec('BEGIN IMMEDIATE')
    await writeDay(root, dateOf(0), 'Second')
    app.pause.mockImplementationOnce(async () => {
      other.exec('COMMIT')
      return undefined
    })
    const asked = performance.now()
    expect((await app.daily()).result?.papers[0]?.title).toBe('Second')
    // SQLite itself would hold the main process for up to five seconds.
    expect(performance.now() - asked).toBeLessThan(2_000)
    await app.index.settled()
    expect(app.titles()).toEqual([`${dateOf(0)} Second`])
    other.exec('BEGIN IMMEDIATE')
    app.index.retry()
    await app.index.settled()
    expect(app.index.progress.state).toBe('failed')
    other.close()
    app.index.retry()
    await app.index.settled()
    expect(app.index.progress.state).toBe('done')
  })

  it('finds a new date and fills it in', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'First')
    const app = await start({ root })
    await writeDay(root, dateOf(1), 'Second')
    await app.daily(dateOf(0))
    await app.index.settled()
    expect(app.titles()).toEqual([`${dateOf(1)} Second`, `${dateOf(0)} First`])
  })

  it('names the current edition for a write, and leaves the tickets of the pages alone', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 60; index += 1) await writeDay(root, dateOf(index), `Day ${index}`)
    const app = await start({ root, open: false })
    const { ticket } = await app.daily(dateOf(0))
    app.index.open(app.lab.library.tables)
    await app.index.settled()
    expect(app.index.progress).toEqual({ state: 'done', done: 60, total: 60 })
    expect(app.index.ticketOf(dateOf(0))).toBe(ticket)
    app.read.mockClear()
    const origin = {
      kind: 'report' as const,
      ticket: String(ticket),
      arxivId: P,
      report: 'daily' as const,
      date: dateOf(0)
    }
    expect(await app.editions.verify(origin)).toMatchObject({ title: 'Day 0' })
    expect(app.read).not.toHaveBeenCalled()
    app.lab.restart()
    const next = await start({ root, lab: app.lab })
    expect(next.index.ticketOf(dateOf(3))).toBeUndefined()
    await next.index.findTickets([dateOf(3)])
    const found = next.index.ticketOf(dateOf(3))
    expect(
      await next.editions.verify({ ...origin, ticket: String(found), date: dateOf(3) })
    ).toMatchObject({ title: 'Day 3' })
  })
})

describe('the search of the service', () => {
  it('starts the index, shows how far it is, and repeats it on request', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Routing one')
    await writeDay(root, dateOf(1), 'Routing two', '2612.00002')
    const app = await start({ root, open: false })
    const held = hold(app, dateOf(0))
    const { library, search } = await serviceOf(app)
    await library.call('open', [false])
    await held.reading
    expect(await search('routing')).toMatchObject({
      groups: [{ group: 'daily', hits: [{}] }],
      index: { state: 'running', done: 1, total: 2 }
    })
    held.release()
    await app.index.settled()
    expect(await search('routing')).toMatchObject({
      groups: [{ group: 'daily', hits: [{}, {}] }],
      index: { state: 'done', done: 2, total: 2 }
    })
    await put(root, dailyFile(dateOf(1), 'json'), PRIVATE_TEXT)
    await library.call('retryIndex', [])
    await app.index.settled()
    const failed = await search('routing')
    expect(failed).toMatchObject({
      // No write from the damaged edition would be accepted, so its paper is not offered.
      groups: [{ hits: [{ found: [{ date: dateOf(0) }] }] }],
      index: { state: 'failed', done: 1, total: 2 }
    })
    expect(JSON.stringify(failed)).not.toContain(PRIVATE_TEXT)
  })

  it('follows a folder that another process opened, and drops a late result of the old one', async () => {
    const [root, other] = [await makeRoot(), await makeRoot()]
    await writeDay(root, dateOf(0), 'Routing first')
    await writeDay(other, dateOf(1), 'Routing second')
    const app = await start({ root, open: false })
    const { library, search } = await serviceOf(app)
    await library.call('open', [false])
    await app.index.settled()
    const titles = async () =>
      (await search('routing')).groups.flatMap(({ hits }) =>
        hits.map((hit) => 'entry' in hit && hit.entry?.title?.text)
      )
    expect(await titles()).toEqual(['Routing first'])

    // The other process writes the database directly, so nothing here sees the commit.
    await writeDay(root, dateOf(0), 'Routing late')
    const held = hold(app, dateOf(0))
    const page = app.daily(dateOf(0))
    await held.reading
    app.lab.repository.saveReaderSettings({ ...app.settings(), root: other })
    held.release()
    await page
    expect(app.titles()).not.toContain(`${dateOf(0)} Routing late`)
    await search('routing')
    await app.index.settled()
    expect(await titles()).toEqual(['Routing second'])
    expect(app.titles()).toEqual([`${dateOf(1)} Routing second`])

    // Without any read in between, the first search already shows nothing of the old folder.
    app.lab.repository.saveReaderSettings({ ...app.settings(), root })
    expect(await titles()).toEqual([])
    await app.index.settled()
    expect(await titles()).toEqual(['Routing late'])
  })

  it('gives a paper of an earlier run an origin that a write accepts', async () => {
    const root = await makeRoot()
    for (let index = 0; index < 8; index += 1) await writeDay(root, dateOf(index), `Day ${index}`)
    await writeDay(root, dateOf(0), 'Routing', '2612.00002')
    const { lab } = await start({ root })
    lab.restart()
    const app = await start({ root, lab, open: false })
    const { library, search } = await serviceOf(app)
    await library.call('open', [false])
    await app.index.settled()
    const [hit] = (await search('routing')).groups[0]?.hits ?? []
    if (hit?.kind !== 'work') throw new Error('Expected a work')
    expect(hit.origin).toMatchObject({ kind: 'report', date: dateOf(0) })
    const change = {
      kind: 'mark',
      key: hit.entry.state.key,
      origin: hit.origin,
      mark: 'saved',
      value: true,
      by: 'user'
    }
    expect((await library.call('change', [change])).value).toMatchObject({ result: 'done' })
  })
})
