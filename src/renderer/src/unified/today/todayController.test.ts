import { afterEach, describe, expect, it, vi } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import { createTodayController } from './todayController'
import { markPaper, openPaper, startToday } from './todayController.testSupport'
import {
  config,
  DATES,
  edition,
  failedEdition,
  FIRST,
  note,
  OTHER_SCOPE,
  SCOPE,
  paper,
  replacedConfig,
  report,
  SECOND,
  settings,
  tokenFor
} from './today.testSupport'

const off = settings({ enabled: false, root: null, format: 'json' })
const offConfig = (envOverridePath: string | null = null) =>
  config({
    settings: off,
    status: 'disabled',
    origin: 'disabled',
    sourceScope: null,
    effectiveRoot: null,
    envOverridePath
  })

afterEach(() => vi.restoreAllMocks())

describe('start', () => {
  it('reads the configuration first, then the newest daily edition and its marks', async () => {
    const reader = new FakeReader()
    reader.config.auto = null
    const today = createTodayController(reader.deps)
    expect(today.getSnapshot().view).toEqual({ phase: 'starting' })
    today.start()
    today.start()
    await flush()
    expect([reader.config.count, reader.report.count, reader.library.states.count]).toEqual([
      1, 0, 0
    ])
    reader.config.last.reply(config())
    await flush()
    expect(reader.report.calls.map(({ args }) => args)).toEqual([{ kind: 'daily' }])
    expect(reader.library.states.calls.map(({ args }) => args)).toEqual([
      [arxivKey(FIRST), arxivKey(SECOND)]
    ])
    expect(today.getSnapshot()).toMatchObject({
      view: { phase: 'edition', result: { date: DATES[0] }, dates: [...DATES] },
      paper: { phase: 'closed' },
      reading: { phase: 'ready' },
      latestUnread: 2
    })
  })

  it.each([
    ['off', offConfig(), 'unconfigured'],
    ['off with an environment folder', offConfig('/env'), 'environment'],
    ['unavailable', config({ status: 'unavailable', sourceScope: null }), 'unavailable'],
    ['replaced', replacedConfig(), 'replaced'],
    ['without daily reports', config({ settings: settings({ daily: false }) }), 'daily-off']
  ])('A7: reads no report and no marks while the reader is %s', async (_name, first, reason) => {
    const { reader, now } = await startToday((fake) => (fake.config.auto = () => first))
    expect(now().view).toMatchObject({ phase: 'setup', reason })
    expect([reader.report.count, reader.library.states.count, reader.library.change.count]).toEqual(
      [0, 0, 0]
    )
  })

  it('shows a configuration error without raw text and reads again on retry', async () => {
    const { reader, today, now } = await startToday((fake) => (fake.config.auto = refuse))
    expect(now().view).toMatchObject({ phase: 'setup', reason: 'config-error' })
    expect(JSON.stringify(now())).not.toContain('SQLITE')
    reader.config.auto = () => config()
    today.retry()
    expect(now().view).toEqual({ phase: 'starting' })
    await flush()
    expect(now().view.phase).toBe('edition')
  })

  it.each([
    'getReaderConfig',
    'saveReaderSettings',
    'chooseReaderFolder',
    'confirmReaderRoot',
    'readReaderReport'
  ] as const)('treats a missing %s as a configuration error', (name) => {
    const reader = new FakeReader()
    const api = { ...reader.deps.api }
    delete api[name]
    const today = createTodayController({ ...reader.deps, api })
    today.start()
    expect(today.getSnapshot().view).toMatchObject({ phase: 'setup', reason: 'config-error' })
    expect(reader.config.count).toBe(0)
  })
})

describe('setup actions', () => {
  it('changes nothing when the folder choice is cancelled', async () => {
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => offConfig())
    )
    const before = now()
    await expect(today.chooseFolder()).resolves.toBe('cancelled')
    expect(now()).toBe(before)
    expect([reader.save.count, reader.report.count]).toEqual([0, 0])
  })

  it('saves the chosen folder, keeps the saved format and starts again', async () => {
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => offConfig())
    )
    reader.choose.auto = () => ({ canceled: false, path: '/chosen' })
    await expect(today.chooseFolder()).resolves.toBe('done')
    await flush()
    expect(reader.save.last.args).toEqual({ ...off, root: '/chosen', enabled: true, daily: true })
    expect(reader.save.last.args.format).toBe('json')
    expect(reader.config.count).toBe(2)
    expect(now().view.phase).toBe('edition')
  })

  it('accepts the environment folder without changing the saved folder', async () => {
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => offConfig('/env'))
    )
    await expect(today.chooseFolder()).resolves.toBe('cancelled')
    expect(reader.choose.count).toBe(0)
    reader.save.auto = () => config({ envOverridePath: '/env' })
    await expect(today.acceptEnvironmentFolder()).resolves.toBe('done')
    await flush()
    expect(reader.save.last.args).toEqual({ ...off, enabled: true, daily: true })
    expect(now().view.phase).toBe('edition')
  })

  it('turns daily reports on', async () => {
    const closed = settings({ daily: false })
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => config({ settings: closed }))
    )
    await expect(today.enableModule()).resolves.toBe('done')
    await flush()
    expect(reader.save.last.args).toEqual({ ...closed, daily: true })
    expect(now().view.phase).toBe('edition')
  })

  it('keeps the page and reports a failure when the settings were not saved', async () => {
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => offConfig())
    )
    const before = now()
    reader.choose.auto = () => ({ canceled: false, path: '/chosen' })
    reader.save.auto = refuse
    await expect(today.chooseFolder()).resolves.toBe('failed')
    reader.choose.auto = refuse
    await expect(today.chooseFolder()).resolves.toBe('failed')
    expect(now()).toBe(before)
    expect(reader.report.count).toBe(0)
  })

  it('continues only after an accepted confirmation', async () => {
    const { reader, today, now } = await startToday((fake) => (fake.config.auto = replacedConfig))
    reader.config.auto = () => config()
    await expect(today.confirmFolder()).resolves.toBe('done')
    await flush()
    expect(reader.confirm.last.args).toBe(tokenFor('c'))
    expect(now().view.phase).toBe('edition')
  })

  it('shows the returned state when a confirmation is refused', async () => {
    const { reader, today, now } = await startToday((fake) => (fake.config.auto = replacedConfig))
    reader.confirm.auto = () => ({ ...replacedConfig(), rootConfirmationToken: tokenFor('d') })
    await expect(today.confirmFolder()).resolves.toBe('failed')
    expect(now().view).toMatchObject({ phase: 'setup', reason: 'replaced' })
    await today.confirmFolder()
    expect(reader.confirm.last.args).toBe(tokenFor('d'))
    // A ready folder without a receipt is not an acceptance, so nothing is read before a click.
    reader.confirm.auto = () => config()
    await expect(today.confirmFolder()).resolves.toBe('failed')
    expect(now().view).toMatchObject({ phase: 'failed', code: 'interrupted' })
    expect([reader.config.count, reader.report.count, reader.library.states.count]).toEqual([
      1, 0, 0
    ])
    reader.confirm.auto = refuse
    await expect(today.confirmFolder()).resolves.toBe('cancelled')
  })

  it('reports a failed confirmation call and keeps the page', async () => {
    const { reader, today, now } = await startToday((fake) => (fake.config.auto = replacedConfig))
    const before = now()
    reader.confirm.auto = refuse
    await expect(today.confirmFolder()).resolves.toBe('failed')
    expect(now()).toBe(before)
  })

  it.each([
    ['chooseFolder', () => offConfig(), 'choose', { canceled: true, path: null }],
    ['acceptEnvironmentFolder', () => offConfig('/env'), 'save', config()],
    ['confirmFolder', replacedConfig, 'confirm', config({ rootConfirmationAccepted: true })],
    [
      'enableModule',
      () => config({ settings: settings({ daily: false }) }),
      'save',
      config({ settings: settings() })
    ]
  ] as const)('sends one request for repeated %s calls', async (action, first, method, answer) => {
    const { reader, today } = await startToday((fake) => (fake.config.auto = first))
    const fake = reader[method]
    fake.auto = null
    const outcomes = [today[action](), today[action]()]
    await flush()
    expect(fake.count).toBe(1)
    fake.last.reply(answer as never)
    const [one, two] = await Promise.all(outcomes)
    expect(one).toBe(two)
  })

  it('ignores an older configuration reply after a newer one', async () => {
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => offConfig('/env'))
    )
    reader.save.auto = null
    const saving = today.acceptEnvironmentFolder()
    await flush()
    reader.config.auto = null
    today.retry()
    const older = reader.config.last
    reader.save.last.reply(config())
    await expect(saving).resolves.toBe('done')
    await flush()
    const shown = now()
    expect(shown.view.phase).toBe('edition')
    older.reply(offConfig('/env'))
    await flush()
    expect(now()).toBe(shown)
  })

  it('does nothing outside the page that offers the action', async () => {
    const { reader, today } = await startToday()
    for (const action of [
      today.chooseFolder,
      today.acceptEnvironmentFolder,
      today.confirmFolder,
      today.enableModule
    ]) {
      await expect(action()).resolves.toBe('cancelled')
    }
    expect([reader.choose.count, reader.save.count, reader.confirm.count]).toEqual([0, 0, 0])
  })
})

describe('dates', () => {
  it('shows only the last of several quickly selected dates', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    reader.report.auto = null
    today.selectDate(DATES[1])
    expect(now().paper).toEqual({ phase: 'closed' })
    expect(now().view).toEqual({ phase: 'loading', date: DATES[1], dates: [...DATES] })
    today.selectDate(DATES[2])
    const [older, newer] = reader.report.calls.slice(-2)
    newer!.reply(report(edition({ date: DATES[2] })))
    await flush()
    const shown = now()
    expect(shown.view).toMatchObject({ phase: 'edition', result: { date: DATES[2] } })
    older!.reply(report(edition({ date: DATES[1] })))
    await flush()
    expect(now()).toBe(shown)
  })

  it('drops an expired error', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.selectDate(DATES[1])
    const expired = reader.report.last
    today.selectDate(DATES[2])
    expired.fail()
    await flush()
    expect(now().view).toMatchObject({ phase: 'loading', date: DATES[2] })
    expect(reader.config.count).toBe(1)
  })

  it('does not request the shown or the loading date again', async () => {
    const { reader, today } = await startToday()
    today.selectDate(DATES[0])
    expect(reader.report.count).toBe(1)
    today.selectDate(DATES[1])
    today.selectDate(DATES[1])
    expect(reader.report.count).toBe(2)
  })

  it('keeps the selected date after a failure and reloads that same date', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = ({ date }) => report(failedEdition('invalid', { date: date ?? null }))
    today.selectDate(DATES[1])
    await flush()
    expect(now().view).toMatchObject({ phase: 'failed', code: 'invalid', date: DATES[1] })
    expect(now().latestUnread).toBe(2)
    reader.report.auto = ({ date }) => report(edition({ date: date! }))
    today.reloadEdition()
    await flush()
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[1] })
    expect(now().view).toMatchObject({ phase: 'edition', result: { date: DATES[1] } })
  })

  it('turns an unknown error into a code without its text', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = refuse
    today.selectDate(DATES[1])
    await flush()
    expect(now().view).toMatchObject({ code: 'request-failed', date: DATES[1], dates: [...DATES] })
    expect(JSON.stringify(now())).not.toMatch(/SQLITE|Users/)
    today.retry()
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[1] })
  })

  it.each(['auto', 'json', 'markdown'] as const)(
    'uses the saved %s format without sending it',
    async (format) => {
      const dates = format === 'markdown' ? [DATES[2]] : [...DATES]
      const shown = edition({
        dates,
        date: dates[0]!,
        format: format === 'markdown' ? 'markdown' : 'json-v1'
      })
      const { reader, today, now } = await startToday((fake) => {
        fake.config.auto = () => config({ settings: settings({ format }) })
        fake.report.auto = () => report(shown)
      })
      expect(reader.report.last.args).toEqual({ kind: 'daily' })
      expect(now().view).toEqual({ phase: 'edition', result: shown, dates })
      reader.report.auto = () => report(failedEdition('missing', { dates: [], date: null }))
      today.reloadEdition()
      await flush()
      expect(now().view).toMatchObject({ phase: 'failed', code: 'empty', format, dates: [] })
    }
  )
})

describe('newest unread count', () => {
  it('stays with the newest edition that was read', async () => {
    const { reader, today, now } = await startToday((fake) => {
      fake.mark({ [FIRST]: { read: true } })
    })
    expect(now().latestUnread).toBe(1)
    reader.report.auto = ({ date }) => report(edition({ date: date!, papers: [paper(FIRST)] }))
    today.selectDate(DATES[1])
    await flush()
    expect(now().latestUnread).toBe(1)
    reader.report.auto = () => report(failedEdition('unavailable', { date: DATES[0] }))
    today.selectDate(DATES[0])
    await flush()
    expect(now().latestUnread).toBeNull()
  })

  it('moves to the shown edition when the newest one is no longer listed', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = () =>
      report(edition({ date: DATES[1], dates: [DATES[1]], papers: [paper(FIRST)] }))
    today.selectDate(DATES[1])
    await flush()
    expect(now().latestUnread).toBe(1)
  })

  it('is unknown until the marks are loaded', async () => {
    const { reader, now } = await startToday((fake) => (fake.library.states.auto = null))
    expect(now().reading).toEqual({ phase: 'loading' })
    expect(now().latestUnread).toBeNull()
    const { library } = reader
    library.states.last.reply(library.reply(library.states.last.args.map(library.stateOf)))
    await flush()
    expect(now().latestUnread).toBe(2)
  })
})

describe('paper requests', () => {
  it('keeps the list while a paper loads and shows its note', async () => {
    const { reader, today, now } = await startToday()
    const list = now().view
    reader.report.auto = null
    today.openPaper(FIRST)
    expect(now().paper).toEqual({ phase: 'loading', paper: paper(FIRST) })
    expect(now().view).toBe(list)
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0], arxivId: FIRST })
    reader.report.last.reply(report(edition({ note: note(FIRST) })))
    await flush()
    expect(now().paper).toEqual({ phase: 'open', paper: paper(FIRST), note: note(FIRST) })
    expect(now().view).toBe(list)
  })

  it('shows only the last of two opened papers', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.openPaper(FIRST)
    today.openPaper(SECOND)
    const [first, second] = reader.report.calls.slice(-2)
    second!.reply(report(edition()))
    await flush()
    first!.reply(report(edition()))
    await flush()
    expect(now().paper).toMatchObject({ phase: 'open', paper: { arxivId: SECOND } })
    expect(reader.library.changes()).toMatchObject([
      { key: arxivKey(SECOND), mark: 'read', value: true }
    ])
  })

  it('ignores a paper that is not in the edition and a repeated open', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    today.openPaper('2601.09999')
    expect(now().paper.phase).toBe('closed')
    await openPaper(session, FIRST)
    const { count } = reader.report
    today.openPaper(FIRST)
    expect(reader.report.count).toBe(count)
  })

  // The page calls closePaper for the full report, for leaving Today, and for a filter mismatch.
  it.each([
    ['closing the paper', 'reply'],
    ['closing the paper', 'fail'],
    ['selecting a date', 'reply'],
    ['selecting a date', 'fail']
  ] as const)('ignores a late paper after %s: %s', async (event, late) => {
    const { reader, today, now } = await startToday()
    reader.report.auto = null
    today.openPaper(FIRST)
    const request = reader.report.last
    if (event === 'closing the paper') today.closePaper()
    else today.selectDate(DATES[1])
    const before = now()
    if (late === 'reply') request.reply(report(edition()))
    else request.fail()
    await flush()
    expect(now()).toBe(before)
    expect(now().paper.phase).toBe('closed')
    expect(reader.library.change.count).toBe(0)
    expect(reader.config.count).toBe(1)
  })

  it('reports a failed paper, keeps the list and repeats the request', async () => {
    const { reader, today, now } = await startToday()
    const list = now().view
    reader.report.auto = refuse
    today.openPaper(FIRST)
    await flush()
    expect(now()).toMatchObject({ view: list, paper: { phase: 'failed', paper: paper(FIRST) } })
    expect(reader.library.change.count).toBe(0)
    reader.report.auto = () => report(edition())
    today.retry()
    expect(now().paper.phase).toBe('loading')
    await flush()
    expect(now().paper.phase).toBe('open')
  })

  it.each([
    ['a removed paper', edition({ papers: [paper(SECOND)] })],
    ['a new file version', edition({ editionToken: tokenFor('b') })],
    ['a damaged file', failedEdition('invalid')],
    ['a deleted file', failedEdition('missing')]
  ])('reports a changed edition for %s without any old content', async (_name, result) => {
    const { reader, today, now } = await startToday()
    reader.report.auto = () => report(result)
    today.openPaper(FIRST)
    await flush()
    expect(now().paper).toEqual({ phase: 'changed', paper: paper(FIRST) })
    expect(reader.library.change.count).toBe(0)
    today.retry()
    expect(now().paper.phase).toBe('changed')
  })

  it('reopens the paper after a reload when it is still listed', async () => {
    const { reader, today, now } = await startToday()
    const next = edition({ editionToken: tokenFor('b') })
    reader.report.auto = () => report(next)
    today.openPaper(FIRST)
    await flush()
    today.reloadEdition()
    expect(now().view).toMatchObject({ phase: 'loading', date: DATES[0] })
    expect(now().paper.phase).toBe('loading')
    await flush()
    expect(now()).toMatchObject({ paper: { phase: 'open' }, notice: null })
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0], arxivId: FIRST })
  })

  it('closes the paper with a notice when a reload no longer lists it', async () => {
    const { reader, today, now } = await startToday()
    reader.report.auto = () => report(edition({ papers: [paper(SECOND)] }))
    today.openPaper(FIRST)
    await flush()
    today.reloadEdition()
    await flush()
    expect(now()).toMatchObject({ paper: { phase: 'closed' }, notice: { kind: 'paper-gone' } })
    today.dismissNotice()
    expect(now().notice).toBeNull()
  })

  it('does not reopen a paper that was closed during the reload', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    reader.report.auto = null
    today.reloadEdition()
    today.closePaper()
    reader.report.last.reply(report(edition()))
    await flush()
    expect(now()).toMatchObject({ view: { phase: 'edition' }, paper: { phase: 'closed' } })
    expect(now().notice).toBeNull()
  })

  it('closes the paper when the reload fails', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    reader.report.auto = () => report(failedEdition('invalid', { date: DATES[0] }))
    today.reloadEdition()
    await flush()
    expect(now()).toMatchObject({ view: { code: 'invalid' }, paper: { phase: 'closed' } })
  })
})

describe('dispose and a new round', () => {
  it('changes nothing after dispose', async () => {
    const reader = new FakeReader()
    reader.report.auto = null
    const today = createTodayController(reader.deps)
    const listener = vi.fn()
    today.subscribe(listener)
    today.start()
    await flush()
    today.dispose()
    const last = today.getSnapshot()
    listener.mockClear()
    reader.report.last.reply(report(edition()))
    await flush()
    today.selectDate(DATES[1])
    today.retry()
    reader.deps.library.start()
    await flush()
    expect(today.getSnapshot()).toBe(last)
    expect(listener).not.toHaveBeenCalled()
    expect([reader.config.count, reader.report.count]).toEqual([1, 1])
  })

  it('starts a new round that earlier requests cannot affect', async () => {
    const { reader, today, now } = await startToday((fake) => {
      fake.report.auto = null
      fake.mark({ [FIRST]: { saved: true } })
    })
    const oldReport = reader.report.last
    reader.config.auto = null
    today.dispose()
    today.start()
    expect(now().view).toEqual({ phase: 'starting' })
    oldReport.reply(report(edition({ date: DATES[1] })))
    await flush()
    expect(now().view).toEqual({ phase: 'starting' })
    expect(reader.config.count).toBe(2)
    reader.config.last.reply(config())
    await flush()
    reader.report.last.reply(report(edition()))
    await flush()
    expect(now()).toMatchObject({
      view: { result: { date: DATES[0] } },
      reading: { phase: 'ready' }
    })
    expect([...now().marks.saved]).toEqual([FIRST])
  })

  it('drops a configuration check that began before dispose', async () => {
    const { reader, today, now } = await startToday()
    reader.config.auto = null
    reader.report.auto = () => report(edition(), { sourceScope: OTHER_SCOPE })
    today.selectDate(DATES[1])
    await flush()
    const oldCheck = reader.config.last
    today.dispose()
    reader.report.auto = () => report(edition())
    today.start()
    reader.config.last.reply(config())
    await flush()
    const shown = now()
    oldCheck.reply(replacedConfig())
    await flush()
    expect(now()).toBe(shown)
    expect(shown.view.phase).toBe('edition')
  })

  it('drops a setup action that ends after dispose', async () => {
    const { reader, today, now } = await startToday(
      (fake) => (fake.config.auto = () => offConfig())
    )
    reader.choose.auto = null
    reader.save.auto = null
    const picked = today.chooseFolder()
    today.dispose()
    today.start()
    await flush()
    reader.choose.last.reply({ canceled: false, path: '/chosen' })
    await expect(picked).resolves.toBe('cancelled')
    expect(reader.save.count).toBe(0)
    const second = today.chooseFolder()
    expect(reader.choose.count).toBe(2)
    reader.choose.last.reply({ canceled: false, path: '/chosen' })
    await flush()
    today.dispose()
    const last = now()
    const { count } = reader.config
    reader.save.last.reply(config())
    await second
    await flush()
    expect(now()).toBe(last)
    expect(reader.config.count).toBe(count)
    // Two starts, and the read of the newest settings before the save.
    expect(count).toBe(3)
  })
})

describe('snapshots', () => {
  it('returns the same reference and stays silent until something changes', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    const listener = vi.fn()
    const unsubscribe = today.subscribe(listener)
    const before = now()
    reader.store.syncScope(SCOPE)
    reader.deps.library.start()
    await flush()
    today.dismissNotice()
    today.closePaper()
    expect(now()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
    markPaper(session, FIRST, 'saved', true)
    expect(now()).not.toBe(before)
    expect(now().marks.read).toBe(before.marks.read)
    expect(now().view).toBe(before.view)
    const { marks } = now()
    await flush()
    expect(now().marks).toBe(marks)
    unsubscribe()
    listener.mockClear()
    markPaper(session, FIRST, 'saved', false)
    expect(listener).not.toHaveBeenCalled()
  })
})
