// @vitest-environment jsdom

import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibrarySearch, Reply } from '../../../../shared/library'
import type { AppServices } from '../app/services'
import { searchCopy } from '../copy/search'
import { PAGE_NAMES, readerCopy, shellCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { FIRST } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { resultsReply, sessionHit } from './search.testSupport'

/** The discover page belongs to another step; the box needs its number and its one function. */
const discover = vi.hoisted(() => ({
  open: vi.fn(),
  snapshot: { selectedSources: 22 as number | null }
}))
vi.mock('../discover/discoverController', () => ({
  createDiscoverController: () => ({
    subscribe: () => () => undefined,
    getSnapshot: () => discover.snapshot,
    open: discover.open
  })
}))
vi.mock('../discover/DiscoverPage', () => ({
  DiscoverPage: () => <h1 tabIndex={-1}>{PAGE_NAMES.discover}</h1>
}))

const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', async (original) => {
  const real = await original<typeof import('../commands/useAppCommands')>()
  return {
    useAppCommands: (services: AppServices) => {
      seen.services = services
      real.useAppCommands(services)
    }
  }
})

const TITLE = 'Same title in two searches'
const ONE = sessionHit('2601.00301v1', TITLE, 'session-1')
const TWO = sessionHit('2601.00302v1', TITLE, 'session-2')

const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: searchCopy.search })
const options = () => within(screen.getByRole('listbox')).getAllByRole('option')
const option = (name: string | RegExp) => screen.getByRole('option', { name })
const popup = () => screen.queryByRole('listbox')
const selected = () => options().filter((row) => row.getAttribute('aria-selected') === 'true')
const active = () => document.getElementById(input().getAttribute('aria-activedescendant') ?? '')
const lastLine = (text = 'KV') => searchCopy.discover(text, 22)

function setup(answers = true, reader = new FakeReader()) {
  const { library } = reader
  const { search } = library
  const reply = (hits: Parameters<typeof resultsReply>[1], more = false) =>
    resultsReply(library, hits, { more })
  search.auto = answers ? () => reply([ONE, TWO]) : null
  const asked = () => search.calls.map(({ args: { query, scope } }) => [query, scope])
  const answer = (given: Reply<LibrarySearch>) =>
    act(async () => {
      search.last.reply(given)
      await flush()
    })
  const getLocalResearch = vi.fn(() => Promise.resolve(null))
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const app = renderApp(reader, { getLocalResearch })
  const row = () => screen.findByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })
  const type = async (text = 'KV') => {
    await app.user.click(input())
    await app.user.type(input(), text)
  }
  const ready = () => waitFor(() => expect(selected()).toHaveLength(1))
  return { ...app, library, search, reply, asked, answer, getLocalResearch, open, row, type, ready }
}

beforeEach(() => {
  discover.open.mockClear()
  discover.snapshot = { selectedSources: 22 }
})

describe('opening and closing', () => {
  it('has one field; Command-K and the menu command focus it, select its text and open the list', async () => {
    const { user, command, row, type } = setup()
    expect(document.querySelectorAll('header input')).toHaveLength(1)
    expect(input()).toHaveAttribute('placeholder', searchCopy.placeholder)
    expect(input()).toHaveAttribute('maxlength', '200')
    await type()
    for (const open of [
      () => user.keyboard('{Meta>}k{/Meta}'),
      async () => act(() => command('open-local-search'))
    ]) {
      act(() => screen.getByRole('button', { name: PAGE_NAMES.settings }).focus())
      expect(popup()).toBeNull()
      await open()
      expect(input()).toHaveFocus()
      expect([input().selectionStart, input().selectionEnd]).toEqual([0, 2])
      expect(popup()).toBeVisible()
      expect(input()).toHaveAttribute('aria-expanded', 'true')
    }
    // It also selects the text when the field has the focus already.
    input().setSelectionRange(1, 1)
    await user.keyboard('{Meta>}k{/Meta}')
    expect(input().selectionEnd).toBe(2)
    expect(await row()).toBeVisible()
  })

  it.each([
    { key: 'k' },
    { key: 'k', metaKey: true, shiftKey: true },
    { key: 'k', metaKey: true, altKey: true },
    { key: 'k', metaKey: true, isComposing: true },
    { key: 'j', metaKey: true }
  ])('ignores %j', (key) => {
    setup()
    fireEvent.keyDown(document.body, key)
    expect(input()).not.toHaveFocus()
  })

  it('leaves Control-K to the text fields of macOS and uses it elsewhere', () => {
    setup()
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('(Macintosh)')
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    expect(input()).not.toHaveFocus()
    agent.mockReturnValue('(X11; Linux x86_64)')
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    expect(input()).toHaveFocus()
    agent.mockRestore()
  })

  it('does nothing while a dialog is open', async () => {
    const { user, command, row } = setup()
    await row()
    const { openDialog } = seen.services as AppServices
    act(() => openDialog({ label: () => 'Preview', render: () => null }))
    const dialog = await screen.findByRole('dialog')
    await user.keyboard('{Meta>}k{/Meta}')
    act(() => command('open-local-search'))
    expect(popup()).toBeNull()
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
  })

  it('Escape clears the text, closes the list and gives the focus back', async () => {
    const { user, row, ready } = setup()
    const before = await row()
    before.focus()
    await user.keyboard('{Meta>}k{/Meta}KV')
    await ready()
    await user.keyboard('{Escape}')
    expect(popup()).toBeNull()
    expect(input()).toHaveValue('')
    expect(before).toHaveFocus()
    // Without such a control the focus goes to the title of the page.
    before.blur()
    await user.keyboard('{Meta>}k{/Meta}{Escape}')
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('Escape closes the list only and leaves the open paper', async () => {
    const { user, row } = setup()
    await user.click(await row())
    const paper = await screen.findByRole('region', { name: readerCopy.paperRegion })
    await user.keyboard('{Meta>}k{/Meta}{Escape}')
    expect(popup()).toBeNull()
    expect(paper).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: readerCopy.paperRegion })).toBeNull()
  })

  it('closes when the user goes elsewhere, and keeps the text', async () => {
    const { user, type, ready } = setup()
    await type()
    await ready()
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
    expect(popup()).toBeNull()
    expect(input()).toHaveValue('KV')
  })

  it('stays open while the window is in the background', async () => {
    const { type, ready } = setup()
    await type()
    await ready()
    // The element stays the active one when the whole window loses the focus.
    fireEvent.blur(input())
    expect(popup()).toBeVisible()
  })

  it('does not answer Escape and Enter while text is composed', async () => {
    const { type, ready, getLocalResearch } = setup()
    await type()
    await ready()
    fireEvent.keyDown(input(), { key: 'Escape', isComposing: true })
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 })
    expect(input()).toHaveValue('KV')
    expect(popup()).toBeVisible()
    expect(getLocalResearch).not.toHaveBeenCalled()
  })

  it('searches the composed text once, after the composition', async () => {
    const { user, search, asked } = setup()
    await user.click(input())
    fireEvent.compositionStart(input())
    const change = createEvent.input(input(), { target: { value: 'huan cun' }, isComposing: true })
    fireEvent(input(), change)
    await act(() => new Promise((done) => setTimeout(done, 300)))
    expect(search.count).toBe(0)
    fireEvent(input(), createEvent.input(input(), { target: { value: '缓存' }, isComposing: true }))
    fireEvent.compositionEnd(input())
    await waitFor(() => expect(asked()).toEqual([['缓存', 'all']]))
  })
})

describe('results', () => {
  it('describes equal titles apart and opens the chosen record inside the application', async () => {
    const { user, type, ready, getLocalResearch, open } = setup()
    await type()
    await ready()
    expect(selected()).toEqual([option(/2601\.00301/u)])
    expect(active()).toBe(selected()[0])
    expect(options().at(-1)).toHaveAccessibleName(lastLine())
    await user.keyboard('{ArrowDown}')
    expect(selected()).toEqual([option(/2601\.00302/u)])
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(getLocalResearch).toHaveBeenCalledExactlyOnceWith({
        kind: 'discover',
        sessionId: 'session-2',
        itemId: 'arxiv:2601.00302v1'
      } as never)
    )
    expect(open).not.toHaveBeenCalled()
    expect(discover.open).not.toHaveBeenCalled()
    expect(popup()).toBeNull()
    expect(document.activeElement).not.toBe(input())
  })

  it('comes back with text, scope and results, and with the focus in the field', async () => {
    const { user, row, ready } = setup()
    const before = await row()
    before.focus()
    await user.keyboard('{Meta>}k{/Meta}KV')
    await ready()
    await user.click(screen.getByRole('button', { name: searchCopy.scopes.results }))
    await ready()
    await user.click(option(/2601\.00302/u))
    await user.click(await screen.findByRole('button', { name: shellCopy.back }))
    expect(input()).toHaveFocus()
    expect(input()).toHaveValue('KV')
    expect(screen.getByRole('button', { name: searchCopy.scopes.results })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(options()).toHaveLength(3)
    await waitFor(() => expect(selected()[0]).toHaveTextContent('2601.00302'))
    // Escape still knows the control from before the search.
    await user.keyboard('{Escape}')
    expect(before).toHaveFocus()
  })

  it('does nothing on Enter before the reply, also not a search in the sources', async () => {
    const { user, type, search, reply, answer, getLocalResearch } = setup(false)
    await type()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(screen.getByText(searchCopy.pending)).toBeVisible()
    await waitFor(() => expect(search.count).toBe(1))
    await user.keyboard('{ArrowDown}{Enter}')
    expect(discover.open).not.toHaveBeenCalled()
    expect(getLocalResearch).not.toHaveBeenCalled()
    await answer(reply([]))
    expect(screen.getByText(searchCopy.none)).toBeVisible()
    await user.keyboard('{Enter}')
    expect(discover.open).not.toHaveBeenCalled()
  })

  it('cannot open an old result after another scope was chosen', async () => {
    const { user, type, ready, search, asked, reply, answer, getLocalResearch } = setup()
    await type()
    await ready()
    search.auto = null
    await user.click(screen.getByRole('button', { name: searchCopy.scopes.analyses }))
    expect(input()).toHaveFocus()
    const old = option(/2601\.00301/u)
    expect(old).toHaveAttribute('aria-disabled', 'true')
    await user.click(old)
    await user.keyboard('{Enter}')
    expect(getLocalResearch).not.toHaveBeenCalled()
    expect(asked().at(-1)).toEqual(['KV', 'analyses'])
    await answer(reply([ONE], true))
    expect(screen.getByText(searchCopy.truncated(false))).toBeVisible()
  })

  it.each([['Enter'], ['click']])(
    'searches the sources once from the last line: %s',
    async (by) => {
      const { user, type, ready, container } = setup()
      await type(' KV cache ')
      await ready()
      if (by === 'click') await user.click(option(lastLine('KV cache')))
      else await user.keyboard('{ArrowUp}{Enter}')
      expect(discover.open).toHaveBeenCalledExactlyOnceWith('KV cache', true)
      expect(container.querySelector('.tr-surface:not([hidden]) h1')).toHaveTextContent(
        PAGE_NAMES.discover
      )
      expect(input()).toHaveValue('')
      expect(popup()).toBeNull()
      expect(screen.getByRole('heading', { name: PAGE_NAMES.discover })).toHaveFocus()
    }
  )

  it('names no number of sources before they were read', async () => {
    discover.snapshot = { selectedSources: null }
    const { type, ready } = setup()
    await type()
    await ready()
    expect(option('到发现页检索“KV”')).toBeVisible()
  })

  it('says what is missing: characters, records, or an answer', async () => {
    const { user, type, search, reply, answer } = setup(false)
    await user.click(input())
    expect(screen.getByText(searchCopy.tooShort)).toBeVisible()
    expect(within(popup()!).queryByRole('option')).toBeNull()
    await type('K')
    expect(screen.getByText(searchCopy.tooShort)).toBeVisible()
    await user.keyboard('V')
    await waitFor(() => expect(search.count).toBe(1))
    await act(async () => search.last.fail())
    expect(screen.getByText(searchCopy.failed)).toBeVisible()
    expect(document.body).not.toHaveTextContent('SQLITE')
    await user.click(screen.getByRole('button', { name: searchCopy.retry }))
    expect(input()).toHaveFocus()
    expect(search.count).toBe(2)
    await answer(reply([ONE], true))
    expect(screen.getByText(searchCopy.truncated(true))).toBeVisible()
  })

  it('leaves arrows with a modifier to the text, and takes them from the scopes', async () => {
    const { user, type, ready } = setup()
    await type()
    await ready()
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}')
    expect(selected()).toEqual([option(/2601\.00301/u)])
    await user.tab()
    expect(screen.getByRole('button', { name: searchCopy.scopes.all })).toHaveFocus()
    expect(popup()).toBeVisible()
    await user.keyboard('{ArrowDown}')
    expect(input()).toHaveFocus()
    expect(selected()).toEqual([option(/2601\.00302/u)])
  })
})
