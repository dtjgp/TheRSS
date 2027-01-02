// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryPage as Page, LibraryProblem, Reply } from '../../../../shared/library'
import { itemKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { fakeUnified } from '../app/unified.testSupport'
import { emptyCopy, TAB_NAMES, TYPE_NAMES, WIKI_NAMES, workListCopy } from '../copy/library'
import {
  itemCopy,
  libraryCopy,
  libraryProblem,
  listCopy,
  messageCopy,
  PAGE_NAMES,
  readerCopy,
  wikiStatusCopy
} from '../copy/common'
import { savedVersion } from '../paper/reading/savedVersion.testSupport'
import type { ResearchItem } from '../paper/subject'
import { flush, refuse } from '../today/fakeReader.testSupport'
import {
  button,
  choose,
  current,
  end,
  fill,
  id,
  inPane,
  inRow,
  keyOf,
  lists,
  newReader,
  pane,
  put,
  reader,
  region,
  rowOf,
  rows,
  settle,
  show,
  shownKeys,
  title
} from './libraryPage.testSupport'
import { WorkList, type WorkListSummary } from './WorkList'

const DAY = '2026-12-17T00:00:00.000Z'

beforeEach(newReader)

describe('the tabs', () => {
  it('begin with what the user wants to read, and each reads its own works', async () => {
    put(1)
    put(2, { saved: true })
    put(3, { saved: true, dismissed: true })
    const { user } = await show()
    expect(screen.getByRole('tab', { name: TAB_NAMES.queued })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(rows()).toHaveLength(1)
    await choose(user, 'saved')
    expect(title(2)).toBeVisible()
    expect(rows()).toHaveLength(1)
    await choose(user, 'dismissed')
    expect(title(3)).toBeVisible()
    expect(screen.getByRole('tabpanel', { name: TAB_NAMES.dismissed })).toContainElement(title(3))
    await user.keyboard('{Home}')
    await settle()
    expect(screen.getByRole('tab', { name: TAB_NAMES.queued })).toHaveFocus()
    expect(title(1)).toBeVisible()
  })

  it('close the reader of the tab before', async () => {
    put(1, { queued: true, saved: true })
    const { user } = await show()
    await user.click(title(1))
    expect(pane()).not.toBeNull()
    await choose(user, 'saved')
    expect(pane()).toBeNull()
    expect(screen.getByRole('tab', { name: TAB_NAMES.saved })).toHaveFocus()
  })

  it.each(['queued', 'saved', 'analyzed', 'dismissed'] as const)(
    'say what “%s” is for when it is empty',
    async (tab) => {
      await show(tab)
      expect(region()).toHaveTextContent(emptyCopy[tab].text)
    }
  )
})

describe('the filters', () => {
  const wiki = () => within(region()).getByRole('combobox', { name: workListCopy.wiki })
  beforeEach(() => {
    put(1)
    put(2)
    reader.library.put(itemKey('github:owner/name'), {
      marks: { queued: true },
      entry: { itemKind: 'repository', title: { text: 'A repository', from: 'item' } }
    })
    reader.library.recorded = new Set([id(2)])
  })

  it('read again from the first page and are the same in all tabs', async () => {
    put(3, { saved: true })
    const { user } = await show()
    await user.click(button(TYPE_NAMES.code))
    await settle()
    expect(rows()).toHaveLength(1)
    expect(button(TYPE_NAMES.code)).toHaveFocus()
    expect(region()).toHaveTextContent(workListCopy.all(1))
    await user.selectOptions(wiki(), WIKI_NAMES.recorded)
    await settle()
    expect(lists().at(-1)).toEqual({
      view: 'queued',
      type: 'code',
      wiki: 'recorded',
      cursor: null
    })
    await user.click(button(TYPE_NAMES.all))
    await settle()
    expect(title(2)).toBeVisible()
    expect(rows()).toHaveLength(1)
    await choose(user, 'saved')
    expect(wiki()).toHaveValue('recorded')
    expect(rows()).toHaveLength(0)
  })

  it('that hide everything say so and can be cleared', async () => {
    const { user } = await show()
    await user.click(button(TYPE_NAMES.article))
    await settle()
    expect(screen.getByRole('heading', { name: workListCopy.noMatch })).toBeVisible()
    expect(region()).not.toHaveTextContent(emptyCopy.queued.heading)
    await user.click(button(workListCopy.clearFilters))
    await settle()
    expect(rows()).toHaveLength(3)
    expect(button(TYPE_NAMES.all)).toHaveFocus()
  })

  it('close the reader only when its work is not in the list any more', async () => {
    const { user } = await show()
    await user.click(title(2))
    await user.click(button(TYPE_NAMES.paper))
    await settle()
    expect(pane()).not.toBeNull()
    expect(title(2)).toHaveAttribute('aria-current', 'true')
    await user.click(button(TYPE_NAMES.code))
    await settle()
    expect(pane()).toBeNull()
    expect(button(TYPE_NAMES.code)).toHaveFocus()
  })

  it('stop for the wiki while it cannot be read, and never say that nothing is there', async () => {
    const { user } = await show()
    await user.selectOptions(wiki(), WIKI_NAMES.recorded)
    await settle()
    expect(rows()).toHaveLength(1)
    reader.library.recorded = null
    await choose(user, 'saved')
    await choose(user, 'queued')
    expect(wiki()).toBeDisabled()
    expect(wiki()).toHaveValue('all')
    expect(rows()).toHaveLength(3)
    expect(region()).toHaveTextContent(wikiStatusCopy.unavailable)
    reader.library.recorded = new Set([id(1)])
    await user.click(button(wikiStatusCopy.recheck))
    await settle()
    expect(wiki()).toBeEnabled()
    expect(wiki()).toHaveValue('recorded')
    expect(wiki()).toHaveFocus()
    expect(rows()).toHaveLength(1)
    expect(title(1)).toBeVisible()
  })

  it('say that no wiki was selected instead of a failure', async () => {
    reader.library.recorded = null
    const getWiki = async () => ({ status: 'unselected' }) as const
    await show('queued', { unified: fakeUnified({}, { getWiki }).api })
    expect(wiki()).toBeDisabled()
    expect(region()).toHaveTextContent(wikiStatusCopy.unselected)
    expect(region()).not.toHaveTextContent(wikiStatusCopy.unavailable)
  })
})

describe('a row that leaves its list', () => {
  const undo = () => screen.getByRole('button', { name: messageCopy.undo })

  it('goes at once with its number; the focus goes on, back, and then to the title', async () => {
    fill(3)
    const { user } = await show()
    expect(region()).toHaveTextContent(workListCopy.all(3))
    await user.click(inRow(2, listCopy.unqueue))
    expect(rows()).toHaveLength(2)
    expect(region()).toHaveTextContent(workListCopy.all(2))
    expect(title(3)).toHaveFocus()
    await user.click(inRow(3, readerCopy.dismiss))
    expect(title(1)).toHaveFocus()
    await user.click(inRow(1, listCopy.unqueue))
    expect(screen.getByRole('heading', { level: 1, name: PAGE_NAMES.library })).toHaveFocus()
    expect(region()).toHaveTextContent(emptyCopy.queued.text)
    await settle()
    expect(screen.getByRole('heading', { level: 1, name: PAGE_NAMES.library })).toHaveFocus()
  })

  it('comes back to its place after an undo, without the focus', async () => {
    fill(3)
    const { user } = await show()
    await user.click(inRow(2, readerCopy.dismiss))
    await settle()
    act(() => title(1).focus())
    fireEvent.click(undo())
    await settle()
    expect(rows().map((row) => row.textContent?.slice(0, 6))).toEqual([
      'Work 1',
      'Work 2',
      'Work 3'
    ])
    expect(region()).toHaveTextContent(workListCopy.all(3))
    expect(title(1)).toHaveFocus()
  })

  it('comes back with its number when the change was not stored', async () => {
    fill(3)
    const { user } = await show()
    reader.library.change.auto = null
    await user.click(inRow(2, listCopy.unqueue))
    expect(region()).toHaveTextContent(workListCopy.all(2))
    await act(async () => {
      reader.library.change.last.reply(
        reader.library.reply({ result: 'failed', problem: 'storage' } as const)
      )
      await flush()
    })
    expect(region()).toHaveTextContent(workListCopy.all(3))
    expect(title(3)).toHaveFocus()
    expect(reader.library.list.count).toBe(1)
  })

  it('leaves the next row alone when the click was a double click', async () => {
    fill(3, { saved: true })
    const { user } = await show('saved')
    await user.click(inRow(1, listCopy.unsave))
    fireEvent.click(inRow(2, listCopy.unsave), { detail: 2 })
    await settle()
    expect(reader.library.changes()).toHaveLength(1)
    expect(rows()).toHaveLength(2)
  })

  it('leaves the next row alone while Enter stays down', async () => {
    fill(2, { dismissed: true })
    const { user } = await show('dismissed')
    act(() => inRow(1, readerCopy.restore).focus())
    await user.keyboard('{Enter>4/}')
    await settle()
    expect(reader.library.changes()).toHaveLength(1)
    expect(pane()).toBeNull()
    expect(title(2)).toHaveFocus()
  })

  it('is only “restore” in the tab of the dismissed works', async () => {
    fill(2, { saved: true, dismissed: true })
    const { user } = await show('dismissed')
    expect(within(rows()[0]!).queryByRole('button', { name: listCopy.unsave })).toBeNull()
    await user.click(title(1))
    await user.click(inPane(readerCopy.restore))
    // The row leaves at once, and only the reader stays.
    expect(rows()).toHaveLength(1)
    await settle()
    expect(pane()).not.toBeNull()
    expect(rows()).toHaveLength(1)
    expect(region()).toHaveTextContent(workListCopy.all(1))
  })
})

describe('a work that is restored in its reader', () => {
  const restore = async (index: number) => {
    fireEvent.click(rowOf(index))
    await settle()
    fireEvent.click(inPane(readerCopy.restore))
    await settle()
  }

  it('still leads to the rows that were beside it', async () => {
    fill(4, { dismissed: true })
    await show('dismissed')
    await restore(2)
    fireEvent.click(inPane(readerCopy.next))
    expect(current()).toBe(keyOf(3))
    await restore(3)
    fireEvent.click(inPane(readerCopy.previous))
    expect(current()).toBe(keyOf(1))
    expect(inPane(readerCopy.previous)).toBeDisabled()
    expect(shownKeys()).toEqual([keyOf(1), keyOf(4)])
  })

  it('gives the focus to the next row when the reader closes', async () => {
    fill(3, { dismissed: true })
    const { user } = await show('dismissed')
    await user.click(title(2))
    await user.click(inPane(readerCopy.restore))
    await settle()
    await user.click(inPane(readerCopy.close))
    expect(title(3)).toHaveFocus()
  })

  it('leaves an empty tab and its reader, and then the title has the focus', async () => {
    fill(1, { dismissed: true })
    const { user } = await show('dismissed')
    await user.click(title(1))
    await user.click(inPane(readerCopy.restore))
    await settle()
    expect(rows()).toHaveLength(0)
    expect(region()).toHaveTextContent(emptyCopy.dismissed.text)
    expect(pane()).not.toBeNull()
    await user.click(inPane(readerCopy.close))
    expect(screen.getByRole('heading', { level: 1, name: PAGE_NAMES.library })).toHaveFocus()
  })

  it('comes back to its place with an undo, and the reader is still there', async () => {
    fill(3, { dismissed: true })
    await show('dismissed')
    await restore(2)
    fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
    await settle()
    expect(shownKeys()).toEqual([1, 2, 3].map(keyOf))
    expect(current()).toBe(keyOf(2))
    expect(region()).toHaveTextContent(workListCopy.all(3))
  })

  it('leads from the last row to the next page', async () => {
    fill(60, { dismissed: true })
    await show('dismissed')
    await restore(50)
    expect(shownKeys()).not.toContain(keyOf(50))
    fireEvent.click(inPane(readerCopy.next))
    await settle()
    expect(current()).toBe(keyOf(51))
  })
})

describe('the open work', () => {
  it('stays with its row until the reader closes, but is not counted', async () => {
    fill(60, { saved: true })
    const { user } = await show('saved')
    await user.click(title(2))
    await user.click(inPane(listCopy.unsave))
    await settle()
    expect(pane()).not.toBeNull()
    expect(rows()).toHaveLength(50)
    expect(region()).toHaveTextContent(workListCopy.shown(49, 59))
    await user.click(inPane(readerCopy.close))
    expect(rows()).toHaveLength(49)
    expect(title(3)).toHaveFocus()
    expect(region()).toHaveTextContent(workListCopy.shown(49, 59))
  })

  it('closes when it is dismissed, and an undo does not open it again', async () => {
    fill(3)
    const { user } = await show()
    await user.click(title(2))
    await user.click(inPane(readerCopy.focus))
    await user.click(inPane(readerCopy.more))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    expect(pane()).toBeNull()
    expect(screen.getByRole('navigation')).toBeVisible()
    expect(title(3)).toHaveFocus()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
    await settle()
    expect(rows()).toHaveLength(3)
    expect(pane()).toBeNull()
  })

  it('leads from the last row to the first one of the next page', async () => {
    fill(60)
    const { user } = await show()
    await user.click(title(50))
    const answer = reader.library.list.auto
    reader.library.list.auto = refuse
    await user.click(inPane(readerCopy.next))
    await settle()
    expect(title(50)).toHaveAttribute('aria-current', 'true')
    expect(region()).toHaveTextContent(workListCopy.moreFailed)
    expect(screen.getAllByText(workListCopy.moreFailed)).toHaveLength(2)
    reader.library.list.auto = answer
    await user.click(inPane(readerCopy.next))
    await settle()
    expect(title(51)).toHaveAttribute('aria-current', 'true')
    expect(rows()).toHaveLength(60)
  })

  it('stays when the user opened another one while the next page was read', async () => {
    fill(60)
    const { user } = await show()
    await user.click(title(50))
    reader.library.list.auto = null
    await user.click(inPane(readerCopy.next))
    await user.click(title(3))
    await act(async () => {
      const { args, reply } = reader.library.list.last
      reader.library.list.auto = null
      const entries = Array.from({ length: 10 }, (_, index) =>
        reader.library.entryOf(keyOf(51 + index))
      )
      expect(args.cursor).not.toBeNull()
      reply(
        reader.library.reply<Page>({
          entries,
          total: 60,
          others: 0,
          next: null,
          wikiReadable: true
        })
      )
      await flush()
    })
    expect(rows()).toHaveLength(60)
    expect(title(3)).toHaveAttribute('aria-current', 'true')
  })
})

describe('the list on another day', () => {
  it('F3: keeps its tab, filter, rows and reader, and shows what came in meanwhile', async () => {
    fill(120, { saved: true })
    const { user, command } = await show('saved')
    await user.click(button(TYPE_NAMES.paper))
    await settle()
    await user.click(button(workListCopy.more(50)))
    await settle()
    await user.click(title(80))
    act(() => command('show-today'))
    await settle()
    put(200, { saved: true })
    act(() => command('show-saved'))
    await settle()
    expect(screen.getByRole('tab', { name: TAB_NAMES.saved })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(button(TYPE_NAMES.paper)).toHaveAttribute('aria-pressed', 'true')
    expect(rows()).toHaveLength(100)
    expect(region()).toHaveTextContent(workListCopy.shown(100, 121))
    expect(title(80)).toHaveAttribute('aria-current', 'true')
    expect(pane()).not.toBeNull()
  })

  it('keeps its rows and says so when it cannot be read again', async () => {
    fill(2)
    const { user, command } = await show()
    act(() => command('show-today'))
    const answer = reader.library.list.auto
    reader.library.list.auto = refuse
    act(() => command('show-saved'))
    await settle()
    expect(rows()).toHaveLength(2)
    expect(region()).toHaveTextContent(workListCopy.stale)
    reader.library.list.auto = answer
    put(3)
    await user.click(button(workListCopy.retry))
    await settle()
    expect(rows()).toHaveLength(3)
    expect(region()).not.toHaveTextContent(workListCopy.stale)
  })

  it('says that something was not read, and offers to repeat it', async () => {
    fill(2)
    reader.library.projects.auto = refuse
    const { user } = await show()
    expect(rows()).toHaveLength(2)
    expect(region()).toHaveTextContent(listCopy.stateFailed)
    reader.library.projects.auto = () => reader.library.reply([])
    await user.click(button(listCopy.retry))
    await settle()
    expect(rows()).toHaveLength(2)
    expect(region()).not.toHaveTextContent(listCopy.stateFailed)
  })
})

it('starts the analysis of the row that has the focus by its command', async () => {
  fill(2)
  const { command } = await show()
  act(() => title(2).focus())
  act(() => command('analyze-selected'))
  await settle()
  expect(title(2)).toHaveAttribute('aria-current', 'true')
  expect(within(pane()!).getByRole('tab', { name: '分析' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})

it.each([
  ['is on its way', null],
  ['cannot be read', refuse]
])(
  'N3: a paper that is opened after another one is not read while its text %s',
  async (_n, answer) => {
    fill(2)
    for (const index of [1, 2]) {
      const externalId = `${id(index)}v1`
      const item = { id: `arxiv:${externalId}`, source: 'arxiv', title: `Work ${index}` }
      const text = { summary: 'Text', url: `https://arxiv.org/abs/${externalId}`, publishedAt: DAY }
      const version = savedVersion({ ...item, ...text } as unknown as ResearchItem, externalId)
      reader.library.put(keyOf(index), { versions: [version] })
    }
    const { user } = await show()
    await user.click(title(1))
    await settle()
    expect(reader.library.marks(keyOf(1)).read).toBe(true)
    reader.library.work.auto = answer
    await user.click(title(2))
    await settle()
    expect(title(2)).toHaveAttribute('aria-current', 'true')
    expect(reader.library.marks(keyOf(2)).read).toBe(false)
    if (answer) return
    await act(async () => {
      for (const call of reader.library.work.calls)
        call.reply(reader.library.recordReply(call.args))
      await flush()
    })
    expect(reader.library.marks(keyOf(2)).read).toBe(true)
  }
)

describe('late and lost answers', () => {
  it('an answer to an older filter is not shown', async () => {
    fill(2)
    const { user } = await show()
    reader.library.list.auto = null
    await user.click(button(TYPE_NAMES.code))
    const code = reader.library.list.last
    await user.click(button(TYPE_NAMES.paper))
    const paper = reader.library.list.last
    const page = (indexes: readonly number[]): Page => ({
      entries: indexes.map((index) => reader.library.entryOf(keyOf(index))),
      total: indexes.length,
      others: 0,
      next: null,
      wikiReadable: true
    })
    await act(async () => {
      paper.reply(reader.library.reply(page([1, 2])))
      await flush()
      code.reply(reader.library.reply(page([])))
      await flush()
    })
    expect(rows()).toHaveLength(2)
  })

  it('a page that was read while a row left has its number after the receipt', async () => {
    fill(120, { saved: true })
    const { user } = await show('saved')
    reader.library.change.auto = null
    await user.click(inRow(1, listCopy.unsave))
    // The next page is read before the library has stored the change.
    await user.click(button(workListCopy.more(50)))
    await settle()
    // Nobody knows whether the library had counted the row.
    expect(rows()).toHaveLength(99)
    expect(end()).toBe(workListCopy.more(50))
    await act(async () => {
      reader.library.finishChange()
      await flush()
    })
    expect(region()).toHaveTextContent(workListCopy.shown(100, 119))
  })

  it('a page that is older than a stored change is read again from the same place', async () => {
    fill(120, { saved: true })
    const { user } = await show('saved')
    const answer = reader.library.list.auto!
    let deliver = (): void => undefined
    reader.library.list.auto = async (request) => {
      // The library reads the page now, and its answer comes only after the change.
      const page: Reply<Page | 'expired'> = await answer(request)
      return new Promise((resolve) => (deliver = () => resolve(page)))
    }
    await user.click(button(workListCopy.more(50)))
    await settle()
    const { args } = reader.library.list.last
    reader.library.list.auto = answer
    await user.click(inRow(1, listCopy.unsave))
    await settle()
    const again = reader.library.list.count
    expect(rows()).toHaveLength(49)
    await act(async () => {
      deliver()
      await flush()
    })
    expect(reader.library.list.count).toBe(again + 1)
    expect(lists().at(-1)).toEqual(args)
    expect(rows()).toHaveLength(99)
    expect(region()).toHaveTextContent(workListCopy.shown(99, 119))
  })

  it('a row that was removed and marked again is read from the start', async () => {
    fill(60, { saved: true })
    const { user } = await show('saved')
    await user.click(title(1))
    await user.click(inPane(listCopy.unsave))
    await settle()
    await user.click(inPane(listCopy.save))
    await settle()
    await user.click(button(workListCopy.more(50)))
    await settle()
    expect(
      lists()
        .slice(-2)
        .map(({ cursor }) => cursor)
    ).toEqual([null, expect.any(String)])
    expect(rows()).toHaveLength(60)
    expect(region()).toHaveTextContent(workListCopy.all(60))
  })
})

it('shows titles as plain text, and an unknown title as unknown', async () => {
  reader.library.put(keyOf(1), {
    marks: { queued: true },
    entry: { title: { text: '<img src=x onerror=alert(1)> \u0007 x', from: 'item' } }
  })
  reader.library.put(keyOf(2), { marks: { queued: true } })
  await show()
  expect(region().querySelector('li img')).toBeNull()
  expect(rows()[0]).toHaveTextContent('<img src=x onerror=alert(1)>')
  expect(rows()[1]).toHaveTextContent(`${itemCopy.unknownTitle}，未读arXiv ${id(2)}`)
})

it('names the wiki status of a paper, and gives the row its menu', async () => {
  fill(1)
  const { user } = await show()
  expect(rows()[0]).toHaveTextContent(`arXiv ${id(1)}`)
  act(() => title(1).focus())
  await user.keyboard('{Shift>}{F10}{/Shift}')
  await user.click(
    within(screen.getByRole('menu', { name: readerCopy.rowMenu })).getByRole('menuitem', {
      name: readerCopy.dismiss
    })
  )
  await settle()
  expect(reader.library.marks(keyOf(1)).dismissed).toBe(true)
  expect(screen.getByRole('heading', { level: 1, name: PAGE_NAMES.library })).toHaveFocus()
})

describe('a library that is not ready', () => {
  const PROBLEMS: readonly LibraryProblem[] = [
    'busy',
    'backup',
    'old-data',
    'counts',
    'newer',
    'other'
  ]

  it.each(PROBLEMS)('says why: %s', async (problem) => {
    const fault = problem === 'old-data' ? ({ category: 'reader-json', count: 3 } as const) : null
    const failure = { phase: 'failed', problem, fault } as const
    reader.library.status = failure
    await show()
    expect(region()).toHaveTextContent(libraryCopy.notReady)
    expect(region()).toHaveTextContent(libraryProblem(failure))
    expect(region()).not.toHaveTextContent(emptyCopy.queued.heading)
    expect(within(region()).queryByRole('combobox')).toBeNull()
    const retries = within(region()).queryAllByRole('button', { name: libraryCopy.retry })
    expect(retries).toHaveLength(problem === 'newer' ? 0 : 1)
    // The projects of the navigation say it too, and a newer library has no such button anywhere.
    if (problem === 'newer')
      expect(screen.queryByRole('button', { name: libraryCopy.retry })).toBeNull()
  })

  it('has another text for every reason', () => {
    const texts = PROBLEMS.map((problem) =>
      libraryProblem({ phase: 'failed', problem, fault: { category: 'reader-json', count: 3 } })
    )
    expect(new Set(texts).size).toBe(PROBLEMS.length)
  })
})

describe('what the header gets of the list', () => {
  async function summaries() {
    const seen: WorkListSummary[] = []
    const { services } = renderWithServices(
      <WorkList
        view="saved"
        label={workListCopy.list}
        titleRef={{ current: null }}
        empty={emptyCopy.saved}
        header={(summary) => {
          seen.push(summary)
          return null
        }}
      />,
      fakeApi(reader)
    )
    await act(async () => {
      services.library.start()
      await flush()
    })
    return { services, seen }
  }

  it('is the total and the kind, also of the works that are not read yet', async () => {
    fill(60, { saved: true })
    const repository = itemKey('github:owner/name')
    reader.library.put(repository, { marks: { saved: true }, entry: { itemKind: 'repository' } })
    const { services, seen } = await summaries()
    expect(seen[0]).toEqual({ total: null, kind: 'unknown' })
    expect(rows()).toHaveLength(50)
    expect(seen.at(-1)).toEqual({ total: 61, kind: 'mixed' })
    const work = { key: keyOf(1), origin: { kind: 'work' }, label: '' } as const
    act(() => services.library.setMark(work, 'dismissed', true, 'user'))
    expect(seen.at(-1)).toEqual({ total: 60, kind: 'mixed' })
  })

  it('changes its kind when the last work that is no paper leaves, and back', async () => {
    fill(2, { saved: true })
    const key = itemKey('github:owner/name')
    reader.library.put(key, { marks: { saved: true }, entry: { itemKind: 'repository' } })
    const { services, seen } = await summaries()
    expect(seen.at(-1)).toEqual({ total: 3, kind: 'mixed' })
    const work = { key, origin: { kind: 'work' }, label: '' } as const
    await act(async () => {
      services.library.setMark(work, 'saved', false, 'user')
      await flush()
    })
    expect(seen.at(-1)).toEqual({ total: 2, kind: 'papers' })
    await act(async () => {
      await services.undo.run()
      await flush()
    })
    expect(seen.at(-1)).toEqual({ total: 3, kind: 'mixed' })
  })
})
