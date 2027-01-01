import { formatZhCoverage } from '../../../../../shared/readerDisplay'
import { isDiscoverySource } from '../../../../../shared/sourceIdentity'
import type {
  Statistics,
  StatisticsDay,
  StatisticsQuery
} from '../../../../../shared/unifiedSettings'
import { sourceName } from './sourceNames'
import { fullDate, shortDate } from './common'

const numbers = new Intl.NumberFormat('zh-CN')
export const countText = (count: number): string => numbers.format(count)

export const statisticsCopy = {
  range: '时间范围',
  days: { 7: '近 7 天', 30: '近 30 天', 90: '近 90 天' } satisfies Readonly<
    Record<StatisticsQuery['days'], string>
  >,
  loading: '正在读取统计',
  failed: '现在读不到统计',
  failedText: '没有读到本机数据库中的记录。已保存的检索和分析没有改变。',
  retry: '重试',
  notUpdated: '没有更新，请重试',
  empty: '这段时间没有检索或分析',
  searches: '检索',
  results: '返回记录',
  analyses: '分析',
  daily: '每日返回记录',
  /** Of a range that has only old records. */
  dailyCounts: '每日数量',
  showTable: '看表格',
  showChart: '看图表',
  date: '日期',
  sources: '返回记录的来源',
  source: '来源',
  others: (count: number): string => `其他 ${count} 个来源`,
  showAll: (count: number): string => `显示全部 ${count} 个来源`,
  showFirst: (count: number): string => `只显示前 ${count} 个来源`,
  legacy: '历史数据',
  legacyText: '这是旧版“Today”功能返回的数量，不加入上面的数字、来源和图表。',
  meaning: '这些数字的含义'
}

export const rangeText = (first: string, last: string): string =>
  formatZhCoverage(first, last, { year: true, separator: '至' })

export const allTimeText = ({
  searches,
  results,
  analyses,
  analyzedPapers
}: Statistics['allTime']): string =>
  `全部时间：检索 ${countText(searches)}，返回记录 ${countText(results)}，` +
  `分析 ${countText(analyses)}。共分析过 ${countText(analyzedPapers)} 篇论文。`

/** The whole name of a bar, which is also what is shown beside the pointer. */
export const dayText = ({ date, searches, results }: StatisticsDay): string =>
  `${shortDate(date)}，返回记录 ${countText(results)}，检索 ${countText(searches)}`

/** A source that is not known any more has only its number. */
export const sourceText = (source: string): string =>
  isDiscoverySource(source) ? sourceName(source) : source

export const legacyCounts = ({
  inRange,
  allTime,
  firstDate,
  lastDate
}: NonNullable<Statistics['legacyToday']>): string =>
  `所选范围内 ${countText(inRange)}，全部时间 ${countText(allTime)}。` +
  `最早 ${fullDate(firstDate)}，最晚 ${fullDate(lastDate)}。`

type Meaning = readonly [term: string, text: string]
const MEANINGS: readonly Meaning[] = [
  [
    statisticsCopy.searches,
    '已保存的检索会话，按创建时间归入当天。包括已保存的失败、取消、没有结果和重试。生成计划时失败或取消的没有会话，不计入。'
  ],
  [
    statisticsCopy.results,
    '这些会话返回的记录。同一篇论文在两次检索中算两条；重试沿用的旧结果也计入。'
  ],
  [
    statisticsCopy.analyses,
    '已保存的分析，按创建时间归入当天。条目已不存在的不算。同一篇分析两次算两次。'
  ],
  ['论文数', '全部时间的分析中，类型为论文的不同条目数。'],
  [
    statisticsCopy.source,
    '所选范围内的返回记录按信息源计数，从多到少，相同时按信息源的固定顺序。已不认识的信息源显示原编号。'
  ]
]
/** The old records are explained only when there are some. */
export const meanings = (hasLegacy: boolean): readonly Meaning[] =>
  hasLegacy
    ? [
        ...MEANINGS,
        [statisticsCopy.legacy, '旧版“Today”功能每次更新返回的数量之和，按完成时间归入当天。']
      ]
    : MEANINGS
