// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  FAILED,
  type Statistics,
  type StatisticsDay,
  type StatisticsQuery,
  type StatisticsResult
} from '../../../../shared/unifiedSettings'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { fakeUnified } from '../app/unified.testSupport'
import { FakeMethod } from '../today/fakeMethod.testSupport'
import { StatisticsPage } from './StatisticsPage'

/** T1 and T3: what the page shows of a reply. */
type Day = Partial<Omit<StatisticsDay, 'date'>>
const LAST = Date.UTC(2026, 11, 30)
const dateOf = (daysAgo: number) => new Date(LAST - daysAgo * 86_400_000).toISOString().slice(0, 10)

/** `given` has the days with a number, by how many days they are before the last one. */
function reply(
  days: StatisticsQuery['days'],
  given: Readonly<Record<number, Day>> = {},
  more: Partial<Statistics> = {}
): StatisticsResult {
  const all = Array.from({ length: days }, (_, index) => ({
    ...{ date: dateOf(days - 1 - index), searches: 0, results: 0, analyses: 0, legacyToday: 0 },
    ...given[days - 1 - index]
  }))
  const sum = (field: 'searches' | 'results' | 'analyses') =>
    all.reduce((total, day) => total + day[field], 0)
  const inRange = {
    ...{ searches: sum('searches'), results: sum('results'), analyses: sum('analyses') }
  }
  const statistics: Statistics = {
    ...{ generatedAt: '2026-12-30T12:00:00.000Z', days: all, inRange, legacyToday: null },
    allTime: { ...inRange, analyzedPapers: 0 },
    sources: inRange.results > 0 ? [{ source: 'arxiv', results: inRange.results }] : [],
    ...more
  }
  return { status: 'ready', statistics }
}
const WEEK = reply(
  7,
  { 0: { searches: 2, results: 56, analyses: 1 }, 2: { searches: 1, results: 24 } },
  {
    allTime: { searches: 40, results: 1234, analyses: 9, analyzedPapers: 5 },
    sources: [
      ...[
        { source: 'arxiv', results: 40 },
        { source: 'github', results: 20 }
      ],
      ...[
        { source: 'folo:64', results: 10 },
        { source: 'folo:182', results: 7 },
        { source: 'gone-source', results: 3 }
      ]
    ]
  }
)
const LEGACY = { inRange: 12, allTime: 52, firstDate: '2025-11-02', lastDate: '2026-12-29' }

let read: FakeMethod<StatisticsQuery, StatisticsResult>
beforeEach(() => (read = new FakeMethod<StatisticsQuery, StatisticsResult>(null)))
const show = () => {
  const api = fakeApi(undefined, {
    unified: fakeUnified({}, { getStatistics: read.invoke }).api
  })
  return { user: userEvent.setup(), ...renderWithServices(<StatisticsPage />, api) }
}
const answer = (result: StatisticsResult, call = read.last) => act(async () => call.reply(result))
const showWith = async (result: StatisticsResult) => {
  const page = show()
  await answer(result)
  return page
}
const range = () => screen.getByRole<HTMLSelectElement>('combobox', { name: '时间范围' })
const bars = () => within(screen.getByRole('group', { name: '每日返回记录' })).getAllByRole('img')
const names = () => bars().map((bar) => bar.getAttribute('aria-label'))
const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent).join('|'))
const numbers = () =>
  [...document.querySelectorAll('.tr-numbers > div')].map((entry) => entry.textContent)

describe('T3: the states of the statistics', () => {
  it('reads seven days first, says so, and shows the numbers of the reply', async () => {
    show()
    expect(screen.getByRole('status')).toHaveTextContent('正在读取统计')
    expect(read.calls.map(({ args }) => args)).toEqual([{ days: 7 }])
    expect(range()).toHaveAttribute('aria-disabled', 'true')
    await answer(WEEK)
    expect(screen.queryByText('正在读取统计')).toBeNull()
    expect(range().selectedOptions[0]).toHaveTextContent('近 7 天')
    expect([...range().options].map(({ text }) => text)).toEqual([
      '近 7 天',
      '近 30 天',
      '近 90 天'
    ])
    expect(range()).not.toHaveAttribute('aria-disabled')
    expect(screen.getByText('2026年12月24日至12月30日')).toBeVisible()
    expect(numbers()).toEqual(['检索3', '返回记录80', '分析1'])
    expect(
      screen.getByText('全部时间：检索 40，返回记录 1,234，分析 9。共分析过 5 篇论文。')
    ).toBeVisible()
  })

  it('says why the first read failed, and reads again', async () => {
    const { user } = await showWith(FAILED)
    expect(screen.getByRole('heading', { name: '现在读不到统计' })).toBeVisible()
    expect(screen.queryByRole('group', { name: '每日返回记录' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(read.calls.map(({ args }) => args)).toEqual([{ days: 7 }, { days: 7 }])
    // The button is gone, so the title has the focus.
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    await answer(WEEK)
    expect(screen.queryByRole('heading', { name: '现在读不到统计' })).toBeNull()
    expect(numbers()).toEqual(['检索3', '返回记录80', '分析1'])
  })

  it('keeps the numbers while another range is read, and takes one choice at a time', async () => {
    const { user } = await showWith(WEEK)
    await user.selectOptions(range(), '30')
    expect(range()).toHaveValue('30')
    expect(range()).toHaveAttribute('aria-disabled', 'true')
    expect(range()).toHaveFocus()
    fireEvent.change(range(), { target: { value: '90' } })
    expect(read.count).toBe(2)
    expect(numbers()[1]).toBe('返回记录80')
    expect(bars()).toHaveLength(7)
    await answer(reply(30, { 20: { searches: 1, results: 9 } }))
    expect(range()).toHaveValue('30')
    expect(numbers()[1]).toBe('返回记录9')
    expect(bars()).toHaveLength(30)
    expect(screen.getByText('2026年12月1日至12月30日')).toBeVisible()
  })

  it('goes back to the last range when another one cannot be read', async () => {
    const { user } = await showWith(WEEK)
    await user.selectOptions(range(), '90')
    await answer(FAILED)
    expect(range()).toHaveValue('7')
    expect(screen.getByText('没有更新，请重试')).toBeVisible()
    expect(numbers()[1]).toBe('返回记录80')
    await user.selectOptions(range(), '90')
    expect(screen.queryByText('没有更新，请重试')).toBeNull()
    await answer(reply(90, { 50: { searches: 1, results: 1 } }))
    expect(range()).toHaveValue('90')
    expect(bars()).toHaveLength(90)
  })

  it('reads again on every visit, and a reply of an earlier visit changes nothing', async () => {
    const first = show()
    first.unmount()
    show()
    expect(read.count).toBe(2)
    const [old, now] = read.calls
    await answer(WEEK, now!)
    await answer(reply(7, { 0: { searches: 1, results: 1 } }), old!)
    expect(numbers()[1]).toBe('返回记录80')
  })

  it('has no empty chart for a range without anything, but keeps the total of all time', async () => {
    const allTime = { searches: 4, results: 20, analyses: 2, analyzedPapers: 2 }
    await showWith(reply(7, {}, { allTime, legacyToday: { ...LEGACY, inRange: 0 } }))
    expect(screen.getByText('这段时间没有检索或分析')).toBeVisible()
    expect(screen.queryByRole('group', { name: '每日返回记录' })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: '看表格' })).toBeNull()
    expect(screen.getByText(/^全部时间：检索 4/u)).toBeVisible()
    expect(screen.getByRole('heading', { name: '历史数据' })).toBeVisible()
  })

  it('shows zeros when nothing was ever stored', async () => {
    await showWith(reply(7))
    expect(numbers()).toEqual(['检索0', '返回记录0', '分析0'])
    expect(screen.getByText('这段时间没有检索或分析')).toBeVisible()
    expect(
      screen.getByText('全部时间：检索 0，返回记录 0，分析 0。共分析过 0 篇论文。')
    ).toBeVisible()
  })

  it('names both years of a range over New Year', async () => {
    const result = reply(7, { 0: { searches: 1, results: 1 } })
    if (result.status !== 'ready') throw new Error('Expected statistics')
    const [first, ...rest] = result.statistics.days
    const days = [{ ...first!, date: '2025-12-31' }, ...rest]
    await showWith({ status: 'ready', statistics: { ...result.statistics, days } })
    expect(screen.getByText('2025年12月31日至2026年12月30日')).toBeVisible()
  })
})

describe('T3: the chart', () => {
  it('has the same days and numbers as the table', async () => {
    const { user } = await showWith(WEEK)
    const inChart = names()
    expect(inChart[4]).toBe('12月28日，返回记录 24，检索 1')
    await user.click(screen.getByRole('button', { name: '看表格' }))
    expect(screen.queryByRole('group', { name: '每日返回记录' })).toBeNull()
    const [header, ...rows] = cells(screen.getByRole('table', { name: '每日返回记录' }))
    expect(header).toBe('日期|检索|返回记录|分析')
    expect(rows).toHaveLength(7)
    expect(rows.at(-1)).toBe('12月30日|2|56|1')
    expect(
      rows.map((row) => {
        const [date, searches, results] = row.split('|')
        return `${date}，返回记录 ${results}，检索 ${searches}`
      })
    ).toEqual(inChart)
    expect(read.count).toBe(1)
    await user.click(screen.getByRole('button', { name: '看图表' }))
    expect(names()).toEqual(inChart)
  })

  it('is one tab stop, and the keys reach every day', async () => {
    const { user } = await showWith(WEEK)
    const stops = () => bars().filter((bar) => bar.tabIndex === 0)
    expect(stops()).toEqual([bars()[6]])
    act(() => screen.getByRole('button', { name: '看表格' }).focus())
    await user.tab()
    expect(bars()[6]).toHaveFocus()
    for (let index = 5; index >= 0; index--) {
      await user.keyboard('{ArrowLeft}')
      expect(bars()[index]).toHaveFocus()
      expect(stops()).toEqual([bars()[index]])
    }
    await user.keyboard('{End}')
    expect(bars()[6]).toHaveFocus()
    await user.keyboard('{Home}{ArrowRight}')
    expect(bars()[1]).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('group', { name: '每日返回记录' })).not.toContainElement(
      document.activeElement as HTMLElement
    )
  })

  it('writes only the highest number, and shows a day under the pointer or the focus', async () => {
    const { user } = await showWith(WEEK)
    expect([...document.querySelectorAll('.tr-chart-most')].map((e) => e.textContent)).toEqual([
      '56'
    ])
    const tip = () => document.querySelector('.tr-chart-tip')?.textContent
    expect(tip()).toBeUndefined()
    await user.hover(bars()[4]!)
    expect(tip()).toBe('12月28日，返回记录 24，检索 1')
    await user.unhover(bars()[4]!)
    expect(tip()).toBeUndefined()
    act(() => bars()[6]!.focus())
    expect(tip()).toBe('12月30日，返回记录 56，检索 2')
  })

  it.each([
    [1, ['0', '1']],
    [56, ['0', '20', '40', '60']],
    [184, ['0', '50', '100', '150', '200']],
    [12_345, ['0', '5,000', '10,000', '15,000']]
  ])('has round numbers beside %i', async (results, ticks) => {
    await showWith(reply(7, { 0: { searches: 1, results } }))
    expect(
      [...document.querySelectorAll('.tr-chart-ticks span')].map((tick) => tick.textContent)
    ).toEqual(ticks)
  })

  it('has no highest number when the searches found nothing', async () => {
    await showWith(reply(7, { 0: { searches: 1 } }))
    expect(names()[6]).toBe('12月30日，返回记录 0，检索 1')
    expect(document.querySelector('.tr-chart-most')).toBeNull()
    expect(screen.queryByRole('heading', { name: '返回记录的来源' })).toBeNull()
  })
})

describe('the sources', () => {
  it('are the first three and the rest, and all of them on request', async () => {
    const { user } = await showWith(WEEK)
    const table = () => cells(screen.getByRole('table', { name: '返回记录的来源' }))
    expect(table()).toEqual([
      ...['来源|返回记录', 'arXiv|40', 'GitHub|20', 'Hugging Face|10', '其他 2 个来源|10']
    ])
    await user.click(screen.getByRole('button', { name: '显示全部 5 个来源' }))
    expect(table().slice(4)).toEqual([expect.stringMatching(/\|7$/u), 'gone-source|3'])
    await user.click(screen.getByRole('button', { name: '只显示前 3 个来源' }))
    expect(table()).toHaveLength(5)
  })

  it('have no button when there are no others', async () => {
    await showWith(reply(7, { 0: { searches: 1, results: 1 } }))
    expect(screen.queryByRole('button', { name: /来源/u })).toBeNull()
  })
})

describe('T1: the old Today', () => {
  const days = { 0: { searches: 1, results: 3 }, 1: { legacyToday: 12 } }

  it('is a part of its own and one more column', async () => {
    const { user } = await showWith(reply(7, days, { legacyToday: LEGACY }))
    expect(numbers()).toEqual(['检索1', '返回记录3', '分析0'])
    expect(names()[5]).toBe('12月29日，返回记录 0，检索 0')
    const part = screen.getByRole('region', { name: '历史数据' })
    expect(part).toHaveTextContent('旧版“Today”功能')
    expect(part).toHaveTextContent('所选范围内 12，全部时间 52')
    expect(part).toHaveTextContent('最早 2025年11月2日，最晚 2026年12月29日')
    await user.click(screen.getByRole('button', { name: '看表格' }))
    const rows = cells(screen.getByRole('table', { name: '每日返回记录' }))
    expect(rows[0]).toBe('日期|检索|返回记录|分析|历史数据')
    expect(rows.slice(-2)).toEqual(['12月29日|0|0|0|12', '12月30日|1|3|0|0'])
  })

  it('is nowhere when there was none', async () => {
    const { user } = await showWith(WEEK)
    await user.click(screen.getByRole('button', { name: '看表格' }))
    await user.click(screen.getByText('这些数字的含义'))
    expect(document.body).not.toHaveTextContent('历史数据')
    expect(document.body).not.toHaveTextContent('Today')
  })

  it('has its days in the table also when nothing else is in the range', async () => {
    await showWith(reply(7, { 1: { legacyToday: 12 } }, { legacyToday: LEGACY }))
    expect(screen.getByText('这段时间没有检索或分析')).toBeVisible()
    expect(cells(screen.getByRole('table', { name: '每日数量' })).at(-2)).toBe('12月29日|0|0|0|12')
  })
})

it('says what each number is, on request', async () => {
  const { user } = await showWith(
    reply(7, { 0: { searches: 1, results: 1 } }, { legacyToday: LEGACY })
  )
  const label = screen.getByText('这些数字的含义')
  expect(label.closest('details')).not.toHaveAttribute('open')
  await user.click(label)
  const terms = screen.getAllByRole('term').map((term) => term.textContent)
  expect(terms.slice(-6)).toEqual(['检索', '返回记录', '分析', '论文数', '来源', '历史数据'])
})
