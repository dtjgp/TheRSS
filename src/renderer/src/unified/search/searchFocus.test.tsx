// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { recordCopy, searchCopy } from '../copy/search'
import { listCopy, PAGE_NAMES, paperNumber, shellCopy } from '../copy/common'
import { FakeMethod, FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { savedVersion } from '../paper/reading/savedVersion.testSupport'
import { resultsReply, sessionHit } from './search.testSupport'

/**
 * The search field, the record page, the shared reader and the menu commands together: where the
 * next key goes, and that it never reaches a paper behind the search.
 */
const discover = vi.hoisted(() => ({ open: vi.fn(), snapshot: { selectedSources: 22 } }))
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

const CREATED = '2026-12-19T12:00:00.000Z'
const item = (number: string, title: string): DashboardItem => ({
  id: `arxiv:${number}`,
  source: 'arxiv',
  kind: 'paper',
  title,
  summary: `Abstract of ${title}`,
  url: `https://arxiv.org/abs/${number}`,
  publishedAt: '2026-12-18T00:00:00.000Z',
  score: 1,
  triageState: 'saved',
  reasons: ['Summary matches “edge”']
})
/** A search knows the number of what it found, so its work is certain. */
const inSearch = (one: DashboardItem) => ({ ...one, externalId: one.id.slice('arxiv:'.length) })
const ALPHA = item('2601.00301v1', 'Alpha')
const BETA = item('2601.00302v1', 'Beta')
const alpha: LocalResearchTarget = { kind: 'discover', sessionId: 'session', itemId: ALPHA.id }
const BOTH = [sessionHit('2601.00301v1', 'Alpha'), sessionHit('2601.00302v1', 'Beta')]
const answer = (target: LocalResearchTarget): LocalResearchRecord | null => {
  if (target.kind === 'saved')
    return target.itemId === ALPHA.id ? { kind: 'saved', item: ALPHA } : null
  if (target.kind !== 'discover') return null
  return {
    kind: 'discover',
    itemId: target.itemId,
    snapshot: {
      ...{ id: 'session', intent: 'edge', createdAt: CREATED },
      items: [ALPHA, BETA].map(inSearch)
    }
  } as unknown as LocalResearchRecord
}

const SCOPES = Object.keys(searchCopy.scopes)
/** How often Tab is pressed from the field to the scope of the searches, and to the button below. */
const TO_RESULTS = SCOPES.indexOf('results') + 1
const TO_RETRY = SCOPES.length + 1

const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: searchCopy.search })
const popup = () => screen.queryByRole('listbox')
const option = (name: RegExp) => screen.getByRole('option', { name })
const button = (name: string) => screen.getByRole('button', { name })
const caret = () => [input().selectionStart, input().selectionEnd]
const record = () => document.querySelector<HTMLElement>('.tr-surface:not([hidden]) .tr-record')
const title = (name: string) => screen.findByRole('heading', { level: 1, name })

async function setup() {
  const records = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(answer)
  const reader = new FakeReader()
  const versions = [savedVersion(ALPHA, '2601.00301v1')]
  const { search: searches } = reader.library
  const reply = (hits: Parameters<typeof resultsReply>[1]) => resultsReply(reader.library, hits)
  searches.auto = () => reply(BOTH)
  const asked = () => searches.calls.map(({ args: { query, scope } }) => `${query} ${scope}`)
  reader.library.put(arxivKey('2601.00301'), { marks: { saved: true }, versions })
  /** Without the automatic “read” of the paper that was opened. */
  const chosen = () =>
    reader.library.changes().filter((sent) => sent.kind !== 'mark' || sent.by === 'user')
  const app = renderApp(reader, {
    getLocalResearch: (target) => records.invoke(target)
  })
  await act(flush)
  const { user } = app
  const send = (name: Parameters<typeof app.command>[0]) =>
    act(async () => {
      app.command(name)
      await flush()
    })
  /** From anywhere: the text is replaced and the results are there. */
  const find = async (text: string) => {
    await user.keyboard(`{Meta>}k{/Meta}${text}`)
    await waitFor(() => expect(option(/^Alpha/u)).toHaveAttribute('aria-selected', 'true'))
  }
  const tab = async (times: number) => {
    for (let time = 0; time < times; time++) await user.tab()
  }
  const openAlpha = async () => {
    await find('KV')
    await user.keyboard('{Enter}')
    await title('Alpha')
    await screen.findByRole('button', { name: listCopy.unsave })
  }
  return { ...app, asked, searches, reply, records, chosen, send, find, tab, openAlpha }
}

beforeEach(() => {
  discover.open.mockClear()
  document.execCommand = vi.fn(() => true)
})

it.each([
  [
    'is there',
    (last: { reply: (value: LocalResearchRecord | null) => void }) => last.reply(answer(alpha))
  ],
  ['is gone', (last: { reply: (value: null) => void }) => last.reply(null)],
  ['cannot be read', (last: { fail: () => void }) => last.fail()]
] as const)('a late record that %s leaves the focus in a new search', async (_name, settle) => {
  const { user, records, find, send, chosen } = await setup()
  await find('KV')
  records.auto = null
  await user.keyboard('{Enter}')
  expect(screen.getByRole('heading', { name: recordCopy.record })).toHaveFocus()
  await user.keyboard('{Meta>}k{/Meta}second query')
  input().setSelectionRange(3, 6)
  const { last } = records
  records.auto = answer
  await act(async () => {
    settle(last)
    await flush()
  })
  expect(screen.queryByText(recordCopy.loading)).toBeNull()
  expect(input()).toHaveFocus()
  expect(input()).toHaveValue('second query')
  expect(caret()).toEqual([3, 6])
  expect(popup()).toBeVisible()
  await send('dismiss-selected')
  expect(chosen()).toEqual([])
})

it('a late record takes the focus while the user waits for it', async () => {
  const { user, records, find, tab } = await setup()
  for (const [settle, heading] of [
    [() => records.last.reply(null), recordCopy.gone],
    [() => records.last.fail(), recordCopy.failed]
  ] as const) {
    await find('KV')
    records.auto = null
    await user.keyboard('{Enter}')
    await act(async () => {
      settle()
      await flush()
    })
    expect(screen.getByRole('heading', { name: heading })).toHaveFocus()
    records.auto = answer
  }
  // Reading again removes the button that was used.
  records.auto = null
  await tab(1)
  expect(button(recordCopy.retry)).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('heading', { name: recordCopy.record })).toHaveFocus()
})

it.each(['{Enter}', ' '])('search again with the key “%s” goes back to the field', async (key) => {
  const { user, searches, reply, tab, openAlpha, send, chosen } = await setup()
  await openAlpha()
  searches.auto = null
  await user.keyboard('{Meta>}k{/Meta}second')
  await waitFor(() => expect(searches.last.args.query).toBe('second'))
  await act(async () => searches.last.fail())
  const { count } = searches
  input().setSelectionRange(2, 4)
  await tab(TO_RETRY)
  expect(button(searchCopy.retry)).toHaveFocus()
  await user.keyboard(key)
  expect(input()).toHaveFocus()
  expect(input()).toHaveValue('second')
  expect(caret()).toEqual([2, 4])
  expect(searches.count).toBe(count + 1)
  await act(async () => searches.last.reply(reply(BOTH)))
  expect(input()).toHaveFocus()
  await send('dismiss-selected')
  await send('save-selected')
  expect(chosen()).toEqual([])
  await user.keyboard('{ArrowDown}')
  expect(option(/^Beta/u)).toHaveAttribute('aria-selected', 'true')
  // Only the list closes; the record stays.
  await user.keyboard('{Escape}')
  expect(popup()).toBeNull()
  expect(input()).toHaveValue('')
  expect(record()).toHaveTextContent('Alpha')
})

it('another scope pressed while the focus is on “search again” gives it to the field', async () => {
  const { user, searches, tab, openAlpha } = await setup()
  await openAlpha()
  searches.auto = null
  await user.keyboard('{Meta>}k{/Meta}second')
  await waitFor(() => expect(searches.last.args.query).toBe('second'))
  await act(async () => searches.last.fail())
  await tab(TO_RETRY)
  expect(button(searchCopy.retry)).toHaveFocus()
  await user.click(button(searchCopy.scopes.saved))
  expect(screen.queryByRole('button', { name: searchCopy.retry })).toBeNull()
  expect(input()).toHaveFocus()
  expect(popup()).toBeInTheDocument()
})

it('the last line pressed after a scope was chosen by key leaves the focus on the page', async () => {
  const { user, find, tab } = await setup()
  await user.click(button(PAGE_NAMES.discover))
  await find('KV')
  await tab(TO_RESULTS)
  await user.keyboard('{Enter}')
  await waitFor(() => expect(option(/^Alpha/u)).toHaveAttribute('aria-selected', 'true'))
  expect(button(searchCopy.scopes.results)).toHaveFocus()
  await user.click(option(/在 22 个来源中检索/u))
  expect(discover.open).toHaveBeenCalledExactlyOnceWith('KV', true)
  expect(await title(PAGE_NAMES.discover)).toHaveFocus()
})

it('comes back to the field and its results after a scope by key and a press on a row', async () => {
  const { user, find, tab } = await setup()
  await find('KV')
  await tab(TO_RESULTS)
  await user.keyboard('{Enter}')
  expect(button(searchCopy.scopes.results)).toHaveFocus()
  await waitFor(() => expect(option(/^Alpha/u)).toHaveAttribute('aria-selected', 'true'))
  await user.click(option(/^Beta/u))
  await title('Beta')
  await user.click(button(shellCopy.back))
  expect(input()).toHaveFocus()
  expect(input()).toHaveValue('KV')
  expect(button(searchCopy.scopes.results)).toHaveAttribute('aria-pressed', 'true')
  await waitFor(() => expect(option(/^Beta/u)).toHaveAttribute('aria-selected', 'true'))
})

it('opens another record from an open one, and one step leads back', async () => {
  const { user, openAlpha, find } = await setup()
  await openAlpha()
  await find('second')
  await user.keyboard('{ArrowDown}{Enter}')
  await title('Beta')
  expect(record()).toHaveTextContent(paperNumber('2601.00302'))
  expect(record()).toHaveTextContent('摘要包含“edge”')
  expect(record()).not.toHaveTextContent('Alpha')
  expect(record()).not.toHaveTextContent('2601.00301')
  await user.click(button(shellCopy.back))
  expect(record()).toBeNull()
  expect(screen.queryByRole('button', { name: shellCopy.back })).toBeNull()
  expect(input()).toHaveFocus()
  // A local record never starts a search in the sources.
  expect(discover.open).not.toHaveBeenCalled()
})

it('keeps the newer record when the reply for the older one comes last', async () => {
  const { user, records, find } = await setup()
  await find('KV')
  records.auto = null
  await user.keyboard('{Enter}')
  const older = records.last
  expect(older.args).toEqual(alpha)
  records.auto = answer
  await find('second')
  await user.keyboard('{ArrowDown}{Enter}')
  const heading = await title('Beta')
  await act(async () => {
    older.reply(answer(alpha))
    await flush()
  })
  expect(heading).toBeVisible()
  expect(heading).toHaveFocus()
  expect(within(record()!).queryByText('Alpha')).toBeNull()
  await user.click(button(shellCopy.back))
  expect(record()).toBeNull()
  expect(discover.open).not.toHaveBeenCalled()
})

describe('back from the second record', () => {
  /** The first search chose Beta in one scope; the second one opened Alpha in another. */
  const openBoth = async () => {
    const f = await setup()
    const { user, find, tab } = f
    const opener = button(PAGE_NAMES.discover)
    act(() => opener.focus())
    await find('first')
    await tab(TO_RESULTS)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(option(/^Alpha/u)).toHaveAttribute('aria-selected', 'true'))
    await user.click(option(/^Beta/u))
    await title('Beta')
    await find('second')
    await user.click(button(searchCopy.scopes.all))
    await waitFor(() => expect(option(/^Alpha/u)).toHaveAttribute('aria-selected', 'true'))
    await user.click(option(/^Alpha/u))
    await title('Alpha')
    return { ...f, opener }
  }
  const pressed = () =>
    within(screen.getByRole('group', { name: searchCopy.scope })).getByRole('button', {
      pressed: true
    })

  it('shows the first search, also when a reply for a later one comes last', async () => {
    const { user, asked, searches, reply, opener } = await openBoth()
    searches.auto = null
    await user.keyboard('{Meta>}k{/Meta}third')
    await waitFor(() => expect(asked().at(-1)).toBe('third all'))
    const late = searches.last
    const { length } = asked()
    await user.click(button(shellCopy.back))
    expect(record()).toBeNull()
    expect(input()).toHaveFocus()
    expect(input()).toHaveValue('first')
    expect(pressed()).toHaveTextContent(searchCopy.scopes.results)
    await act(async () => {
      late.reply(reply([]))
      await flush()
    })
    expect(screen.getByText(searchCopy.pending)).toBeVisible()
    await act(async () => {
      searches.last.reply(reply(BOTH))
      await flush()
    })
    expect(option(/^Beta/u)).toHaveAttribute('aria-selected', 'true')
    expect(input()).toHaveFocus()
    expect(asked().slice(length)).toEqual(['first results'])
    expect(discover.open).not.toHaveBeenCalled()
    // Escape leads to the control that had the focus before the first search.
    await user.keyboard('{Escape}')
    expect(opener).toHaveFocus()
  })

  it('keeps the field and the list when the chosen row is gone', async () => {
    const { user, searches, reply } = await openBoth()
    searches.auto = () => reply([])
    await user.click(button(shellCopy.back))
    expect(await screen.findByText(searchCopy.none)).toBeVisible()
    expect(input()).toHaveFocus()
    expect(input()).toHaveValue('first')
    expect(popup()).toBeInTheDocument()
  })

  it('does not bring the first search back after another page', async () => {
    const { user, asked } = await openBoth()
    await user.click(screen.getByRole('button', { name: /^今日/u }))
    expect(record()).toBeNull()
    const { length } = asked()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(input()).toHaveValue('second')
    expect(asked().slice(length)).toEqual(['second all'])
  })
})
