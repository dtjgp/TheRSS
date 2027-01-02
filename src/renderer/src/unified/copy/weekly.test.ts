import { describe, expect, it } from 'vitest'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import { edition, paper } from '../today/today.testSupport'
import { weeklyEmpty, weeklyFailure, weeklyReportTitle, weeklySummary, weeklyTitle } from './weekly'

const NEWEST = '2026-12-20'
const titleOf = (coverageStart: string, coverageEnd: string, newest = NEWEST) =>
  weeklyTitle({ date: coverageEnd, coverageStart, coverageEnd }, newest)

describe('the title of a weekly', () => {
  it.each([
    ['2026-12-14', '2026-12-20', '12月14日至20日'],
    ['2026-11-30', '2026-12-06', '11月30日至12月6日'],
    ['2026-12-28', '2027-01-03', '2026年12月28日至2027年1月3日'],
    ['2026-12-20', '2026-12-20', '12月20日']
  ])('names the period from %s to %s', (start, end, expected) => {
    expect(titleOf(start, end, end)).toBe(expected)
  })

  it.each([
    ['2025-12-14', '2025-12-20', '2025年12月14日至20日'],
    ['2025-11-30', '2025-12-06', '2025年11月30日至12月6日'],
    ['2025-12-20', '2025-12-20', '2025年12月20日']
  ])('names the year of an older period from %s to %s', (start, end, expected) => {
    expect(titleOf(start, end)).toBe(expected)
  })

  it('uses the date of an edition without a period, and the page name without a date', () => {
    expect(weeklyTitle({ date: '2026-12-20' }, NEWEST)).toBe('12月20日周报')
    expect(weeklyTitle({ date: '2025-12-20' }, NEWEST)).toBe('2025年12月20日周报')
    expect(weeklyTitle({ date: null }, undefined)).toBe('周报')
  })

  it('names the period of the whole report', () => {
    const period = { coverageStart: '2026-12-14', coverageEnd: '2026-12-20' }
    expect(weeklyReportTitle({ date: NEWEST, ...period }, NEWEST)).toBe('12月14日至20日 完整周报')
    expect(weeklyReportTitle({ date: NEWEST }, NEWEST)).toBe('12月20日 完整周报')
  })
})

/** Papers of which the first `traced` name a daily edition. */
const papers = (identified: number, traced: number) =>
  Array.from({ length: identified }, (_, index) =>
    paper(`2601.0000${index + 1}`, index < traced ? { sourceDate: '2026-12-17' } : {})
  )

describe('the summary of a weekly', () => {
  it.each([
    [3, 3, 3, '推荐精读 3 篇，可追溯到对应日报'],
    [3, 3, 2, '推荐精读 3 篇，其中 2 篇可追溯到对应日报'],
    [3, 3, 0, '推荐精读 3 篇'],
    [3, 2, 2, '报告记录推荐精读 3 篇，识别出 2 篇，其中 2 篇可追溯到对应日报'],
    [3, 2, 0, '报告记录推荐精读 3 篇，识别出 2 篇'],
    [3, 0, 0, '报告记录推荐精读 3 篇，没有识别出论文'],
    [null, 2, 1, '推荐精读 2 篇，其中 1 篇可追溯到对应日报'],
    [null, 2, 2, '推荐精读 2 篇，可追溯到对应日报']
  ])('recorded %s, identified %i, traced %i', (selected, identified, traced, expected) => {
    const status = selected === null || selected === identified ? 'completed' : 'partial'
    expect(weeklySummary(edition({ status, selected, papers: papers(identified, traced) }))).toBe(
      expected
    )
  })

  it.each<[ReportReaderResult['status'], number | null, string]>([
    ['no-results', 0, '推荐精读 0 篇'],
    ['no-results', null, ''],
    ['partial', 0, ''],
    ['partial', null, ''],
    ['no-source', 0, '']
  ])('without papers says no more than the report: %s with %s', (status, selected, expected) => {
    expect(weeklySummary(edition({ status, selected, papers: [] }))).toBe(expected)
  })
})

describe('a weekly without papers', () => {
  const none = '这一周没有推荐精读的论文'
  const unknown = '没有识别出论文'
  const source = '这一期没有取得资料来源'
  const recorded = '报告记录推荐精读 3 篇，没有识别出论文'
  it.each<[ReportReaderResult['status'], number | null, string, string]>([
    ['no-results', 0, '推荐精读 0 篇', none],
    ['no-results', null, '', unknown],
    ['no-results', 3, recorded, unknown],
    ['partial', 0, '', unknown],
    ['partial', null, '', unknown],
    ['partial', 3, recorded, unknown],
    ['no-source', 0, '', source],
    ['no-source', null, '', source],
    ['no-source', 3, recorded, source]
  ])('says the same in both places: %s with %s', (status, selected, summary, heading) => {
    const result = edition({ status, selected, papers: [] })
    expect(weeklySummary(result)).toBe(summary)
    expect(weeklyEmpty(result).heading).toBe(heading)
  })
})

describe('a weekly that cannot be shown', () => {
  it.each([
    ['missing', '没有找到周报'],
    ['empty', '没有找到周报'],
    ['unavailable', '读不到这一期周报'],
    ['invalid', '文件读取失败'],
    ['interrupted', '周报来源已改变'],
    ['request-failed', '读取失败']
  ] as const)('explains %s', (code, heading) => {
    expect(weeklyFailure(code, 'auto', []).heading).toBe(heading)
  })

  it('names the places that were searched', () => {
    for (const code of ['missing', 'empty'] as const)
      expect(weeklyFailure(code, 'auto', ['A/B', 'C']).text).toBe('查找过的位置：A/B、C')
  })

  it('names the format of the settings when only one is read', () => {
    expect(weeklyFailure('empty', 'json', ['A'])).toEqual({
      heading: '没有找到 JSON 格式的周报',
      text: '阅读设置只读取 JSON，文件夹中可能有其他格式的周报。可以在“设置”的“阅读资料”中修改。查找过的位置：A'
    })
    expect(weeklyFailure('missing', 'markdown', []).heading).toBe('没有找到 Markdown 格式的周报')
  })

  it('does not blame the settings for a format that was chosen for one edition', () => {
    expect(weeklyFailure('missing', 'markdown', ['A'], true)).toEqual({
      heading: '没有找到 Markdown 格式的周报',
      text: '这一期现在只读取 Markdown，文件夹中可能有其他格式的周报。查找过的位置：A'
    })
    expect(weeklyFailure('missing', 'auto', ['A'], true).text).toBe('查找过的位置：A')
  })
})
