import type {
  DiscoverRunner,
  DiscoverSortOrder,
  DiscoverSource,
  DiscoverSourceOutcome,
  DiscoverSourceStatus,
  DiscoverStatus,
  DiscoverTimeRange
} from '../../../../../shared/discover'
import type { DiscoverKindFilter } from '../../../../../shared/discoverViewFilter'
import type { LlmWikiListFilter } from '../../../../../shared/llmWikiLibrary'
import { formatZhFullDate, formatZhMonthDay } from '../../../../../shared/readerDisplay'
import type { SearchBlock } from '../../discover/resultList'
import { clockTime } from '../clock'
import { sourceName } from './sourceNames'
import { runnerCopy } from './common'

/** The texts of the discover page. */
export const discoverCopy = {
  question: '研究问题',
  placeholder: '输入研究问题，可以写完整的句子',
  questionLimit: '最多 2,000 字',
  search: '检索',
  cancel: '取消',
  canceling: '正在取消',
  sources: (selected: number | null, total: number): string =>
    selected === null
      ? '来源'
      : selected === total
        ? `全部 ${total} 个来源`
        : `${selected} / ${total} 个来源`,
  sourceMenu: '选择来源',
  onlyThisSearch: '仅影响这次检索',
  allSources: '全选',
  defaultSources: '恢复默认',
  runner: (name: string | null): string => (name === null ? '计划' : `计划：${name}`),
  runnerMenu: '选择生成计划的方式',
  mayCost: '生成检索计划可能产生费用。',

  planning: '正在生成检索计划',
  searching: (completed: number, total: number): string => `已完成 ${completed} / ${total} 个来源`,
  progress: '检索进度',
  readingLatest: '正在读取上次的检索',
  readingRecord: '正在读取这次检索',

  finished: (count: number): string => `检索完成：${count} 条结果`,
  partlyFinished: (unfinished: number, count: number): string =>
    `检索已结束。${unfinished} 个来源没有完成，得到 ${count} 条结果。`,
  view: '查看',
  nothingNew: '已取消，没有产生新结果。',
  notCanceled: '没有取消。请重试。',
  replaced: '已替换问题',
  problems: {
    plan: '没有生成检索计划。问题和选择都已保留。',
    search: '检索没有完成。问题和选择都已保留。',
    retry: '重试没有完成。原来的结果没有改变。',
    busy: '上一次检索还没有结束。请稍候再试。'
  },
  retry: '重试',
  retrySources: '重试未完成的来源',
  retryBefore: '“',
  retryAfter: '”：',

  notSearched: '尚未检索',
  notSearchedBefore: '尚未检索。下面是“',
  ownerBefore: '下面是“',
  ownerAfter: '”的结果。',
  canceled: (count: number): string => `检索已取消。${count} 个来源没有完成。`,
  allFailed: '所有来源都没有完成。',
  unfinished: (names: readonly string[]): string =>
    `${names.length} 个来源没有完成：${names.join('、')}`,
  earlierSearch: '这是较早的检索。要补上未完成的来源，请重新检索。',
  noMatch: '没有找到匹配的结果。',
  noMatchInFinished: '已完成的来源中没有匹配的结果。',
  lost: (count: number): string => `原来的 ${count} 条结果不在新的结果中。`,
  searchedAt: (time: string): string => `检索于 ${time}`,

  results: '检索结果',
  resultCount: (count: number): string => `${count} 条结果`,
  shownCount: (shown: number, total: number): string => `显示 ${shown} / ${total} 条`,
  /** Null while the number can still change. */
  showMore: (count: number | null): string => (count === null ? '显示更多' : `再显示 ${count} 条`),
  filters: '筛选',
  clearFilters: '清除筛选',
  nothingLeft: '没有符合条件的结果',
  allDismissed: {
    heading: '这次检索的结果都已忽略',
    text: '可在资料库的“已忽略”中恢复。'
  },
  type: '类型',
  time: '时间',
  sort: '排序',
  wiki: '知识库',

  recent: '最近检索',
  recordMissing: '这次检索的记录已不存在。',
  recordFailed: '记录读取失败',
  latestFailed: '没有读到上次检索。',
  readLatest: '重新读取上次检索'
}

export const KIND_FILTERS: Readonly<Record<DiscoverKindFilter, string>> = {
  all: '全部',
  paper: '论文',
  repository: '代码仓库',
  other: '其他'
}
export const TIME_FILTERS: Readonly<Record<DiscoverTimeRange, string>> = {
  all: '全部',
  '7d': '近 7 天',
  '30d': '近 30 天'
}
export const SORT_ORDERS: Readonly<Record<DiscoverSortOrder, string>> = {
  relevance: '相关度',
  newest: '最新'
}
export const WIKI_FILTERS: Readonly<Record<LlmWikiListFilter, string>> = {
  all: '全部',
  collected: '已收录',
  uncollected: '未收录或未确认'
}

/** Why the search button cannot be used; `runner` is the name of the chosen way. */
export function blockMessage(block: SearchBlock, runner: string): string {
  switch (block) {
    case 'question':
      return '请先输入研究问题。'
    case 'sources-loading':
      return '正在读取默认来源。'
    case 'sources-failed':
      return '读不到默认来源'
    case 'no-source':
      return '请至少选择一个来源。'
    case 'runner-loading':
      return '正在读取可用的计划方式。'
    case 'runner-failed':
      return '读不到可用的计划方式'
    case 'runner-unavailable':
      return `${runner}现在不可用。请选择其他方式，或在“设置”的“分析”中检查。`
    case 'no-runner':
      return '没有可用的计划方式。请在“设置”的“分析”中配置模型服务，或安装本机 Codex 或 Claude Code。'
  }
}

const OUTCOME_NAMES: Readonly<Record<DiscoverSourceStatus, string>> = {
  healthy: '完成',
  partial: '部分完成',
  no_results: '没有结果',
  failed: '失败',
  canceled: '已取消',
  not_searched: '未检索'
}
export const unfinishedSource = (source: DiscoverSource, status: DiscoverSourceStatus): string =>
  `${sourceName(source)}（${OUTCOME_NAMES[status]}）`

/** A source that was not searched has no number. */
export const sourceOutcome = ({ status, resultCount }: DiscoverSourceOutcome): string =>
  status === 'not_searched' || status === 'no_results'
    ? OUTCOME_NAMES[status]
    : `${OUTCOME_NAMES[status]}，${resultCount} 条`

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** Date and time on the clock of this computer; the year appears when it is not the current one. */
export function localTime(value: string, now = new Date()): string {
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  const day = [time.getFullYear(), twoDigits(time.getMonth() + 1), twoDigits(time.getDate())]
  const date = (time.getFullYear() === now.getFullYear() ? formatZhMonthDay : formatZhFullDate)(
    day.join('-')
  )
  return `${date} ${clockTime(time)}`
}

export const detailsCopy = {
  title: '检索详情',
  search: '检索',
  time: '检索时间',
  status: '状态',
  statuses: {
    completed: '完成',
    partial: '部分完成',
    no_results: '没有结果',
    failed: '失败',
    canceled: '已取消'
  } satisfies Readonly<Record<DiscoverStatus, string>>,
  plan: '检索计划',
  summary: '计划摘要',
  rationale: '计划理由',
  categories: 'arXiv 类别',
  keywords: 'arXiv 关键词',
  excluded: '排除的关键词',
  githubKeywords: 'GitHub 关键词',
  topics: 'GitHub 主题',
  languages: 'GitHub 语言',
  constraints: '必须同时满足',
  constraint: (terms: readonly string[]): string => terms.join(' 或 '),
  none: '无',
  outcomes: '各来源的结果',
  origin: '计划出处',
  runner: '执行方式',
  runnerValue: (runner: DiscoverRunner, provider: string): string =>
    `${runnerCopy.names[runner]}（${provider}）`,
  model: '模型',
  prompt: '提示词版本',
  personal: '使用研究背景',
  yes: '是',
  no: '否',
  hash: '输入校验值',
  planTime: '计划生成时间',
  list: (values: readonly string[]): string => values.join('、')
}
