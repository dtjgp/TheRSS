// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TheRSSApi } from '../../../../shared/api'
import type { LibraryPage as Page, WorkMark } from '../../../../shared/library'
import { arxivKey, itemKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { SurfaceContext } from '../app/surface'
import { emptyCopy, workListCopy } from '../copy/library'
import { itemCopy, libraryCopy, listCopy, readerCopy } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { LibraryPage } from './LibraryPage'

let reader: FakeReader
const keyOf = (index: number) => arxivKey(`2612.${String(index).padStart(5, '0')}`)
const titleOf = (index: number) => `Work ${index}`
const fill = (count: number, marks: Partial<Record<WorkMark, boolean>> = { queued: true }) => {
  for (let index = 1; index <= count; index += 1)
    reader.library.put(keyOf(index), {
      marks,
      entry: { title: { text: titleOf(index), from: 'item' }, date: '2026-12-17' }
    })
}
/** A wiki that can be read and has none of the papers, so that the rows say nothing about it. */
const getLlmWikiStatuses: NonNullable<TheRSSApi['getLlmWikiStatuses']> = ({ arxivIds }) => {
  const checkedAt = '2026-12-27T00:00:00.000Z'
  const nothing = { notePath: null, recordPath: null, level: null, readStatus: null, reason: null }
  const statuses = arxivIds.map(
    (arxivId) => [arxivId, { arxivId, status: 'not-found', checkedAt, ...nothing }] as const
  )
  return Promise.resolve({ checkedAt, statuses: Object.fromEntries(statuses) })
}
async function show() {
  const view = renderWithServices(
    <SurfaceContext value={{ id: 'library', active: true }}>
      <LibraryPage />
    </SurfaceContext>,
    fakeApi(reader, { getLlmWikiStatuses })
  )
  await act(async () => {
    view.services.library.start()
    await flush()
  })
  return { ...view, user: userEvent.setup() }
}
const rows = () =>
  within(screen.getByRole('list', { name: workListCopy.works })).getAllByRole('listitem')
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const rowTitle = (index: number) => button(new RegExp(`^${titleOf(index)}(，|$)`, 'u'))

beforeEach(() => {
  reader = new FakeReader()
})

describe('the rows', () => {
  it('say what is known of a work, and leave out what is not', async () => {
    reader.library.put(keyOf(1), {
      marks: { queued: true },
      notes: [reader.library.note('A note')],
      entry: {
        title: { text: titleOf(1), from: 'item' },
        priority: 'direct',
        reason: 'Because of the memory',
        date: '2026-12-17'
      }
    })
    reader.library.put(itemKey('github:owner/name'), {
      marks: { queued: true, read: true },
      entry: { itemKind: 'repository', source: 'github' }
    })
    await show()
    const [paper, repository] = rows()
    expect(paper).toHaveTextContent(
      `${titleOf(1)}，未读Because of the memory直接相关 · arXiv 2612.00001 · 12月17日 · ${listCopy.hasNotes}`
    )
    expect(paper).toHaveClass('tr-row--unread')
    expect(repository).toHaveTextContent(`${itemCopy.unknownTitle}GitHub 仓库`)
    expect(repository).not.toHaveClass('tr-row--unread')
    expect(repository!.querySelector('.tr-row-reason')).toBeNull()
  })

  it('can be told apart without a title and without an arXiv number', async () => {
    const digest = (end: string) => `folo:302:article:sha256:${'0'.repeat(63)}${end}`
    const ids = ['github:owner/one', 'github:owner/two', digest('a'), digest('b')]
    for (const id of ids)
      reader.library.put(itemKey(id), {
        marks: { queued: true },
        entry: {
          itemKind: id.startsWith('github') ? 'repository' : 'article',
          source: id.startsWith('github') ? 'github' : 'folo:302',
          date: '2026-10-30'
        }
      })
    // A number of arXiv is enough, and so is a title.
    reader.library.put(keyOf(1), { marks: { queued: true } })
    reader.library.put(itemKey('github:owner/titled'), {
      marks: { queued: true },
      entry: { itemKind: 'repository', title: { text: 'Titled', from: 'item' } }
    })
    await show()
    for (const [index, id] of ids.entries()) {
      const row = rows()[index]!
      expect(row).toHaveTextContent(itemKey(id))
      expect(
        within(row).getByRole('button', { name: itemCopy.unknownTitle })
      ).toHaveAccessibleDescription(expect.stringContaining(itemKey(id)))
    }
    expect(rows()[0]).toHaveTextContent('GitHub 仓库 · item:github:owner/one · 10月30日')
    expect(rows()[4]).toHaveTextContent('arXiv 2612.00001')
    expect(rows()[4]).not.toHaveTextContent('arxiv:')
    expect(rows()[5]).not.toHaveTextContent('item:')
  })

  it('open beside the list, and the focus comes back', async () => {
    fill(3)
    const { user } = await show()
    await user.click(rowTitle(2))
    const pane = screen.getByRole('region', { name: readerCopy.paperRegion })
    expect(within(pane).getByRole('heading', { level: 1 })).toHaveTextContent(titleOf(2))
    expect(rowTitle(2)).toHaveAttribute('aria-current', 'true')
    await user.click(button(readerCopy.next))
    expect(within(pane).getByRole('heading', { level: 1 })).toHaveTextContent(titleOf(3))
    expect(button(readerCopy.next)).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: readerCopy.paperRegion })).toBeNull()
    expect(rowTitle(3)).toHaveFocus()
  })

  it('change a mark without opening the work', async () => {
    fill(1)
    const { user } = await show()
    await user.click(button(listCopy.save))
    await act(flush)
    expect(reader.library.marks(keyOf(1)).saved).toBe(true)
    expect(screen.queryByRole('region', { name: readerCopy.paperRegion })).toBeNull()
  })
})

describe('the pages of a list', () => {
  const more = () => button(workListCopy.more(50))

  it('are added one by one, and the focus goes to the first new row', async () => {
    fill(120)
    const { user, container } = await show()
    expect(rows()).toHaveLength(50)
    expect(container).toHaveTextContent(workListCopy.shown(50, 120))
    await user.click(more())
    await act(flush)
    expect(rows()).toHaveLength(100)
    expect(reader.library.list.calls.map(({ args }) => args.cursor)).toEqual([
      null,
      `0 ${keyOf(50)}`
    ])
    act(() => more().focus())
    await user.click(more())
    await act(flush)
    expect(rows()).toHaveLength(120)
    expect(container).toHaveTextContent(workListCopy.all(120))
    expect(screen.queryByRole('button', { name: workListCopy.more(50) })).toBeNull()
    expect(rowTitle(101)).toHaveFocus()
  })

  it('keep their rows when the next one cannot be read', async () => {
    fill(60)
    const { user, container } = await show()
    const answer = reader.library.list.auto
    reader.library.list.auto = refuse
    await user.click(more())
    await act(flush)
    expect(rows()).toHaveLength(50)
    expect(container).toHaveTextContent(workListCopy.moreFailed)
    reader.library.list.auto = answer
    await user.click(button(workListCopy.retry))
    await act(flush)
    expect(rows()).toHaveLength(60)
  })

  it('are read again from the start when the list has expired, up to the same number', async () => {
    fill(120)
    const { user } = await show()
    const answer = reader.library.list.auto!
    reader.library.list.auto = (request) =>
      reader.library.list.count === 2
        ? reader.library.reply<Page | 'expired'>('expired')
        : answer(request)
    await user.click(more())
    await act(flush)
    expect(reader.library.list.calls.map(({ args }) => args.cursor)).toEqual([
      null,
      `0 ${keyOf(50)}`,
      null,
      `1 ${keyOf(50)}`
    ])
    expect(rows()).toHaveLength(100)
  })

  it('are read again when old rows can have come back', async () => {
    fill(2)
    const { services } = await show()
    reader.library.changeOutside(() => fill(3))
    await act(async () => {
      services.library.focused()
      await flush()
    })
    expect(rows()).toHaveLength(3)
  })

  it('that never stop changing are a failure and not a list', async () => {
    fill(1)
    reader.library.list.auto = () => reader.library.reply<Page | 'expired'>('expired')
    const { user } = await show()
    expect(screen.getByRole('heading', { name: libraryCopy.unread })).toBeVisible()
    reader.library.list.auto = null
    await user.click(button(workListCopy.retry))
    expect(screen.getByText(workListCopy.loading)).toBeVisible()
  })
})

describe('the library itself', () => {
  it('says what the tab is for when it is empty', async () => {
    const { container } = await show()
    expect(container).toHaveTextContent(emptyCopy.queued.heading)
    expect(container).toHaveTextContent(emptyCopy.queued.text)
  })

  it('says that it is prepared, then why that failed, and works after “retry”', async () => {
    fill(1)
    reader.library.projects.auto = null
    reader.library.fail('backup')
    const { container, user } = await show()
    expect(container).toHaveTextContent(libraryCopy.opening)
    await act(async () => {
      reader.library.projects.last.reply(reader.library.reply([]))
      await flush()
    })
    expect(screen.getByRole('heading', { name: libraryCopy.notReady })).toBeVisible()
    expect(container).toHaveTextContent('没有完成备份，因此没有开始整理。请检查磁盘空间。')
    expect(container).toHaveTextContent(libraryCopy.untouched)
    // An empty list would say something that nobody knows.
    expect(container).not.toHaveTextContent(emptyCopy.queued.heading)
    reader.library.status = { phase: 'ready', outside: 0, skipped: 3 }
    reader.library.projects.auto = () => reader.library.reply([])
    await user.click(button(libraryCopy.retry))
    await act(flush)
    expect(rows()).toHaveLength(1)
    expect(container).toHaveTextContent(libraryCopy.skipped(3))
  })

  it('offers no repetition for a library of a newer application', async () => {
    reader.library.fail('newer')
    const { container } = await show()
    expect(container).toHaveTextContent('这个版本不能打开')
    expect(screen.queryByRole('button', { name: libraryCopy.retry })).toBeNull()
  })

  it('cannot be read when nobody answers', async () => {
    reader.library.projects.auto = refuse
    reader.library.open.auto = refuse
    const { user } = await show()
    expect(screen.getByRole('heading', { name: libraryCopy.unread })).toBeVisible()
    reader.library.projects.auto = () => reader.library.reply([])
    reader.library.open.auto = () => reader.library.reply(null)
    await user.click(button(libraryCopy.retry))
    await act(flush)
    expect(screen.getByText(emptyCopy.queued.text)).toBeVisible()
  })
})
