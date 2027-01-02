import { describe, expect, it } from 'vitest'
import type { LibraryChange } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { flush, refuse } from './fakeReader.testSupport'
import { markPaper, openPaper, startToday } from './todayController.testSupport'
import {
  DATES,
  edition,
  FIRST,
  note,
  OTHER_SCOPE,
  paper,
  report,
  SECOND,
  TICKET,
  tokenFor,
  without
} from './today.testSupport'

const opened = (arxivId: string, ticket = TICKET): LibraryChange => ({
  kind: 'mark',
  key: arxivKey(arxivId),
  origin: { kind: 'report', ticket, report: 'daily', date: DATES[0], arxivId },
  mark: 'read',
  value: true,
  by: 'opening'
})
const withNote = (linked = note(FIRST)) => report(edition({ note: linked }))

describe('automatic read mark', () => {
  it.each([
    ['a note', withNote()],
    ['no note information', report(edition())],
    ['a missing note', withNote(note(FIRST, { status: 'missing', body: '', level: null }))],
    ['an unreadable note', withNote(note(FIRST, { status: 'unavailable', body: '', level: null }))],
    ['notes turned off', withNote(note(FIRST, { status: 'disabled', body: '', level: null }))],
    ['a partial edition', report(edition({ status: 'partial' }))]
  ])('marks an opened paper with %s once', async (_name, reply) => {
    const session = await startToday()
    const { reader, now } = session
    reader.report.auto = () => reply
    await openPaper(session, FIRST)
    expect(now().paper.phase).toBe('open')
    expect(reader.library.changes()).toEqual([opened(FIRST)])
    expect([...now().marks.read]).toEqual([FIRST])
    expect(now().latestUnread).toBe(1)
  })

  it.each([
    ['another source', report(edition(), { sourceScope: OTHER_SCOPE })],
    ['another kind', report(edition({ kind: 'weekly' }))],
    ['another date', report(edition({ date: DATES[1] }))],
    ['an edition without papers', report(edition({ status: 'no-results', papers: [] }))],
    ['a removed paper', report(edition({ papers: [paper(SECOND)] }))],
    ['a note of another paper', withNote(note(SECOND))],
    ['another version', report(edition({ editionToken: tokenFor('b') }))],
    ['no token', report(without(edition(), 'editionToken'))]
  ])('writes nothing for %s', async (_name, reply) => {
    const session = await startToday()
    session.reader.report.auto = () => reply
    await openPaper(session, FIRST)
    expect(session.now().paper.phase).not.toBe('open')
    expect(session.reader.library.change.count).toBe(0)
  })

  it('writes nothing for a paper that is already read', async () => {
    const session = await startToday((fake) => {
      fake.mark({ [FIRST]: { read: true } })
    })
    await openPaper(session, FIRST)
    expect(session.now().paper.phase).toBe('open')
    expect(session.reader.library.change.count).toBe(0)
  })

  it('writes nothing after the user changed the read mark during this opening', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    reader.report.auto = null
    today.openPaper(FIRST)
    markPaper(session, FIRST, 'read', true)
    markPaper(session, FIRST, 'read', false)
    reader.report.last.reply(report(edition()))
    await flush()
    expect(now().paper.phase).toBe('open')
    expect(now().marks.read.has(FIRST)).toBe(false)
    expect(reader.library.changes().at(-1)).toMatchObject({ value: false, by: 'user' })
    expect(reader.marks(FIRST).read).toBe(false)
  })

  it('writes once when the marks load after the paper opened', async () => {
    const session = await startToday((fake) => (fake.library.states.auto = null))
    const { reader, now } = session
    await openPaper(session, FIRST)
    expect(now().paper.phase).toBe('open')
    expect(reader.library.change.count).toBe(0)
    const { states } = reader.library
    states.last.reply(reader.library.reply(states.last.args.map(reader.library.stateOf)))
    await flush()
    expect(reader.library.changes()).toEqual([opened(FIRST)])
  })

  it('writes nothing when the paper was closed before the marks loaded', async () => {
    const session = await startToday((fake) => (fake.library.states.auto = null))
    await openPaper(session, FIRST)
    session.today.closePaper()
    const { library } = session.reader
    library.states.last.reply(library.reply(library.states.last.args.map(library.stateOf)))
    await flush()
    expect(session.reader.library.change.count).toBe(0)
  })

  it('tries once for each opening while every write is refused', async () => {
    const session = await startToday((fake) => (fake.library.change.auto = refuse))
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    await flush()
    expect(reader.library.change.count).toBe(1)
    expect(now()).toMatchObject({ paper: { phase: 'open' }, reading: { phase: 'ready' } })
    // Nobody pressed anything, so there is nothing to say.
    expect(now().notice).toBeNull()
    expect(now().marks.read.size).toBe(0)
    today.closePaper()
    await openPaper(session, FIRST)
    await flush()
    expect(reader.library.change.count).toBe(2)
  })

  it('keeps one attempt when the paper request failed first', async () => {
    const session = await startToday((fake) => (fake.library.change.auto = refuse))
    const { reader, today, now } = session
    reader.report.auto = refuse
    await openPaper(session, FIRST)
    reader.report.auto = () => report(edition())
    today.openPaper(FIRST)
    await flush()
    expect(now().paper.phase).toBe('open')
    expect(reader.library.change.count).toBe(1)
  })

  it('keeps one attempt when the marks failed first and after a reload', async () => {
    const session = await startToday((fake) => {
      fake.library.change.auto = refuse
      fake.library.states.auto = refuse
    })
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    expect(reader.library.change.count).toBe(0)
    reader.library.states.auto = (keys) => reader.library.reply(keys.map(reader.library.stateOf))
    reader.deps.library.retry()
    await flush()
    await flush()
    expect(reader.library.change.count).toBe(1)
    today.reloadEdition()
    await flush()
    await flush()
    expect(now().paper.phase).toBe('open')
    expect(reader.library.change.count).toBe(1)
  })
})

describe('saved and read marks', () => {
  it('stores unread when the user marks a paper unread right after opening it', async () => {
    const session = await startToday((fake) => (fake.library.change.auto = null))
    const { library } = session.reader
    await openPaper(session, FIRST)
    markPaper(session, FIRST, 'read', false)
    expect(session.now().marks.read.has(FIRST)).toBe(false)
    await flush()
    expect(library.change.count).toBe(1)
    library.finishChange()
    await flush()
    expect(library.change.count).toBe(2)
    library.finishChange()
    await flush()
    expect(session.reader.marks(FIRST).read).toBe(false)
    expect(session.now()).toMatchObject({ paper: { phase: 'open' }, notice: null })
  })

  it('stores both marks when saving and opening alternate', async () => {
    const session = await startToday()
    markPaper(session, FIRST, 'saved', true)
    session.today.openPaper(FIRST)
    markPaper(session, SECOND, 'saved', true)
    await flush()
    expect(session.reader.marks(FIRST)).toMatchObject({ read: true, saved: true })
    expect(session.reader.marks(SECOND)).toMatchObject({ read: false, saved: true })
  })

  it('knows no mark while they are loading or failed, and reads them again', async () => {
    const session = await startToday((fake) => (fake.library.states.auto = null))
    const { reader, now } = session
    const { library } = reader
    markPaper(session, FIRST, 'saved', true)
    expect(now().reading).toEqual({ phase: 'loading' })
    library.states.last.fail()
    await flush()
    expect(now()).toMatchObject({
      view: { phase: 'edition' },
      reading: { phase: 'failed' },
      latestUnread: null
    })
    markPaper(session, FIRST, 'read', true)
    expect(now().marks).toMatchObject({ saved: new Set(), read: new Set() })
    expect(library.change.count).toBe(0)
    reader.deps.library.retry()
    reader.deps.library.retry()
    expect(now().reading).toEqual({ phase: 'loading' })
    await flush()
    expect(library.states.count).toBe(2)
    library.states.last.reply(library.reply(library.states.last.args.map(library.stateOf)))
    await flush()
    expect(now()).toMatchObject({ reading: { phase: 'ready' }, latestUnread: 2 })
  })

  it.each(['busy', 'newer'] as const)('shows the edition without marks when: %s', async (why) => {
    const { reader, now } = await startToday((fake) => fake.library.fail(why))
    expect(now()).toMatchObject({
      view: { phase: 'edition' },
      reading: { phase: 'failed' },
      latestUnread: null
    })
    expect(reader.config.count).toBe(1)
  })

  it('W1-away: keeps waiting writes when the paper is closed', async () => {
    const session = await startToday((fake) => (fake.library.change.auto = null))
    const { library } = session.reader
    await openPaper(session, FIRST)
    markPaper(session, FIRST, 'saved', true)
    session.today.closePaper()
    library.finishChange()
    await flush()
    expect(library.changes()).toMatchObject([
      { key: arxivKey(FIRST), mark: 'read' },
      { key: arxivKey(FIRST), mark: 'saved' }
    ])
  })

  it('W1-away: keeps them when the page is closed and opened again', async () => {
    const session = await startToday((fake) => (fake.library.change.auto = null))
    const { reader, today, now } = session
    markPaper(session, FIRST, 'saved', true)
    markPaper(session, SECOND, 'saved', true)
    today.dispose()
    today.start()
    await flush()
    expect([...now().marks.saved]).toEqual([FIRST, SECOND])
    reader.library.finishChange(0)
    reader.library.finishChange(1)
    await flush()
    expect([...now().marks.saved]).toEqual([FIRST, SECOND])
    expect(reader.library.states.count).toBe(1)
  })
})

describe('the ticket of an edition', () => {
  const NEWER = `2.${tokenFor('e')}`

  it('is that of the newest reply for the shown edition', async () => {
    const session = await startToday()
    const { reader, now } = session
    expect(now().reportTicket).toBe(TICKET)
    reader.report.auto = () => report(edition(), { ticket: NEWER })
    await openPaper(session, FIRST)
    expect(now().reportTicket).toBe(NEWER)
    expect(reader.library.changes()).toEqual([opened(FIRST, NEWER)])
  })

  it('is kept when the reply for a paper shows another edition', async () => {
    const session = await startToday()
    session.reader.report.auto = () =>
      report(edition({ editionToken: tokenFor('b') }), { ticket: NEWER })
    await openPaper(session, FIRST)
    expect(session.now()).toMatchObject({ paper: { phase: 'changed' }, reportTicket: TICKET })
  })

  it('is fetched again in the background when the main process refused it', async () => {
    const session = await startToday()
    const { reader, today, now } = session
    await openPaper(session, FIRST)
    const { count } = reader.report
    today.renewTicket(NEWER)
    expect(reader.report.count).toBe(count)
    reader.report.auto = () => report(edition(), { ticket: NEWER })
    today.renewTicket(TICKET)
    expect(now()).toMatchObject({ view: { phase: 'edition' }, refreshing: true })
    // The second refusal of the same ticket joins the running read.
    today.renewTicket(TICKET)
    expect(reader.report.count).toBe(count + 1)
    await flush()
    expect(now()).toMatchObject({
      reportTicket: NEWER,
      refreshing: false,
      paper: { phase: 'open' }
    })
    // Reading the open paper again is no new opening.
    expect(reader.library.change.count).toBe(1)
  })

  it('is fetched again after the settings were saved, because they void every ticket', async () => {
    const { reader, now } = await startToday()
    reader.report.auto = () => report(edition(), { ticket: NEWER })
    await reader.source.save({ obsidian: true })
    await flush()
    expect(now()).toMatchObject({ view: { phase: 'edition' }, reportTicket: NEWER })
    expect(reader.report.count).toBe(2)
  })
})

describe('dismissed papers', () => {
  it('do not count as unread, and count again after they were restored', async () => {
    const session = await startToday((fake) => fake.mark({ [FIRST]: { dismissed: true } }))
    const { now } = session
    expect([...now().marks.dismissed]).toEqual([FIRST])
    expect(now().latestUnread).toBe(1)
    markPaper(session, SECOND, 'dismissed', true)
    expect(now().latestUnread).toBe(0)
    markPaper(session, FIRST, 'dismissed', false)
    await flush()
    expect(now().latestUnread).toBe(1)
    expect([...now().marks.dismissed]).toEqual([SECOND])
  })

  it('stay in the edition, open as usual and become read', async () => {
    const session = await startToday((fake) => fake.mark({ [FIRST]: { dismissed: true } }))
    const { today, now, reader } = session
    today.openEdition(DATES[0], FIRST)
    await flush()
    const { view, paper: open } = now()
    expect(view).toMatchObject({ phase: 'edition' })
    expect(view.phase === 'edition' && view.result.papers).toHaveLength(2)
    expect(open).toMatchObject({ phase: 'open', paper: { arxivId: FIRST } })
    expect(now().notice).toBeNull()
    expect(reader.library.changes()).toEqual([opened(FIRST)])
    expect(reader.marks(FIRST)).toMatchObject({ dismissed: true, read: true })
  })
})

describe('marks that cannot be read again', () => {
  const failing = async (session: Awaited<ReturnType<typeof startToday>>) => {
    const { library, deps } = session.reader
    library.states.auto = refuse
    library.changeOutside()
    deps.library.focused()
    await flush()
  }
  const start = () => startToday((fake) => fake.mark({ [FIRST]: { dismissed: true, saved: true } }))

  it('keep only the dismissals, and nothing counts as unread', async () => {
    const session = await start()
    await failing(session)
    const { marks, areMarksKnown, reading, latestUnread } = session.now()
    expect([...marks.dismissed]).toEqual([FIRST])
    expect([...marks.saved]).toEqual([])
    expect({ areMarksKnown, reading, latestUnread }).toEqual({
      areMarksKnown: true,
      reading: { phase: 'failed' },
      latestUnread: null
    })
  })

  it('keep them when the same edition only gets a new ticket', async () => {
    const session = await start()
    await failing(session)
    session.reader.report.auto = () => report(edition(), { ticket: `2.${tokenFor('e')}` })
    session.today.renewTicket(TICKET)
    await flush()
    expect(session.now().reportTicket).not.toBe(TICKET)
    expect([...session.now().marks.dismissed]).toEqual([FIRST])
    expect(session.now().areMarksKnown).toBe(true)
  })

  it.each([
    ['other papers', edition({ papers: [paper(FIRST), paper(SECOND), paper('2601.00003')] })],
    ['another text', edition({ editionToken: tokenFor('b') })],
    ['another format', edition({ format: 'markdown' })]
  ])('forget them for an edition with %s', async (_name, next) => {
    const session = await start()
    await failing(session)
    session.reader.report.auto = () => report(next)
    session.today.renewTicket(TICKET)
    await flush()
    expect(session.now().view).toMatchObject({ phase: 'edition', result: next })
    expect([...session.now().marks.dismissed]).toEqual([])
    expect(session.now().areMarksKnown).toBe(false)
  })
})
