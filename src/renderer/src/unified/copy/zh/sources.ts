import type { SourceContentItem, SourceHealthDetail } from '../../../../../shared/api'
import type { DiscoverySource } from '../../../../../shared/discovery'
import {
  formatZhFullDate,
  formatZhMonth,
  formatZhMonthDay
} from '../../../../../shared/readerDisplay'
import type { ResearchAxis } from '../../../../../shared/sourceCatalog'
import { hasPublicationMonthOnly } from '../../../../../shared/sourceDate'
import { sourceCatalogEntry } from '../../../../../shared/sourceIdentity'
import { clockTime } from '../clock'
import type { SourceStatusText } from '../sources'
import { sourceProblemText } from './reasons'
import { localDay } from './common'

export const sourcesCopy = {
  find: '查找信息源',
  findPlaceholder: '名称、分组或说明',
  group: '分组',
  allGroups: '全部分组',
  onlyProblems: '只看失败或部分失败',
  nothingFound: '没有符合的信息源',
  clearFilters: '清除筛选',
  enabled: (count: number | null, total: number): string =>
    count === null ? `共 ${total} 个` : `已启用 ${count} / ${total}`,
  forNewSearches: '新检索默认使用',
  switchName: (name: string): string => `${name}，新检索默认使用`,
  atLeastOne: '至少保留一个信息源',
  dropped: (count: number): string => `有 ${count} 个保存的来源已不再提供`,
  defaultsUnread: '现在读不到默认信息源。',
  healthUnread: '现在读不到来源的状态。',
  retry: '重新读取',

  description: '说明',
  website: '来源网站',
  basis: '登记依据',
  level: '等级',
  axes: '研究方向',
  axisList: (axes: readonly ResearchAxis[]): string => axes.map((axis) => AXES[axis]).join('、'),

  refresh: '刷新',
  refreshing: '正在刷新',
  /** Another source is refreshed now; only one can be at a time. */
  refreshingOther: (name: string): string => `正在刷新 ${name}，请稍候`,
  noRefresh: {
    github: 'GitHub 需要关键词，请在“发现”中检索',
    trial: '试用中不提供',
    unavailable: '现在不能刷新',
    unread: '正在确认能否刷新'
  },
  refreshFailed: '刷新失败，下面是上次的内容',
  refreshFailedEmpty: '刷新失败',
  refreshPartial: '刷新完成，部分内容没有采用',

  recent: '近 30 天的内容',
  latestDay: '最近一个投稿日',
  latestDayOf: (time: string): string => `最近一个投稿日：${sourceDay(time)}`,
  reading: '正在读取本机内容',
  contentUnread: '现在读不到本机内容。',
  neverStored: '还没有保存的内容',
  nothingRecent: '近 30 天没有内容',
  limited: '只显示最近 200 条',
  openOriginal: '打开原文'
}

const AXES: Readonly<Record<ResearchAxis, string>> = {
  MC: '模型压缩与边缘智能',
  C6: '通信与 6G',
  GA: '绿色 AI 与高效计算',
  SG: '智能电网与能源市场',
  AB: '智能体与行为',
  RI: '研究基础设施'
}

/** What the source is for. The catalog is written in Chinese. */
export const sourceRole = (source: DiscoverySource): string =>
  sourceCatalogEntry(source)?.role ?? ''

/** Why the source is in the catalog, and where it was found. */
export function sourceBasis(source: DiscoverySource): string {
  const entry = sourceCatalogEntry(source)
  return entry ? `${entry.reason}（${entry.origin}）` : ''
}

/** What is known of a source, whether a search or a refresh said so, and when. */
export function sourceStatus(
  detail: SourceHealthDetail | undefined,
  isRefreshing: boolean
): SourceStatusText {
  if (isRefreshing || detail?.status === 'refreshing')
    return { text: sourcesCopy.refreshing, isProblem: false }
  if (!detail || detail.status === 'idle') return { text: '尚未检查', isProblem: false }
  const { status, context, errorMessage, observedAt } = detail
  const isSearch = context === 'discover'
  const time = observedAt === null ? '' : `，${localDay(observedAt)} ${clock(observedAt)}`
  if (status === 'no_results')
    return {
      text: `${isSearch ? '最近一次检索没有匹配' : '这个来源没有内容'}${time}`,
      isProblem: false
    }
  const origin = `${isSearch ? '最近一次检索' : '单独刷新'}${time}`
  if (status === 'healthy') return { text: `正常 · ${origin}`, isProblem: false }
  const name = status === 'partial' ? '部分失败' : '失败'
  return { text: `${name}：${sourceProblemText(errorMessage)} · ${origin}`, isProblem: true }
}

const clock = (time: string): string => clockTime(new Date(time))

/** The day that the source itself gave, without a change of the time zone. */
function sourceDay(time: string, now = new Date()): string {
  const day = time.slice(0, 10)
  return day.startsWith(`${now.getFullYear()}-`) ? formatZhMonthDay(day) : formatZhFullDate(day)
}

/** The date and what it is the date of. An item is in the list because of the later one. */
export function contentDate(item: SourceContentItem): string {
  if (item.source === 'arxiv') return `投稿于 ${sourceDay(item.publishedAt)}`
  if (hasPublicationMonthOnly(item)) return `发布于 ${formatZhMonth(item.publishedAt.slice(0, 10))}`
  return Date.parse(item.updatedAt) > Date.parse(item.publishedAt)
    ? `更新于 ${sourceDay(item.updatedAt)}`
    : `发布于 ${sourceDay(item.publishedAt)}`
}
