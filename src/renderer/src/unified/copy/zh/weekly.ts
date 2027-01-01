import {
  formatZhCoverage,
  formatZhDayNum,
  formatZhFullDate,
  formatZhMonthDay
} from '../../../../../shared/readerDisplay'
import type { ReaderSettings } from '../../../../../shared/readerState'
import type { ReportPaper, ReportReaderResult } from '../../../../../shared/reportReader'
import type { EditionFailure } from '../../today/types'
import type { StateMessage } from '../common'
import type { WeeklyPeriod } from '../weekly'
import { PAGE_NAMES } from './common'
import { dismissedCopy } from './today'

/** The texts of the weekly page. Step M2-1 owns this file. */
export const weeklyCopy = {
  steps: '切换期次',
  previous: '上一期',
  next: '下一期',
  loading: '正在读取周报',
  partial: '这一期周报的部分内容没有完整读取或对应。',
  showReason: '查看原因',
  groups: {
    direct: '直接相关',
    adjacent: '相邻研究',
    weak: '弱相关',
    unclassified: '未分类'
  } satisfies Readonly<Record<ReportPaper['priority'], string>>
}

/** Both ends carry a year across New Year; else it appears only for a year before the newest one. */
function periodName(start: string, end: string, newest: string | undefined): string {
  const year = newest !== undefined && newest.slice(0, 4) !== end.slice(0, 4)
  if (start === end) return year ? formatZhFullDate(end) : formatZhMonthDay(end)
  if (start.slice(0, 7) !== end.slice(0, 7))
    return formatZhCoverage(start, end, { year, separator: '至' })
  return `${year ? formatZhFullDate(start) : formatZhMonthDay(start)}至${formatZhDayNum(end)}日`
}

/** `newest` is the date of the newest edition. */
export function weeklyTitle(
  { date, coverageStart, coverageEnd }: WeeklyPeriod,
  newest: string | undefined
): string {
  if (coverageStart && coverageEnd) return periodName(coverageStart, coverageEnd, newest)
  return date ? `${periodName(date, date, newest)}周报` : PAGE_NAMES.weekly
}

/** The name of the whole report of an edition that was read, which always has a date. */
export function weeklyReportTitle(period: WeeklyPeriod, newest: string | undefined): string {
  const { date, coverageStart: start = date, coverageEnd: end = date } = period
  return `${start && end ? periodName(start, end, newest) : ''} 完整周报`.trim()
}

/**
 * The report can recommend more papers than could be identified, so both numbers are then named.
 * An unknown number is left out, and 0 is named only for a week that really has none.
 */
export function weeklySummary({
  status,
  selected,
  papers
}: Pick<ReportReaderResult, 'status' | 'selected' | 'papers'>): string {
  const found = papers.length
  if (found === 0) {
    if (selected) return `报告记录推荐精读 ${selected} 篇，没有识别出论文`
    return selected === 0 && status === 'no-results' ? '推荐精读 0 篇' : ''
  }
  const isWhole = selected === null || selected === found
  const count = isWhole
    ? `推荐精读 ${found} 篇`
    : `报告记录推荐精读 ${selected} 篇，识别出 ${found} 篇`
  const traced = papers.filter(({ sourceDate }) => sourceDate).length
  if (traced === 0) return count
  if (isWhole && traced === found) return `${count}，可追溯到对应日报`
  return `${count}，其中 ${traced} 篇可追溯到对应日报`
}

/**
 * What takes the place of the papers in an edition that lists none. The reader also calls an
 * edition `no-results` when it records some recommendations or no number at all; only a recorded
 * 0 is a week without recommendations.
 */
export function weeklyEmpty({
  status,
  selected
}: Pick<ReportReaderResult, 'status' | 'selected'>): StateMessage {
  if (status === 'no-source')
    return { heading: '这一期没有取得资料来源', text: '这不表示没有相关论文。' }
  if (status === 'no-results' && selected === 0) return { heading: '这一周没有推荐精读的论文' }
  return { heading: '没有识别出论文' }
}

/** What takes the place of the papers when all that could be identified are dismissed. */
export function weeklyDismissed({
  status,
  selected,
  papers
}: Pick<ReportReaderResult, 'status' | 'selected' | 'papers'>): StateMessage {
  const isWhole = status !== 'partial' && (selected === null || selected <= papers.length)
  return isWhole ? dismissedCopy.edition : dismissedCopy.identified
}

/** `chosen` is true for a format of this edition only; the settings are then not the reason. */
function notFound(
  format: ReaderSettings['format'],
  directories: readonly string[],
  chosen: boolean
): StateMessage {
  const places = directories.length > 0 ? `查找过的位置：${directories.join('、')}` : ''
  if (format === 'auto') return { heading: '没有找到周报', ...(places ? { text: places } : {}) }
  const name = format === 'json' ? 'JSON' : 'Markdown'
  const others = '文件夹中可能有其他格式的周报。'
  const reason = chosen
    ? `这一期现在只读取 ${name}，${others}`
    : `阅读设置只读取 ${name}，${others}可以在“设置”的“阅读资料”中修改。`
  return { heading: `没有找到 ${name} 格式的周报`, text: `${reason}${places}` }
}

export function weeklyFailure(
  code: EditionFailure,
  format: ReaderSettings['format'],
  directories: readonly string[],
  chosen = false
): StateMessage {
  switch (code) {
    case 'missing':
    case 'empty':
      return notFound(format, directories, chosen)
    case 'unavailable':
      return { heading: '读不到这一期周报' }
    case 'invalid':
      return {
        heading: '文件读取失败',
        text: '文件存在，但内容不完整或格式不对。原文件没有改动。'
      }
    case 'interrupted':
      return { heading: '周报来源已改变' }
    case 'request-failed':
      return { heading: '读取失败' }
  }
}
