import { describe, expect, it } from 'vitest'
import type { ReaderConfigSnapshot } from '../../../../shared/readerWorkspace'
import { type FakeReader, flush, refuse } from './fakeReader.testSupport'
import { markPaper, openPaper, type Session, startToday } from './todayController.testSupport'
import {
  config,
  DATES,
  edition,
  FIRST,
  OTHER_SCOPE,
  replacedConfig,
  report,
  SECOND,
  settings
} from './today.testSupport'

const moved = () => report(edition(), { sourceScope: OTHER_SCOPE })
const reads = ({ config: configs, report: reports, library }: FakeReader) => [
  configs.count,
  reports.count,
  library.states.count,
  library.change.count
]
/** Another page on the same source got a reply that names a different one. */
const misfit = ({ source }: FakeReader) => source.change(() => source.check({}))

/** Reads the edition and one open paper, then checks the configuration. */
async function recheck(answer: () => ReaderConfigSnapshot): Promise<Session> {
  const session = await startToday()
  await openPaper(session, FIRST)
  expect(session.now()).toMatchObject({ view: { phase: 'edition' }, paper: { phase: 'open' } })
  session.reader.config.auto = answer
  misfit(session.reader)
  await flush()
  return session
}

const otherSources: readonly [string, () => ReaderConfigSnapshot, object][] = [
  ['replaced folder', replacedConfig, { phase: 'setup', reason: 'replaced' }],
  [
    'other source',
    () => config({ sourceScope: OTHER_SCOPE }),
    { phase: 'failed', code: 'interrupted', date: null, dates: [] }
  ],
  [
    'daily reports off',
    () => config({ settings: settings({ daily: false }) }),
    { phase: 'setup', reason: 'daily-off' }
  ],
  ['failed configuration', refuse, { phase: 'setup', reason: 'config-error' }]
]

describe('a check of the configuration', () => {
  it('control 1: keeps the edition and paper when the source is still the same', async () => {
    const { reader, now } = await recheck(() => config())
    expect(now()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[0] } },
      paper: { phase: 'open' },
      reading: { phase: 'ready' },
      latestUnread: 1,
      notice: null
    })
    expect(reads(reader)).toEqual([2, 2, 1, 1])
  })

  it('does not touch the marks while it runs', async () => {
    const session = await startToday()
    const { reader, now } = session
    reader.config.auto = null
    const before = now()
    misfit(reader)
    await flush()
    expect(now()).toBe(before)
    markPaper(session, FIRST, 'saved', true)
    await flush()
    expect([...now().marks.saved]).toEqual([FIRST])
    expect(reads(reader)).toEqual([2, 1, 1, 1])
  })

  it.each(otherSources)('control 2: removes all old content for: %s', async (_n, answer, view) => {
    const { reader, today, now } = await recheck(answer)
    expect(now()).toMatchObject({ view, paper: { phase: 'closed' }, latestUnread: null })
    expect(now().marks).toMatchObject({ saved: new Set(), read: new Set() })
    expect(now().reportTicket).toBeNull()
    const before = reads(reader)
    today.selectDate(DATES[1])
    today.openPaper(FIRST)
    await flush()
    expect(reads(reader)).toEqual(before)
  })

  it('reads the new source only after the user asks for it', async () => {
    const { reader, today, now } = await recheck(() => config({ sourceScope: OTHER_SCOPE }))
    expect(reader.store.sourceEpoch).toBe(2)
    reader.report.auto = () => report(edition(), { sourceScope: OTHER_SCOPE })
    today.reloadEdition()
    await flush()
    expect(now()).toMatchObject({ view: { phase: 'edition' }, reading: { phase: 'ready' } })
    expect(reader.source.getSnapshot().ticket).toEqual({ scope: OTHER_SCOPE, epoch: 2 })
    // The marks belong to the papers, so they are the same in every source.
    expect([...now().marks.read]).toEqual([FIRST])
    expect(reader.library.states.count).toBe(1)
  })

  it('changes nothing when dispose happens during the check', async () => {
    const { reader, today, now } = await startToday()
    reader.config.auto = null
    misfit(reader)
    await flush()
    today.dispose()
    const last = now()
    reader.config.last.reply(replacedConfig())
    await flush()
    expect(now()).toBe(last)
  })
})

describe('requests that a check voided', () => {
  it('sends a waiting edition once more and ignores its first reply', async () => {
    const { reader, now } = await startToday((fake) => (fake.report.auto = null))
    const first = reader.report.last
    misfit(reader)
    await flush()
    expect(reads(reader)).toEqual([2, 2, 0, 0])
    first.reply(report(edition({ date: DATES[1] })))
    await flush()
    expect(now().view.phase).toBe('loading')
    reader.report.last.reply(report(edition()))
    await flush()
    expect(now()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[0] } },
      reading: { phase: 'ready' }
    })
    expect(reads(reader)).toEqual([2, 2, 1, 0])
  })

  it.each(['reply', 'fail'] as const)('ignores an old %s during the check', async (late) => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.openPaper(FIRST)
    const first = reader.report.last
    reader.config.auto = null
    misfit(reader)
    await flush()
    const before = now()
    if (late === 'reply') first.reply(report(edition()))
    else first.fail()
    await flush()
    expect(now()).toBe(before)
    expect(before.paper.phase).toBe('loading')
    reader.config.last.reply(config())
    await flush()
    expect(reader.report.count).toBe(3)
  })

  it('sends a waiting paper once more and does not read the edition again', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.openPaper(FIRST)
    const first = reader.report.last
    misfit(reader)
    await flush()
    expect(reader.report.count).toBe(3)
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0], arxivId: FIRST })
    first.fail()
    await flush()
    expect(now().paper.phase).toBe('loading')
    reader.report.last.reply(report(edition()))
    await flush()
    expect(now().paper.phase).toBe('open')
  })

  it('requests only the date that was selected during the check', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.selectDate(DATES[1])
    reader.config.auto = null
    misfit(reader)
    await flush()
    today.selectDate(DATES[2])
    expect(now().view).toMatchObject({ phase: 'loading', date: DATES[2] })
    expect(reader.report.count).toBe(2)
    reader.config.last.reply(config())
    await flush()
    expect(reader.report.calls.slice(2).map(({ args }) => args)).toEqual([
      { kind: 'daily', date: DATES[2] }
    ])
  })

  it('requests only the paper that was opened during the check', async () => {
    const { reader, today } = await startToday()
    reader.report.auto = null
    today.openPaper(FIRST)
    reader.config.auto = null
    misfit(reader)
    await flush()
    today.openPaper(SECOND)
    reader.config.last.reply(config())
    await flush()
    expect(reader.report.calls.slice(2).map(({ args }) => args.arxivId)).toEqual([SECOND])
  })

  it('does not request a paper that was closed during the check', async () => {
    const { reader, today } = await startToday()
    reader.report.auto = null
    today.openPaper(FIRST)
    reader.config.auto = null
    misfit(reader)
    await flush()
    today.closePaper()
    reader.config.last.reply(config())
    await flush()
    expect(reader.report.count).toBe(2)
  })

  it('stops after one repeated edition that still names another source', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = moved
    today.selectDate(DATES[1])
    await flush()
    expect(reads(reader)).toEqual([3, 3, 1, 0])
    expect(now()).toMatchObject({
      view: { phase: 'failed', code: 'request-failed', date: DATES[1], dates: [...DATES] },
      reading: { phase: 'ready' }
    })
    reader.report.auto = ({ date }) => report(edition({ date: date! }))
    today.reloadEdition()
    await flush()
    expect(now().view).toMatchObject({ phase: 'edition', result: { date: DATES[1] } })
  })

  it('also gives up when the first check came from elsewhere', async () => {
    const { reader, now } = await startToday((fake) => (fake.report.auto = null))
    misfit(reader)
    await flush()
    reader.report.last.reply(moved())
    await flush()
    expect(reads(reader)).toEqual([3, 2, 0, 0])
    expect(now().view).toMatchObject({ phase: 'failed', code: 'request-failed' })
  })

  it('stops after one repeated paper that still names another source', async () => {
    const session = await startToday()
    session.reader.report.auto = moved
    await openPaper(session, FIRST)
    expect(reads(session.reader)).toEqual([3, 3, 1, 0])
    expect(session.now()).toMatchObject({ view: { phase: 'edition' }, paper: { phase: 'failed' } })
  })

  it('checks the configuration when a report says that daily reports are off', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = () => report(null, { sourceScope: null, moduleEnabled: false })
    reader.config.auto = () => config({ settings: settings({ daily: false }) })
    today.selectDate(DATES[1])
    await flush()
    expect(now().view).toMatchObject({ phase: 'setup', reason: 'daily-off' })
  })
})

describe('changed source', () => {
  it('a mark of the old source is stored, and the new source shows it', async () => {
    const session = await startToday((fake) => (fake.library.change.auto = null))
    const { reader, today, now } = session
    markPaper(session, FIRST, 'saved', true)
    markPaper(session, SECOND, 'saved', true)
    reader.report.auto = () => report(edition(), { sourceScope: OTHER_SCOPE })
    reader.config.auto = () => config({ sourceScope: OTHER_SCOPE })
    today.selectDate(DATES[1])
    await flush()
    expect(now()).toMatchObject({ view: { phase: 'failed', code: 'interrupted' }, notice: null })
    expect(now().marks.saved.size).toBe(0)
    today.retry()
    await flush()
    expect(now()).toMatchObject({ view: { phase: 'edition' }, reading: { phase: 'ready' } })
    reader.library.finishChange(0)
    reader.library.finishChange(1)
    await flush()
    expect([...now().marks.saved]).toEqual([FIRST, SECOND])
    expect(reader.marks(FIRST).saved && reader.marks(SECOND).saved).toBe(true)
  })
})
