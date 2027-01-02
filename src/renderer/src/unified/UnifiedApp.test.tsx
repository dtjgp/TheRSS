// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PAGE_NAMES, readerCopy, shellCopy, type PageId } from './copy/common'
import { FakeReader, flush } from './today/fakeReader.testSupport'
import { FIRST } from './today/today.testSupport'
import { renderApp } from './unifiedApp.testSupport'

// These files belong to other steps, which replace the placeholders.
vi.mock('./weekly/WeeklyPage', () => ({ WeeklyPage: () => <h1>{PAGE_NAMES.weekly}</h1> }))
vi.mock('./discover/DiscoverPage', () => ({ DiscoverPage: () => <h1>{PAGE_NAMES.discover}</h1> }))
vi.mock('./search/SearchBox', () => ({ SearchBox: () => <p>Search box</p> }))
vi.mock('./commands/useAppCommands', () => ({ useAppCommands: () => undefined }))

afterEach(() => vi.restoreAllMocks())

const navigation = () => within(screen.getByRole('navigation', { name: shellCopy.navigation }))
const row = (arxivId: string) =>
  screen.findByRole('button', { name: new RegExp(`^Paper ${arxivId}`, 'u') })

it('starts on today with the unread number of the newest edition', async () => {
  const { user } = renderApp()
  const today = await navigation().findByRole('button', { name: shellCopy.todayWithUnread(2) })
  expect(today).toHaveAttribute('aria-current', 'page')
  await user.click(await row(FIRST))
  expect(
    await navigation().findByRole('button', { name: shellCopy.todayWithUnread(1) })
  ).toBeVisible()
})

it('has one visible page for every entry of the navigation, and for the settings', async () => {
  const { user, container } = renderApp()
  for (const page of ['weekly', 'discover', 'library', 'statistics'] as const) {
    await user.click(navigation().getByRole('button', { name: PAGE_NAMES[page] }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(PAGE_NAMES[page])
    expect(container.querySelectorAll('.tr-surface:not([hidden])')).toHaveLength(1)
    expect(screen.getByRole('button', { name: PAGE_NAMES[page] })).toHaveAttribute(
      'aria-current',
      'page'
    )
  }
  const settings = screen.getByRole('button', { name: PAGE_NAMES.settings })
  await user.click(settings)
  expect(settings).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getAllByRole('tab')).toHaveLength(5)
  expect(within(container.querySelector('header')!).getByText('Search box')).toBeVisible()
})

it('closes the paper on leaving today and shows the same edition on return', async () => {
  const { user, reader } = renderApp()
  await user.click(await row(FIRST))
  await screen.findByRole('region', { name: readerCopy.paperRegion })
  await user.click(navigation().getByRole('button', { name: PAGE_NAMES.library }))
  await user.click(navigation().getByRole('button', { name: /^今日/u }))
  expect(await row(FIRST)).toBeVisible()
  expect(screen.queryByRole('region', { name: readerCopy.paperRegion })).toBeNull()
  expect(reader.report.calls.map(({ args }) => args.arxivId ?? null)).toEqual([null, FIRST])
})

it('maps the menu commands and ignores the others', async () => {
  const { command, listeners, unmount } = renderApp()
  const title = () => screen.getByRole('heading', { level: 1 }).textContent
  const expected: readonly (readonly [Parameters<typeof command>[0], PageId])[] = [
    ['show-discover', 'discover'],
    ['show-saved', 'library'],
    ['show-analytics', 'statistics'],
    ['open-settings', 'settings']
  ]
  for (const [name, page] of expected) {
    act(() => command(name))
    expect(title()).toBe(PAGE_NAMES[page])
  }
  for (const name of ['open-local-search', 'save-selected'] as const) act(() => command(name))
  expect(title()).toBe(PAGE_NAMES.settings)
  unmount()
  expect(listeners.size).toBe(0)
})

it('collapses the navigation from the menu button', async () => {
  const { user, container } = renderApp()
  const toggle = screen.getByRole('button', { name: shellCopy.toggleNavigation })
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).not.toHaveAttribute('aria-pressed')
  expect(container.firstChild).toHaveClass('tr-frame--collapsed')
})

it('leaves no space for window buttons on other systems', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64)')
  expect(renderApp().container.firstChild).toHaveClass('tr-frame--no-window-buttons')
})

it('keeps the space for window buttons on macOS', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)')
  expect(renderApp().container.firstChild).not.toHaveClass('tr-frame--no-window-buttons')
})

it('announces the copied number, and the newest message replaces the older one', async () => {
  const { user } = renderApp()
  await user.click(await row(FIRST))
  const copy = async () => {
    await user.click(await screen.findByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.copyNumber }))
  }
  await copy()
  expect(await screen.findByText(readerCopy.numberCopied)).toBeVisible()
  expect(await navigator.clipboard.readText()).toBe(FIRST)
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
  await copy()
  expect(await screen.findByText(readerCopy.numberNotCopied)).toBeVisible()
  expect(screen.queryByText(readerCopy.numberCopied)).toBeNull()
  const message = screen.getByText(readerCopy.numberNotCopied).parentElement!
  await user.click(within(message).getByRole('button', { name: shellCopy.closeMessage }))
  await waitFor(() => expect(screen.queryByText(readerCopy.numberNotCopied)).toBeNull())
})

it('asks for changes of other processes when the window has the focus again', async () => {
  const reader = new FakeReader()
  const { unmount } = renderApp(reader)
  await row(FIRST)
  await act(flush)
  const star = () => screen.getAllByRole('button', { name: /^(?:取消)?收藏$/u })[0]!
  expect(star()).toHaveAccessibleName('收藏')
  reader.library.changeOutside(() => reader.mark({ [FIRST]: { saved: true } }))
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
    await flush()
  })
  expect(star()).toHaveAccessibleName('取消收藏')
  unmount()
  const { count } = reader.library.open
  window.dispatchEvent(new Event('focus'))
  expect(reader.library.open.count).toBe(count)
})

it('reports a refused write without the raw error', async () => {
  const reader = new FakeReader()
  reader.library.change.auto = () =>
    Promise.reject(new Error('SQLITE_IOERR /Users/someone/private'))
  const { user, container } = renderApp(reader)
  await row(FIRST)
  await act(flush)
  await user.click(screen.getAllByRole('button', { name: '收藏' })[0]!)
  expect(await screen.findByText('没有保存。请重试。')).toBeVisible()
  expect(container).not.toHaveTextContent('SQLITE')
})
