// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DiscoverSnapshot } from '../../../../shared/discover'
import { listCopy, readerCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeReader.testSupport'
import { repositoryItem, resultItem, snapshotOf, summaryOf } from './discover.testSupport'
import {
  ask,
  button,
  fake,
  FIRST,
  notices,
  page,
  question,
  resetPage,
  rows,
  services,
  settle,
  show,
  text,
  user
} from './discoverPage.testSupport'
import { messageTextOf } from '../app/services.testSupport'

const OLD = snapshotOf('old', 'old question', [resultItem('2612.00007')])
const EMPTY = snapshotOf('empty', 'empty question')
const PARTIAL = snapshotOf('one', 'first question', [resultItem('2612.00001')], {
  arxiv: 'healthy',
  github: 'failed'
})
type LatestRead = (typeof fake.latest.calls)[number]
const RETRY = '重试未完成的来源'
const RELOAD = '重新读取上次检索'

/** The line under the question that says whose results are below. It is outside the scrolling list. */
const owner = () => {
  const line = document.querySelector('.tr-owner')
  expect(line?.closest('.tr-discover > .tr-scroll') ?? null).toBeNull()
  return line?.textContent ?? null
}
const message = () => messageTextOf(services) ?? null
const answer = (snapshot: DiscoverSnapshot) =>
  fake.local.last.reply({ kind: 'discover', snapshot, itemId: 'any' })

beforeEach(resetPage)

describe('whose results are shown', () => {
  beforeEach(() => {
    fake.recent.auto = () => [summaryOf(FIRST), summaryOf(OLD), summaryOf(EMPTY)]
    fake.local.auto = null
  })

  it('names the question all the time while a stored search is read', async () => {
    await show()
    expect(owner()).toBeNull()
    await user.click(button('old question'))
    expect(owner()).toBe('下面是“first question”的结果。')
    expect(text('正在读取这次检索')).toBeVisible()
    expect(rows()).toHaveLength(3)
    answer(OLD)
    await settle()
    expect(owner()).toBeNull()
    expect(rows()).toEqual(['arxiv:2612.00007v1'])
  })

  it.each([
    ['fails', () => fake.local.last.fail(), '记录读取失败重试'],
    ['finds nothing', () => fake.local.last.reply(null), '这次检索的记录已不存在。']
  ])('keeps the results and their question when the read %s', async (_name, end, notice) => {
    await show()
    await user.click(button('old question'))
    end()
    await settle()
    expect(rows()).toHaveLength(3)
    expect(owner()).toBe('尚未检索。下面是“first question”的结果。')
    expect(notices()).toContain(notice)
  })

  it('names the question also while the last search is read again or a retry runs', async () => {
    await show(PARTIAL)
    await user.type(question(), ' changed')
    fake.latest.auto = null
    act(() => services.discover.retryLatest())
    expect(owner()).toBe('尚未检索。下面是“first question”的结果。')
    await user.click(button(RETRY))
    expect(owner()).toBe('尚未检索。下面是“first question”的结果。')
  })

  it('speaks of no results when the shown search has none', async () => {
    await show(EMPTY)
    expect(owner()).toBeNull()
    // The question of a stored search without results is only filled in.
    await user.click(button('empty question'))
    expect(owner()).toBe('尚未检索')
    await user.type(question(), ' changed')
    expect(owner()).toBe('尚未检索')
    await user.click(button('old question'))
    expect(owner()).toBeNull()
    expect(text('没有找到匹配的结果。')).toBeNull()
    fake.local.last.fail()
    await settle()
    expect(owner()).toBe('尚未检索')
    expect(text('没有找到匹配的结果。')).toBeVisible()
  })

  it('keeps the retry of the newest search beside a question that was only filled in', async () => {
    await show(PARTIAL)
    await user.click(button('empty question'))
    expect(owner()).toBe('尚未检索。下面是“first question”的结果。')
    await user.click(button(RETRY))
    expect(fake.retry.last.args).toMatchObject({ sessionId: 'one', sources: ['github'] })
    expect(fake.search.count).toBe(0)
  })

  it.each([
    [{ arxiv: 'failed' }, '所有来源都没有完成。'],
    [{ arxiv: 'canceled' }, '检索已取消。1 个来源没有完成。'],
    [{ arxiv: 'no_results', github: 'failed' }, '1 个来源没有完成：GitHub（失败）']
  ] as const)('names the question of a retry when no row does (%j)', async (outcomes, ending) => {
    await show(snapshotOf('one', 'first question', [], outcomes))
    expect(notices()[0]).toBe(`${ending}${RETRY}`)
    await user.click(button('empty question'))
    expect(owner()).toBe('尚未检索')
    expect(notices()[1]).toBe(`“first question”：${ending}${RETRY}`)
    await user.click(button(RETRY))
    expect(fake.retry.last.args).toMatchObject({ sessionId: 'one' })
    expect(fake.search.count).toBe(0)
  })

  it.each([
    ['success', () => answer(OLD)],
    ['failure', () => fake.local.last.fail()]
  ])('drops a late %s after the replaced question was taken back', async (_name, end) => {
    await show()
    await user.clear(question())
    await user.type(question(), 'my own question')
    await user.click(button('old question'))
    await act(async () => void (await services.undo.run()))
    expect(text('正在读取这次检索')).toBeNull()
    end()
    await settle()
    expect(question().value).toBe('my own question')
    expect(rows()).toHaveLength(3)
    expect(owner()).toBe('尚未检索。下面是“first question”的结果。')
    expect(text(/记录读取失败/u)).toBeNull()
  })

  it('gives back only the question when the stored search is already shown', async () => {
    await show()
    await user.type(question(), ' changed')
    await user.click(button('old question'))
    answer(OLD)
    await settle()
    await act(async () => void (await services.undo.run()))
    expect(question().value).toBe('first question changed')
    expect(owner()).toBe('尚未检索。下面是“old question”的结果。')
  })
})

describe('how a search ended', () => {
  const PART = '已完成的来源中没有匹配的结果。'

  it.each([
    [{ arxiv: 'failed', github: 'failed' }, [`所有来源都没有完成。${RETRY}`]],
    [{ arxiv: 'canceled' }, [`检索已取消。1 个来源没有完成。${RETRY}`]],
    [{ arxiv: 'failed', github: 'canceled' }, [`检索已取消。2 个来源没有完成。${RETRY}`]],
    [{ arxiv: 'no_results', github: 'canceled' }, [`检索已取消。1 个来源没有完成。${RETRY}`, PART]],
    [{ arxiv: 'partial' }, [`1 个来源没有完成：arXiv（部分完成）${RETRY}`]],
    [{ arxiv: 'no_results', github: 'failed' }, [`1 个来源没有完成：GitHub（失败）${RETRY}`, PART]],
    [{ arxiv: 'no_results' }, ['没有找到匹配的结果。']]
  ] as const)('says exactly this for %j', async (outcomes, expected) => {
    await show(snapshotOf('one', 'first question', [], outcomes))
    expect(notices()).toEqual(expected)
  })

  it.each([
    [[], '检索已结束。1 个来源没有完成，得到 0 条结果。'],
    [[resultItem('2612.00002')], '检索已结束。1 个来源没有完成，得到 1 条结果。']
  ])('does not call a partial search finished on another page', async (items, expected) => {
    const view = await show()
    await ask('second')
    view.rerender(page(false))
    fake.search.last.reply(
      snapshotOf('two', 'second', items, {
        arxiv: items.length ? 'healthy' : 'no_results',
        github: 'failed'
      })
    )
    await settle()
    expect(message()).toBe(expected)
  })
})

describe('the newest search', () => {
  beforeEach(() => {
    fake.recent.auto = () => [summaryOf(PARTIAL)]
    fake.local.auto = () => ({ kind: 'discover', snapshot: PARTIAL, itemId: 'any' })
  })
  /** The runner store reads the last search first; only the read of the page fails. */
  async function showWithoutLatest() {
    let reads = 0
    fake.latest.auto = () => {
      reads += 1
      return reads === 1 ? PARTIAL : refuse()
    }
    await show(null)
  }

  it('can be read again after a stored search was shown, and then be retried', async () => {
    await showWithoutLatest()
    expect(button(RELOAD)).toBeVisible()
    await user.click(button('first question'))
    await settle()
    expect(rows()).toHaveLength(1)
    expect(screen.queryByRole('button', { name: RETRY })).toBeNull()
    const { session } = services.discover.getSnapshot()
    fake.latest.auto = () => PARTIAL
    await user.click(button(RELOAD))
    await settle()
    expect(screen.queryByRole('button', { name: RELOAD })).toBeNull()
    expect(services.discover.getSnapshot().session).toBe(session)
    await user.click(button(RETRY))
    expect(fake.retry.last.args).toMatchObject({ sessionId: 'one', sources: ['github'] })
  })

  it('only decides about the retry when another search is shown', async () => {
    await showWithoutLatest()
    await user.click(button('first question'))
    await settle()
    fake.latest.auto = () => snapshotOf('newer', 'newer question', [resultItem('2612.00008')])
    await user.click(button(RELOAD))
    await settle()
    expect(rows()).toEqual(['arxiv:2612.00001v1'])
    expect(question().value).toBe('first question')
    expect(notices()).toContain('这是较早的检索。要补上未完成的来源，请重新检索。')
  })

  it.each([
    ['fails', (read: LatestRead) => read.fail()],
    ['answers', (read: LatestRead) => read.reply(PARTIAL)]
  ])('is the new search, also when an older read %s after it', async (_name, end) => {
    fake.latest.auto = null
    await show(null)
    const early = fake.latest.calls.at(-1)!
    fake.latest.calls.at(0)!.reply(PARTIAL)
    await settle()
    await ask('second')
    const next = snapshotOf('two', 'second', [resultItem('2612.00002')], {
      arxiv: 'healthy',
      github: 'failed'
    })
    fake.search.last.reply(next)
    await settle()
    end(early)
    await settle()
    expect(services.discover.getSnapshot()).toMatchObject({ latest: 'ready', latestId: 'two' })
    expect(screen.queryByRole('button', { name: RELOAD })).toBeNull()
    expect(button(RETRY)).toBeVisible()
  })
})

describe('the session of an operation', () => {
  /** The same item in two searches, with another title in each. */
  const inFirst = repositoryItem('tool', { title: 'Repository of the first' })
  const inOld = repositoryItem('tool', { title: 'Repository of the old' })
  const A = snapshotOf('one', 'first question', [inFirst])
  const B = snapshotOf('old', 'old question', [inOld])

  beforeEach(() => {
    fake.recent.auto = () => [summaryOf(B)]
    fake.local.auto = (target) =>
      target.kind === 'discover' ? { kind: 'discover', snapshot: B, itemId: 'any' } : null
  })
  /** Each saved item with the search that the main process takes it from. */
  const saves = () =>
    fake.library
      .changes()
      .map(
        (change) =>
          'origin' in change &&
          change.origin.kind === 'session' && [change.origin.sessionId, change.origin.itemId]
      )
  const showOld = async () => {
    await user.click(button('old question'))
    await settle()
  }
  const saveInReader = async () => {
    await act(flush)
    const reader = screen.getByRole('region', { name: readerCopy.paperRegion })
    await user.click(within(reader).getByRole('button', { name: listCopy.save }))
    await settle()
  }
  const saveInMenu = async (title: string) => {
    fireEvent.contextMenu(button(title))
    await settle()
    await user.click(screen.getByRole('menuitem', { name: listCopy.save }))
    await settle()
  }

  it('is the shown one for the star in the reader', async () => {
    await show(A)
    await user.click(button('Repository of the first'))
    await saveInReader()
    expect(saves()).toEqual([['one', 'github:tool']])
  })

  it('is the stored one for the star in the reader of a recent search', async () => {
    await show(A)
    await showOld()
    await user.click(button('Repository of the old'))
    await saveInReader()
    expect(saves()).toEqual([['old', 'github:tool']])
  })

  it('is the shown one for the menu of a row', async () => {
    await show(A)
    await saveInMenu('Repository of the first')
    expect(saves()).toEqual([['one', 'github:tool']])
  })

  it('is the stored one for the menu of a row of a recent search', async () => {
    await show(A)
    await showOld()
    await saveInMenu('Repository of the old')
    expect(saves()).toEqual([['old', 'github:tool']])
  })
})
