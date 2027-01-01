// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkOrigin, WorkVersion } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import type { SharedReaderSource } from '../app/readerSource'
import { currentSelection } from '../app/selection'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { detailCopy } from '../copy/detail'
import { itemCopy, listCopy, readerCopy, readingCopy, TAB_NAMES } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { config, DATES, edition, FIRST, paper, report, SECOND } from '../today/today.testSupport'
import { WorkPane, type WorkPaneProps } from './WorkPane'

/**
 * What is shown and where a write goes are two things. Contract: M3_CONTRACT.md, section 8. The
 * places in the database are in `e2e/unified-m3-origin.spec.ts`.
 */
vi.mock('./analysis/AnalysisTab', () => ({ AnalysisTab: () => <p>Analysis</p> }))
vi.mock('../wiki/useWikiEntries', () => ({ useWikiEntries: () => [] }))

const KEY = arxivKey(FIRST)
const version = (name: string): WorkVersion => ({
  itemId: `arxiv:${FIRST}${name}`,
  source: 'arxiv',
  externalId: `${FIRST}${name}`,
  title: `Title of ${name}`,
  authors: [],
  summary: `Abstract of ${name}`,
  url: `https://arxiv.org/abs/${FIRST}${name}`,
  publishedAt: '2026-12-17T00:00:00.000Z',
  obtainedAt: '2026-12-28T14:05:00.000Z',
  about: false,
  saved: false
})
const [V1, V2, V3] = [version('v1'), version('v2'), version('v3')]
const WORK: WorkOrigin = { kind: 'work' }
const item = ({ itemId }: WorkVersion): WorkOrigin => ({ kind: 'item', itemId })
const TICKET = `1.${'a'.repeat(64)}`
const found: WorkOrigin = {
  kind: 'report',
  ticket: TICKET,
  arxivId: FIRST,
  report: 'daily',
  date: DATES[0]
}

let reader: FakeReader
async function show(props: Partial<WorkPaneProps> = {}) {
  const view = renderWithServices(
    <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} {...props} />,
    fakeApi(reader)
  )
  await act(flush)
  return { ...view, user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name })
const press = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(button(name))
  await act(flush)
}
const notesTab = () => screen.getByRole('tab', { name: new RegExp(TAB_NAMES.notes, 'u') })
/** The origin of each write, the automatic one included. */
const origins = () =>
  reader.library.changes().map((change) => ('origin' in change ? change.origin : null))

beforeEach(() => {
  reader = new FakeReader()
  Element.prototype.scrollIntoView = vi.fn()
})

/** The toolbar, the menu, the command of the application, a note and the opening itself. */
async function writeEverywhere(user: ReturnType<typeof userEvent.setup>) {
  await press(user, listCopy.save)
  await press(user, readerCopy.more)
  await user.click(screen.getByRole('menuitem', { name: listCopy.queue }))
  act(() => currentSelection()!.toggleSave!())
  await act(flush)
  await user.click(notesTab())
  await user.type(screen.getByRole('textbox'), 'A note')
  await press(user, detailCopy.notes.save)
  expect(reader.library.changes().map((change) => change.kind)).toEqual([
    ...['mark', 'mark', 'mark', 'mark', 'add-note']
  ])
}

describe('R1, R2: every control writes to the same place', () => {
  it.each([
    ['a stored version that nobody chose', {}, {}, WORK],
    ['a daily report that nobody chose', { editions: [DATES[0]] }, {}, WORK],
    ['the version that was asked for', {}, { itemId: V1.itemId }, item(V1)],
    ['a daily hit with a stored version', { editions: [DATES[0]] }, { origin: item(V1) }, item(V1)],
    ['a daily hit with only the work', { editions: [DATES[0]] }, { origin: WORK }, WORK]
  ])('%s', async (_name, work, props, origin) => {
    reader.library.put(KEY, { versions: [V2, V1], ...work })
    const { user } = await show(props)
    await writeEverywhere(user)
    expect(origins()).toEqual(Array(5).fill(origin))
  })

  it('a daily hit with a ticket: the ticket of the edition on screen', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    const { user } = await show({ origin: found })
    await writeEverywhere(user)
    for (const origin of origins()) {
      expect(origin).toMatchObject({ kind: 'report', arxivId: FIRST, date: DATES[0] })
      expect(origin).not.toMatchObject({ ticket: TICKET })
    }
  })

  it('a paper that only the shown report has: its first write names the edition', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    const { user } = await show()
    await press(user, listCopy.save)
    expect(origins()).toMatchObject([{ kind: 'report', date: DATES[0] }, WORK])
  })

  it('a daily hit with a ticket, before and without its edition: the ticket of the hit', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    reader.report.auto = refuse
    const { user } = await show({ origin: found })
    await press(user, listCopy.save)
    expect(origins()).toEqual([found])
  })

  describe('N1: a daily hit after the report folder changed', () => {
    /** Reads the reports of this folder from now on. `null`: its edition has other papers. */
    const useFolder = async (
      { source }: Awaited<ReturnType<typeof show>>['services'],
      scope: string,
      title: string | null
    ) => {
      reader.save.auto = (settings) => config({ settings, sourceScope: scope })
      reader.config.auto = () => config({ sourceScope: scope })
      reader.report.auto = ({ date }) =>
        report(
          edition({
            ...(date ? { date } : {}),
            papers: [title === null ? paper(SECOND) : paper(FIRST, { title })]
          }),
          { sourceScope: scope, ticket: `1.${scope[0]!.repeat(64)}` }
        )
      await act(async () => {
        await (source as SharedReaderSource).save({ root: `/${scope}` })
        await flush()
      })
      expect(source.getSnapshot().config?.sourceScope).toBe(scope)
    }
    const first = async () => {
      reader.library.put(KEY, { editions: [DATES[0]] })
      const view = await show({ origin: found })
      const { ticket } = view.services.source.getSnapshot()
      // The opening itself has written.
      expect(origins()).toMatchObject([{ kind: 'report' }])
      return { ...view, home: ticket!.scope }
    }
    const readAgain = async (user: ReturnType<typeof userEvent.setup>) => {
      const again = screen.queryByRole('button', { name: itemCopy.retry })
      await user.click(again ?? button(readerCopy.reload))
      await act(flush)
    }

    it.each([
      ['the other folder has the paper too', 'The same paper in B'],
      ['the other folder does not have it', null]
    ])('%s: the work', async (_name, title) => {
      const { user, services } = await first()
      await useFolder(services, 'bb', title)
      await readAgain(user)
      if (title) expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title)
      else expect(screen.getByText(itemCopy.dailyFailedAlone)).toBeVisible()
      await press(user, listCopy.save)
      expect(origins().at(-1)).toEqual(WORK)
    })

    it('and the first folder is open again: its edition, with the new ticket', async () => {
      const { user, services, home } = await first()
      await useFolder(services, 'bb', 'The same paper in B')
      await readAgain(user)
      await useFolder(services, home, 'The paper in A')
      await readAgain(user)
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The paper in A')
      await press(user, listCopy.save)
      expect(origins().at(-1)).toMatchObject({
        kind: 'report',
        ticket: `1.${home[0]!.repeat(64)}`
      })
    })
  })

  it.each([
    ['a daily hit', { origin: WORK }],
    ['another entrance', {}]
  ])('N2: a work that has lost its last mark stays the place, from %s', async (_name, props) => {
    reader.library.put(KEY, { editions: [DATES[0]], isStored: true })
    const { user } = await show(props)
    await press(user, listCopy.save)
    await press(user, listCopy.unsave)
    expect(origins()).toEqual([WORK, WORK, WORK])
  })

  it('a daily hit with a version that has gone: the work', async () => {
    reader.library.put(KEY, { editions: [DATES[0]], versions: [V2] })
    const { user } = await show({ origin: item(V1) })
    await press(user, listCopy.save)
    expect(origins()).toEqual([WORK, WORK])
  })

  it.each([
    ['nothing is known yet', false],
    ['only an older answer has it', true]
  ])('P5: a daily hit with a version, while %s: the work', async (_name, isKnown) => {
    const { work } = reader.library
    const { auto } = work
    reader.library.put(KEY, { editions: [DATES[0]], versions: [V1] })
    work.auto = null
    const view = renderWithServices(<></>, fakeApi(reader))
    if (isKnown) {
      // Another page has read it before.
      view.services.records.read(KEY)
      work.last.reply(reader.library.recordReply(KEY))
      await act(flush)
    }
    view.rerender(<WorkPane workKey={KEY} entry={null} origin={item(V1)} onClose={vi.fn()} />)
    await act(flush)
    const user = userEvent.setup()
    await press(user, listCopy.save)
    expect(origins().at(-1)).toEqual(WORK)

    // The answer to this opening confirms it.
    work.auto = auto
    await act(async () => {
      for (const { reply } of work.calls) reply(reader.library.recordReply(KEY))
      await flush()
    })
    await press(user, listCopy.unsave)
    expect(origins().at(-1)).toEqual(item(V1))
    // A later reading does not take that back while it is on its way.
    work.auto = null
    act(() => view.services.records.read(KEY))
    await press(user, listCopy.save)
    expect(origins().at(-1)).toEqual(item(V1))
  })

  it('shows the version of the hit when its daily report cannot be read', async () => {
    reader.library.put(KEY, { editions: [DATES[0]], versions: [V2, V1] })
    reader.report.auto = refuse
    await show({ origin: item(V1) })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(V1.title)
  })

  it('a version that the user chooses, and the daily report again', async () => {
    reader.library.put(KEY, { editions: [DATES[0]], versions: [V3, V2, V1] })
    const { user } = await show({ origin: item(V2) })
    await press(user, 'v1')
    await press(user, listCopy.save)
    await press(user, itemCopy.daily)
    await press(user, listCopy.unsave)
    expect(origins()).toEqual([item(V2), item(V1), item(V2)])
  })

  it('a version that the user chose and that is gone: the work', async () => {
    reader.library.put(KEY, { versions: [V2, V1] })
    const { user, services } = await show()
    await press(user, 'v1')
    await act(async () => {
      reader.library.changeOutside(() => reader.library.put(KEY, { versions: [V3, V2] }))
      services.library.focused()
      await flush()
    })
    await press(user, listCopy.save)
    expect(origins()).toEqual([WORK, WORK])
  })
})

describe('B1b: the daily report stays, and its ticket is void', () => {
  const NEW_TICKET = `2.${'b'.repeat(64)}`
  const saveNote = () => button(detailCopy.notes.save)
  const draft = () => screen.getByRole('textbox', { name: detailCopy.notes.field })
  /** The switch for Obsidian makes the ticket void, and the edition cannot be read again. */
  const loseTicket = async ({ services }: Awaited<ReturnType<typeof show>>) => {
    reader.report.auto = refuse
    await act(async () => {
      await services.readerSettings.save('obsidian', { obsidian: true })
      await flush()
    })
  }
  const isKept = () => {
    expect(screen.getByText('Synthetic reason')).toBeVisible()
    expect(screen.getByText(itemCopy.dailyOutdated)).toBeVisible()
  }
  const readAgain = async (user: ReturnType<typeof userEvent.setup>) => {
    reader.report.auto = ({ kind }) => report(edition({ kind }), { ticket: NEW_TICKET })
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    isKept()
    await press(user, itemCopy.retry)
  }

  it.each([
    ['found in the search', { origin: found }],
    // Nothing is stored for it, so its first write needs the edition too.
    ['that only the report has', { initialTab: 'analysis' }]
  ] as const)('a paper %s: nothing is written before the new ticket', async (_name, props) => {
    reader.library.putProject('Synthetic')
    reader.library.put(KEY, { editions: [DATES[0]] })
    const view = await show(props)
    const { user, services } = view
    act(services.library.start)
    await act(flush)
    const count = reader.library.changes().length
    await user.click(notesTab())
    await user.type(draft(), 'Kept')
    await press(user, readerCopy.joinProject)
    const project = () => screen.queryByRole('menuitemcheckbox', { name: 'Synthetic' })
    expect(project()).toBeEnabled()
    await loseTicket(view)
    expect(project()).toBeNull()
    canWriteNothing()
    expect(saveNote()).toBeDisabled()
    await press(user, readerCopy.more)
    for (const name of [listCopy.queue, readerCopy.joinProjectEntry, readerCopy.dismiss])
      expect(screen.getByRole('menuitem', { name })).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(draft()).toHaveValue('Kept')

    await readAgain(user)
    await user.click(notesTab())
    expect(draft()).toHaveValue('Kept')
    await press(user, detailCopy.notes.save)
    expect(origins()[count]).toMatchObject({ kind: 'report', ticket: NEW_TICKET })
    expect(reader.library.changes().at(-1)).toMatchObject({ kind: 'add-note', text: 'Kept' })
    expect(button(listCopy.save)).toBeEnabled()
  })

  it.each([
    ['the work', { origin: WORK }, WORK],
    ['an item', { origin: item(V1) }, item(V1)]
  ])('opened with %s: every write goes on', async (_name, props, origin) => {
    reader.library.put(KEY, { editions: [DATES[0]], versions: [V1] })
    const view = await show(props)
    await loseTicket(view)
    isKept()
    const count = reader.library.changes().length
    await press(view.user, listCopy.save)
    await view.user.click(notesTab())
    await view.user.type(draft(), 'A note')
    await press(view.user, detailCopy.notes.save)
    expect(origins().slice(count)).toEqual([origin, origin])
  })

  it('a ticket that the main process refused is not sent again', async () => {
    const { library } = reader
    library.put(KEY, { editions: [DATES[0]] })
    const { user } = await show({ origin: found })
    const { auto } = library.change
    library.change.auto = () =>
      library.reply({
        ...{ result: 'refused', reason: 'missing', works: [library.stateOf(KEY)] },
        ...{ projects: null, notes: null }
      })
    reader.report.auto = refuse
    await press(user, listCopy.save)
    isKept()
    const count = library.changes().length
    canWriteNothing()
    await user.click(button(listCopy.save))
    expect(library.changes()).toHaveLength(count)
    library.change.auto = auto
    await readAgain(user)
    await press(user, listCopy.save)
    expect(origins().slice(count)).toMatchObject([{ kind: 'report', ticket: NEW_TICKET }])
  })

  it('a note that changed elsewhere cannot become a new one, and its text stays', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    reader.library.putNotes(KEY, ['Stored before'])
    const view = await show({ origin: found })
    const { user } = view
    await user.click(notesTab())
    await press(user, detailCopy.notes.edit)
    const field = () => screen.getByRole('textbox', { name: detailCopy.notes.editField })
    await user.type(field(), ' and more')
    reader.library.changeOutside(() => reader.library.putNotes(KEY, ['Changed elsewhere']))
    await press(user, detailCopy.notes.saveEdit)
    const saveAsNew = () => button(detailCopy.notes.saveAsNew)
    expect(saveAsNew()).toBeEnabled()
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await loseTicket(view)
    await user.click(notesTab())
    expect(saveAsNew()).toBeDisabled()
    expect(field()).toHaveValue('Stored before and more')
  })
})

/** Every mark and the projects, in the toolbar, the menus and the commands. */
function canWriteNothing() {
  for (const name of [listCopy.save, listCopy.queue, readerCopy.joinProject]) {
    const control = screen.queryByRole('button', { name })
    if (control) expect(control).toBeDisabled()
  }
  expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
}

describe('N4, N5: when the work cannot be read', () => {
  const failAgain = async (services: Awaited<ReturnType<typeof show>>['services']) => {
    reader.library.work.auto = refuse
    await act(async () => {
      services.records.read(KEY)
      await flush()
    })
  }

  it('the first time, from the library: nothing is written until it was read', async () => {
    reader.library.put(KEY, { versions: [V2, V1], marks: { queued: true } })
    const { work } = reader.library
    const { auto } = work
    work.auto = refuse
    const { user } = await show()
    expect(screen.getByText(itemCopy.recordFailed)).toBeVisible()
    canWriteNothing()
    work.auto = null
    await press(user, itemCopy.retry)
    canWriteNothing()
    await user.click(button(listCopy.save))
    expect(reader.library.changes()).toEqual([])
    work.auto = auto
    await act(async () => {
      for (const { reply } of work.calls) reply(reader.library.recordReply(KEY))
      await flush()
    })
    await press(user, listCopy.save)
    expect(origins()).toEqual([WORK, WORK])
  })

  it.each([
    ['the version that was asked for', { itemId: V1.itemId }, null],
    ['the version that the user chose', {}, 'v1'],
    ['the version of a daily hit', { origin: item(V1) }, null]
  ])('later, with %s: a note goes to the work, and no mark', async (_name, props, choice) => {
    reader.library.put(KEY, { versions: [V2, V1] })
    const { auto } = reader.library.work
    const { user, services } = await show(props)
    if (choice) await press(user, choice)
    const count = reader.library.changes().length
    await failAgain(services)
    expect(screen.getByText(itemCopy.mayHaveChanged)).toBeVisible()
    canWriteNothing()
    await press(user, readerCopy.more)
    for (const name of [listCopy.queue, readerCopy.joinProjectEntry, readerCopy.dismiss])
      expect(screen.getByRole('menuitem', { name })).toBeDisabled()
    await user.keyboard('{Escape}')
    await user.click(notesTab())
    await user.type(screen.getByRole('textbox'), 'Kept')
    await press(user, detailCopy.notes.save)
    expect(reader.library.changes().slice(count)).toMatchObject([
      { kind: 'add-note', key: KEY, origin: WORK, text: 'Kept' }
    ])
    // After a good answer the version is the place again.
    reader.library.work.auto = auto
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await press(user, itemCopy.retry)
    await press(user, listCopy.save)
    expect(origins().at(-1)).toEqual(item(V1))
  })

  it('a dismissed work cannot be restored, and an open menu of projects closes', async () => {
    reader.library.put(KEY, { versions: [V2] })
    const { user, services } = await show()
    await press(user, readerCopy.joinProject)
    expect(button(readerCopy.joinProject)).toHaveAttribute('aria-expanded', 'true')
    await failAgain(services)
    expect(button(readerCopy.joinProject)).toHaveAttribute('aria-expanded', 'false')
    act(() => {
      reader.library.put(KEY, { marks: { dismissed: true } })
      services.library.request([KEY], true)
    })
    await act(flush)
    expect(button(readerCopy.restore)).toBeDisabled()
  })
})

describe('N3: only the text in the tab “reading” makes a paper read', () => {
  const reads = () =>
    reader.library.changes().filter((change) => change.kind === 'mark' && change.by === 'opening')
      .length

  it.each([
    ['a stored version', { versions: [V1] }],
    ['a daily report', { editions: [DATES[0]] }]
  ])('%s: once, and never again after “unread”', async (_name, work) => {
    reader.library.put(KEY, work)
    const { user, services } = await show({ initialTab: 'analysis' })
    const open = async (tab: 'reading' | 'analysis' | 'relations') => {
      await user.click(screen.getByRole('tab', { name: TAB_NAMES[tab] }))
      await act(flush)
    }
    expect(reads()).toBe(0)
    await open('reading')
    expect(reads()).toBe(1)
    expect(reader.library.marks(KEY).read).toBe(true)
    await press(user, readerCopy.more)
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    await act(flush)
    await open('analysis')
    await open('reading')
    await act(async () => {
      services.library.focused()
      await flush()
    })
    expect(reads()).toBe(1)
    expect(reader.library.marks(KEY).read).toBe(false)
  })

  it.each([
    ['a blank summary', ' \n'],
    ['no summary', null]
  ])(
    'P4: a version with %s: a title, a date and “no text” are not read',
    async (_name, summary) => {
      reader.library.put(KEY, { versions: [{ ...V1, summary }] })
      const { user } = await show()
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(V1.title)
      expect(screen.getByText(itemCopy.noSummary)).toBeVisible()
      expect(reads()).toBe(0)
      // The user can still say it.
      await press(user, readerCopy.more)
      await user.click(screen.getByRole('menuitem', { name: readerCopy.markRead }))
      expect(reader.library.changes()).toMatchObject([{ mark: 'read', by: 'user' }])
    }
  )

  it('P4: a daily report without a text is read when it is shown, and not before', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    const papers = [paper(FIRST, { reason: null })]
    const answer = ({ date }: { readonly date?: string | undefined }) =>
      report(edition({ ...(date ? { date } : {}), papers }))
    reader.report.auto = (args) => (args.arxivId === undefined ? answer(args) : refuse())
    const { user } = await show()
    expect(screen.getByText(itemCopy.dailyFailedAlone)).toBeVisible()
    expect(reads()).toBe(0)
    reader.report.auto = null
    await press(user, itemCopy.retry)
    expect(reads()).toBe(0)
    reader.report.auto = answer
    await act(async () => {
      for (const { args, reply } of reader.report.calls) reply(answer(args))
      await flush()
    })
    expect(screen.getByText(readingCopy.noSummary)).toBeVisible()
    expect(reads()).toBe(1)
  })

  it.each([
    ['a stored version', { versions: [V1] }],
    ['a daily report', { editions: [DATES[0]] }]
  ])('P1: %s that could not be read again: only after a good answer', async (_name, work) => {
    reader.library.put(KEY, work)
    const { auto } = reader.library.work
    const { user, services } = await show({ initialTab: 'analysis' })
    reader.library.work.auto = refuse
    await act(async () => {
      services.records.read(KEY)
      await flush()
    })
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await act(flush)
    expect(screen.getByText(itemCopy.mayHaveChanged)).toBeVisible()
    reader.library.work.auto = null
    await press(user, itemCopy.retry)
    expect(reader.library.changes()).toEqual([])
    reader.library.work.auto = auto
    await act(async () => {
      reader.library.work.last.reply(reader.library.recordReply(KEY))
      await flush()
    })
    expect(reads()).toBe(1)
    expect(reader.library.changes()).toHaveLength(1)
  })

  it('the command “analyze” at the opening: not read', async () => {
    reader.library.put(KEY, { versions: [V1] })
    const services = await show()
    services.unmount()
    reader.library.put(KEY, { marks: { read: false } })
    const before = reads()
    const view = await show({ initialTab: 'notes' })
    act(() => view.services.shell.requestTab('analysis'))
    await act(flush)
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(TAB_NAMES.analysis)
    expect(reads()).toBe(before)
  })
})

describe('R4: the notes when the first reading fails', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => user.click(notesTab())
  const writeNote = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByRole('textbox'), ' and more')
    await press(user, detailCopy.notes.save)
    const notes = reader.library.changes().filter(({ kind }) => kind === 'add-note')
    expect(notes).toMatchObject([{ key: KEY, origin: WORK, text: 'Begun and more' }])
  }

  it.each([
    ['a version', { itemId: V1.itemId }],
    ['the work', {}]
  ])('%s: the draft stays, “retry” reads again, and one note is saved', async (_name, props) => {
    reader.library.put(KEY, { versions: [V2, V1] })
    reader.library.putNotes(KEY, ['Stored before'])
    const { auto } = reader.library.work
    reader.library.work.auto = refuse
    const { user } = await show(props)
    await open(user)
    const panel = screen.getByRole('tabpanel')
    expect(panel).toHaveTextContent(detailCopy.notes.failed)
    const field = screen.getByRole('textbox')
    await user.type(field, 'Begun')
    expect(button(detailCopy.notes.save)).toBeDisabled()
    canWriteNothing()
    expect(reader.library.changes()).toEqual([])
    reader.library.work.auto = auto
    await press(user, detailCopy.notes.retry)
    expect(panel).toHaveTextContent('Stored before')
    expect(screen.getByRole('textbox')).toBe(field)
    expect(field).toHaveValue('Begun')
  })

  it('of a note that a search found, when the daily report cannot be read', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    reader.library.putNotes(KEY, ['The note of the search'])
    reader.report.auto = refuse
    const noteId = reader.library.works.get(KEY)!.notes[0]!.id
    const { user } = await show({ noteId })
    expect(screen.getByRole('tab', { selected: true })).toBe(notesTab())
    expect(screen.getByText('The note of the search').closest('li')).toHaveFocus()
    await user.type(screen.getByRole('textbox'), 'Begun')
    await writeNote(user)
  })

  it('while the record is read', async () => {
    reader.library.put(KEY, { versions: [V2] })
    reader.library.work.auto = null
    const { user } = await show({ itemId: V2.itemId })
    await open(user)
    await user.type(screen.getByRole('textbox'), 'Begun')
    await act(async () => {
      for (const { reply } of reader.library.work.calls) reply(reader.library.recordReply(KEY))
      await flush()
    })
    expect(screen.getByRole('textbox')).toHaveValue('Begun')
  })
})
