// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkKey } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { discoverCopy } from '../copy/discover'
import { currentSelection } from '../app/selection'
import { listCopy, PAGE_NAMES, readerCopy, TAB_NAMES } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import { pressNo, pressOn } from '../today/press.testSupport'
import { repositoryItem, resultItem, snapshotOf } from './discover.testSupport'
import {
  button,
  fake,
  page,
  resetPage,
  rows,
  services,
  settle,
  show,
  text,
  user
} from './discoverPage.testSupport'
import { messageTextOf } from '../app/services.testSupport'

const ONE = 'arxiv:2612.00001v1'
const NEWER = 'arxiv:2612.00001v2'
const TWO = 'arxiv:2612.00002v1'
const TOOL = 'github:tool'
/** Two versions of one paper, a repository and another paper. */
const FOUND = snapshotOf('one', 'first question', [
  resultItem('2612.00001'),
  repositoryItem('tool'),
  resultItem('2612.00001', { id: NEWER, externalId: '2612.00001v2', title: 'Newer version' }),
  resultItem('2612.00002')
])
const KEY = arxivKey('2612.00001')
const TOOL_KEY = 'item:github:tool' as WorkKey

beforeEach(resetPage)

const title = () => screen.getByRole('heading', { level: 1, name: PAGE_NAMES.discover })
const row = (id: string) => document.querySelector<HTMLElement>(`[data-result="${id}"]`)!
const item = (id: string) => within(row(id).closest('li')!)
const dismissButton = (id: string) => item(id).getByRole('button', { name: readerCopy.dismiss })
const reader = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
const inReader = () => within(reader()!)
const undo = () => act(() => services.undo.run())
const dismissWith = async (name: string = readerCopy.dismiss) => {
  await user.click(inReader().getByRole('button', { name: readerCopy.more }))
  await user.click(screen.getByRole('menuitem', { name }))
  await settle()
}

describe('dismissing a result', () => {
  it('hides every version of the work, moves on, and undo brings all of them back', async () => {
    await show(FOUND)
    expect(rows()).toEqual([ONE, TOOL, NEWER, TWO])
    await user.click(dismissButton(ONE))
    await settle()
    expect(rows()).toEqual([TOOL, TWO])
    expect(row(TOOL)).toHaveFocus()
    expect(screen.getByRole('heading', { name: '2 条结果' })).toBeVisible()
    act(() => row(TWO).focus())
    await undo()
    await settle()
    expect(rows()).toEqual([ONE, TOOL, NEWER, TWO])
    expect(row(TWO)).toHaveFocus()
    expect(reader()).toBeNull()
    expect(fake.library.marks(KEY).dismissed).toBe(false)
  })

  it('counts neither a dismissed result nor one that a filter hides twice', async () => {
    fake.library.put(TOOL_KEY, { marks: { dismissed: true } })
    await show(FOUND)
    await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '代码仓库')
    expect(screen.getByRole('heading', { name: '显示 0 / 3 条' })).toBeVisible()
    expect(text(discoverCopy.nothingLeft)).toBeVisible()
    expect(text(discoverCopy.allDismissed.heading)).toBeNull()
  })

  it('fills the shown rows with the next results', async () => {
    const many = Array.from({ length: 30 }, (_, index) => resultItem(`2611.0${1000 + index}`))
    await show(snapshotOf('one', 'first question', many))
    await user.click(dismissButton('arxiv:2611.01023v1'))
    expect(rows()).toHaveLength(24)
    expect(row('arxiv:2611.01024v1')).toHaveFocus()
    expect(screen.getByRole('heading', { name: '显示 24 / 29 条' })).toBeVisible()
    expect(button('再显示 5 条')).toBeVisible()
  })

  describe('at the end of the shown rows', () => {
    const LAST = 'arxiv:2611.01023v1'
    const NEXT = 'arxiv:2611.01024v1'
    /** The next result fills the rows and has the focus. */
    const dismissLast = async () => {
      const many = Array.from({ length: 30 }, (_, index) => resultItem(`2611.0${1000 + index}`))
      await show(snapshotOf('one', 'first question', many))
      act(() => dismissButton(LAST).focus())
      await user.keyboard('{Enter}')
      expect(rows()).not.toContain(LAST)
      expect(rows()).toHaveLength(24)
      expect(row(NEXT)).toHaveFocus()
    }
    const fail = async () => {
      fake.library.change.last.reply({
        ...fake.library.reply(null),
        value: { result: 'failed', problem: 'busy' }
      })
      await settle()
    }

    it('keeps the row with the focus when undo brings the last one back', async () => {
      await dismissLast()
      await settle()
      await undo()
      await settle()
      expect(rows().slice(23)).toEqual([LAST, NEXT])
      expect(row(NEXT)).toHaveFocus()
      expect(document.body).not.toHaveFocus()
      expect(screen.getByRole('heading', { name: '显示 25 / 30 条' })).toBeVisible()
      expect(button('再显示 5 条')).toBeVisible()
      // The filters begin with the usual number again.
      await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '论文')
      expect(rows()).toHaveLength(24)
    })

    it('keeps the row with the focus when nothing was stored', async () => {
      fake.library.change.auto = null
      await dismissLast()
      await fail()
      expect(rows().slice(23)).toEqual([LAST, NEXT])
      expect(row(NEXT)).toHaveFocus()
      expect(document.body).not.toHaveFocus()
      expect(fake.library.marks(arxivKey('2611.01023')).dismissed).toBe(false)
    })

    it('keeps a button of that row, too', async () => {
      fake.library.change.auto = null
      await dismissLast()
      const star = item(NEXT).getByRole('button', { name: listCopy.save })
      act(() => star.focus())
      await fail()
      expect(rows().slice(23)).toEqual([LAST, NEXT])
      expect(star).toHaveFocus()
    })

    it.each(['undo', 'failure'])(
      'shows no more rows after %s without a focus there',
      async (end) => {
        if (end === 'failure') fake.library.change.auto = null
        await dismissLast()
        act(() => title().focus())
        if (end === 'failure') await fail()
        else await undo()
        await settle()
        expect(rows()).toHaveLength(24)
        expect(rows().at(-1)).toBe(LAST)
        expect(title()).toHaveFocus()
      }
    )
  })

  it('says when all results are dismissed, which is not the same as no results', async () => {
    await show(FOUND)
    await user.click(dismissButton(TWO))
    expect(row(NEWER)).toHaveFocus()
    await user.click(dismissButton(NEWER))
    expect(row(TOOL)).toHaveFocus()
    await user.click(dismissButton(TOOL))
    await settle()
    expect(title()).toHaveFocus()
    expect(screen.getByRole('heading', { name: discoverCopy.allDismissed.heading })).toBeVisible()
    expect(text(discoverCopy.allDismissed.text)).toBeVisible()
    expect(text(discoverCopy.nothingLeft)).toBeNull()
    expect(text(discoverCopy.noMatch)).toBeNull()
    expect(screen.queryByRole('heading', { name: /条结果|条$/u })).toBeNull()
  })

  it('closes the reader when it shows the work, and undo does not open it again', async () => {
    await show(FOUND)
    await user.click(row(NEWER))
    await settle()
    await dismissWith()
    expect(reader()).toBeNull()
    expect(rows()).toEqual([TOOL, TWO])
    expect(row(TWO)).toHaveFocus()
    await undo()
    await settle()
    expect(rows()).toEqual([ONE, TOOL, NEWER, TWO])
    expect(reader()).toBeNull()
  })

  it('moves to the title and not to the filters when no other result matches', async () => {
    await show(FOUND)
    await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '代码仓库')
    await user.click(row(TOOL))
    await settle()
    await dismissWith()
    expect(reader()).toBeNull()
    expect(button(discoverCopy.clearFilters)).toBeVisible()
    expect(title()).toHaveFocus()
  })

  it('closes the reader also when another version of the open work is dismissed', async () => {
    await show(FOUND)
    await user.click(row(NEWER))
    await settle()
    fireEvent.contextMenu(row(ONE))
    await settle()
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    await settle()
    expect(reader()).toBeNull()
    expect(rows()).toEqual([TOOL, TWO])
  })

  it('keeps the reader when the work was dismissed somewhere else', async () => {
    await show(FOUND)
    await user.click(row(ONE))
    await settle()
    fake.library.changeOutside(() => fake.library.put(KEY, { marks: { dismissed: true } }))
    act(() => services.library.focused())
    await settle()
    expect(rows()).toEqual([TOOL, TWO])
    expect(inReader().getByRole('button', { name: readerCopy.restore })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(reader()).toBeNull()
    expect(title()).toHaveFocus()
  })

  it('brings the rows back when nothing was stored', async () => {
    await show(FOUND)
    fake.library.change.auto = null
    await user.click(dismissButton(TWO))
    expect(rows()).toEqual([ONE, TOOL, NEWER])
    fake.library.change.last.reply({
      ...fake.library.reply(null),
      value: { result: 'failed', problem: 'storage' }
    })
    await settle()
    expect(rows()).toEqual([ONE, TOOL, NEWER, TWO])
    expect(row(NEWER)).toHaveFocus()
    expect(messageTextOf(services)).toBe('没有保存。请重试。')
  })

  it('shows every result while the library cannot be read', async () => {
    fake.library.put(KEY, { marks: { dismissed: true } })
    fake.library.states.auto = refuse
    await show(FOUND)
    expect(rows()).toEqual([ONE, TOOL, NEWER, TWO])
  })

  it('acts once for one press', async () => {
    await show(FOUND)
    const pressed = dismissButton(ONE)
    act(() => pressed.focus())
    fireEvent.keyDown(pressed, { key: 'Enter' })
    fireEvent.click(pressed)
    expect(row(TOOL)).toHaveFocus()
    expect(fireEvent.keyDown(row(TOOL), { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.click(dismissButton(TOOL), { detail: 2 })
    fireEvent.click(row(TOOL).closest('li')!, { detail: 2 })
    await settle()
    expect(rows()).toEqual([TOOL, TWO])
    expect(reader()).toBeNull()
  })
})

describe('numbers that the marks can change', () => {
  const count = () => screen.queryByRole('heading', { name: /条结果$|^显示/u })
  const answers = () => {
    const { library } = fake
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
  }
  const many = snapshotOf(
    'one',
    'first question',
    Array.from({ length: 30 }, (_, index) => resultItem(`2611.0${1000 + index}`))
  )

  it('are left out until the marks were read once, and the rows can be used', async () => {
    fake.library.put(arxivKey('2611.01000'), { marks: { dismissed: true } })
    fake.library.states.auto = null
    await show(many)
    expect(rows()).toHaveLength(24)
    expect(count()).toBeNull()
    await user.click(button(discoverCopy.showMore(null)))
    expect(rows()).toHaveLength(30)
    answers()
    for (const call of fake.library.states.calls)
      call.reply(fake.library.reply(call.args.map(fake.library.stateOf)))
    await settle()
    expect(rows()).toHaveLength(29)
    expect(count()).toHaveTextContent('29 条结果')
  })

  it('are left out after a failed first read, until a retry', async () => {
    fake.library.states.auto = refuse
    await show(many)
    expect(count()).toBeNull()
    expect(text(listCopy.stateFailed)).toBeVisible()
    answers()
    await user.click(button(listCopy.retry))
    await settle()
    expect(count()).toHaveTextContent('显示 24 / 30 条')
    expect(button('再显示 6 条')).toBeVisible()
  })

  it('stay while the marks are read again', async () => {
    await show(FOUND)
    const { states } = fake.library
    const reads = states.count
    states.auto = null
    fake.library.changeOutside(() => fake.library.put(KEY, { marks: { dismissed: true } }))
    act(() => services.library.focused())
    await settle()
    expect(states.count).toBeGreaterThan(reads)
    expect(rows()).toHaveLength(4)
    expect(count()).toHaveTextContent('4 条结果')
  })
})

describe('the second click of a double click', () => {
  const star = (id: string) => item(id).getByRole('button', { name: listCopy.save })
  /** Even a third click still belongs to the first one. */
  const second = (id: string) => pressOn(() => star(id), settle)

  it('changes no other result after the context menu dismissed one', async () => {
    await show(FOUND)
    fireEvent.contextMenu(row(TOOL))
    await settle()
    fireEvent.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }), { detail: 1 })
    await second(NEWER)
    expect(rows()).toEqual([ONE, NEWER, TWO])
    expect(fake.library.marks(TOOL_KEY).dismissed).toBe(true)
    expect(fake.library.marks(KEY).saved).toBe(false)
    expect(fake.library.changes()).toHaveLength(1)
  })

  it('changes no result after the reader dismissed its work', async () => {
    await show(FOUND)
    await user.click(row(TOOL))
    await settle()
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    fireEvent.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }), { detail: 1 })
    await second(NEWER)
    expect(reader()).toBeNull()
    expect(fake.library.changes()).toHaveLength(1)
  })

  it('changes no result after the filters were removed', async () => {
    await show(FOUND)
    fake.library.changeOutside(() => fake.library.put(TOOL_KEY, { marks: { dismissed: true } }))
    act(() => services.library.focused())
    await settle()
    await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '代码仓库')
    fireEvent.click(button(discoverCopy.clearFilters), { detail: 1 })
    await second(TWO)
    expect(fake.library.changes()).toEqual([])
  })

  it('leaves the focus on the next title, and Enter opens that one', async () => {
    await show(FOUND)
    pressNo(1, dismissButton(TOOL))
    expect(row(NEWER)).toHaveFocus()
    await pressOn(() => dismissButton(NEWER), settle)
    expect(row(NEWER)).toHaveFocus()
    await user.keyboard('{Enter}')
    await settle()
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent('Newer version')
    expect(fake.library.marks(KEY).dismissed).toBe(false)
  })

  it('switches the same star again', async () => {
    await show(FOUND)
    const pressed = star(TWO)
    fireEvent.click(pressed, { detail: 1 })
    fireEvent.click(pressed, { detail: 2 })
    fireEvent.click(pressed, { detail: 3 })
    expect(fake.library.changes()).toHaveLength(1)
    await settle()
    expect(fake.library.marks(arxivKey('2612.00002')).saved).toBe(true)
  })
})

describe('the marks of a result', () => {
  it('are all in the row', async () => {
    await show(FOUND)
    await user.click(item(TOOL).getByRole('button', { name: listCopy.save }))
    await user.click(item(TOOL).getByRole('button', { name: listCopy.queue }))
    await settle()
    expect(fake.library.marks(TOOL_KEY)).toMatchObject({ saved: true, queued: true })
    expect(reader()).toBeNull()
  })
})

describe('a paper that is opened here', () => {
  const reads = () =>
    fake.library.changes().filter((change) => change.kind === 'mark' && change.mark === 'read')

  it('becomes read once for each opening, and its row looks the same', async () => {
    const view = await show(FOUND)
    const { className } = row(ONE).closest('li')!
    await user.click(row(ONE))
    await settle()
    expect(reads()).toEqual([
      {
        kind: 'mark',
        key: KEY,
        origin: { kind: 'session', sessionId: 'one', itemId: ONE },
        mark: 'read',
        value: true,
        by: 'opening'
      }
    ])
    expect(services.undo.getSnapshot().available).toBe(false)
    await dismissWith(readerCopy.markUnread)
    expect(fake.library.marks(KEY).read).toBe(false)
    // A page in front of this one comes and goes, and the paper is still the same opening.
    view.rerender(page(false))
    view.rerender(page(true))
    await settle()
    expect(reads()).toHaveLength(2)
    await user.keyboard('{Escape}')
    expect(row(ONE).closest('li')!.className).toBe(className)
    await user.click(row(ONE))
    await settle()
    expect(fake.library.marks(KEY).read).toBe(true)
  })

  it.each([
    ['a repository', TOOL],
    ['a paper whose marks are unknown', TWO]
  ])('becomes read again after %s was opened from the list', async (_name, other) => {
    const unknown = arxivKey('2612.00002')
    const states = fake.library.states.auto!
    // Nobody answers for this one paper.
    fake.library.states.auto = (keys) => states(keys.filter((key) => key !== unknown))
    fake.library.work.auto = null
    await show(FOUND)
    await user.click(row(ONE))
    await settle()
    await dismissWith(readerCopy.markUnread)
    expect(fake.library.marks(KEY).read).toBe(false)
    await user.click(row(other))
    await settle()
    expect(reads()).toHaveLength(2)
    await user.click(row(ONE))
    await settle()
    expect(fake.library.marks(KEY).read).toBe(true)
    expect(reads()).toHaveLength(3)
    // Only for each opening: unread again, and then everything is read again.
    await dismissWith(readerCopy.markUnread)
    act(() => services.library.focused())
    await settle()
    expect(fake.library.marks(KEY).read).toBe(false)
    expect(reads()).toHaveLength(4)
  })

  const readerTab = (name: string) =>
    inReader().getByRole('tab', { name: new RegExp(`^${name}`, 'u') })

  it('from the command “analyze” of its row is not read before its text is shown', async () => {
    await show(FOUND)
    act(() => row(ONE).focus())
    act(() => currentSelection()!.analyze!())
    await settle()
    expect(readerTab(TAB_NAMES.analysis)).toHaveAttribute('aria-selected', 'true')
    expect(fake.library.marks(KEY).read).toBe(false)
    expect(reads()).toEqual([])
    await user.click(readerTab(TAB_NAMES.reading))
    await settle()
    expect(reads()).toMatchObject([{ key: KEY, value: true, by: 'opening' }])
    await dismissWith(readerCopy.markUnread)
    await user.click(readerTab(TAB_NAMES.notes))
    await user.click(readerTab(TAB_NAMES.reading))
    act(() => services.library.focused())
    await settle()
    expect(fake.library.marks(KEY).read).toBe(false)
    expect(reads()).toHaveLength(2)
  })

  it('is not marked when it is no paper', async () => {
    await show(FOUND)
    await user.click(row(TOOL))
    await settle()
    expect(reads()).toEqual([])
  })

  it('waits until its marks are known and the user sees the page', async () => {
    // The detail of the open work also has its marks.
    fake.library.states.auto = null
    fake.library.work.auto = null
    const view = await show(FOUND)
    await user.click(row(ONE))
    await settle()
    view.rerender(page(false))
    const { states } = fake.library
    states.auto = (keys) => fake.library.reply(keys.map(fake.library.stateOf))
    for (const call of states.calls)
      call.reply(fake.library.reply(call.args.map(fake.library.stateOf)))
    await settle()
    expect(reads()).toEqual([])
    view.rerender(page(true))
    await settle()
    // Leaving through the navigation closes the reader; here only the page was covered.
    expect(reader()).not.toBeNull()
    expect(reads()).toHaveLength(1)
  })
})
