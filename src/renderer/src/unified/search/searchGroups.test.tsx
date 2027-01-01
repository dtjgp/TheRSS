// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { LibrarySearch, WorkVersion } from '../../../../shared/library'
import type { LocalResearchTarget } from '../../../../shared/localResearch'
import type { AnalysisArtifactState } from '../../../../shared/models'
import { arxivKey, itemKey, type FakeWork } from '../app/fakeLibrary.testSupport'
import { searchCopy, searchDay } from '../copy/search'
import { itemCopy, libraryCopy, listCopy, shellCopy, TAB_NAMES } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { INDEX_PAUSE } from './searchController'

vi.mock('../paper/analysis/AnalysisTab', () => ({
  AnalysisTab: ({ analysisId }: { readonly analysisId?: string }) => <p>{`Shows ${analysisId}`}</p>
}))

const DAILY = arxivKey('2612.24109')
const SAVED = arxivKey('2601.00001')
const WEEKLY = arxivKey('2601.00002')
const GONE = arxivKey('2601.00003')
const ANALYZED = arxivKey('2601.00005')
const REPO = itemKey('github:kv/cache')
const DAY = '2026-12-20'

const version = (itemId: string, title: string): WorkVersion => ({
  itemId,
  source: 'arxiv',
  externalId: itemId.replace('arxiv:', ''),
  title,
  authors: ['Someone'],
  summary: 'An abstract',
  url: `https://arxiv.org/abs/${itemId.replace('arxiv:', '')}`,
  publishedAt: '2026-12-18T00:00:00.000Z',
  obtainedAt: '2026-12-18T00:00:00.000Z',
  about: false,
  saved: true
})
const stored = (itemId: string, title: string): Partial<FakeWork> => ({
  versions: [version(itemId, title)],
  entry: { title: { text: title, from: 'item' } }
})
const analysis = {
  artifact: { id: 'analysis-1', itemId: 'arxiv:2601.00005v1', content: 'KV', model: 'm' },
  freshness: 'current'
} as unknown as AnalysisArtifactState
const analyzedItem: DashboardItem = {
  id: 'arxiv:2601.00005v1',
  source: 'arxiv',
  kind: 'paper',
  title: 'KV analyzed',
  summary: 'An abstract',
  url: 'https://arxiv.org/abs/2601.00005v1',
  publishedAt: '2026-12-18T00:00:00.000Z',
  score: 1,
  triageState: 'new',
  reasons: []
}

/** One record in every group. */
function fill({ library }: FakeReader) {
  library.index = { state: 'done', done: 8, total: 8 }
  library.put(DAILY, {
    editions: [DAY, '2026-12-19'],
    entry: { title: { text: 'KV daily', from: { report: 'daily', date: DAY } } }
  })
  library.put(SAVED, { ...stored('arxiv:2601.00001v1', 'KV saved'), marks: { saved: true } })
  library.put(REPO, {
    ...stored('github:kv/cache', 'KV code'),
    marks: { saved: true },
    entry: { itemKind: 'repository', title: { text: 'KV code', from: 'item' } }
  })
  library.put(WEEKLY, {
    marks: { queued: true },
    entry: { title: { text: 'KV weekly', from: { report: 'weekly', date: '2026-12-21' } } }
  })
  library.put(GONE, { ...stored('arxiv:2601.00003v1', 'KV gone'), marks: { dismissed: true } })
  library.put(ANALYZED, {
    ...stored('arxiv:2601.00005v1', 'KV analyzed'),
    analyses: [analysis],
    analysisCount: 1
  })
  library.putNotes(SAVED, ['First', 'All about KV'])
  library.putProject('KV project')
}

const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: searchCopy.search })
const list = () => screen.getByRole('listbox')
const popup = () => screen.queryByRole('listbox')
const group = (name: string) => within(list()).getByRole('group', { name })
const option = (name: RegExp) => within(list()).getByRole('option', { name })
const lines = () =>
  within(list())
    .getAllByRole('option')
    .slice(0, -1)
    .map((row) => row.textContent)
const selected = () => list().querySelector('[aria-selected="true"]')
const status = () => document.querySelector('.tr-search-list [role="status"]')
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const button = (name: string) => screen.getByRole('button', { name })

async function setup(prepare: (reader: FakeReader) => void = fill, text = 'KV') {
  const reader = new FakeReader()
  prepare(reader)
  const getLocalResearch = vi.fn((target: LocalResearchTarget) =>
    Promise.resolve(
      target.kind === 'analysis'
        ? ({ kind: 'analysis', state: analysis, item: analyzedItem } as const)
        : null
    )
  )
  const app = renderApp(reader, { getLocalResearch })
  await act(flush)
  const find = async (query: string) => {
    await app.user.keyboard(`{Meta>}k{/Meta}${query}`)
    await waitFor(() => expect(status()).not.toHaveTextContent(searchCopy.pending))
  }
  await find(text)
  const scope = async (name: keyof typeof searchCopy.scopes) => {
    const scopes = screen.getByRole('group', { name: searchCopy.scope })
    await app.user.click(within(scopes).getByRole('button', { name: searchCopy.scopes[name] }))
    await act(flush)
  }
  return { ...app, library: reader.library, getLocalResearch, find, scope }
}

describe('F10: groups', () => {
  it('shows every group in its order, with a heading and the real places', async () => {
    await setup()
    const groups = within(list()).getAllByRole('group')
    expect(groups.map((one) => one.getAttribute('aria-labelledby'))).not.toContain(null)
    const day = (date: string) => searchDay(date)
    expect(within(group('日报论文')).getByRole('option')).toHaveTextContent(
      `KV daily日报 ${day(DAY)}、${day('2026-12-19')}`
    )
    expect(within(group('收藏')).getAllByRole('option')).toHaveLength(2)
    const others = within(group('待读和其他')).getAllByRole('option')
    expect(others.map(({ textContent }) => textContent)).toEqual([
      `KV weekly待读，周报 ${day('2026-12-21')}`,
      'KV gone已忽略'
    ])
    expect(group('摘记')).toHaveTextContent('KV saved摘记：All about KV')
    expect(group('项目')).toHaveTextContent('KV project项目，0 条')
    expect(group('分析')).toHaveTextContent('KV analyzed分析')
    expect(selected()).toHaveTextContent('KV daily')
    expect(status()).toBeEmptyDOMElement()
  })

  it('has no headings in one scope, and names the list itself', async () => {
    const { scope } = await setup()
    await scope('saved')
    expect(lines()).toEqual(['KV saved收藏，摘记', 'KV code收藏'])
    expect(document.querySelector('.tr-search-heading')).toBeNull()
    expect(group('收藏')).toBeVisible()
  })

  it('writes in the heading that a group was cut, and advises a scope only when that helps', async () => {
    const many = (marks: FakeWork['marks'] | object) => (reader: FakeReader) => {
      for (let number = 10; number < 17; number++)
        reader.library.put(arxivKey(`2601.000${number}`), {
          ...stored(`arxiv:2601.000${number}v1`, `KV ${number}`),
          marks
        })
    }
    const { unmount, scope } = await setup(many({ saved: true }))
    expect(within(group(searchCopy.cutGroup('saved', 5))).getAllByRole('option')).toHaveLength(5)
    expect(screen.getByText(searchCopy.truncated(true))).toBeVisible()
    await scope('saved')
    expect(lines()).toHaveLength(7)
    expect(screen.queryByText(searchCopy.truncated(false))).toBeNull()
    unmount()
    await setup(many({ queued: true }))
    expect(group(searchCopy.cutGroup('other', 5))).toBeVisible()
    expect(screen.getByText(searchCopy.truncated(false))).toBeVisible()
  })

  it('F15: shows text as text', async () => {
    const title = 'KV <img src=x onerror=alert(1)>\u0007'
    await setup(({ library }) => {
      library.put(SAVED, { ...stored('arxiv:2601.00001v1', title), marks: { saved: true } })
      library.putNotes(SAVED, ['KV <b>bold</b>'])
      library.putProject('KV <i>project</i>')
    })
    expect(list()).toHaveTextContent('KV <img src=x onerror=alert(1)>')
    expect(list()).toHaveTextContent('KV <b>bold</b>')
    expect(list()).toHaveTextContent('KV <i>project</i>')
    expect(list().querySelector('img, b, i')).toBeNull()
  })
})

describe('opening a row', () => {
  it('opens a daily paper by its key', async () => {
    const { user, getLocalResearch } = await setup()
    await user.keyboard('{Enter}')
    expect(popup()).toBeNull()
    expect(await heading('KV daily')).toHaveFocus()
    expect(getLocalResearch).not.toHaveBeenCalled()
  })

  it('opens a saved entry whose marks, notes and projects can be changed', async () => {
    const { user, library } = await setup()
    await user.click(within(group('收藏')).getByRole('option', { name: /^KV saved/u }))
    await heading('KV saved')
    await user.click(await screen.findByRole('button', { name: listCopy.unsave }))
    await act(flush)
    expect(
      library.changes().filter((change) => !('by' in change && change.by === 'opening'))
    ).toEqual([
      {
        kind: 'mark',
        key: SAVED,
        origin: { kind: 'item', itemId: 'arxiv:2601.00001v1' },
        mark: 'saved',
        value: false,
        by: 'user'
      }
    ])
    await user.click(screen.getByRole('tab', { name: new RegExp(`^${TAB_NAMES.notes}`, 'u') }))
    expect(screen.getByRole('textbox', { name: /摘记/u })).toBeEnabled()
  })

  it('opens the very analysis, and its work can be changed', async () => {
    const { user, library, getLocalResearch } = await setup()
    await user.click(option(/^KV analyzed/u))
    await heading('KV analyzed')
    expect(getLocalResearch.mock.calls[0]).toEqual([{ kind: 'analysis', analysisId: 'analysis-1' }])
    expect(screen.getByText('Shows analysis-1')).toBeVisible()
    await user.click(await screen.findByRole('button', { name: listCopy.queue }))
    await act(flush)
    expect(library.marks(ANALYZED).queued).toBe(true)
  })

  it('opens the notes of a paper at the note that was found, and comes back to it', async () => {
    const { user, library } = await setup()
    const noteId = library.works.get(SAVED)!.notes[1]!.id
    await user.click(within(group('摘记')).getByRole('option'))
    await heading('KV saved')
    expect(
      screen.getByRole('tab', { name: new RegExp(`^${TAB_NAMES.notes}`, 'u') })
    ).toHaveAttribute('aria-selected', 'true')
    const line = document.querySelector(`[data-note-id="${noteId}"]`)
    expect(line).toHaveTextContent('All about KV')
    await waitFor(() => expect(line).toHaveFocus())
    expect(line?.scrollIntoView).toHaveBeenCalled()
    await user.click(button(shellCopy.back))
    expect(input()).toHaveFocus()
    expect(input()).toHaveValue('KV')
    await waitFor(() => expect(selected()).toHaveTextContent('摘记：All about KV'))
  })

  it.each(['click', '{Enter}'])('opens the page of a project: %s', async (by) => {
    const { user, container } = await setup()
    if (by === 'click') await user.click(within(group('项目')).getByRole('option'))
    else await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{Enter}')
    expect(popup()).toBeNull()
    expect(container.querySelector('.tr-surface:not([hidden]) h1')).toHaveTextContent('KV project')
    await waitFor(() => expect(document.activeElement).toHaveTextContent('KV project'))
    // Nothing leads back from a page, but the words stay for the next search.
    expect(screen.queryByRole('button', { name: shellCopy.back })).toBeNull()
    expect(input()).toHaveValue('KV')
  })

  it('F14: shows a dismissed paper last, and it can be restored', async () => {
    const { user, library, scope } = await setup(({ library: own }) => {
      own.put(GONE, {
        ...stored('arxiv:2601.00003v1', 'KV gone'),
        marks: { dismissed: true, read: true }
      })
      own.putNotes(GONE, ['KV of the dismissed one'])
      own.put(WEEKLY, { ...stored('arxiv:2601.00002v1', 'KV queued'), marks: { queued: true } })
      own.putNotes(WEEKLY, ['KV of the other one'])
    })
    expect(lines()).toEqual([
      'KV queued待读，摘记',
      'KV gone已读，摘记 · 已忽略',
      'KV queued摘记：KV of the other one',
      'KV gone摘记：KV of the dismissed one · 已忽略'
    ])
    await scope('notes')
    expect(lines().at(-1)).toContain('已忽略')
    await user.click(option(/^KV gone/u))
    await user.click(await screen.findByRole('button', { name: /^恢复/u }))
    await act(flush)
    expect(library.marks(GONE).dismissed).toBe(false)
  })
})

describe('F10: the daily reports are not complete', () => {
  const running = (done: number): LibrarySearch['index'] => ({ state: 'running', done, total: 40 })

  it('says how many were read and goes on by itself, without moving focus or selection', async () => {
    const { user, library } = await setup((reader) => {
      fill(reader)
      reader.library.index = running(12)
    })
    expect(screen.getByText('日报还在整理，已完成 12 / 40 期，结果可能不全。')).toBeVisible()
    expect(within(list()).queryByRole('group', { name: '日报论文' })).toBeNull()
    await user.keyboard('{ArrowDown}')
    input().setSelectionRange(1, 1)
    const before = selected()
    expect(before).toHaveTextContent('KV code')
    library.index = { state: 'done', done: 40, total: 40 }
    await waitFor(() => expect(group('日报论文')).toHaveTextContent('KV daily'), {
      timeout: 2 * INDEX_PAUSE
    })
    expect(selected()).toBe(before)
    expect(input()).toHaveFocus()
    expect([input().selectionStart, input().value]).toEqual([1, 'KV'])
    expect(document.body).not.toHaveTextContent('日报还在整理')
    // The heading exists once, before and after.
    expect(screen.getAllByText('日报论文')).toHaveLength(2)
  })

  it('offers to read them again after a failure', async () => {
    const { user, library } = await setup((reader) => {
      fill(reader)
      reader.library.index = { state: 'failed', done: 7, total: 8 }
      reader.library.retryIndex.auto = () => {
        reader.library.index = running(0)
        return reader.library.reply(null)
      }
    })
    const text = screen.getByText('日报没有整理完，结果可能不全。')
    // The papers of the other days are there, under the same heading.
    expect(group('日报论文')).toHaveTextContent('KV daily')
    // Text and buttons are not part of the options.
    expect(list()).not.toContainElement(text)
    await user.dblClick(within(text).getByRole('button', { name: searchCopy.retry }))
    expect(library.retryIndex.count).toBe(1)
    expect(input()).toHaveFocus()
    expect(await screen.findByText('日报还在整理，已完成 0 / 40 期，结果可能不全。')).toBeVisible()
  })

  it.each(['running', 'failed'] as const)(
    'never says that there is no record: %s',
    async (state) => {
      const { scope } = await setup(({ library }) => {
        library.index = { state, done: 1, total: 8 }
      })
      for (const name of ['all', 'saved', 'daily'] as const) {
        await scope(name)
        expect(status()).toHaveTextContent('已整理的内容中没有匹配的记录。')
        expect(document.body).not.toHaveTextContent(searchCopy.none)
      }
      await scope('saved')
      expect(screen.queryByText(/^日报.*结果可能不全。/u)).toBeNull()
    }
  )

  it('keeps the results when they cannot be read again, and says so', async () => {
    const { user, library } = await setup((reader) => {
      fill(reader)
      reader.library.index = running(1)
    })
    const { auto } = library.search
    library.search.auto = null
    await waitFor(() => expect(library.search.count).toBe(2), { timeout: 2 * INDEX_PAUSE })
    await act(async () => library.search.last.fail())
    expect(status()).toHaveTextContent(itemCopy.mayHaveChanged)
    expect(option(/^KV saved收藏/u)).toHaveAttribute('aria-disabled', 'false')
    library.search.auto = auto
    await user.click(
      within(status() as HTMLElement).getByRole('button', { name: searchCopy.retry })
    )
    expect(input()).toHaveFocus()
    await waitFor(() => expect(status()).toBeEmptyDOMElement())
  })
})

describe('F6: the library is not ready', () => {
  it('says so in place of “no records”, and tries again', async () => {
    const { user, library } = await setup((reader) => {
      fill(reader)
      reader.library.fail('busy')
    })
    expect(status()).toHaveTextContent('资料库没有准备好，不能搜索本机记录。')
    expect(within(list()).getAllByRole('option')).toHaveLength(1)
    library.status = { phase: 'ready', outside: 0, skipped: 0 }
    await user.click(
      within(status() as HTMLElement).getByRole('button', { name: searchCopy.retry })
    )
    expect(input()).toHaveFocus()
    await waitFor(() => expect(selected()).toHaveTextContent('KV daily'))
    expect(library.open.calls.map(({ args }) => args)).toContain(true)
  })

  it('offers no repetition when a newer application created it', async () => {
    const { container } = await setup(({ library }) => library.fail('newer'))
    expect(status()).toHaveTextContent('资料库没有准备好，不能搜索本机记录。')
    expect(within(container).queryByRole('button', { name: searchCopy.retry })).toBeNull()
    // The way to the sources stays.
    expect(option(/检索“KV”/u)).toHaveAttribute('aria-disabled', 'false')
  })
})

it('a record that comes late leaves the focus in a new search', async () => {
  const { user, library } = await setup()
  library.work.auto = null
  await user.click(within(group('收藏')).getByRole('option', { name: /^KV saved/u }))
  await act(flush)
  await user.keyboard('{Meta>}k{/Meta}second')
  library.work.last.reply(library.recordReply(SAVED))
  await act(flush)
  expect(await heading('KV saved')).toBeInTheDocument()
  expect(input()).toHaveFocus()
  expect(input()).toHaveValue('second')
})

describe('keys', () => {
  it('a held Enter on “try again” does not open the first result', async () => {
    const { user, library } = await setup((reader) => {
      fill(reader)
      reader.library.fail('busy')
    })
    library.status = { phase: 'ready', outside: 0, skipped: 0 }
    within(status() as HTMLElement)
      .getByRole('button', { name: searchCopy.retry })
      .focus()
    await user.keyboard('{Enter}')
    expect(input()).toHaveFocus()
    await waitFor(() => expect(selected()).toHaveTextContent('KV daily'))
    fireEvent.keyDown(input(), { key: 'Enter', repeat: true })
    expect(popup()).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(popup()).toBeNull()
  })
})

it('N1: the page of a record says that the library was not read, and repeats that', async () => {
  const { user, library } = await setup()
  await user.click(option(/^KV analyzed/u))
  await heading('KV analyzed')
  expect(screen.queryByText(libraryCopy.paused)).toBeNull()
  library.fail('busy')
  await user.click(await screen.findByRole('button', { name: listCopy.save }))
  await act(flush)
  const record = document.querySelector<HTMLElement>('.tr-record')!
  expect(record).toHaveTextContent(libraryCopy.paused)
  library.status = { phase: 'ready', outside: 0, skipped: 0 }
  await user.click(within(record).getByRole('button', { name: listCopy.retry }))
  await act(flush)
  expect(record).not.toHaveTextContent(libraryCopy.paused)
  expect(screen.getByRole('button', { name: listCopy.save })).toBeEnabled()
})
