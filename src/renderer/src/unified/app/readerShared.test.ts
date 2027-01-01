import { describe, expect, it } from 'vitest'
import type { ReaderSettings } from '../../../../shared/readerState'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { markPaper, withReadingTab } from '../today/todayController.testSupport'
import {
  config,
  DATES,
  edition,
  FIRST,
  OTHER_SCOPE,
  paper,
  replacedConfig,
  report,
  SCOPE,
  SECOND,
  settings
} from '../today/today.testSupport'
import { createTodayController } from '../today/todayController'
import type { TodayController } from '../today/types'

/** Two pages on one source and one channel, like in the application. */
class Pages {
  readonly reader = new FakeReader()
  readonly today = withReadingTab(createTodayController(this.reader.deps))
  readonly weekly = withReadingTab(createTodayController({ ...this.reader.deps, kind: 'weekly' }))

  /** The synthetic main process keeps the settings that it was told to save. */
  constructor(current: ReaderSettings = settings(), scope: string | null = SCOPE) {
    const { reader } = this
    let stored = current
    const answer = () => config({ settings: stored, sourceScope: scope })
    reader.config.auto = answer
    reader.save.auto = (next) => {
      stored = next
      return answer()
    }
  }

  async open(...pages: TodayController[]): Promise<void> {
    for (const page of pages.length > 0 ? pages : [this.today, this.weekly]) page.start()
    await flush()
  }
  get both() {
    return [this.today.getSnapshot(), this.weekly.getSnapshot()] as const
  }
  counts() {
    const { config: configs, report: reports, library } = this.reader
    return [configs.count, reports.count, library.states.count, library.change.count]
  }
}

describe('two pages on one source', () => {
  it('opens the weekly page while a daily write is running and keeps both results', async () => {
    const pages = new Pages()
    const { reader, today, weekly } = pages
    const { library } = reader
    await pages.open(today)
    library.change.auto = null
    markPaper(pages, FIRST, 'saved', true)
    await pages.open(weekly)
    // What is known is used again: no second configuration, no second state, no new epoch.
    expect(pages.counts()).toEqual([1, 2, 1, 1])
    expect(reader.store.sourceEpoch).toBe(1)
    for (const page of pages.both) {
      expect(page).toMatchObject({ view: { phase: 'edition' }, reading: { phase: 'ready' } })
      expect([...page.marks.saved]).toEqual([FIRST])
    }
    library.finishChange()
    await flush()
    expect(reader.marks(FIRST).saved).toBe(true)
    for (const page of pages.both) expect([...page.marks.saved]).toEqual([FIRST])
  })

  it('shows every mark on both pages at once, before anything is stored', async () => {
    const pages = new Pages()
    const { library } = pages.reader
    await pages.open()
    library.change.auto = null
    markPaper(pages, FIRST, 'saved', true)
    markPaper(pages, FIRST, 'saved', false)
    markPaper(pages, SECOND, 'saved', true)
    markPaper(pages, FIRST, 'read', true)
    const expectBoth = () => {
      for (const page of pages.both) {
        expect([...page.marks.saved]).toEqual([SECOND])
        expect([...page.marks.read]).toEqual([FIRST])
      }
    }
    expectBoth()
    for (let done = 0; done < library.change.count; done++) {
      library.finishChange(done)
      await flush()
      expectBoth()
    }
    expect(pages.reader.marks(FIRST)).toMatchObject({ saved: false, read: true })
    expect(pages.reader.marks(SECOND)).toMatchObject({ saved: true, read: false })
  })

  it('does not disturb the other page when one of them retries', async () => {
    const pages = new Pages(settings({ weekly: false }))
    const { reader, today, weekly } = pages
    await pages.open()
    expect(weekly.getSnapshot().view).toMatchObject({ phase: 'setup', reason: 'weekly-off' })
    reader.library.change.auto = null
    markPaper(pages, FIRST, 'saved', true)
    const before = today.getSnapshot()
    reader.config.auto = refuse
    weekly.retry()
    await flush()
    expect(weekly.getSnapshot().view).toMatchObject({ phase: 'setup', reason: 'config-error' })
    expect(today.getSnapshot()).toBe(before)
    markPaper(pages, SECOND, 'saved', true)
    reader.library.finishChange(0)
    reader.library.finishChange(1)
    await flush()
    expect([...today.getSnapshot().marks.saved]).toEqual([FIRST, SECOND])
    expect(today.getSnapshot().notice).toBeNull()
    expect(reader.store.sourceEpoch).toBe(1)
  })
})

describe('the configuration', () => {
  it('commits only the reply to the last of two requests', async () => {
    const pages = new Pages()
    const { reader, today, weekly } = pages
    reader.config.auto = refuse
    await pages.open()
    reader.config.auto = null
    today.retry()
    weekly.retry()
    const [older, newer] = reader.config.calls.slice(-2)
    newer!.reply(config({ sourceScope: OTHER_SCOPE }))
    await flush()
    older!.reply(config({ sourceScope: SCOPE }))
    await flush()
    expect(reader.source.getSnapshot().ticket).toEqual({ scope: OTHER_SCOPE, epoch: 1 })
    for (const page of pages.both) expect(page.view.phase).not.toBe('starting')
  })

  it('merges only its own field into the newest settings, one save after another', async () => {
    const pages = new Pages(settings({ daily: false, weekly: false }))
    const { reader, today, weekly } = pages
    await pages.open()
    const save = reader.save.auto!
    reader.save.auto = null
    const outcomes = [today.enableModule(), weekly.enableModule()]
    await flush()
    expect(reader.save.count).toBe(1)
    reader.save.calls[0]!.reply(await save(reader.save.calls[0]!.args))
    await flush()
    expect(reader.save.count).toBe(2)
    expect(reader.save.last.args).toEqual(settings({ daily: true, weekly: true }))
    reader.save.last.reply(await save(reader.save.last.args))
    await expect(Promise.all(outcomes)).resolves.toEqual(['done', 'done'])
    await flush()
    for (const page of pages.both) expect(page.view.phase).toBe('edition')
  })

  it('keeps a field that another window changed since the last read', async () => {
    const pages = new Pages(settings({ weekly: false }))
    const { reader, weekly } = pages
    await pages.open()
    const changed = settings({ weekly: false, format: 'json', linkNotes: false })
    reader.config.auto = () => config({ settings: changed })
    await expect(weekly.enableModule()).resolves.toBe('done')
    expect(reader.save.last.args).toEqual({ ...changed, weekly: true })
  })

  it('W1-again: a running write and a save of the settings do not wait for each other', async () => {
    const pages = new Pages(settings({ weekly: false }))
    const { reader, today, weekly } = pages
    const { library } = reader
    await pages.open()
    library.change.auto = null
    markPaper(pages, FIRST, 'saved', true)
    const saving = weekly.enableModule()
    markPaper(pages, SECOND, 'saved', true)
    await saving
    await flush()
    expect(reader.save.count).toBe(1)
    library.finishChange(0)
    library.finishChange(1)
    await flush()
    for (const page of pages.both) expect([...page.marks.saved]).toEqual([FIRST, SECOND])
    expect(today.getSnapshot().notice).toBeNull()
  })

  it.each(['saved', 'refused'] as const)(
    'sends the reads that both pages still need again after settings were %s',
    async (result) => {
      const pages = new Pages(settings({ obsidian: false }))
      const { reader, today, weekly } = pages
      await pages.open()
      reader.report.auto = null
      today.selectDate(DATES[1])
      weekly.openPaper(FIRST)
      const [edition1, paper1] = reader.report.calls.slice(-2)
      if (result === 'refused') reader.save.auto = refuse
      const saving = reader.source.save({ obsidian: true })
      // The main process gives up a running read; that is no changed source.
      edition1!.reply(report(null, { sourceScope: null }))
      paper1!.reply(report(null, { sourceScope: null }))
      if (result === 'refused') await expect(saving).rejects.toThrow()
      else await saving
      await flush()
      expect(reader.config.count).toBe(2)
      expect(reader.report.calls.slice(-2).map(({ args }) => args)).toEqual([
        { kind: 'daily', date: DATES[1] },
        { kind: 'weekly', date: DATES[0], arxivId: FIRST }
      ])
      reader.report.calls.at(-2)!.reply(report(edition({ date: DATES[1] })))
      reader.report.last.reply(report(edition({ kind: 'weekly' })))
      await flush()
      expect(pages.both).toMatchObject([
        { view: { phase: 'edition', result: { date: DATES[1] } } },
        { paper: { phase: 'open' } }
      ])
    }
  )

  it('gives another epoch after the source left and came back', async () => {
    const pages = new Pages()
    const { reader, today, weekly } = pages
    await pages.open()
    const first = reader.source.getSnapshot().ticket!
    expect(reader.source.isCurrent(first)).toBe(true)
    const moveTo = async (scope: string) => {
      reader.config.auto = () => config({ sourceScope: scope })
      reader.report.auto = () => report(edition(), { sourceScope: scope })
      today.selectDate(DATES[1])
      await flush()
      for (const page of pages.both) {
        expect(page).toMatchObject({
          view: { phase: 'failed', code: 'interrupted' },
          paper: { phase: 'closed' }
        })
        expect(page.marks.saved.size + page.marks.read.size).toBe(0)
      }
      const { count } = reader.report
      reader.report.auto = ({ kind, date }) =>
        report(edition({ kind, ...(date ? { date } : {}) }), { sourceScope: scope })
      weekly.reloadEdition()
      await flush()
      // One click accepts the source for both pages.
      expect(reader.report.count).toBe(count + 2)
      for (const page of pages.both) expect(page.view.phase).toBe('edition')
    }
    await moveTo(OTHER_SCOPE)
    await moveTo(SCOPE)
    const last = reader.source.getSnapshot().ticket!
    expect(last.scope).toBe(first.scope)
    expect(last.epoch).toBeGreaterThan(first.epoch)
    expect(reader.source.isCurrent(first)).toBe(false)
  })
})

describe('a confirmation that ends while the configuration changes', () => {
  const NEWER = settings({ format: 'json' })
  const accepted = () => config({ rootConfirmationAccepted: true })
  async function confirming() {
    const reader = new FakeReader()
    const today = createTodayController(reader.deps)
    reader.config.auto = replacedConfig
    today.start()
    await flush()
    reader.confirm.auto = null
    const outcome = today.confirmFolder()
    return { reader, today, outcome }
  }
  const expectNewest = ({ reader, today }: Awaited<ReturnType<typeof confirming>>) => {
    expect(reader.source.getSnapshot().config?.settings).toEqual(NEWER)
    expect(reader.source.getSnapshot().ticket).toMatchObject({ scope: SCOPE })
    expect(today.getSnapshot().view.phase).toBe('edition')
  }

  it.each(['has ended', 'is still running'])('reads again when another read %s', async (when) => {
    const session = await confirming()
    const { reader, today, outcome } = session
    reader.config.auto = when === 'has ended' ? () => config({ settings: NEWER }) : null
    today.retry()
    await flush()
    reader.config.auto = () => config({ settings: NEWER })
    reader.confirm.last.reply(accepted())
    await expect(outcome).resolves.toBe('done')
    await flush()
    // An answer from before the confirmation no longer counts.
    for (const call of reader.config.calls) call.reply(replacedConfig())
    await flush()
    expectNewest(session)
  })

  it('reads again after a save that was running', async () => {
    const session = await confirming()
    const { reader, outcome } = session
    reader.save.auto = null
    const saving = reader.source.save({ format: 'json' })
    await flush()
    reader.confirm.last.reply(accepted())
    await flush()
    // The save described the folder before it was confirmed.
    reader.config.auto = () => config({ settings: NEWER })
    reader.save.last.reply({ ...replacedConfig(), settings: NEWER })
    await saving
    await expect(outcome).resolves.toBe('done')
    await flush()
    expectNewest(session)
  })

  it('uses its own answer when nothing else happened', async () => {
    const { reader, outcome } = await confirming()
    const { count } = reader.config
    reader.confirm.last.reply(accepted())
    await expect(outcome).resolves.toBe('done')
    expect(reader.config.count).toBe(count)
    expect(reader.source.getSnapshot().ticket).toMatchObject({ scope: SCOPE })
  })
})

describe('daily reports turned off and on', () => {
  /** One weekly paper gets its date only from the daily editions. */
  async function openWeekly() {
    const pages = new Pages()
    const { reader } = pages
    const weeklyEdition = (daily: boolean) =>
      edition({
        kind: 'weekly',
        papers: [
          paper(FIRST, daily ? { sourceDate: DATES[2] } : {}),
          ...(daily ? [paper(SECOND)] : [])
        ]
      })
    const daily = async () => (await reader.config.auto!()).settings.daily
    reader.report.auto = async ({ kind }) =>
      report(kind === 'weekly' ? weeklyEdition(await daily()) : edition())
    await pages.open()
    return { ...pages, pages, reader, weeklyEdition, weekly: pages.weekly, today: pages.today }
  }
  const shown = (page: TodayController) => {
    const { view } = page.getSnapshot()
    return view.phase === 'edition' ? view.result.papers.map((entry) => entry.sourceDate) : null
  }

  it('reads the weekly edition again and keeps the old one until the reply', async () => {
    const { reader, weekly, weeklyEdition } = await openWeekly()
    weekly.openPaper(FIRST)
    await flush()
    expect(reader.library.change.count).toBe(1)
    markPaper({ reader }, FIRST, 'read', false)
    await flush()
    const answer = reader.report.auto!
    reader.report.auto = null
    weekly.reloadEdition()
    const late = reader.report.last
    await reader.source.save({ daily: false })
    late.reply(report(weeklyEdition(true)))
    await flush()
    expect(weekly.getSnapshot().view.phase).toBe('loading')
    reader.report.last.reply(report(weeklyEdition(false)))
    reader.report.auto = answer
    await flush()
    expect(shown(weekly)).toEqual([undefined])

    reader.report.auto = null
    await reader.source.save({ daily: true })
    expect(weekly.getSnapshot()).toMatchObject({ refreshing: true, paper: { phase: 'open' } })
    expect(shown(weekly)).toEqual([undefined])
    reader.report.calls
      .findLast(({ args }) => args.kind === 'weekly')!
      .reply(report(weeklyEdition(true)))
    reader.report.auto = answer
    await flush()
    expect(shown(weekly)).toEqual([DATES[2], undefined])
    expect(weekly.getSnapshot()).toMatchObject({
      refreshing: false,
      paper: { phase: 'open', paper: { sourceDate: DATES[2] } }
    })
    // The user marked the paper unread; reading it again is no new opening.
    expect(reader.library.change.count).toBe(2)
  })

  it('drops a running weekly reply when another read shows the change', async () => {
    const { reader, weekly, today, weeklyEdition } = await openWeekly()
    await reader.source.save({ daily: false })
    await flush()
    const answer = reader.report.auto!
    reader.report.auto = null
    weekly.reloadEdition()
    const late = reader.report.last
    // Another window turned the daily reports on again; only a retry on Today reveals it.
    reader.config.auto = () => config()
    today.retry()
    await flush()
    late.reply(report(weeklyEdition(false)))
    await flush()
    expect(weekly.getSnapshot().view.phase).toBe('loading')
    reader.report.calls
      .findLast(({ args }) => args.kind === 'weekly')!
      .reply(report(weeklyEdition(true)))
    reader.report.auto = answer
    await flush()
    expect(shown(weekly)).toEqual([DATES[2], undefined])
  })

  it('closes a paper that the new reply no longer lists and says so', async () => {
    const { reader, weekly, today } = await openWeekly()
    weekly.openPaper(SECOND)
    await flush()
    await reader.source.save({ daily: false })
    await flush()
    expect(today.getSnapshot().view).toMatchObject({ phase: 'setup', reason: 'daily-off' })
    expect(weekly.getSnapshot()).toMatchObject({
      view: { phase: 'edition' },
      paper: { phase: 'closed' },
      notice: { kind: 'paper-gone' },
      reading: { phase: 'ready' }
    })
    markPaper({ reader }, FIRST, 'saved', true)
    await flush()
    expect(reader.marks(FIRST).saved).toBe(true)
  })
})
