// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TheRSSApi } from '../../../shared/api'
import type { DiscoverResultItem } from '../../../shared/discover'
import type { LocalResearchRecord } from '../../../shared/localResearch'
import { arxivKey, type FakeLibrary } from './app/fakeLibrary.testSupport'
import type { SharedReaderSource } from './app/readerSource'
import { currentSelection } from './app/selection'
import type { AppServices } from './app/services'
import { fakeUnified } from './app/unified.testSupport'
import {
  itemCopy,
  libraryCopy,
  listCopy,
  messageCopy,
  PAGE_NAMES,
  readerCopy,
  setupMessages,
  shellCopy,
  TAB_NAMES,
  wikiStatusCopy
} from './copy/common'
import { FakeReader, flush, refuse } from './today/fakeReader.testSupport'
import {
  config,
  edition,
  FIRST,
  note,
  OTHER_SCOPE,
  paper,
  report,
  SECOND,
  settings
} from './today/today.testSupport'
import { renderApp } from './unifiedApp.testSupport'
import { savedVersion } from './paper/reading/savedVersion.testSupport'

/** The frame gives its services to the commands, and a test plays the part of the other steps. */
const seen = vi.hoisted(() => ({ services: null as unknown, markedTab: false }))
vi.mock('./commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
// The tabs and the search belong to other steps. Only what they agreed on with the frame counts.
vi.mock('./paper/analysis/AnalysisTab', () => ({
  AnalysisTab: () => (
    <>
      <h2>Analysis</h2>
      <button>Other control</button>
      {seen.markedTab && <button data-tab-focus>First action</button>}
    </>
  )
}))
vi.mock('./paper/notes/NotesTab', () => ({ NotesTab: () => <p>Notes</p> }))
vi.mock('./paper/relations/RelationsTab', () => ({ RelationsTab: () => <p>Relations</p> }))
vi.mock('./paper/reading/useReadingEntries', () => ({ useReadingEntries: () => [] }))
vi.mock('./wiki/useWikiEntries', () => ({ useWikiEntries: () => [] }))
vi.mock('./search/SearchBox', () => ({ SearchBox: () => <p>Search</p> }))
vi.mock('./weekly/WeeklyPage', async () => ({
  WeeklyPage: (await import('./weekly.testSupport')).SmallWeeklyPage
}))
vi.mock('./search/RecordPage', async () => {
  const { useEscape } = await import('./app/surface')
  const { useServices } = await import('./app/services')
  const { ReturnButton } = await import('./shell/ReturnButton')
  return {
    RecordPage: ({ target }: { readonly target: object }) => {
      useEscape(useServices().navigate.goBack)
      return (
        <main>
          <ReturnButton />
          <h1>{`Record ${Object.values(target).join(' ')}`}</h1>
        </main>
      )
    }
  }
})
vi.mock('./discover/DiscoverPage', async () => {
  const { ItemPane } = await import('./paper/ItemPane')
  return {
    DiscoverPage: () => (
      <main>
        <h1>{PAGE_NAMES.discover}</h1>
        <ItemPane item={RESULT} sessionId="session" onClose={() => undefined} />
      </main>
    )
  }
})

const RESULT = {
  id: 'arxiv:2612.24109',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2612.24109v2',
  title: 'A search result',
  summary: 'Its abstract',
  url: 'https://arxiv.org/abs/2612.24109v2',
  publishedAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
  score: 1,
  reasons: ['Summary matches “edge intelligence”', 'A new kind of reason'],
  saved: false
} as unknown as DiscoverResultItem

const SOURCE_DATE = '2026-12-17'
const services = () => seen.services as AppServices
/** What a row or the toolbar does when the user presses a mark. */
const mark = (arxivId: string, name: 'saved' | 'read', value: boolean) =>
  act(async () => {
    const work = { key: arxivKey(arxivId), origin: { kind: 'work' }, label: arxivId } as const
    services().library.setMark(work, name, value, 'user')
    await flush()
  })
/** What a page does when a reply names another source. */
const checkSource = () => (services().source as SharedReaderSource).check({})

/** Daily and weekly editions with the same first paper; the weekly names its daily edition. */
function reports(body = '# Note'): FakeReader {
  const reader = new FakeReader()
  reader.report.auto = ({ kind, date, arxivId }) =>
    report(
      edition({
        kind,
        papers: [
          paper(FIRST, kind === 'weekly' ? { sourceDate: SOURCE_DATE } : {}),
          paper(SECOND, { priority: 'adjacent' })
        ],
        ...(date ? { date } : {}),
        ...(arxivId ? { note: note(arxivId, { body }) } : {})
      })
    )
  return reader
}

const surfaces = () =>
  [...document.querySelectorAll('.tr-surface:not([hidden])')].map(
    (surface) => surface.querySelector('h1')?.textContent
  )
const row = (id: string) => screen.findByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const paperRegion = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const back = () => screen.queryByRole('button', { name: shellCopy.backToWeekly })
const fromDaily = readerCopy.fromDaily(SOURCE_DATE)

async function openWeekly(reader = reports(), answers: Partial<TheRSSApi> = {}) {
  const app = renderApp(reader, answers)
  await row(FIRST)
  await app.user.click(button(PAGE_NAMES.weekly))
  await screen.findByRole('heading', { name: 'Weekly 2026-12-20' })
  await row(FIRST)
  return app
}

beforeEach(() => {
  seen.services = null
  seen.markedTab = false
})

describe('the source date of a weekly paper', () => {
  it('leads from a row to the daily edition and back to the same row', async () => {
    const { user, reader } = await openWeekly()
    await user.click(button(fromDaily))
    expect(await screen.findByRole('heading', { name: '12月17日' })).toBeVisible()
    await waitFor(() => expect(paperRegion()).toBeVisible())
    expect(within(paperRegion()!).getByRole('heading', { level: 1 })).toHaveTextContent(FIRST)
    expect(reader.report.last.args).toMatchObject({ date: SOURCE_DATE, arxivId: FIRST })
    // Beside an open paper, the way back is the first control of the reader.
    expect(within(paperRegion()!).getAllByRole('button')[0]).toBe(back())
    await user.click(await row(SECOND))
    expect(back()).toBeVisible()
    await user.click(button(readerCopy.close))
    expect(back()).toBeVisible()
    await user.click(back()!)
    expect(surfaces()).toEqual(['Weekly 2026-12-20'])
    expect(button(fromDaily)).toHaveFocus()
    expect(back()).toBeNull()
  })

  it('leads from the reader back to the open paper, its tab and its positions', async () => {
    const { user } = await openWeekly()
    await user.click(await row(FIRST))
    await user.click(await screen.findByRole('tab', { name: TAB_NAMES.notes }))
    const [list, article] = document.querySelectorAll('.tr-surface:not([hidden]) .tr-scroll')
    list!.scrollTop = 40
    article!.scrollTop = 70
    const source = within(paperRegion()!).getByRole('button', { name: fromDaily })
    await user.click(source)
    // The browser forgets the positions of hidden elements.
    list!.scrollTop = 0
    article!.scrollTop = 0
    await user.click(back()!)
    expect(source).toHaveFocus()
    expect(screen.getByRole('tab', { name: TAB_NAMES.notes })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect([list!.scrollTop, article!.scrollTop]).toEqual([40, 70])
  })

  it.each([
    [
      'another page',
      async (user: { click: (element: Element) => Promise<void> }) => {
        await user.click(button(PAGE_NAMES.library))
        await user.click(button(/^今日/u))
      }
    ],
    [
      'another date',
      async (user: { click: (element: Element) => Promise<void> }) => {
        await user.click(button('2026年12月19日'))
      }
    ]
  ] as const)('is given up when the user chooses %s', async (_, choose) => {
    const { user } = await openWeekly()
    await user.click(await row(FIRST))
    await user.click(within(paperRegion()!).getByRole('button', { name: fromDaily }))
    await act(flush)
    await choose(user)
    expect(back()).toBeNull()
    await user.click(button(PAGE_NAMES.weekly))
    expect(paperRegion()).toBeNull()
  })

  it('returns before the daily edition was read, and drops its late answer', async () => {
    const reader = reports()
    const { user } = await openWeekly(reader)
    const { auto } = reader.report
    reader.report.auto = null
    await user.click(button(fromDaily))
    await user.click(back()!)
    reader.report.last.reply(report(edition({ date: SOURCE_DATE })))
    await act(flush)
    reader.report.auto = auto
    expect(surfaces()).toEqual(['Weekly 2026-12-20'])
    await user.click(button(/^今日/u))
    expect(await screen.findByRole('heading', { name: '12月20日' })).toBeVisible()
  })

  it('shows the present weekly after the source changed', async () => {
    const { user, reader } = await openWeekly()
    await user.click(await row(FIRST))
    await user.click(within(paperRegion()!).getByRole('button', { name: fromDaily }))
    await act(flush)
    reader.config.auto = () => config({ sourceScope: OTHER_SCOPE })
    reader.report.auto = ({ kind }) =>
      report(edition({ kind, papers: [paper(SECOND)] }), { sourceScope: OTHER_SCOPE })
    await act(async () => {
      checkSource()
      await flush()
    })
    await user.click(back()!)
    await act(flush)
    expect(paperRegion()).toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('offers to turn on the daily reports and still leads back', async () => {
    const reader = reports()
    reader.config.auto = () => config({ settings: settings({ daily: false }) })
    const app = renderApp(reader)
    await app.user.click(button(PAGE_NAMES.weekly))
    await app.user.click(await screen.findByRole('button', { name: fromDaily }))
    expect(screen.getByText(setupMessages['daily-off'].heading)).toBeVisible()
    await app.user.click(back()!)
    expect(button(fromDaily)).toHaveFocus()
  })
})

describe('kept pages', () => {
  it('answer to Escape only while they are shown', async () => {
    const { user } = await openWeekly()
    await user.click(await row(FIRST))
    act(() => services().navigate.openRecord({ kind: 'saved', itemId: 'arxiv:1' }))
    expect(surfaces()).toEqual(['Record saved arxiv:1'])
    await user.keyboard('{Escape}')
    // The first Escape left the record page, and the paper behind it stayed open.
    expect(surfaces()).toEqual(['Weekly 2026-12-20'])
    expect(paperRegion()).toBeVisible()
    await user.keyboard('{Escape}')
    expect(paperRegion()).toBeNull()
  })

  it('keep the filter and make everything on them unreachable', async () => {
    const { user, container } = renderApp(reports())
    await row(FIRST)
    await user.click(button(/^相邻/u))
    await user.click(button(PAGE_NAMES.library))
    const today = container.querySelector('.tr-surface')!
    expect(today).toHaveAttribute('hidden')
    expect(today).toHaveAttribute('inert')
    await user.click(button(/^今日/u))
    expect(button(/^相邻/u)).toHaveAttribute('aria-pressed', 'true')
  })

  it('keep the contents of two open readers apart', async () => {
    const { user } = await openWeekly(reports('## One\n\n## Two'))
    await user.click(await row(FIRST))
    await user.click(within(paperRegion()!).getByRole('button', { name: fromDaily }))
    await act(flush)
    const readers = [...document.querySelectorAll('.tr-surface')].filter((surface) =>
      surface.querySelector('.tr-reading')
    )
    expect(readers).toHaveLength(2)
    const ids = [...document.querySelectorAll('[id]')].map(({ id }) => id)
    expect(new Set(ids).size).toBe(ids.length)
    const contents = within(paperRegion()!).getByRole('navigation')
    await user.click(within(contents).getAllByRole('button').at(-1)!)
    const [shown] = readers.filter((reader) => !reader.hasAttribute('hidden'))
    expect(document.activeElement).toHaveTextContent('Two')
    expect(shown).toContainElement(document.activeElement as HTMLElement)
  })

  it('move the lost focus to the title of the new page', async () => {
    const { user, command } = renderApp(reports())
    const first = await row(FIRST)
    await user.click(first)
    act(() => command('show-saved'))
    expect(screen.getByRole('heading', { level: 1, name: PAGE_NAMES.library })).toHaveFocus()
  })
})

it('stays correct when other parts finish at any time', async () => {
  const wiki = vi.fn<NonNullable<TheRSSApi['getLlmWikiStatuses']>>()
  const status = (value: 'not-found' | 'recorded') => ({
    checkedAt: '2026-12-27T00:00:00.000Z',
    statuses: {
      '2612.24109': {
        arxivId: '2612.24109',
        status: value,
        checkedAt: '2026-12-27T00:00:00.000Z',
        recordPath: null,
        notePath: value === 'recorded' ? 'Notes/one.md' : null,
        level: null,
        readStatus: null,
        reason: null
      }
    }
  })
  wiki.mockResolvedValue(status('not-found'))
  const { user, reader, command } = await openWeekly(reports(), { getLlmWikiStatuses: wiki })
  const { navigate, notify, openDialog, wikiStatus, undo } = services()

  // An analysis ends after the user left the page.
  await user.click(button(/^今日/u))
  const showAnalysis = vi.fn(() => navigate.openRecord({ kind: 'analysis', analysisId: 'one' }))
  act(() =>
    notify({ text: () => 'Analysis finished', action: { label: () => 'View', run: showAnalysis } })
  )
  await user.click(button('View'))
  expect(surfaces()).toEqual(['Record analysis one'])
  expect(screen.queryByText('Analysis finished')).toBeNull()
  await user.click(button(shellCopy.back))
  expect(surfaces()).toEqual(['12月20日'])

  // A dialog that cannot close, and a search that finishes behind it.
  const opener = await row(FIRST)
  opener.focus()
  let canClose = false
  act(() =>
    openDialog({
      label: () => 'Writing',
      canClose: () => canClose,
      render: (close) => <button onClick={close}>Done</button>
    })
  )
  const dialog = screen.getByRole('dialog', { name: 'Writing' })
  expect(within(dialog).getByRole('heading')).toHaveFocus()
  expect(document.querySelector('.tr-behind-dialog')).toHaveAttribute('inert')
  await user.keyboard('{Escape}')
  await user.click(within(dialog).getByRole('button', { name: 'Done' }))
  act(() => command('show-weekly'))
  act(() =>
    notify({
      text: () => 'Search finished',
      action: { label: () => 'View', run: () => navigate.openPage('discover') }
    })
  )
  await user.click(button('View'))
  expect(dialog).toBeVisible()
  expect(surfaces()).toEqual(['12月20日'])
  canClose = true
  act(() => (document.activeElement as HTMLElement).blur())
  await user.keyboard('{Escape}')
  expect(dialog).not.toBeInTheDocument()
  expect(opener).toHaveFocus()

  // The wiki is read again while a result is open.
  await user.click(button(PAGE_NAMES.discover))
  const info = () => screen.getByRole('region', { name: readerCopy.paperRegion })
  expect(await within(info()).findByText(/知识库中没有/u)).toBeVisible()
  wiki.mockResolvedValue(status('recorded'))
  await act(async () => {
    wikiStatus.refresh(['2612.24109'])
    await flush()
  })
  expect(within(info()).getByText(/已收录到知识库/u)).toBeVisible()

  // The undo of a mark belongs to the work, so it outlives the source of the reports.
  await user.click(button(/^今日/u))
  await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
  expect(await screen.findByText(libraryCopy.marks.saved.on)).toBeVisible()
  expect(button(messageCopy.undo)).toBeVisible()
  const move = async (scope: string) => {
    reader.config.auto = () => config({ sourceScope: scope })
    reader.report.auto = ({ kind }) => report(edition({ kind }), { sourceScope: scope })
    await act(async () => {
      checkSource()
      await flush()
    })
  }
  await move(OTHER_SCOPE)
  expect(button(messageCopy.undo)).toBeVisible()
  await act(async () => {
    await expect(undo.run()).resolves.toBe('done')
    await expect(undo.run()).resolves.toBe('none')
  })
  expect(reader.marks(FIRST).saved).toBe(false)
  expect(reader.library.undo.count).toBe(1)
})

describe('undo', () => {
  it('stays with the last stored change when a later one changed nothing', async () => {
    const { reader } = renderApp(reports())
    await row(FIRST)
    await act(flush)
    const { shell, undo } = services()
    await mark(FIRST, 'saved', true)
    await mark(SECOND, 'read', true)
    act(() => shell.closeMessage())
    // The other page did the same before; nothing is sent, so there is nothing to take back.
    await mark(FIRST, 'saved', true)
    expect(shell.getSnapshot().message).toBeNull()
    await act(async () => {
      await expect(undo.run()).resolves.toBe('done')
    })
    expect(reader.changes()).toEqual([
      { arxivId: FIRST, saved: true },
      { arxivId: SECOND, read: true }
    ])
    expect(reader.marks(FIRST).saved).toBe(true)
    expect(reader.marks(SECOND).read).toBe(false)
  })

  it('takes a mark back once, from the message', async () => {
    const { user, reader } = renderApp(reports())
    await row(FIRST)
    await act(flush)
    await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    await user.click(await screen.findByRole('button', { name: messageCopy.undo }))
    await act(flush)
    expect(reader.changes()).toEqual([{ arxivId: FIRST, saved: true }])
    expect(reader.library.undo.count).toBe(1)
    expect(reader.marks(FIRST).saved).toBe(false)
    expect(screen.getAllByRole('button', { name: listCopy.save })).toHaveLength(2)
    expect(screen.queryByText(libraryCopy.marks.saved.on)).toBeNull()
    await expect(services().undo.run()).resolves.toBe('none')
  })

  it('stays with the paper that was written when clicks on another one cancel out', async () => {
    const { reader } = renderApp(reports())
    await row(FIRST)
    await act(flush)
    const { undo } = services()
    await mark(FIRST, 'saved', true)
    const { change } = reader.library
    change.auto = null
    await mark(FIRST, 'read', true)
    await mark(SECOND, 'saved', true)
    await mark(FIRST, 'saved', false)
    await mark(FIRST, 'saved', true)
    await act(async () => {
      reader.library.finishChange(1)
      reader.library.finishChange(2)
      await flush()
    })
    expect(reader.library.change.count).toBe(3)
    await act(async () => void (await undo.run()))
    expect(reader.marks(SECOND).saved).toBe(false)
    expect(reader.marks(FIRST)).toMatchObject({ saved: true, read: true })
  })

  it('says when it was not stored, and offers nothing for automatic marks', async () => {
    const { user, reader } = renderApp(reports())
    await user.click(await row(FIRST))
    await act(flush)
    expect(services().undo.getSnapshot().available).toBe(false)
    await user.click(button(readerCopy.more))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    expect(await screen.findByText(libraryCopy.marks.read.off)).toBeVisible()
    reader.library.undo.auto = refuse
    reader.library.work.auto = refuse
    await user.click(button(messageCopy.undo))
    expect(await screen.findByText(libraryCopy.undoFailed)).toBeVisible()
  })
})

describe('the context menu of a row', () => {
  it('acts on its own paper while another one is open', async () => {
    const { user, reader } = renderApp(reports())
    await user.click(await row(FIRST))
    await act(flush)
    const other = await row(SECOND)
    fireEvent.contextMenu(other)
    const names = () => screen.getAllByRole('menuitem').map((entry) => entry.textContent)
    expect(names().slice(0, 7)).toEqual([
      readerCopy.open,
      listCopy.save,
      readerCopy.openOriginal,
      listCopy.queue,
      readerCopy.joinProjectEntry,
      readerCopy.markRead,
      readerCopy.copyNumber
    ])
    await user.click(screen.getByRole('menuitem', { name: listCopy.save }))
    await act(flush)
    expect(reader.changes().at(-1)).toMatchObject({ arxivId: SECOND, saved: true })
    other.focus()
    await user.keyboard('{Shift>}{F10}{/Shift}')
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markRead }))
    await act(flush)
    expect(reader.changes().at(-1)).toMatchObject({ arxivId: SECOND, read: true })
    expect(other).toHaveFocus()
    expect(within(paperRegion()!).getByRole('heading', { level: 1 })).toHaveTextContent(FIRST)
  })

  it('closes when its paper leaves the list, without doing anything', async () => {
    const { user, reader } = renderApp(reports())
    await row(FIRST)
    await act(flush)
    await user.click(button(/^未读/u))
    fireEvent.contextMenu(await row(SECOND))
    expect(screen.getByRole('menu')).toBeVisible()
    await mark(SECOND, 'read', true)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(reader.changes()).toHaveLength(1)
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('closes when its page is left, and Escape then acts on the page again', async () => {
    const { user, command, reader } = renderApp(reports())
    await user.click(await row(FIRST))
    await act(flush)
    const { count } = reader.library.change
    fireEvent.contextMenu(await row(SECOND))
    expect(screen.getByRole('menu')).toBeVisible()
    act(() => services().navigate.openRecord({ kind: 'saved', itemId: 'arxiv:1' }))
    expect(document.querySelector('.tr-menu')).toBeNull()
    act(() => services().navigate.goBack())
    expect(document.querySelector('.tr-menu')).toBeNull()
    expect(paperRegion()).toBeVisible()
    await user.keyboard('{Escape}')
    expect(paperRegion()).toBeNull()
    fireEvent.contextMenu(await row(SECOND))
    act(() => command('show-saved'))
    act(() => command('show-today'))
    expect(document.querySelector('.tr-menu')).toBeNull()
    expect(reader.library.change.count).toBe(count)
  })

  it('opens the original address in the browser', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { user } = renderApp(reports())
    fireEvent.contextMenu(await row(FIRST))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.openOriginal }))
    expect(open.mock.calls[0]?.[0]).toBe(`https://arxiv.org/abs/${FIRST}`)
  })
})

describe('the menu “more”', () => {
  it('closes with its object, so it cannot act on the next one', async () => {
    const { user, reader } = renderApp(reports())
    await user.click(await row(FIRST))
    await act(flush)
    const { count } = reader.library.change
    await user.click(button(readerCopy.more))
    const entry = screen.getByRole('menuitem', { name: readerCopy.markUnread })
    act(() => services().today.openPaper(SECOND))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(entry)
    await act(flush)
    expect(reader.changes().slice(count)).toEqual([{ arxivId: SECOND, read: true }])
    expect(within(paperRegion()!).getByRole('heading', { level: 1 })).toHaveFocus()
    // The next menu belongs to the paper that is shown.
    await user.click(button(readerCopy.more))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    await act(flush)
    expect(reader.changes().at(-1)).toEqual({ arxivId: SECOND, read: false })
  })

  it('closes when its page is left', async () => {
    const { user, command } = renderApp(reports())
    await user.click(await row(FIRST))
    await act(flush)
    await user.click(button(readerCopy.more))
    act(() => services().navigate.openRecord({ kind: 'saved', itemId: 'arxiv:1' }))
    act(() => services().navigate.goBack())
    expect(document.querySelector('.tr-menu')).toBeNull()
    // The menu of the dates is on the same page.
    act(() => command('show-saved'))
    expect(document.querySelector('.tr-menu')).toBeNull()
  })
})

describe('what the menu commands act on', () => {
  it('focuses the marked control of the tab that a command shows', async () => {
    seen.markedTab = true
    renderApp(reports())
    const first = await row(FIRST)
    await act(flush)
    act(() => first.focus())
    act(() => currentSelection()!.analyze!())
    await act(flush)
    expect(screen.getByRole('tab', { name: TAB_NAMES.analysis })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(button('First action')).toHaveFocus()
  })

  it('is the row with the focus, and then the open paper', async () => {
    const { user, reader } = renderApp(reports())
    const second = await row(SECOND)
    await act(flush)
    act(() => (document.activeElement as HTMLElement).blur())
    expect(currentSelection()).toBeNull()
    act(() => second.focus())
    act(() => currentSelection()!.toggleSave!())
    await act(flush)
    expect(reader.changes().at(-1)).toMatchObject({ arxivId: SECOND, saved: true })
    // The command for the analysis opens the paper of the row and shows that tab.
    act(() => currentSelection()!.analyze!())
    await act(flush)
    expect(within(paperRegion()!).getByRole('heading', { level: 1 })).toHaveTextContent(SECOND)
    expect(screen.getByRole('tab', { name: TAB_NAMES.analysis })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByRole('tabpanel')).toHaveFocus()
    // The open paper counts, also while another row has the focus.
    act(() => screen.getByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') }).focus())
    act(() => currentSelection()!.toggleSave!())
    await act(flush)
    expect(reader.changes().at(-1)).toMatchObject({ arxivId: SECOND, saved: false })
    // A hidden page has no part in it.
    await user.click(button(PAGE_NAMES.library))
    expect(currentSelection()).toBeNull()
  })

  it('does not include an unknown mark', async () => {
    const reader = reports()
    reader.library.states.auto = () => Promise.reject(new Error('SQLITE_IOERR'))
    renderApp(reader)
    const first = await row(FIRST)
    await act(flush)
    act(() => first.focus())
    expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
  })
})

describe('a search result', () => {
  const saved = { ...RESULT, title: 'The saved title' }
  const record = (item: object | null): LocalResearchRecord | null =>
    item && ({ kind: 'saved', item } as LocalResearchRecord)

  const KEY = arxivKey('2612.24109')

  const show = async (
    read: (library: FakeLibrary) => ReturnType<TheRSSApi['getLocalResearch']>,
    more: Partial<TheRSSApi> = {},
    isSaved = false
  ) => {
    const synthetic = reports()
    const { library } = synthetic
    const versions = [savedVersion(saved, RESULT.externalId)]
    library.put(KEY, { marks: { saved: isSaved }, versions })
    const app = renderApp(synthetic, { getLocalResearch: () => read(library), ...more })
    await app.user.click(button(PAGE_NAMES.discover))
    await act(flush)
    return { ...app, library, reader: within(paperRegion()!) }
  }

  it('shows the abstract as such, and saves the result of its search', async () => {
    const { user, reader, library } = await show((known) =>
      Promise.resolve(record(known.marks(KEY).saved ? saved : null))
    )
    expect(reader.getByText(itemCopy.abstractOnly)).toBeVisible()
    expect(reader.getByText('Its abstract')).toBeVisible()
    expect(reader.getByText('arXiv 2612.24109')).toBeVisible()
    expect(paperRegion()).toHaveTextContent('12月19日')
    const reasons = within(reader.getByRole('region', { name: itemCopy.reasons }))
    expect(reasons.getAllByRole('listitem').map((reason) => reason.textContent)).toEqual([
      '摘要包含“edge intelligence”',
      'A new kind of reason'
    ])
    expect(paperRegion()).not.toHaveTextContent('T00:00')
    await user.click(reader.getByRole('button', { name: listCopy.save }))
    await act(flush)
    expect(library.changes()).toEqual([
      {
        kind: 'mark',
        key: KEY,
        mark: 'saved',
        value: true,
        by: 'user',
        origin: { kind: 'session', sessionId: 'session', itemId: RESULT.id }
      }
    ])
    // The saved record now decides what is shown.
    expect(reader.getByRole('heading', { level: 1 })).toHaveTextContent('The saved title')
    expect(reader.getByText(itemCopy.savedVersion)).toBeVisible()
    expect(reader.getByRole('button', { name: listCopy.unsave })).toBeVisible()
  })

  it('disables its actions while the saved record is unknown', async () => {
    const read = vi
      .fn<() => ReturnType<TheRSSApi['getLocalResearch']>>()
      .mockRejectedValue(new Error('SQLITE'))
    const { user, reader } = await show(read, {}, true)
    expect(reader.getByText(itemCopy.recordUnknown)).toBeVisible()
    expect(reader.getByText('Its abstract')).toBeVisible()
    // The mark itself is known.
    expect(reader.getByRole('button', { name: listCopy.unsave })).toBeDisabled()
    read.mockResolvedValue(record(saved))
    await user.click(reader.getByRole('button', { name: itemCopy.retry }))
    await act(flush)
    expect(reader.getByRole('button', { name: listCopy.unsave })).toBeEnabled()
  })

  it('can be dismissed, also when it is saved', async () => {
    const { user, reader, library } = await show(() => Promise.resolve(record(saved)), {}, true)
    await user.click(reader.getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    await act(flush)
    expect(library.changes()).toMatchObject([{ key: KEY, mark: 'dismissed', value: true }])
    expect(screen.getByText(libraryCopy.marks.dismissed.on)).toBeVisible()
  })

  it('says when the wiki cannot be read, and checks again', async () => {
    const wiki = vi.fn().mockRejectedValue(new Error('EACCES'))
    const { user, reader } = await show(() => Promise.resolve(null), { getLlmWikiStatuses: wiki })
    expect(reader.getByText(new RegExp(wikiStatusCopy.unavailable, 'u'))).toBeVisible()
    await user.click(reader.getByRole('button', { name: wikiStatusCopy.recheck }))
    expect(wiki).toHaveBeenLastCalledWith({ arxivIds: ['2612.24109'], refresh: true })
  })

  it('says that no wiki was selected, which is not a failure', async () => {
    const getWiki = vi.fn(async () => ({ status: 'unselected' }) as const)
    const { reader } = await show(() => Promise.resolve(null), {
      getLlmWikiStatuses: () => Promise.reject(new Error('No folder')),
      unified: fakeUnified({}, { getWiki }).api
    })
    await act(flush)
    expect(reader.getByText(new RegExp(wikiStatusCopy.unselected, 'u'))).toBeVisible()
    expect(reader.queryByText(new RegExp(wikiStatusCopy.unavailable, 'u'))).toBeNull()
    expect(getWiki).toHaveBeenCalledOnce()
  })
})

it('names simulated data on every page of a trial', async () => {
  window.history.replaceState(null, '', '?trial=1')
  try {
    const { user } = renderApp(reports())
    expect(screen.getByText(shellCopy.trial)).toBeVisible()
    await user.click(button(PAGE_NAMES.library))
    expect(screen.getByText(shellCopy.trial)).toBeVisible()
  } finally {
    window.history.replaceState(null, '', window.location.pathname)
  }
})
