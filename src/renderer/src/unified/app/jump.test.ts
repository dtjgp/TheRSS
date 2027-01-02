// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import {
  config,
  DATES,
  edition,
  FIRST,
  note,
  OTHER_SCOPE,
  paper,
  report,
  SCOPE,
  SECOND,
  settings
} from '../today/today.testSupport'
import { withReadingTab } from '../today/todayController.testSupport'
import { arxivKey } from './fakeLibrary.testSupport'
import type { SharedReaderSource } from './readerSource'
import { createServices, type AppServices } from './services'
import { fakeApi } from './services.testSupport'

/** The services of the application without its pages: what happens is decided here. */
const TARGET = DATES[2]
const readBy = (arxivId: string) => ({
  key: arxivKey(arxivId),
  mark: 'read',
  value: true,
  by: 'opening'
})
const RECORD = { kind: 'saved', itemId: 'arxiv:1' } as const

let reader: FakeReader
let services: AppServices
const today = () => services.today.getSnapshot()
const weekly = () => services.weekly.getSnapshot()
const jump = () => services.navigate.openSourceDaily(TARGET, FIRST)

beforeEach(() => {
  reader = new FakeReader()
  reader.report.auto = ({ kind, date, arxivId }) =>
    report(
      edition({
        kind,
        papers: [paper(FIRST), paper(SECOND)],
        ...(date ? { date } : {}),
        ...(arxivId ? { note: note(arxivId) } : {})
      })
    )
  services = createServices(fakeApi(reader))
  withReadingTab(services.today)
  withReadingTab(services.weekly)
})

async function start(): Promise<void> {
  services.today.start()
  services.weekly.start()
  await flush()
  services.navigate.openPage('weekly')
}

/** Holds the answers that `step` asks for and returns the call that sends them. */
async function hold(step: () => void): Promise<() => Promise<void>> {
  const { auto, count } = reader.report
  reader.report.auto = null
  step()
  await flush()
  const waiting = reader.report.calls.slice(count)
  reader.report.auto = auto
  return async () => {
    for (const call of waiting) call.reply(await auto!(call.args))
    await flush()
    await flush()
  }
}

const elsewhere = [
  ['another page', () => services.navigate.openPage('library')],
  ['the weekly page', () => services.navigate.openPage('weekly')],
  ['a record', () => services.navigate.openRecord(RECORD)],
  ['the way back', () => services.navigate.goBack()]
] as const

describe('an unfinished jump to a daily edition', () => {
  it.each(elsewhere)('ends when the user chooses %s', async (_name, leave) => {
    await start()
    const before = today().view
    const answer = await hold(jump)
    expect(today().view).toMatchObject({ phase: 'loading', date: TARGET })
    leave()
    await answer()
    expect(today()).toMatchObject({ view: before, paper: { phase: 'closed' } })
    expect(reader.library.change.count).toBe(0)
  })

  it.each(elsewhere)('ends while its paper loads, for %s', async (_name, leave) => {
    await start()
    jump()
    // The edition has arrived, and only the paper is missing.
    const { auto } = reader.report
    reader.report.auto = (request) =>
      request.arxivId ? new Promise(() => undefined) : auto!(request)
    await flush()
    leave()
    reader.report.auto = auto
    await flush()
    expect(today().paper.phase).toBe('closed')
    expect(reader.library.change.count).toBe(0)
  })

  it('ends without a way back, too', async () => {
    await start()
    services.navigate.openPage('discover')
    const answer = await hold(jump)
    services.navigate.openPage('library')
    await answer()
    expect(today()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[0] } },
      paper: { phase: 'closed' }
    })
    expect(reader.library.change.count).toBe(0)
  })

  it('is over once the paper is open', async () => {
    await start()
    jump()
    await flush()
    services.navigate.openRecord(RECORD)
    expect(today()).toMatchObject({
      view: { result: { date: TARGET } },
      paper: { phase: 'open', paper: { arxivId: FIRST } }
    })
  })
})

describe('a jump that waits for the daily reports to be turned on', () => {
  const daily = (on: boolean, sourceScope: string = SCOPE) =>
    config({ sourceScope, settings: settings({ daily: on }) })
  /** Another source is found and the user turns on the daily reports there. */
  const moveTo = async (scope: string) => {
    reader.config.auto = () => daily(false, scope)
    reader.save.auto = (saved) => config({ sourceScope: scope, settings: saved })
    const { auto } = reader.report
    reader.report.auto = async (request) => ({ ...(await auto!(request)), sourceScope: scope })
    ;(services.source as SharedReaderSource).check({})
    await flush()
  }
  const enable = async () => {
    await services.today.enableModule()
    await flush()
  }

  beforeEach(async () => {
    reader.config.auto = () => daily(false)
    await start()
    jump()
    expect(today().view).toMatchObject({ phase: 'setup', reason: 'daily-off' })
  })

  it('opens the paper in its own source', async () => {
    await enable()
    expect(today()).toMatchObject({ view: { result: { date: TARGET } }, paper: { phase: 'open' } })
    expect(reader.library.changes()).toMatchObject([readBy(FIRST)])
  })

  it.each(elsewhere)('ends when the user chooses %s', async (_name, leave) => {
    leave()
    services.navigate.openPage('today')
    await enable()
    expect(today()).toMatchObject({
      view: { result: { date: DATES[0] } },
      paper: { phase: 'closed' }
    })
    expect(reader.library.change.count).toBe(0)
  })

  it.each([
    ['another source', [OTHER_SCOPE]],
    ['the same source after it had left', [OTHER_SCOPE, SCOPE]]
  ])('is not opened in %s', async (_name, scopes) => {
    for (const scope of scopes) await moveTo(scope)
    await enable()
    expect(today()).toMatchObject({
      view: { result: { date: DATES[0] } },
      paper: { phase: 'closed' }
    })
    expect(reader.library.change.count).toBe(0)
  })

  it('leaves the newest edition behind when it ends after the reports were turned on', async () => {
    const answer = await hold(() => void services.today.enableModule())
    expect(today().view).toMatchObject({ phase: 'loading', date: TARGET })
    services.navigate.goBack()
    await answer()
    expect(today()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[0] } },
      paper: { phase: 'closed' }
    })
  })
})

describe('a jump before any source is known', () => {
  it('belongs to the first source, and to none without a readable one', async () => {
    reader.config.auto = () => config({ status: 'unavailable' })
    services.today.start()
    services.navigate.openSourceDaily(TARGET, FIRST)
    await flush()
    // Asked again while the page still explains the problem.
    services.navigate.openSourceDaily(TARGET, FIRST)
    reader.config.auto = () => config({ sourceScope: OTHER_SCOPE })
    reader.report.auto = () => report(edition(), { sourceScope: OTHER_SCOPE })
    services.today.retry()
    await flush()
    expect(reader.report.calls.map(({ args }) => args)).toEqual([{ kind: 'daily' }])
  })
})

describe('a paper on a hidden page', () => {
  it.each(['today', 'weekly'] as const)(
    'becomes read only when the user sees it on the %s page',
    async (page) => {
      await start()
      services.navigate.openPage(page)
      const answer = await hold(() => services[page].openPaper(SECOND))
      services.navigate.openRecord(RECORD)
      await answer()
      expect(services[page].getSnapshot().paper.phase).toBe('open')
      expect(reader.library.change.count).toBe(0)
      services.navigate.goBack()
      await flush()
      expect(reader.library.changes()).toMatchObject([readBy(SECOND)])
      // Nothing is written again for the same opening.
      services.library.setMark(
        { key: arxivKey(SECOND), origin: { kind: 'work' }, label: SECOND },
        'read',
        false,
        'user'
      )
      await flush()
      services.navigate.openRecord(RECORD)
      services.navigate.goBack()
      await flush()
      expect(reader.library.change.count).toBe(2)
    }
  )

  it('waits also when the marks arrive late', async () => {
    const { library } = reader
    library.states.auto = null
    await start()
    services.weekly.openPaper(SECOND)
    await flush()
    jump()
    services.today.closePaper()
    for (const call of library.states.calls)
      call.reply(library.reply(call.args.map(library.stateOf)))
    await flush()
    expect(weekly()).toMatchObject({ paper: { phase: 'open' }, reading: { phase: 'ready' } })
    expect(reader.library.change.count).toBe(0)
    services.navigate.goBack()
    await flush()
    expect(reader.library.changes()).toMatchObject([readBy(SECOND)])
  })
})

describe('the format of the edition from before a jump', () => {
  it('comes back with the edition', async () => {
    await start()
    services.today.setFormat('json')
    await flush()
    const before = today().view
    const answer = await hold(jump)
    expect(today().format).toBeNull()
    services.navigate.goBack()
    await answer()
    expect(today()).toMatchObject({ view: before, format: 'json' })
    services.navigate.openPage('today')
    services.today.openPaper(FIRST)
    expect(reader.report.last.args).toEqual({
      kind: 'daily',
      date: DATES[0],
      arxivId: FIRST,
      format: 'json'
    })
  })

  it('comes back also when that edition was still loading', async () => {
    await start()
    await hold(() => {
      services.today.setFormat('markdown')
      jump()
    })
    services.navigate.goBack()
    expect(reader.report.last.args).toEqual({
      kind: 'daily',
      date: DATES[0],
      format: 'markdown'
    })
    await flush()
    expect(today()).toMatchObject({ view: { phase: 'edition' }, format: 'markdown' })
  })
})
