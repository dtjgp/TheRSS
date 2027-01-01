import { describe, expect, it } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { FakeReader, flush } from './fakeReader.testSupport'
import { createTodayController } from './todayController'
import { openPaper, startToday } from './todayController.testSupport'
import {
  config,
  DATES,
  edition,
  failedEdition,
  FIRST,
  OTHER_SCOPE,
  paper,
  report,
  SCOPE,
  SECOND,
  settings
} from './today.testSupport'

describe('opening an edition from another place', () => {
  it('reads the edition, then opens the paper and marks it read', async () => {
    const { reader, today, now } = await startToday()
    today.openEdition(DATES[2], SECOND)
    expect(now().view).toMatchObject({ phase: 'loading', date: DATES[2] })
    await flush()
    expect(reader.report.calls.slice(1).map(({ args }) => args)).toEqual([
      { kind: 'daily', date: DATES[2] },
      { kind: 'daily', date: DATES[2], arxivId: SECOND }
    ])
    expect(now()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[2] } },
      paper: { phase: 'open', paper: { arxivId: SECOND } },
      notice: null
    })
    expect(reader.library.changes()).toMatchObject([
      { key: arxivKey(SECOND), mark: 'read', value: true }
    ])
  })

  it('does not read the shown edition again', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    today.openEdition(DATES[0], FIRST)
    await flush()
    expect(reader.report.count).toBe(2)
    today.openEdition(DATES[0], FIRST)
    expect(reader.report.count).toBe(2)
    expect(now().paper.phase).toBe('open')
    today.openEdition(DATES[0])
    expect(now().paper.phase).toBe('closed')
    expect(now().notice).toBeNull()
  })

  it('shows the edition and says that the paper is not in it', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = ({ date }) => report(edition({ date: date!, papers: [paper(SECOND)] }))
    today.openEdition(DATES[1], FIRST)
    await flush()
    expect(now()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[1] } },
      paper: { phase: 'closed' },
      notice: { kind: 'paper-gone' }
    })
  })

  describe('when the shown edition does not list the paper', () => {
    const NEW = '2601.00099'
    const listing = (...ids: string[]) => edition({ papers: ids.map((id) => paper(id)) })

    it('reads the date again and opens the paper of the replaced file', async () => {
      const { reader, today, now } = await startToday()
      reader.report.auto = null
      today.openEdition(DATES[0], NEW)
      expect(now()).toMatchObject({ view: { phase: 'loading', date: DATES[0] }, notice: null })
      expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0] })
      reader.report.auto = () => report(listing(FIRST, NEW))
      reader.report.last.reply(report(listing(FIRST, NEW)))
      await flush()
      expect(now()).toMatchObject({
        view: { phase: 'edition', result: { date: DATES[0] } },
        paper: { phase: 'open', paper: { arxivId: NEW } },
        notice: null
      })
      expect(reader.library.changes()).toMatchObject([
        { key: arxivKey(NEW), mark: 'read', value: true }
      ])
    })

    it('says that the paper has gone only when the new reply does not list it either', async () => {
      const { reader, today, now } = await startToday()
      reader.report.auto = null
      today.openEdition(DATES[0], NEW)
      expect(now().notice).toBeNull()
      reader.report.last.reply(report(listing(SECOND)))
      await flush()
      expect(now()).toMatchObject({
        view: { phase: 'edition', result: { papers: [{ arxivId: SECOND }] } },
        paper: { phase: 'closed' },
        notice: { kind: 'paper-gone' }
      })
      expect(reader.report.count).toBe(2)
      expect(reader.library.change.count).toBe(0)
    })

    it('gives the edition from before back when the user leaves during the read', async () => {
      const { reader, today, now } = await startToday()
      today.setFormat('json')
      await flush()
      const before = now().view
      reader.report.auto = null
      today.openEdition(DATES[0], NEW)
      // The other page knows the paper from the setting, so the chosen format cannot decide.
      expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0] })
      today.cancelOpenEdition()
      const shown = now()
      expect(shown).toMatchObject({ format: 'json', paper: { phase: 'closed' }, notice: null })
      expect(shown.view).toBe(before)
      reader.report.last.reply(report(listing(NEW)))
      await flush()
      expect(now()).toBe(shown)
      expect(reader.library.change.count).toBe(0)
    })

    it('says nothing about the paper when the source was replaced', async () => {
      const { reader, today, now } = await startToday()
      reader.config.auto = () => config({ sourceScope: OTHER_SCOPE })
      reader.report.auto = () => report(listing(NEW), { sourceScope: OTHER_SCOPE })
      today.openEdition(DATES[0], NEW)
      await flush()
      expect(now()).toMatchObject({
        view: { phase: 'failed', code: 'interrupted' },
        paper: { phase: 'closed' },
        notice: null
      })
      expect(reader.library.change.count).toBe(0)
    })
  })

  it('shows a missing edition without a notice about the paper', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = ({ date }) =>
      report(failedEdition('missing', { date: date!, dates: [...DATES] }))
    today.openEdition(DATES[1], FIRST)
    await flush()
    expect(now()).toMatchObject({ view: { phase: 'failed', code: 'missing' }, notice: null })
  })

  it('names the edition that is missing also when the folder has no edition at all', async () => {
    const { reader, today, now } = await startToday((fake) => {
      fake.report.auto = ({ date }) =>
        report(failedEdition('missing', { date: date ?? null, dates: [] }))
    })
    expect(now().view).toMatchObject({ phase: 'failed', code: 'empty', date: null })
    today.openEdition(DATES[1], FIRST)
    await flush()
    const missing = { phase: 'failed', code: 'missing', date: DATES[1], dates: [] }
    expect(now()).toMatchObject({ view: missing, notice: null })
    today.retry()
    await flush()
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[1] })
    expect(now().view).toMatchObject(missing)
  })

  it('keeps the target until the page can read', async () => {
    const reader = new FakeReader()
    reader.config.auto = () => config({ settings: settings({ daily: false }) })
    const today = createTodayController(reader.deps)
    today.openEdition(DATES[1])
    today.start()
    today.openEdition(DATES[2], FIRST)
    await flush()
    expect(today.getSnapshot().view).toMatchObject({ phase: 'setup', reason: 'daily-off' })
    await today.enableModule()
    await flush()
    expect(today.getSnapshot()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[2] } },
      paper: { phase: 'open', paper: { arxivId: FIRST } }
    })
  })

  it.each(['before the edition', 'before the paper', 'before the page could read'])(
    'forgets a target that is given up %s',
    async (when) => {
      const { reader, today, now } = await startToday((fake) => {
        if (when === 'before the page could read') fake.config.auto = null
      })
      const before = now().view
      reader.report.auto = null
      today.openEdition(DATES[1], FIRST)
      if (when === 'before the paper') {
        reader.report.last.reply(report(edition({ date: DATES[1] })))
        await flush()
        expect(now().paper.phase).toBe('loading')
      }
      today.cancelOpenEdition()
      const shown = now()
      expect(shown.paper).toEqual({ phase: 'closed' })
      if (when === 'before the edition') expect(shown.view).toBe(before)
      for (const call of reader.report.calls) call.reply(report(edition({ date: DATES[1] })))
      await flush()
      expect(now()).toBe(shown)
      expect(reader.library.change.count).toBe(0)
      if (when === 'before the page could read') {
        reader.config.last.reply(config())
        await flush()
        expect(reader.report.last.args).toEqual({ kind: 'daily' })
      }
    }
  )

  it('sends the read again that a given-up target replaced', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.selectDate(DATES[1])
    today.openEdition(DATES[2], FIRST)
    today.cancelOpenEdition()
    expect(now().view).toMatchObject({ phase: 'loading', date: DATES[1] })
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[1] })
  })

  it('leaves a finished target alone', async () => {
    const { today, now } = await startToday()
    today.openEdition(DATES[1], FIRST)
    await flush()
    const shown = now()
    today.cancelOpenEdition()
    expect(now()).toBe(shown)
  })
})

describe('the format of one edition', () => {
  it('uses the chosen format for the list, the paper and every retry', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    reader.report.auto = null
    today.reloadEdition()
    const late = reader.report.last
    today.setFormat('markdown')
    today.setFormat('markdown')
    late.reply(report(edition({ papers: [] })))
    await flush()
    expect(now()).toMatchObject({ format: 'markdown', view: { phase: 'loading' } })
    reader.report.last.reply(report(edition({ format: 'markdown' })))
    await flush()
    reader.report.last.fail()
    await flush()
    today.retry()
    expect(reader.report.calls.slice(3).map(({ args }) => args)).toEqual([
      { kind: 'daily', date: DATES[0], format: 'markdown' },
      { kind: 'daily', date: DATES[0], arxivId: FIRST, format: 'markdown' },
      { kind: 'daily', date: DATES[0], arxivId: FIRST, format: 'markdown' }
    ])
    expect(reader.save.count).toBe(0)
  })

  it('names the chosen format when it has no file and returns to the setting', async () => {
    const { reader, today, now } = await startToday((fake) => {
      fake.config.auto = () => config({ settings: settings({ format: 'json' }) })
    })
    const answer = reader.report.auto!
    reader.report.auto = () => report(failedEdition('missing', { dates: [], date: null }))
    today.setFormat('markdown')
    await flush()
    expect(now().view).toMatchObject({ phase: 'failed', code: 'empty', format: 'markdown' })
    reader.report.auto = answer
    today.setFormat(null)
    await flush()
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0] })
    expect(now()).toMatchObject({ format: null, view: { phase: 'edition' } })
  })

  it('ends with another date and with another source', async () => {
    const { reader, today, now } = await startToday()
    today.setFormat('json')
    await flush()
    today.selectDate(DATES[1])
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[1] })
    await flush()
    today.setFormat('json')
    await flush()
    reader.report.auto = () => report(edition(), { sourceScope: OTHER_SCOPE })
    reader.config.auto = () => config({ sourceScope: OTHER_SCOPE })
    today.reloadEdition()
    await flush()
    expect(now()).toMatchObject({ format: null, view: { code: 'interrupted' } })
    const { count } = reader.report
    today.setFormat('json')
    expect(reader.report.count).toBe(count)
  })
})

describe.each(['daily', 'weekly'] as const)(
  'the %s editions of a folder with two formats',
  (kind) => {
    /** The newest edition is only Markdown, the one before it only JSON, the last one has both. */
    const FILES = {
      [DATES[0]]: ['markdown'],
      [DATES[1]]: ['json'],
      [DATES[2]]: ['json', 'markdown']
    }

    async function start(format: 'auto' | 'json' = 'auto') {
      const reader = new FakeReader()
      reader.config.auto = () => config({ settings: settings({ format }) })
      reader.report.auto = (request) => {
        const used = request.format ?? format
        const dates = DATES.filter((date) => used === 'auto' || FILES[date].includes(used))
        const date = request.date ?? dates[0]!
        return report(
          dates.includes(date as (typeof DATES)[number])
            ? edition({ kind, dates, date })
            : failedEdition('missing', { kind, dates, date })
        )
      }
      const page = createTodayController({ ...reader.deps, kind })
      page.start()
      await flush()
      const set = async (chosen: 'auto' | 'json' | 'markdown' | null) => {
        page.setFormat(chosen)
        expect(page.getSnapshot().view).toMatchObject({ phase: 'loading' })
        await flush()
      }
      return { reader, page, set, now: page.getSnapshot }
    }

    it('keeps every edition of the setting in reach', async () => {
      const { reader, page, set, now } = await start()
      await set('markdown')
      expect(now()).toMatchObject({
        format: 'markdown',
        view: { phase: 'edition', result: { date: DATES[0] }, dates: [...DATES] }
      })
      page.selectDate(DATES[1])
      await flush()
      expect(reader.report.last.args).toEqual({ kind, date: DATES[1] })
      expect(now()).toMatchObject({
        format: null,
        view: { phase: 'edition', result: { date: DATES[1] }, dates: [...DATES] }
      })
    })

    it('keeps them also when this edition has no such file', async () => {
      const { set, now } = await start()
      await set('json')
      expect(now().view).toMatchObject({
        phase: 'failed',
        code: 'missing',
        date: DATES[0],
        dates: [...DATES]
      })
      await set(null)
      expect(now()).toMatchObject({ format: null, view: { phase: 'edition', dates: [...DATES] } })
    })

    it('does not offer editions that the setting leaves out', async () => {
      const { set, now } = await start('json')
      const known = [DATES[1], DATES[2]]
      expect(now().view).toMatchObject({ phase: 'edition', dates: known })
      await set('auto')
      expect(now().view).toMatchObject({
        phase: 'edition',
        result: { date: DATES[1] },
        dates: known
      })
    })
  }
)

describe('what other parts of the page may use', () => {
  it('gives the whole checked reply only while the paper is open', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    const reply = report(edition(), { obsidianEnabled: true })
    reader.report.auto = () => reply
    await openPaper(session, FIRST)
    expect(now().detail).toBe(reply)
    expect(now().ticket).toEqual({ scope: SCOPE, epoch: 1 })
    today.closePaper()
    expect(now().detail).toBeNull()
    reader.report.auto = () => report(edition({ papers: [] }))
    await openPaper(session, FIRST)
    expect(now()).toMatchObject({ paper: { phase: 'changed' }, detail: null })
  })
})

describe('the weekly page', () => {
  it('reads weekly editions and turns weekly reports on', async () => {
    const reader = new FakeReader()
    const off = settings({ weekly: false })
    reader.config.auto = () => config({ settings: off })
    const weekly = createTodayController({ ...reader.deps, kind: 'weekly' })
    weekly.start()
    await flush()
    expect(weekly.getSnapshot().view).toEqual({
      phase: 'setup',
      reason: 'weekly-off',
      path: null,
      canChoose: false
    })
    await expect(weekly.enableModule()).resolves.toBe('done')
    await flush()
    expect(reader.save.last.args).toEqual({ ...off, weekly: true })
    expect(reader.report.calls.map(({ args }) => args)).toEqual([{ kind: 'weekly' }])
    expect(weekly.getSnapshot().view).toMatchObject({
      phase: 'edition',
      result: { kind: 'weekly' }
    })
    reader.report.auto = () => report(failedEdition('missing', { dates: [], date: null }))
    weekly.reloadEdition()
    await flush()
    // A reply of the other kind is never shown.
    expect(weekly.getSnapshot().view).toMatchObject({ phase: 'failed', code: 'request-failed' })
  })
})
