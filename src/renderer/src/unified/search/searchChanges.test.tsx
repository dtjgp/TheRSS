// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibrarySearch, WorkVersion } from '../../../../shared/library'
import { arxivKey, uuid, type FakeWork } from '../app/fakeLibrary.testSupport'
import { searchCopy } from '../copy/search'
import { PAGE_NAMES, shellCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { INDEX_PAUSE } from './searchController'

/** The list, the page or the reader changes while the user does nothing with the mouse. */
const discover = vi.hoisted(() => ({ open: vi.fn(), snapshot: { selectedSources: 22 } }))
vi.mock('../discover/discoverController', () => ({
  createDiscoverController: () => ({
    subscribe: () => () => undefined,
    getSnapshot: () => discover.snapshot,
    open: discover.open
  })
}))
vi.mock('../discover/DiscoverPage', () => ({ DiscoverPage: () => <h1 tabIndex={-1}>发现</h1> }))

const DAILY = arxivKey('2612.24109')
const SAVED = arxivKey('2601.00001')
const OTHER = arxivKey('2601.00002')
const DAY = '2026-12-20'
const RUNNING: LibrarySearch['index'] = { state: 'running', done: 1, total: 8 }
const DONE: LibrarySearch['index'] = { state: 'done', done: 8, total: 8 }

const version = (number: string, title: string): WorkVersion => ({
  itemId: `arxiv:${number}`,
  source: 'arxiv',
  externalId: number,
  title,
  authors: ['Someone'],
  summary: 'An abstract',
  url: `https://arxiv.org/abs/${number}`,
  publishedAt: '2026-12-18T00:00:00.000Z',
  obtainedAt: '2026-12-18T00:00:00.000Z',
  about: false,
  saved: true
})
const saved = (number: string, title: string): Partial<FakeWork> => ({
  versions: [version(number, title)],
  entry: { title: { text: title, from: 'item' } },
  marks: { saved: true, queued: false, read: false, dismissed: false }
})

const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: searchCopy.search })
const popup = () => screen.queryByRole('listbox')
const option = (name: RegExp) => within(popup()!).getByRole('option', { name })
const rows = () => [...(popup()?.querySelectorAll('[role="option"]') ?? [])]
const last = () => rows().at(-1)!
const selected = () => popup()?.querySelector('[aria-selected="true"]')
const message = () => document.querySelector<HTMLElement>('.tr-search-list [role="status"]')!
const shownTitle = () => document.querySelector('.tr-surface:not([hidden]) h1')

/** Two saved works, and a daily paper that the reports bring later. */
async function setup(prepare: (reader: FakeReader) => void = () => undefined) {
  const reader = new FakeReader()
  const { library } = reader
  library.index = RUNNING
  library.put(SAVED, saved('2601.00001v1', 'KV saved'))
  library.put(OTHER, saved('2601.00002v1', 'KV other'))
  library.put(DAILY, {
    editions: [DAY],
    entry: { title: { text: 'KV daily', from: { report: 'daily', date: DAY } } }
  })
  prepare(reader)
  const app = renderApp(reader)
  await act(flush)
  const find = async (text: string) => {
    await app.user.keyboard(`{Meta>}k{/Meta}${text}`)
    await waitFor(() => expect(message()).not.toHaveTextContent(searchCopy.pending))
  }
  await find('KV')
  /** The run ends, and the open list hears it by itself. */
  const finish = async () => {
    library.index = DONE
    await waitFor(() => expect(option(/^KV daily/u)).toBeVisible(), { timeout: 2 * INDEX_PAUSE })
  }
  return { ...app, library, find, finish }
}

/** The mouse button on what is below the pointer now. The pointer does not move for it. */
const clickInPlace = (element: Element) => fireEvent.click(element, { detail: 1 })
/** What is below the pointer wherever it is. */
const below = (find: () => Element | null) =>
  Object.assign(document, { elementFromPoint: vi.fn(find) })

afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
  discover.open.mockClear()
})

describe('R1: a mouse that did not move since the list changed', () => {
  it('opens nothing else that came below it, until it moves', async () => {
    const { user, finish } = await setup()
    await user.hover(option(/^KV saved/u))
    await finish()
    clickInPlace(option(/^KV daily/u))
    clickInPlace(option(/^KV daily/u))
    clickInPlace(option(/^KV other/u))
    expect(popup()).toBeInTheDocument()
    await user.hover(option(/^KV daily/u))
    clickInPlace(option(/^KV daily/u))
    expect(popup()).toBeNull()
    await waitFor(() => expect(shownTitle()).toHaveTextContent('KV daily'))
  })

  it('never searches the sources by such a click, but does after a move', async () => {
    const { user, finish } = await setup()
    await user.hover(option(/^KV other/u))
    await finish()
    clickInPlace(last())
    expect(discover.open).not.toHaveBeenCalled()
    expect(popup()).toBeInTheDocument()
    await user.hover(last())
    clickInPlace(last())
    expect(discover.open).toHaveBeenCalledExactlyOnceWith('KV', true)
  })

  it('still opens the row that it points at, wherever the row is now', async () => {
    const { user, finish } = await setup()
    await user.hover(option(/^KV saved/u))
    await finish()
    clickInPlace(option(/^KV saved/u))
    expect(popup()).toBeNull()
    await waitFor(() => expect(shownTitle()).toHaveTextContent('KV saved'))
  })

  it('presses no “try again” that came below it, and no row in the place of one', async () => {
    const { user, library, finish } = await setup()
    await user.hover(option(/^KV saved/u))
    const { auto } = library.search
    library.search.auto = null
    await waitFor(() => expect(library.search.count).toBe(2), { timeout: 2 * INDEX_PAUSE })
    await act(async () => library.search.last.fail())
    const retry = within(message()).getByRole('button', { name: searchCopy.retry })
    clickInPlace(retry)
    expect(library.search.count).toBe(2)
    library.search.auto = auto
    await user.click(retry)
    await finish()
    clickInPlace(option(/^KV daily/u))
    clickInPlace(last())
    expect(popup()).toBeInTheDocument()
    expect(discover.open).not.toHaveBeenCalled()
  })

  it('opens nothing after another scope was chosen with the keys', async () => {
    const { user, library } = await setup()
    library.putNotes(SAVED, ['About KV'])
    await user.hover(option(/^KV other/u))
    screen.getByRole('button', { name: searchCopy.scopes.notes }).focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(option(/^KV saved摘记/u)).toBeVisible())
    clickInPlace(option(/^KV saved摘记/u))
    clickInPlace(last())
    expect(popup()).toBeInTheDocument()
    expect(discover.open).not.toHaveBeenCalled()
  })

  it('opens the row that was selected with the keys and is below it', async () => {
    const { user, finish } = await setup()
    await user.hover(option(/^KV other/u))
    await finish()
    // The selection is somewhere else, so the row below the pointer was not chosen.
    below(() => option(/^KV daily/u))
    await user.keyboard('{ArrowDown}')
    expect(selected()).toHaveTextContent('KV other')
    clickInPlace(option(/^KV daily/u))
    expect(popup()).toBeInTheDocument()
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(selected()).toHaveTextContent('KV daily')
    clickInPlace(option(/^KV daily/u))
    expect(popup()).toBeNull()
  })

  it('opens the row that the user has scrolled to, but not one that came with a change', async () => {
    const { user, finish } = await setup()
    await user.hover(option(/^KV saved/u))
    const list = document.querySelector('.tr-search-results')!
    below(() => option(/^KV other/u))
    // The list moves by itself, too: to keep the selected row in view.
    fireEvent.scroll(list)
    clickInPlace(option(/^KV other/u))
    expect(popup()).toBeInTheDocument()
    fireEvent.wheel(list)
    fireEvent.scroll(list)
    await finish()
    below(() => option(/^KV daily/u))
    fireEvent.scroll(list)
    clickInPlace(option(/^KV daily/u))
    expect(popup()).toBeInTheDocument()
    clickInPlace(option(/^KV other/u))
    expect(popup()).toBeNull()
  })

  it('leaves the keyboard alone: Enter opens the selected row', async () => {
    const { user, finish } = await setup()
    await user.hover(option(/^KV other/u))
    await finish()
    expect(selected()).toHaveTextContent('KV saved')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(shownTitle()).toHaveTextContent('KV saved'))
  })
})

/** What was pointed at in an earlier question, or in another form of the same row. */
describe('Q1: a mouse that has pointed at another action', () => {
  const isStill = () => {
    expect(popup()).toBeInTheDocument()
    expect(discover.open).not.toHaveBeenCalled()
    expect(document.querySelector('.tr-record')).toBeNull()
  }
  const settled = () => waitFor(() => expect(message()).not.toHaveTextContent(searchCopy.pending))

  it('does not search the sources for new words, without closing the list', async () => {
    const { user } = await setup()
    await user.hover(last())
    await user.keyboard(' o')
    // Also while the answer is on its way: the last line has the new words at once.
    clickInPlace(last())
    isStill()
    await settled()
    clickInPlace(last())
    isStill()
    fireEvent.pointerMove(last())
    clickInPlace(last())
    expect(discover.open).toHaveBeenCalledExactlyOnceWith('KV o', true)
  })

  it.each(['KV', 'KV o'])(
    'does nothing in a list that was closed and opened with “%s”',
    async (text) => {
      const { user, find } = await setup()
      await user.hover(last())
      await user.keyboard('{Escape}')
      expect(popup()).toBeNull()
      await find(text)
      clickInPlace(last())
      isStill()
    }
  )

  it('opens no row of an earlier list, also when it is the same one', async () => {
    const { user, find } = await setup()
    await user.hover(option(/^KV saved/u))
    await user.keyboard('{Escape}')
    await find('KV')
    clickInPlace(option(/^KV saved/u))
    isStill()
    // The keys point at the row below the mouse again.
    below(() => option(/^KV other/u))
    await user.keyboard('{ArrowDown}')
    expect(selected()).toHaveTextContent('KV other')
    clickInPlace(option(/^KV other/u))
    expect(popup()).toBeNull()
  })

  it('does nothing after the return from a record, until it moves', async () => {
    const { user } = await setup()
    await user.click(option(/^KV saved/u))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(selected()).toHaveTextContent('KV saved'))
    clickInPlace(option(/^KV saved/u))
    clickInPlace(last())
    isStill()
  })

  it('does not search the sources after another scope was chosen with the keys', async () => {
    const { user } = await setup()
    await user.hover(last())
    screen.getByRole('button', { name: searchCopy.scopes.saved }).focus()
    await user.keyboard('{Enter}')
    await settled()
    clickInPlace(last())
    isStill()
  })

  const ANALYSIS = uuid(71)
  it.each([
    ['version', { origin: { kind: 'item', itemId: 'arxiv:2601.00001v2' } }],
    ['kind of content', { origin: { kind: 'work' } }],
    ['analysis', { kind: 'analysis', analysisId: ANALYSIS }]
  ])('does not open another %s of the same paper', async (_name, other) => {
    const { user, library } = await setup()
    const row = option(/^KV saved/u)
    await user.hover(row)
    const { auto } = library.search
    const { count } = library.search
    library.search.auto = async (args) => {
      const reply = await auto!(args)
      const groups = reply.value!.groups.map((group) => ({
        ...group,
        hits: group.hits.map((hit) =>
          'entry' in hit && hit.entry?.state.key === SAVED
            ? ({ ...hit, ...other } as typeof hit)
            : hit
        )
      }))
      return { ...reply, value: { ...reply.value!, groups } }
    }
    await waitFor(() => expect(library.search.count).toBeGreaterThan(count + 1), {
      timeout: 4 * INDEX_PAUSE
    })
    // It is the same line on the screen, and it stays selected.
    expect(option(/^KV saved/u)).toBe(row)
    expect(selected()).toBe(row)
    clickInPlace(row)
    isStill()
    await user.keyboard('{Enter}')
    expect(popup()).toBeNull()
  })

  it('can press “try again” in place again and again', async () => {
    const { user, library } = await setup()
    const { auto } = library.search
    library.search.auto = () => Promise.reject(new Error('Refused'))
    await user.click(screen.getByRole('button', { name: searchCopy.scopes.saved }))
    const retry = () => within(message()).getByRole('button', { name: searchCopy.retry })
    await waitFor(() => expect(retry()).toBeVisible())
    await user.hover(retry())
    for (let time = 0; time < 2; time++) {
      const { count } = library.search
      clickInPlace(retry())
      expect(library.search.count).toBe(count + 1)
      await waitFor(() => expect(retry()).toBeVisible())
    }
    library.search.auto = auto
    clickInPlace(retry())
    await waitFor(() => expect(option(/^KV saved/u)).toBeVisible())
  })
})

describe('R2: another page while the search is open', () => {
  const settle = () => act(() => new Promise((done) => setTimeout(done, 2 * INDEX_PAUSE)))

  it('closes the search, asks nothing more, and gives the focus to the page', async () => {
    const { user, library, command } = await setup()
    await user.click(screen.getByRole('button', { name: searchCopy.scopes.saved }))
    await act(flush)
    // A reply that is on its way changes nothing either.
    const { auto } = library.search
    library.search.auto = null
    const { count } = library.search
    await waitFor(() => expect(library.search.count).toBe(count + 1), { timeout: 2 * INDEX_PAUSE })
    const late = library.search.last
    act(() => command('show-analytics'))
    expect(popup()).toBeNull()
    expect(shownTitle()).toHaveTextContent(PAGE_NAMES.statistics)
    expect(shownTitle()).toHaveFocus()
    library.search.auto = auto
    late.reply(await auto!(late.args))
    await settle()
    expect(library.search.count).toBe(count + 1)
    expect(popup()).toBeNull()
    // The words and the scope are there for the next search.
    expect(input()).toHaveValue('KV')
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('button', { name: searchCopy.scopes.saved })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await waitFor(() => expect(library.search.last.args).toEqual({ query: 'KV', scope: 'saved' }))
  })

  it('also from a control of the list, and from a record to the page behind it', async () => {
    const { user, library, command } = await setup()
    await user.click(option(/^KV saved/u))
    await waitFor(() => expect(shownTitle()).toHaveTextContent('KV saved'))
    await user.keyboard('{Meta>}k{/Meta}{Tab}')
    expect(document.activeElement).toHaveTextContent(searchCopy.scopes.all)
    await act(flush)
    act(() => command('show-today'))
    expect(document.querySelector('.tr-record')).toBeNull()
    expect(popup()).toBeNull()
    expect(document.activeElement?.closest('.tr-surface')).not.toBeNull()
    const { count } = library.search
    await settle()
    expect(library.search.count).toBe(count)
  })

  it('also from one project to another one', async () => {
    const { user, library, services } = await setupProjects()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(popup()).toBeInTheDocument()
    act(() => services('Second'))
    expect(popup()).toBeNull()
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Second'))
    expect(library.search.count).toBeGreaterThan(0)
  })

  it('stays closed after the return from a record, with its words', async () => {
    const { user } = await setup()
    await user.click(option(/^KV saved/u))
    await waitFor(() => expect(shownTitle()).toHaveTextContent('KV saved'))
    await user.click(screen.getByRole('button', { name: shellCopy.back }))
    // This return is not another page: the search goes on where it was.
    expect(input()).toHaveFocus()
    await waitFor(() => expect(selected()).toHaveTextContent('KV saved'))
  })

  /** The page of the first project, and a way to another one that is no press of a button. */
  async function setupProjects() {
    const app = await setup(({ library }) => {
      library.putProject('First')
      library.putProject('Second')
    })
    await app.user.keyboard('{Escape}')
    const entry = (name: string) => screen.getByRole('button', { name })
    await app.user.click(entry('First'))
    return { ...app, services: (name: string) => entry(name).click() }
  }
})

describe('R3: a found note that is read late', () => {
  async function openLate() {
    const app = await setup(({ library }) => {
      library.index = DONE
      library.putNotes(SAVED, ['First', 'All about KV'])
    })
    const { library, user } = app
    library.work.auto = null
    const calls = () => library.work.calls
    await user.click(option(/^KV saved摘记/u))
    await act(flush)
    const arrive = async () => {
      for (const { reply } of calls()) reply(library.recordReply(SAVED))
      await act(flush)
      await waitFor(() =>
        expect(document.querySelector('[data-shown-note]')).toHaveTextContent('All about KV')
      )
      const line = document.querySelector('[data-shown-note]')!
      // It is in view in any case.
      expect(line.scrollIntoView).toHaveBeenCalled()
      return line
    }
    return { ...app, arrive }
  }

  it.each(['title', 'nothing'])('takes the focus from: %s', async (from) => {
    const { arrive } = await openLate()
    if (from === 'nothing') act(() => (document.activeElement as HTMLElement).blur())
    else expect(document.activeElement).toBe(shownTitle())
    expect(await arrive()).toHaveFocus()
  })

  it.each([
    ['the field of a new search', '{Meta>}k{/Meta}next', /^$/u],
    ['a scope of a new search', '{Meta>}k{/Meta}next{Tab}', /^全部$/u]
  ])('leaves the focus in %s', async (_name, keys, text) => {
    const { user, arrive } = await openLate()
    await user.keyboard(keys)
    const { activeElement } = document
    expect(activeElement).toHaveTextContent(text)
    await arrive()
    expect(document.activeElement).toBe(activeElement)
    expect(popup()).toBeInTheDocument()
  })

  it.each([shellCopy.back, '设置'])('leaves the focus on the button “%s”', async (name) => {
    const { arrive } = await openLate()
    const button = screen.getByRole('button', { name })
    act(() => button.focus())
    await arrive()
    expect(button).toHaveFocus()
  })

  it('leaves the focus on “try again” of a new search', async () => {
    const { user, library, arrive } = await openLate()
    const { auto } = library.search
    library.search.auto = null
    await user.keyboard('{Meta>}k{/Meta}')
    await waitFor(() => expect(library.search.count).toBeGreaterThan(1))
    await act(async () => library.search.last.fail())
    library.search.auto = auto
    const retry = within(message()).getByRole('button', { name: searchCopy.retry })
    act(() => retry.focus())
    await arrive()
    expect(retry).toHaveFocus()
  })
})
