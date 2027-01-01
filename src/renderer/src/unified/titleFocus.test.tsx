// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiscoverResultItem } from '../../../shared/discover'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../shared/localResearch'
import type { AppServices } from './app/services'
import { PAGE_NAMES, readerCopy } from './copy/common'
import { FakeMethod, FakeReader, flush } from './today/fakeReader.testSupport'
import { edition, FIRST, note, paper, report, SECOND, tokenFor } from './today/today.testSupport'
import { renderApp } from './unifiedApp.testSupport'
import { arxivKey } from './app/fakeLibrary.testSupport'
import { savedVersion } from './paper/reading/savedVersion.testSupport'

/** The frame, the panes and the menus are the real ones; the parts of other steps are small. */
const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('./commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
vi.mock('./search/SearchBox', () => ({ SearchBox: () => <input aria-label="Search" /> }))
vi.mock('./paper/reading/useReadingEntries', () => ({ useReadingEntries: () => [] }))
vi.mock('./wiki/useWikiEntries', () => ({ useWikiEntries: () => [] }))
vi.mock('./weekly/WeeklyPage', async () => ({
  WeeklyPage: (await import('./weekly.testSupport')).SmallWeeklyPage
}))
vi.mock('./discover/DiscoverPage', async () => {
  const { useState } = await import('react')
  const { ItemPane } = await import('./paper/ItemPane')
  return {
    DiscoverPage: () => {
      const [open, setOpen] = useState(false)
      return (
        <main>
          <h1 tabIndex={-1}>{PAGE_NAMES.discover}</h1>
          <button onClick={() => setOpen(true)}>Open the result</button>
          {open && <ItemPane item={ITEM} sessionId="session" onClose={() => undefined} />}
        </main>
      )
    }
  }
})
/** Like the real page, it waits with a title of its own and then shows the record. */
vi.mock('./search/RecordPage', async () => {
  const { useEffect, useRef, useState } = await import('react')
  const { useServices } = await import('./app/services')
  const { ItemPane } = await import('./paper/ItemPane')
  const Waiting = () => {
    const headingRef = useRef<HTMLHeadingElement>(null)
    useEffect(() => headingRef.current?.focus(), [])
    return (
      <h1 ref={headingRef} tabIndex={-1}>
        Record
      </h1>
    )
  }
  return {
    RecordPage: ({ target }: { readonly target: LocalResearchTarget }) => {
      const { api } = useServices()
      const [record, setRecord] = useState<LocalResearchRecord | null>(null)
      useEffect(() => void api.getLocalResearch(target).then(setRecord), [api, target])
      if (record?.kind !== 'saved') return <Waiting />
      return <ItemPane item={record.item} sessionId={null} onClose={() => undefined} />
    }
  }
})

const ITEM = {
  id: 'arxiv:2612.24109',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2612.24109v2',
  title: 'Found again',
  summary: 'Its abstract',
  url: 'https://arxiv.org/abs/2612.24109v2',
  publishedAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
  score: 1,
  reasons: [],
  saved: true
} as unknown as DiscoverResultItem
const SAVED = {
  kind: 'saved',
  item: { ...ITEM, title: 'Saved before' }
} as unknown as LocalResearchRecord
const SOURCE_DATE = '2026-12-17'

let reader: FakeReader
let records: FakeMethod<LocalResearchTarget, LocalResearchRecord | null>
const writeItem = vi.fn(() => Promise.reject(new Error('Not expected')))
const services = () => seen.services as AppServices
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const row = (id: string) => screen.findByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name })
const changedHeading = () =>
  screen.findByRole('heading', {
    name: new RegExp(`${readerCopy.changedHeading}|${readerCopy.weeklyChangedHeading}`, 'u')
  })
const search = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Search' })

beforeEach(() => {
  writeItem.mockClear()
  records = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(() => SAVED)
  reader = new FakeReader()
  // The opened paper is read already, so opening it writes nothing.
  reader.mark({ [FIRST]: { read: true } })
  const versions = [savedVersion({ ...ITEM, title: 'Saved before' }, ITEM.externalId)]
  reader.library.put(arxivKey('2612.24109'), { versions })
  reader.report.auto = ({ kind, date, arxivId }) =>
    report(
      edition({
        kind,
        papers: [paper(FIRST, kind === 'weekly' ? { sourceDate: SOURCE_DATE } : {}), paper(SECOND)],
        ...(date ? { date } : {}),
        ...(arxivId ? { note: note(arxivId) } : {})
      })
    )
})

type App = ReturnType<typeof renderApp>

async function start(): Promise<App> {
  const app = renderApp(reader, {
    getLocalResearch: records.invoke
  })
  await row(FIRST)
  await act(flush)
  return app
}

/** The user goes to the search field while a reply is missing. */
async function typeQuery({ user }: App): Promise<void> {
  await user.click(search())
  await user.type(search(), 'second query')
  search().setSelectionRange(2, 6)
}

function expectQueryKept(): void {
  expect(search()).toHaveFocus()
  expect(search()).toHaveValue('second query')
  expect([search().selectionStart, search().selectionEnd]).toEqual([2, 6])
  expect(reader.library.change.count).toBe(0)
}

/** Opens the first paper; its reply, which waits, says that the edition has changed. */
async function openChanging(app: App, kind: 'daily' | 'weekly'): Promise<() => Promise<void>> {
  if (kind === 'weekly') await app.user.click(button(PAGE_NAMES.weekly))
  const title = await row(FIRST)
  await act(flush)
  reader.report.auto = null
  await app.user.click(title)
  expect(await heading(new RegExp(FIRST, 'u'))).toHaveFocus()
  return () =>
    act(async () => {
      const changed = edition({ kind, papers: [paper(FIRST)], editionToken: tokenFor('b') })
      reader.report.last.reply(report(changed))
      await flush()
    })
}

/** Follows a source date; the daily edition waits. */
async function jump(app: App): Promise<() => Promise<void>> {
  await app.user.click(button(PAGE_NAMES.weekly))
  await row(FIRST)
  await act(flush)
  const { auto } = reader.report
  reader.report.auto = null
  await app.user.click(button(readerCopy.fromDaily(SOURCE_DATE)))
  await act(flush)
  return () =>
    act(async () => {
      reader.report.auto = auto
      reader.report.last.reply(await auto!(reader.report.last.args))
      await flush()
      await flush()
    })
}

/** Opens a record from the search field; its reply waits. */
async function openRecord(app: App): Promise<() => Promise<void>> {
  records.auto = null
  await app.user.click(search())
  act(() => services().navigate.openRecord({ kind: 'saved', itemId: ITEM.id }))
  expect(await heading('Record')).toHaveFocus()
  return () =>
    act(async () => {
      records.last.reply(SAVED)
      await flush()
    })
}

describe('a late reply leaves the text field alone', () => {
  it.each(['daily', 'weekly'] as const)('when the %s edition has changed', async (kind) => {
    const app = await start()
    const answer = await openChanging(app, kind)
    await typeQuery(app)
    await answer()
    expect(await changedHeading()).toBeVisible()
    expectQueryKept()
  })

  it('when the paper of a source date opens', async () => {
    const app = await start()
    const answer = await jump(app)
    await typeQuery(app)
    await answer()
    expect(await heading(new RegExp(FIRST, 'u'))).toBeVisible()
    expectQueryKept()
  })

  it('when the saved record of a search result arrives', async () => {
    const app = await start()
    await app.user.click(button(PAGE_NAMES.discover))
    records.auto = null
    await app.user.click(button('Open the result'))
    expect(await heading('Found again')).toHaveFocus()
    await typeQuery(app)
    await act(async () => {
      records.last.reply(SAVED)
      await flush()
    })
    expect(await heading('Saved before')).toBeVisible()
    expectQueryKept()
  })

  it('when a local record arrives', async () => {
    const app = await start()
    const answer = await openRecord(app)
    await typeQuery(app)
    await answer()
    expect(await heading('Saved before')).toBeVisible()
    expectQueryKept()
  })
})

describe('a late reply leaves other controls alone', () => {
  it('in the list, when the paper of a source date opens', async () => {
    const answer = await jump(await start())
    const date = button('2026年12月19日')
    act(() => date.focus())
    await answer()
    expect(await heading(new RegExp(FIRST, 'u'))).toBeVisible()
    expect(date.isConnected).toBe(true)
    expect(date).toHaveFocus()
  })

  it('in the list and its menu, when the edition has changed', async () => {
    const answer = await openChanging(await start(), 'daily')
    fireEvent.contextMenu(await row(SECOND))
    const entry = within(screen.getByRole('menu')).getAllByRole('menuitem')[0]!
    expect(entry).toHaveFocus()
    await answer()
    expect(await changedHeading()).toBeVisible()
    expect(entry).toHaveFocus()
  })

  it.each(['daily', 'weekly'] as const)(
    'in the pane itself, when the %s edition has changed',
    async (kind) => {
      const answer = await openChanging(await start(), kind)
      const control = button(readerCopy.focus)
      act(() => control.focus())
      await answer()
      expect(await changedHeading()).toBeVisible()
      expect(control).toHaveFocus()
    }
  )

  it('in a dialog, when the edition has changed', async () => {
    const answer = await openChanging(await start(), 'daily')
    act(() => services().openDialog({ label: () => 'Preview', render: () => 'Text' }))
    const title = screen.getByRole('heading', { name: 'Preview' })
    expect(title).toHaveFocus()
    await answer()
    expect(title).toHaveFocus()
  })
})

describe('the new title gets the focus when the user did not move it', () => {
  it.each(['daily', 'weekly'] as const)('after the %s edition has changed', async (kind) => {
    const answer = await openChanging(await start(), kind)
    await answer()
    expect(await changedHeading()).toHaveFocus()
  })

  it('after the change removed the button that had it', async () => {
    const answer = await openChanging(await start(), 'daily')
    const more = button(readerCopy.more)
    act(() => more.focus())
    await answer()
    expect(more.isConnected).toBe(false)
    expect(await changedHeading()).toHaveFocus()
  })

  it('after a source date was followed', async () => {
    const answer = await jump(await start())
    await answer()
    await waitFor(async () => expect(await heading(new RegExp(FIRST, 'u'))).toHaveFocus())
  })

  it('after a local record has arrived', async () => {
    const answer = await openRecord(await start())
    await answer()
    expect(await heading('Saved before')).toHaveFocus()
  })
})

describe('the way back to a list that the narrower window hides', () => {
  /** As in a browser: an element without a box does not take the focus. */
  const hide = (element: HTMLElement) => {
    element.focus = () => undefined
  }

  it('gives the focus to the title of the open paper', async () => {
    const { user } = await start()
    await user.click(button(PAGE_NAMES.weekly))
    await user.click(await row(FIRST))
    const title = await heading(new RegExp(FIRST, 'u'))
    const list = (await row(FIRST)).closest<HTMLElement>('.tr-list')!
    const source = within(list).getByRole('button', { name: readerCopy.fromDaily(SOURCE_DATE) })
    await user.click(source)
    await act(flush)
    for (const element of list.querySelectorAll<HTMLElement>('h1, button')) hide(element)
    act(() => services().navigate.goBack())
    expect(title).toHaveFocus()
  })

  it('gives the focus to the same button while the list is there', async () => {
    const { user } = await start()
    await user.click(button(PAGE_NAMES.weekly))
    await row(FIRST)
    const source = button(readerCopy.fromDaily(SOURCE_DATE))
    await user.click(source)
    await act(flush)
    act(() => services().navigate.goBack())
    expect(source).toHaveFocus()
  })
})
