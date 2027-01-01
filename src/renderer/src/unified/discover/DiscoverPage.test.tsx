// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { messageTextOf, pressStar } from '../app/services.testSupport'
import { libraryCopy, listCopy, readerCopy } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import {
  CANCELED,
  CHECKED_AT,
  repositoryItem,
  resultItem,
  snapshotOf,
  summaryOf,
  wikiStatusOf
} from './discover.testSupport'
import {
  ask,
  button,
  fake,
  FIRST,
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

const many = (count: number, from = 1000) =>
  Array.from({ length: count }, (_, index) => resultItem(`2611.0${from + index}`))
const SAVE_NAMES = new RegExp(`^(${listCopy.save}|${listCopy.unsave})$`, 'u')
const FIRST_ITEM = { itemId: 'arxiv:2612.00001v1', workKey: arxivKey('2612.00001') }

// A date of another year is shown with its year, so the day of the run must not matter. Only `Date`
// stands still; the timers stay real.
beforeEach(() => void vi.setSystemTime(new Date(2026, 11, 31, 12)))
afterEach(() => void vi.useRealTimers())
beforeEach(resetPage)

describe('question', () => {
  it('searches with Enter once and writes a line with Shift and Enter', async () => {
    await show(null)
    await user.type(question(), 'one{Shift>}{Enter}{/Shift}two')
    expect(question().value).toBe('one\ntwo')
    expect(fake.search.count).toBe(0)
    await user.keyboard('{Enter}')
    fireEvent.keyDown(question(), { key: 'Enter', repeat: true })
    expect(fake.search.calls.map(({ args }) => args.request.intent)).toEqual(['one\ntwo'])
    expect(question().value).toBe('one\ntwo')
  })

  it('does not search while an input method composes', async () => {
    await show()
    fireEvent.keyDown(question(), { key: 'Enter', isComposing: true })
    fireEvent.keyDown(question(), { key: 'Enter', keyCode: 229 })
    expect(fake.search.count).toBe(0)
    fireEvent.keyDown(question(), { key: 'Enter', repeat: true })
    expect(fake.search.count).toBe(0)
  })

  it('names the limit when it is reached', async () => {
    await show(null)
    expect(question()).toHaveAttribute('maxlength', '2000')
    fireEvent.change(question(), { target: { value: 'a'.repeat(1_999) } })
    expect(text('最多 2,000 字')).toBeNull()
    fireEvent.change(question(), { target: { value: 'a'.repeat(2_000) } })
    expect(text('最多 2,000 字')).toBeVisible()
  })

  it('says why it cannot search and does not search when the reason goes away', async () => {
    fake.preference.auto = null
    fake.latest.auto = () => null
    await show(null)
    expect(text('请先输入研究问题。')).toBeVisible()
    await ask('new question')
    expect(text('正在读取默认来源。')).toBeVisible()
    expect(button('检索')).toBeDisabled()
    fake.preference.last.fail()
    await settle()
    expect(text(/读不到默认来源/u)).toBeVisible()
    await user.click(button('重试'))
    fake.preference.last.reply({
      sources: ['arxiv', 'github'],
      unavailable: [],
      origin: 'user',
      updatedAt: CHECKED_AT
    })
    await settle()
    expect(button('检索')).toBeEnabled()
    expect(fake.search.count).toBe(0)
  })

  it('does not take another runner when the last one is not available', async () => {
    fake.agents.auto = () => []
    await show()
    expect(
      text('本机 Claude Code现在不可用。请选择其他方式，或在“设置”的“分析”中检查。')
    ).toBeVisible()
    expect(button('检索')).toBeDisabled()
    await user.click(button('计划：本机 Claude Code'))
    const menu = screen.getByRole('menu', { name: '选择生成计划的方式' })
    expect(within(menu).getByText('生成检索计划可能产生费用。')).toBeVisible()
    expect(within(menu).getByRole('menuitemradio', { name: /本机 Codex/u })).toBeDisabled()
    await user.click(within(menu).getByRole('menuitemradio', { name: /模型服务/u }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button('计划：模型服务')).toHaveFocus()
    await user.click(button('检索'))
    expect(fake.search.last.args.request.runner).toBe('model-provider')
  })

  it('offers to look for the runners again', async () => {
    fake.provider.auto = refuse
    await show()
    expect(text(/读不到可用的计划方式/u)).toBeVisible()
    fake.provider.auto = () => null
    await user.click(button('重试'))
    await settle()
    expect(text(/读不到可用的计划方式/u)).toBeNull()
    expect(button('检索')).toBeEnabled()
  })
})

describe('sources', () => {
  const menu = () => screen.getByRole('menu', { name: '选择来源' })
  const item = (name: string) => within(menu()).getByRole('menuitemcheckbox', { name })

  it('chooses sources only for this search and stays open', async () => {
    await show()
    await user.click(button('2 / 22 个来源'))
    expect(within(menu()).getByText('仅影响这次检索')).toBeVisible()
    expect(within(menu()).getAllByRole('group')).toHaveLength(5)
    expect(item('arXiv')).toBeChecked()
    await user.click(item('arXiv'))
    expect(item('arXiv')).not.toBeChecked()
    await user.click(item('GitHub'))
    expect(button('0 / 22 个来源')).toBeVisible()
    expect(text('请至少选择一个来源。')).toBeVisible()
    await user.click(within(menu()).getByRole('menuitem', { name: '全选' }))
    expect(button('全部 22 个来源')).toBeVisible()
    await user.click(within(menu()).getByRole('menuitem', { name: '恢复默认' }))
    expect(button('2 / 22 个来源')).toBeVisible()
  })

  it('is used with the keyboard and closes for Escape, Tab and a click elsewhere', async () => {
    await show()
    const opener = button('2 / 22 个来源')
    opener.focus()
    await user.keyboard('{Enter}')
    expect(within(menu()).getByRole('menuitem', { name: '全选' })).toHaveFocus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(item('arXiv')).toHaveFocus()
    await user.keyboard(' ')
    expect(item('arXiv')).not.toBeChecked()
    await user.keyboard('{End}')
    expect(within(menu()).getAllByRole('menuitemcheckbox').at(-1)).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(opener).toHaveFocus()

    await user.keyboard('{Enter}{Tab}')
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(opener)
    await user.click(question())
    expect(screen.queryByRole('menu')).toBeNull()
    expect(question()).toHaveFocus()
  })
})

describe('run', () => {
  it('shows the progress in place of the old results, and cancels', async () => {
    fake.recent.auto = () => [summaryOf(FIRST)]
    await show()
    await ask('new question')
    expect(text('正在生成检索计划')).toBeVisible()
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
    expect(rows()).toEqual([])
    expect(button('2 / 22 个来源')).toBeDisabled()
    expect(button('计划：本机 Claude Code')).toBeDisabled()
    expect(button('first question')).toBeDisabled()
    act(() => fake.progress({ completedSources: 1 }))
    expect(text('已完成 1 / 2 个来源')).toBeVisible()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')

    await user.click(button('取消'))
    expect(button('正在取消')).toHaveAttribute('aria-disabled', 'true')
    expect(button('正在取消')).toHaveFocus()
    await user.click(button('正在取消'))
    expect(fake.cancel.count).toBe(1)
  })

  it('keeps the text written during a run and the earlier results', async () => {
    await show()
    await ask('second')
    await user.type(question(), ' and more')
    fake.search.last.fail(CANCELED)
    await settle()
    expect(question().value).toBe('second and more')
    expect(rows()).toHaveLength(3)
    expect(text(/尚未检索。下面是“/u)?.closest('.tr-notice')).toHaveTextContent(
      '尚未检索。下面是“first question”的结果。'
    )
    await user.clear(question())
    await user.type(question(), '  first question ')
    expect(text(/尚未检索/u)).toBeNull()
  })

  it('offers to search again after a failed plan', async () => {
    await show()
    await ask('second')
    fake.search.last.fail()
    await settle()
    expect(text(/没有生成检索计划。问题和选择都已保留。/u)).toBeVisible()
    expect(rows()).toHaveLength(3)
    await user.click(button('重试'))
    expect(fake.search.count).toBe(2)
    expect(button('取消')).toHaveFocus()
    expect(text(/没有生成检索计划/u)).toBeNull()
  })

  it('does not cancel with the second half of a double click', async () => {
    await show()
    await user.dblClick(button('检索'))
    expect(fake.search.count).toBe(1)
    expect(fake.cancel.count).toBe(0)
  })
})

describe('outcome', () => {
  const partial = (id = 'one') =>
    snapshotOf(id, 'first question', [resultItem('2612.00001')], {
      arxiv: 'healthy',
      github: 'failed',
      'folo:64': 'partial'
    })

  it('names the unfinished sources and retries only them beside the old results', async () => {
    await show(partial())
    expect(text(/2 个来源没有完成/u)).toHaveTextContent(
      /^2 个来源没有完成：GitHub（失败）、.+（部分完成）重试未完成的来源$/u
    )
    await user.click(button('重试未完成的来源'))
    expect(fake.retry.last.args).toMatchObject({ sessionId: 'one', sources: ['github', 'folo:64'] })
    expect(button('取消')).toHaveFocus()
    expect(rows()).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '重试未完成的来源' })).toBeNull()
    fake.retry.last.reply(
      snapshotOf('two', 'first question', [repositoryItem('tool')], {
        arxiv: 'healthy',
        github: 'healthy'
      })
    )
    await settle()
    expect(rows()).toEqual(['github:tool'])
    expect(text('原来的 1 条结果不在新的结果中。')).toBeVisible()
    expect(text(/没有完成/u)).toBeNull()
  })

  it('keeps the notice when a retry is refused', async () => {
    await show(partial())
    await user.click(button('重试未完成的来源'))
    fake.retry.last.fail()
    await settle()
    expect(text('重试没有完成。原来的结果没有改变。')).toBeVisible()
    expect(text(/2 个来源没有完成/u)).toBeVisible()
    expect(rows()).toHaveLength(1)
  })

  it('does not retry an earlier search', async () => {
    fake.recent.auto = () => [summaryOf(partial('old'), { intent: 'older question' })]
    await show()
    fake.local.auto = null
    await user.click(button('older question'))
    fake.local.last.reply({ kind: 'discover', snapshot: partial('old'), itemId: 'any' })
    await settle()
    expect(text('这是较早的检索。要补上未完成的来源，请重新检索。')).toBeVisible()
    expect(screen.queryByRole('button', { name: '重试未完成的来源' })).toBeNull()
  })

  it.each([
    [{ arxiv: 'failed', github: 'failed' }, '所有来源都没有完成。', true],
    [{ arxiv: 'no_results', github: 'no_results' }, '没有找到匹配的结果。', false],
    [{ arxiv: 'no_results', github: 'canceled' }, '检索已取消。1 个来源没有完成。', true],
    [{ arxiv: 'no_results', github: 'failed' }, '已完成的来源中没有匹配的结果。', true]
  ] as const)('explains %j', async (outcomes, message, canRetry) => {
    await show(snapshotOf('one', 'first question', [], outcomes))
    expect(text(message)).toBeVisible()
    expect(screen.queryAllByRole('button', { name: '重试未完成的来源' })).toHaveLength(
      canRetry ? 1 : 0
    )
    expect(screen.queryByRole('combobox')).toBeNull()
    if (message !== '没有找到匹配的结果。') expect(text('没有找到匹配的结果。')).toBeNull()
  })

  it('offers to read the last search again', async () => {
    fake.latest.auto = refuse
    await show(null)
    expect(text(/没有读到上次检索。/u)).toBeVisible()
    fake.latest.auto = () => FIRST
    await user.click(button('重新读取上次检索'))
    await settle()
    expect(rows()).toHaveLength(3)
  })
})

describe('results', () => {
  it('names the source, the day and the wiki status of each result', async () => {
    fake.wiki.auto = null
    const monthly = resultItem('month', {
      id: 'folo:611:month',
      source: 'folo:611',
      url: 'https://example.org/month',
      summary: '2026年11月',
      publishedAt: '2026-11-01T00:00:00.000Z',
      reasons: ['Published 20 days ago', 'Summary matches “edge”', 'Something else']
    })
    await show(snapshotOf('one', 'first question', [...FIRST.items, monthly]))
    const meta = () => [...document.querySelectorAll('.tr-row-meta')].map((row) => row.textContent)
    expect(meta().slice(0, 2)).toEqual([
      'arXiv 2612.00001 · 12月19日 · 正在检查',
      'GitHub 仓库 · 12月19日'
    ])
    expect(meta()[3]).toMatch(/ · 2026年11月$/u)
    expect(screen.getAllByText('标题包含“edge”')).toHaveLength(3)
    expect(text('摘要包含“edge”，Something else')).toBeVisible()
    fake.wiki.last.reply({
      checkedAt: CHECKED_AT,
      statuses: {
        '2612.00001': wikiStatusOf('2612.00001', 'recorded', 'note.md'),
        '2612.00003': wikiStatusOf('2612.00003', 'not-found')
      }
    })
    await settle()
    expect(meta().slice(0, 3)).toEqual([
      'arXiv 2612.00001 · 12月19日 · 已收录',
      'GitHub 仓库 · 12月19日',
      'arXiv 2612.00003 · 12月19日'
    ])
    await user.selectOptions(screen.getByRole('combobox', { name: '知识库' }), '已收录')
    expect(rows()).toEqual(['arxiv:2612.00001v1'])
    expect(screen.getByRole('heading', { name: '显示 1 / 4 条' })).toBeVisible()
  })

  it('disables the wiki filter only when no paper of this list can be read', async () => {
    fake.wiki.auto = ({ arxivIds }) => ({
      checkedAt: CHECKED_AT,
      statuses: Object.fromEntries(arxivIds.map((id) => [id, wikiStatusOf(id, 'unavailable')]))
    })
    await show()
    expect(screen.getByRole('combobox', { name: '知识库' })).toBeDisabled()
    expect(button('重新检查')).toBeVisible()
    fake.wiki.auto = ({ arxivIds }) => ({
      checkedAt: CHECKED_AT,
      statuses: Object.fromEntries(
        arxivIds.map((id, index) => [id, wikiStatusOf(id, index ? 'unavailable' : 'not-found')])
      )
    })
    await user.click(button('重新检查'))
    await settle()
    expect(fake.wiki.last.args.refresh).toBe(true)
    expect(screen.getByRole('combobox', { name: '知识库' })).toBeEnabled()
  })

  it('offers to clear filters that leave nothing', async () => {
    await show()
    await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '其他')
    expect(screen.getByRole('heading', { name: '没有符合条件的结果' })).toBeVisible()
    await user.click(button('清除筛选'))
    expect(rows()).toHaveLength(3)
    expect(screen.getByRole('combobox', { name: '类型' })).toHaveDisplayValue('全部')
    await user.selectOptions(screen.getByRole('combobox', { name: '时间' }), '近 7 天')
    await user.selectOptions(screen.getByRole('combobox', { name: '排序' }), '最新')
    expect(services.discover.getSnapshot().filters).toMatchObject({
      timeRange: '7d',
      sortOrder: 'newest'
    })
  })

  it('shows 24 results at first and then the next ones', async () => {
    await show(snapshotOf('one', 'first question', many(50)))
    expect(screen.getByRole('heading', { name: '显示 24 / 50 条' })).toBeVisible()
    await user.click(button('再显示 24 条'))
    expect(rows()).toHaveLength(48)
    expect(document.activeElement).toHaveAttribute('data-result', rows()[24])
    await user.click(button('再显示 2 条'))
    expect(screen.getByRole('heading', { name: '50 条结果' })).toBeVisible()
  })

  it('W1-fail: shows the star at once and takes it back when it was not stored', async () => {
    await show()
    fake.library.change.auto = refuse
    await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    await settle()
    expect(screen.queryByRole('button', { name: listCopy.unsave })).toBeNull()
    expect(messageTextOf(services)).toBe('没有保存。请重试。')
    fake.library.change.auto = (change) => fake.library.commit(change)
    await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    await settle()
    expect(fake.library.change.last.args).toMatchObject({
      key: FIRST_ITEM.workKey,
      origin: { kind: 'session', sessionId: 'one', itemId: FIRST_ITEM.itemId }
    })
    expect(button(listCopy.unsave)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('region', { name: readerCopy.paperRegion })).toBeNull()
  })

  it('waits in the menu of a row until its marks and the saved record were read', async () => {
    fake.library.states.auto = null
    await show()
    fake.local.auto = null
    fireEvent.contextMenu(button(/^Paper 2612\.00001/u))
    const save = () => screen.getByRole('menuitem', { name: listCopy.save })
    const unknown = () => screen.getByRole('menuitem', { name: libraryCopy.unknownMarks.saved })
    expect(fake.local.last.args).toEqual({ kind: 'saved', itemId: FIRST_ITEM.itemId })
    // Neither the saved record nor the marks have arrived.
    expect(unknown()).toBeDisabled()
    await settle()
    expect(unknown()).toBeDisabled()
    fake.local.last.reply(null)
    await settle()
    // Only the marks are still on their way.
    expect(unknown()).toBeDisabled()
    const { states } = fake.library
    states.last.reply(fake.library.reply(states.last.args.map(fake.library.stateOf)))
    await settle()
    expect(save()).toBeEnabled()
    fake.local.auto = () => null
    await user.click(save())
    await settle()
    expect(fake.library.change.count).toBe(1)
  })

  it('stops the menu of a row again when its item was saved somewhere else', async () => {
    await show()
    fireEvent.contextMenu(button(/^Paper 2612\.00001/u))
    await settle()
    expect(screen.getByRole('menuitem', { name: listCopy.save })).toBeEnabled()
    fake.local.auto = null
    await act(() => pressStar(services, FIRST_ITEM))
    const save = () => screen.getByRole('menuitem', { name: SAVE_NAMES })
    expect(save()).toBeDisabled()
    fake.local.last.reply(null)
    await settle()
    expect(save()).toHaveTextContent(listCopy.unsave)
    expect(save()).toBeEnabled()
  })

  it('closes its menus with the page and with the search they belong to', async () => {
    const partial = { arxiv: 'healthy', github: 'failed' } as const
    const view = await show(snapshotOf('one', 'first question', FIRST.items, partial))
    const menus = () => screen.queryAllByRole('menu')
    const leaveAndReturn = () => {
      view.rerender(page(false))
      view.rerender(page(true))
    }
    await user.click(button(/个来源$/u))
    expect(menus()).toHaveLength(1)
    leaveAndReturn()
    expect(menus()).toHaveLength(0)

    await user.click(button(/^重试/u))
    fireEvent.contextMenu(button(/^Paper 2612\.00001/u))
    await settle()
    expect(menus()).toHaveLength(1)
    fake.retry.last.reply(snapshotOf('two', 'first question', FIRST.items, partial))
    await settle()
    expect(rows()).toHaveLength(3)
    expect(menus()).toHaveLength(0)
  })
})

describe('reader', () => {
  const reader = () => screen.queryByRole('region', { name: readerCopy.paperRegion })

  it('opens a result, goes to the next one and returns the focus', async () => {
    await show()
    await user.click(button(/^Paper 2612\.00001/u))
    await settle()
    expect(reader()).toBeVisible()
    expect(button(/^Paper 2612\.00001/u)).toHaveAttribute('aria-current', 'true')
    await user.click(button(readerCopy.next))
    await settle()
    expect(within(reader()!).getByRole('heading', { level: 1 })).toHaveTextContent(
      'Repository tool'
    )
    await user.keyboard('{Escape}')
    expect(reader()).toBeNull()
    expect(button(/^Repository tool/u)).toHaveFocus()
  })

  it('keeps an open result that has left the filter until it closes', async () => {
    await show()
    await user.click(button(/^Paper 2612\.00001/u))
    await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '代码仓库')
    expect(rows()).toEqual(['arxiv:2612.00001v1', 'github:tool'])
    await user.keyboard('{Escape}')
    expect(rows()).toEqual(['github:tool'])
    expect(button(/^Repository tool/u)).toHaveFocus()

    await user.click(button(/^Repository tool/u))
    await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '其他')
    await user.keyboard('{Escape}')
    expect(button('清除筛选')).toHaveFocus()
  })

  it('ends focus reading before it closes and gives the focus back to the row', async () => {
    await show()
    await user.click(button(/^Paper 2612\.00001/u))
    await settle()
    act(() => services.shell.setFocusMode(true))
    await user.click(button(readerCopy.close))
    expect(services.shell.getSnapshot().focusMode).toBe(false)
    expect(reader()).toBeNull()
    expect(button(/^Paper 2612\.00001/u)).toHaveFocus()
  })

  it('closes for a new search and leaves the focus in the question', async () => {
    await show()
    await user.click(button(/^Paper 2612\.00001/u))
    await ask('second')
    expect(reader()).toBeNull()
    expect(question()).toHaveFocus()
    fake.search.last.reply(snapshotOf('two', 'second', [resultItem('2612.00009')]))
    await settle()
    expect(rows()).toEqual(['arxiv:2612.00009v1'])
    expect(question()).toHaveFocus()
  })

  it('announces the end of a search only from another page and keeps the draft there', async () => {
    const view = await show()
    await ask('second')
    view.rerender(page(false))
    fake.search.last.reply(snapshotOf('two', 'second', [resultItem('2612.00009')]))
    await settle()
    expect(messageTextOf(services)).toBe('检索完成：1 条结果')
    view.rerender(page(true))
    expect(question().value).toBe('second')
    expect(rows()).toEqual(['arxiv:2612.00009v1'])
  })
})

describe('details', () => {
  it('are closed at first and name the plan, the sources and the origin as text', async () => {
    const snapshot = snapshotOf('one', 'first question', [resultItem('2612.00001')], {
      arxiv: 'healthy',
      github: 'failed'
    })
    await show({
      ...snapshot,
      plan: {
        ...snapshot.plan,
        rationale: '<img src=x>',
        constraintGroups: [['edge', 'mobile'], ['pruning']]
      }
    })
    const details = document.querySelector('details')!
    expect(details.open).toBe(false)
    await user.click(screen.getByText('检索详情'))
    const value = (name: string) =>
      within(details).getByText(name, { selector: 'dt' }).nextElementSibling?.textContent
    expect(value('状态')).toBe('部分完成')
    expect(value('研究问题')).toBe('first question')
    expect(value('计划摘要')).toBe('A synthetic summary')
    expect(value('计划理由')).toBe('<img src=x>')
    expect(value('arXiv 类别')).toBe('cs.LG')
    expect(value('排除的关键词')).toBe('survey')
    expect(value('GitHub 语言')).toBe('Python')
    expect(value('必须同时满足')).toBe('edge 或 mobilepruning')
    expect(value('arXiv')).toBe('完成，1 条')
    expect(value('GitHub')).toBe('失败，0 条Synthetic error of github')
    expect(value('CNBC')).toBe('未检索')
    expect(value('执行方式')).toBe('本机 Claude Code（Claude Code CLI）')
    expect(value('提示词版本')).toBe('semantic-discover-v3')
    expect(value('使用研究背景')).toBe('否')
    expect(value('输入校验值')).toBe('synthetic-hash')
    expect(value('检索时间')).not.toBe(value('计划生成时间'))
  })

  it('name what an old record does not have', async () => {
    const { plan, provenance, ...snapshot } = snapshotOf('one', 'first question', [])
    await show({
      ...snapshot,
      sourceOutcomes: { arxiv: snapshot.sourceOutcomes.arxiv } as typeof snapshot.sourceOutcomes,
      plan: { ...plan, arxiv: { ...plan.arxiv, excludeKeywords: [] } },
      provenance: { ...provenance, personalizationApplied: true }
    })
    await user.click(screen.getByText('检索详情'))
    const value = (name: string) =>
      screen.getByText(name, { selector: 'dt' }).nextElementSibling?.textContent
    expect(value('排除的关键词')).toBe('无')
    expect(value('GitHub')).toBe('未检索')
    expect(value('使用研究背景')).toBe('是')
  })
})

describe('recent searches', () => {
  const OLD = snapshotOf('old', 'old question', [resultItem('2612.00007')])

  it('shows a stored search with its time and searches nothing', async () => {
    fake.recent.auto = () => [summaryOf(FIRST), summaryOf(OLD)]
    await show()
    fake.local.auto = null
    const list = document.querySelector('.tr-discover > .tr-scroll')!
    list.scrollTop = 100
    await user.click(button('old question'))
    expect(list.scrollTop).toBe(0)
    expect(text('正在读取这次检索')).toBeVisible()
    expect(rows()).toHaveLength(3)
    fake.local.last.reply({ kind: 'discover', snapshot: OLD, itemId: 'any' })
    await settle()
    expect(question().value).toBe('old question')
    expect(rows()).toEqual(['arxiv:2612.00007v1'])
    expect(text(/^检索于 12月19日 \d\d:\d\d$/u)).toBeVisible()
    expect(fake.search.count).toBe(0)
  })

  it('names a record that is gone and offers to read one again', async () => {
    fake.recent.auto = () => [summaryOf(OLD)]
    await show()
    fake.local.auto = () => null
    await user.click(button('old question'))
    await settle()
    expect(text('这次检索的记录已不存在。')).toBeVisible()
    fake.local.auto = refuse
    await user.click(button('old question'))
    await settle()
    expect(text(/记录读取失败/u)).toBeVisible()
    expect(rows()).toHaveLength(3)
    fake.local.auto = () => ({ kind: 'discover', snapshot: OLD, itemId: 'any' })
    await user.click(button('重试'))
    await settle()
    expect(rows()).toEqual(['arxiv:2612.00007v1'])
  })

  it('is there before the first result', async () => {
    fake.recent.auto = () => [summaryOf(OLD, { firstItemId: null })]
    await show(null)
    await user.click(button('old question'))
    expect(question().value).toBe('old question')
    expect(text('尚未检索')).toBeVisible()
    expect(fake.local.count).toBe(0)
  })
})
