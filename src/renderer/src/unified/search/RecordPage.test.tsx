// @vitest-environment jsdom

import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { DiscoverResultItem } from '../../../../shared/discover'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type { WorkKey } from '../../../../shared/library'
import type { AnalysisArtifactState } from '../../../../shared/models'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { currentSelection } from '../app/selection'
import { SurfaceContext } from '../app/surface'
import { localDay, recordCopy } from '../copy/search'
import { detailCopy } from '../copy/detail'
import { itemCopy, libraryCopy, listCopy, readerCopy, shellCopy, TAB_NAMES } from '../copy/common'
import { FakeMethod, FakeReader, flush } from '../today/fakeReader.testSupport'
import { RecordPage } from './RecordPage'
import { savedVersion } from '../paper/reading/savedVersion.testSupport'

const tab = vi.hoisted(() => vi.fn())
vi.mock('../paper/analysis/AnalysisTab', () => ({
  AnalysisTab: (props: object) => {
    tab(props)
    return <p>Analysis content</p>
  }
}))

const SESSION = '2026-12-19T12:00:00.000Z'
const SAVED: DashboardItem = {
  id: 'arxiv:2612.24109',
  source: 'arxiv',
  kind: 'paper',
  title: 'The saved version',
  summary: 'The saved abstract',
  url: 'https://arxiv.org/abs/2612.24109v1',
  publishedAt: '2026-12-18T00:00:00.000Z',
  score: 1,
  triageState: 'saved',
  reasons: []
}
const FOUND = {
  ...SAVED,
  title: 'The version of the search',
  externalId: '2612.24109v2',
  url: 'https://arxiv.org/abs/2612.24109v2',
  updatedAt: '2026-12-19T00:00:00.000Z',
  saved: false
} as unknown as DiscoverResultItem
const WORK = arxivKey('2612.24109')
const OTHER = { ...FOUND, id: 'arxiv:2612.00009', title: 'Another result' }

const savedTarget: LocalResearchTarget = { kind: 'saved', itemId: SAVED.id }
const discoverTarget: LocalResearchTarget = {
  kind: 'discover',
  sessionId: 'session',
  itemId: SAVED.id
}
const analysisTarget: LocalResearchTarget = { kind: 'analysis', analysisId: 'analysis-1' }
const discoverRecord = (intent = 'How to prune?') =>
  ({
    kind: 'discover',
    itemId: FOUND.id,
    snapshot: { id: 'session', intent, createdAt: SESSION, items: [OTHER, FOUND] }
  }) as unknown as LocalResearchRecord
const state = {
  artifact: { id: 'analysis-1', itemId: SAVED.id, createdAt: SESSION },
  freshness: 'source_missing'
} as unknown as AnalysisArtifactState

/** `record` answers for the opened record; `saved` answers the check of the saved record. */
function show(
  target: LocalResearchTarget,
  record: LocalResearchRecord | null,
  saved: DashboardItem | null = null,
  answers = true,
  workKey?: WorkKey
) {
  const read = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(
    answers ? () => record : null
  )
  /** The reads of the saved record of the opened item. */
  const check = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(
    () => saved && { kind: 'saved', item: saved }
  )
  const reader = new FakeReader()
  const versions = saved ? [savedVersion(saved, FOUND.externalId)] : []
  if (saved) reader.library.put(arxivKey('2612.24109'), { marks: { saved: true }, versions })
  const api = fakeApi(reader, {
    getLocalResearch: (asked) =>
      JSON.stringify(asked) === JSON.stringify(target) ? read.invoke(asked) : check.invoke(asked)
  })
  const page = (
    <SurfaceContext value={{ id: 'record', active: true }}>
      <RecordPage target={target} workKey={workKey} />
    </SurfaceContext>
  )
  const view = renderWithServices(<p />, api)
  act(() => view.services.shell.openRecord(target))
  view.rerender(page)
  const isOpen = () => view.services.shell.getSnapshot().record !== null
  return { ...view, read, check, isOpen, library: reader.library, user: userEvent.setup() }
}
const title = (name: string) => screen.findByRole('heading', { level: 1, name })
/** An effect gives the focus to a title a moment after the title is in the page. */
const hasFocus = async (found: Promise<HTMLElement>) => {
  const heading = await found
  await waitFor(() => expect(heading).toHaveFocus())
}

beforeEach(() => tab.mockClear())

describe('record page', () => {
  it('shows a saved item in the shared reader', async () => {
    show(savedTarget, { kind: 'saved', item: SAVED })
    await hasFocus(title(SAVED.title))
    expect(screen.getByText(recordCopy.fromSaved)).toBeVisible()
    expect(screen.getByRole('tab', { name: TAB_NAMES.reading })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByRole('button', { name: shellCopy.back })).toBeVisible()
  })

  it('shows exactly the chosen result, with the day and the question of its search', async () => {
    show(discoverTarget, discoverRecord())
    expect(await title(FOUND.title)).toBeVisible()
    expect(
      screen.getByText(`来自 ${localDay(SESSION)}的检索：How to prune?`, { exact: true })
    ).toBeVisible()
    expect(screen.queryByText(OTHER.title)).toBeNull()
    expect(await screen.findByText(itemCopy.abstractOnly)).toBeVisible()
  })

  it('shows the saved version of a result that is saved', async () => {
    const { check, library } = show(discoverTarget, discoverRecord(), SAVED)
    expect(await title(SAVED.title)).toBeVisible()
    expect(screen.getByText(itemCopy.savedVersion)).toBeVisible()
    // Opening it marks it as read. That write can change the item, so its record is read once more,
    // and the marks are off until the answer.
    await waitFor(() => {
      expect(check.count).toBe(2)
      const unsave = screen.getByRole('button', { name: listCopy.unsave })
      expect(unsave).toBeEnabled()
      expect(unsave).not.toHaveAttribute('aria-disabled')
    })
    expect(library.marks(WORK)).toMatchObject({ saved: true, read: true })
  })

  it('opens the tab and the very analysis of an analysis record', async () => {
    const current = { ...state, freshness: 'current' } as const
    show(analysisTarget, { kind: 'analysis', state: current, item: SAVED }, SAVED, true, WORK)
    expect(await title(SAVED.title)).toBeVisible()
    expect(screen.getByText(recordCopy.fromAnalysis)).toBeVisible()
    expect(screen.getByRole('tab', { name: TAB_NAMES.analysis })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(tab.mock.lastCall![0]).toMatchObject({
      analysisId: 'analysis-1',
      subject: { kind: 'item', item: SAVED }
    })
  })

  it('shows only the analysis when its item is gone', async () => {
    show(analysisTarget, { kind: 'analysis', state, item: null })
    await hasFocus(title(recordCopy.sourceMissing))
    expect(screen.getAllByRole('tab').map(({ textContent }) => textContent)).toEqual([
      TAB_NAMES.analysis
    ])
    expect(tab.mock.lastCall![0]).toMatchObject({
      analysisId: 'analysis-1',
      subject: { kind: 'analysis', state }
    })
    for (const name of [listCopy.save, listCopy.unsave])
      expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByRole('link', { name: readerCopy.openOriginal })).toBeNull()
  })

  it.each([
    ['nothing under the identifier', null],
    [
      'a search without the item',
      { ...discoverRecord(), itemId: 'arxiv:gone' } as unknown as LocalResearchRecord
    ]
  ])('says that the record is gone for %s, and offers no other one', async (_name, record) => {
    const { user, isOpen } = show(discoverTarget, record)
    await hasFocus(screen.findByRole('heading', { name: recordCopy.gone }))
    expect(screen.queryByText(OTHER.title)).toBeNull()
    expect(screen.queryByRole('button', { name: recordCopy.retry })).toBeNull()
    await user.click(screen.getByRole('button', { name: shellCopy.back }))
    expect(isOpen()).toBe(false)
  })

  it('says that it reads, hides the raw error, and reads again', async () => {
    const { read, user } = show(savedTarget, null, null, false)
    expect(screen.getByText(recordCopy.loading)).toBeVisible()
    await act(async () => read.last.fail())
    expect(screen.getByRole('heading', { name: recordCopy.failed })).toHaveFocus()
    expect(document.body).not.toHaveTextContent('SQLITE')
    await user.click(screen.getByRole('button', { name: recordCopy.retry }))
    expect(screen.getByRole('heading', { name: recordCopy.record })).toHaveFocus()
    expect(read.count).toBe(2)
    await act(async () => read.last.reply(null))
    expect(screen.getByRole('heading', { name: recordCopy.gone })).toBeVisible()
  })

  it('takes the focus while it reads, and Escape or close leads back', async () => {
    for (const leave of ['{Escape}', 'close'] as const) {
      const { user, isOpen, unmount } = show(savedTarget, { kind: 'saved', item: SAVED })
      expect(screen.getByRole('heading', { name: recordCopy.record })).toHaveFocus()
      await act(flush)
      if (leave === 'close')
        await user.click(screen.getByRole('button', { name: readerCopy.close }))
      else await user.keyboard(leave)
      expect(isOpen()).toBe(false)
      unmount()
    }
  })
})

it('shows a work of the library, and goes back like from every other record', async () => {
  const key = arxivKey('2612.24109')
  const library = new FakeReader()
  library.library.putNotes(key, ['The note'])
  const { services } = renderWithServices(
    <SurfaceContext value={{ id: 'record', active: true }}>
      <RecordPage target={{ kind: 'work', key, tab: 'notes' }} />
    </SurfaceContext>,
    fakeApi(library)
  )
  act(() => services.navigate.openWork(key))
  await act(flush)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(itemCopy.unknownTitle)
  expect(screen.getByText('The note')).toBeVisible()
  await userEvent.setup().keyboard('{Escape}')
  expect(services.shell.getSnapshot().record).toBeNull()
})

describe('R10: a record whose work only the main process can name', () => {
  /** Its key is `arxiv:2612.24109`, but nothing in the record says so. */
  const OLD: DashboardItem = {
    ...SAVED,
    id: 'folo:64:2612.24109',
    source: 'folo:64' as DashboardItem['source'],
    url: 'https://huggingface.co/papers/2612.24109'
  }

  it('a saved item can be read, and says why it cannot be marked', async () => {
    const { user } = show(savedTarget, { kind: 'saved', item: OLD }, OLD)
    expect(await title(OLD.title)).toBeVisible()
    const { unknownMarks, unknownWork } = libraryCopy
    for (const name of [unknownMarks.saved, unknownMarks.queued, readerCopy.joinProject]) {
      const button = await screen.findByRole('button', { name })
      expect(button).toBeDisabled()
      expect(button).toHaveAccessibleDescription(unknownWork)
    }
    await user.click(screen.getByRole('button', { name: readerCopy.more }))
    for (const name of [unknownMarks.read, unknownMarks.dismissed])
      expect(screen.getByRole('menuitem', { name })).toBeDisabled()
    const projects = screen.getByRole('menuitem', { name: /^加入项目…/u })
    expect(projects).toBeDisabled()
    expect(projects).toHaveTextContent(unknownWork)
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.notes }))
    expect(screen.getByText(detailCopy.notes.noWork)).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})

describe('R2-09: an analysis that a search found', () => {
  const KEY = arxivKey('2612.24109')
  /** Its fields name no work, so only the search can. */
  const OLD = { ...SAVED, id: 'folo:64:2612.24109', source: 'folo:64' } as unknown as DashboardItem
  const older: LocalResearchTarget = { kind: 'analysis', analysisId: 'analysis-2' }
  const oldState = {
    ...state,
    artifact: { ...state.artifact, id: 'analysis-2', itemId: OLD.id }
  } as AnalysisArtifactState

  it('has the marks, notes and projects of the work that came with it', async () => {
    const record: LocalResearchRecord = { kind: 'analysis', state: oldState, item: OLD }
    const { user, read, library, services } = show(older, record, OLD, true, KEY)
    library.put(KEY, { marks: { queued: true, read: true } })
    library.putNotes(KEY, ['The note of the work'])
    const project = library.putProject('Edge')
    expect(await title(OLD.title)).toBeVisible()
    await act(async () => {
      services.library.start()
      services.library.request([KEY], true)
      await flush()
    })
    // The key is only for the page. The main process checks the target strictly.
    expect(read.calls.map(({ args }) => args)).toEqual([older])
    // The very analysis that was found, not the newest one.
    expect(tab.mock.lastCall![0]).toMatchObject({ analysisId: 'analysis-2' })

    await user.click(screen.getByRole('button', { name: listCopy.unqueue }))
    await act(flush)
    await user.click(screen.getByRole('tab', { name: `${TAB_NAMES.notes} 1` }))
    expect(screen.getByText('The note of the work')).toBeVisible()
    await user.type(screen.getByRole('textbox'), 'Another')
    await user.click(screen.getByRole('button', { name: detailCopy.notes.save }))
    await act(flush)
    act(() =>
      services.library.setMember(
        { key: KEY, origin: { kind: 'work' }, label: OLD.title },
        project,
        true
      )
    )
    await act(flush)
    expect(library.changes()).toMatchObject([
      { kind: 'mark', key: KEY, mark: 'queued', value: false },
      { kind: 'add-note', key: KEY, text: 'Another' },
      { kind: 'member', key: KEY, projectId: project.id }
    ])
    expect([...library.works.keys()]).toEqual([KEY])
  })

  it.each(['current', 'stale', 'source_missing', 'legacy_unavailable'] as const)(
    'without a key is only read, because its row can be of another paper now: %s',
    async (freshness) => {
      const old = { ...oldState, freshness }
      const record: LocalResearchRecord = { kind: 'analysis', state: old, item: OLD }
      // S1: the second answer of the same number is already another paper.
      const next = { ...OLD, title: 'Another title', url: 'https://arxiv.org/abs/2612.00999' }
      const { user, library, services } = show(older, record, next)
      const ask = vi.spyOn(services.wikiStatus, 'request')
      expect(await title(recordCopy.sourceUncertain)).toBeVisible()
      await act(flush)
      expect(tab.mock.lastCall![0]).toMatchObject({
        analysisId: 'analysis-2',
        subject: { kind: 'analysis', state: old }
      })
      // Nothing of the present row: no title, no address, no menu with a note, no question.
      for (const { title: text } of [OLD, next]) expect(document.body).not.toHaveTextContent(text)
      expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
      expect(document.querySelector('a[href]')).toBeNull()
      await user.click(screen.getByRole('button', { name: readerCopy.more }))
      expect(screen.queryByRole('menuitem')).toBeNull()
      expect(ask).not.toHaveBeenCalled()
      expect(library.changes()).toEqual([])
    }
  )

  it('of an item that is gone shows this analysis and says so, with a key or without', async () => {
    for (const key of [KEY, undefined]) {
      const record: LocalResearchRecord = { kind: 'analysis', state: oldState, item: null }
      const { unmount, library } = show(older, record, null, true, key)
      expect(await title(recordCopy.sourceMissing)).toBeVisible()
      expect(tab.mock.lastCall![0]).toMatchObject({
        analysisId: 'analysis-2',
        subject: { kind: 'analysis', state: oldState }
      })
      expect(library.changes()).toEqual([])
      unmount()
    }
  })
})

describe('R3: a paper that was opened from a search becomes read once', () => {
  const current = { ...state, freshness: 'current' } as const
  const analyzed: LocalResearchRecord = { kind: 'analysis', state: current, item: SAVED }
  const ready = async ({ services }: ReturnType<typeof show>) => {
    await act(async () => {
      services.library.request([WORK], true)
      await flush()
    })
  }

  it('the search result, and not again after the user marked it as unread', async () => {
    const view = show(discoverTarget, discoverRecord(), null, true, WORK)
    await title(FOUND.title)
    await ready(view)
    const { user, library } = view
    const read = {
      ...{ kind: 'mark', key: WORK, mark: 'read', by: 'opening', value: true },
      origin: { kind: 'session', sessionId: 'session', itemId: FOUND.id }
    }
    expect(library.changes()).toEqual([read])
    await user.click(screen.getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    await act(flush)
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.relations }))
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await ready(view)
    expect(library.changes()).toMatchObject([read, { mark: 'read', value: false, by: 'user' }])
  })

  it('the item of an analysis, only when the user goes to “reading”', async () => {
    const view = show(analysisTarget, analyzed, SAVED, true, WORK)
    await title(SAVED.title)
    await ready(view)
    expect(view.library.changes()).toEqual([])
    await view.user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await act(flush)
    expect(view.library.changes()).toMatchObject([
      { mark: 'read', by: 'opening', origin: { kind: 'item', itemId: SAVED.id } }
    ])
  })

  it('nothing for a project of code', async () => {
    const code = { ...FOUND, kind: 'repository' } as unknown as DiscoverResultItem
    const record = discoverRecord()
    if (record.kind !== 'discover') throw new Error('Expected a search')
    const snapshot = { ...record.snapshot, items: [code] }
    const view = show(discoverTarget, { ...record, snapshot }, null, true, WORK)
    await title(FOUND.title)
    await ready(view)
    expect(view.library.changes()).toEqual([])
  })

  it('nothing for a row that is another paper now', async () => {
    const view = show(analysisTarget, analyzed, null, true, WORK)
    view.library.put(WORK, { versions: [] })
    await act(flush)
    await view.user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await ready(view)
    expect(screen.getByText(detailCopy.reading.otherRecord)).toBeVisible()
    expect(view.library.changes()).toEqual([])
  })

  it('nothing while the marks are unknown, and once when they are known', async () => {
    const view = show(discoverTarget, discoverRecord(), null, false, WORK)
    view.library.fail()
    await act(async () => {
      view.read.last.reply(discoverRecord())
      await flush()
    })
    await title(FOUND.title)
    expect(view.library.changes()).toEqual([])
    view.library.status = { phase: 'ready', skipped: 0, outside: 0 } as never
    await act(async () => {
      view.services.library.retry()
      await flush()
    })
    expect(view.library.changes()).toMatchObject([{ mark: 'read', by: 'opening' }])
  })
})
