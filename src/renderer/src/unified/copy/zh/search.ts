import type { LibrarySearch, SearchGroup, SearchScope } from '../../../../../shared/library'
import { formatZhFullDate, formatZhMonthDay } from '../../../../../shared/readerDisplay'
import { libraryCopy, localDay } from './common'

/** The texts of the search, the record page and the menu commands. */

export { localDay }

const SCOPE_NAMES: Readonly<Record<SearchScope, string>> = {
  daily: '日报论文',
  saved: '收藏',
  results: '检索结果',
  notes: '摘记',
  projects: '项目',
  analyses: '分析'
}
const GROUP_NAMES: Readonly<Record<SearchGroup, string>> = { ...SCOPE_NAMES, other: '待读和其他' }

export const searchCopy = {
  search: '搜索',
  placeholder: '搜索论文、笔记和资料',
  hint: '⌘ K',
  results: '搜索结果',
  scope: '搜索范围',
  scopes: { all: '全部', ...SCOPE_NAMES } satisfies Readonly<Record<SearchScope | 'all', string>>,
  groups: GROUP_NAMES,
  /** The heading of a group that has more records than it shows. */
  cutGroup: (group: SearchGroup, shown: number): string => `${GROUP_NAMES[group]}，前 ${shown} 条`,
  tooShort: '输入至少 2 个字符',
  pending: '正在搜索',
  none: '本机没有匹配的记录。',
  /** While some daily reports were not read, nobody knows that there is no such record. */
  noneOfRead: '已整理的内容中没有匹配的记录。',
  failed: '搜索失败',
  notReady: `${libraryCopy.notReady}，不能搜索本机记录。`,
  retry: '重试',
  /** Another scope helps only for a group that is one of the scopes. */
  truncated: (canChooseScope: boolean): string =>
    canChooseScope
      ? '还有更多结果没有显示。请换用更具体的词，或选择一个范围。'
      : '还有更多结果没有显示。请换用更具体的词。',
  /** Null when all daily reports were searched, or when there are none. */
  index: ({ state, done, total }: LibrarySearch['index']): string | null => {
    if (state === 'failed') return '日报没有整理完，结果可能不全。'
    if (state !== 'running') return null
    // At its begin a run does not know yet how many reports there are.
    return `日报还在整理，${total > 0 ? `已完成 ${done} / ${total} 期，` : ''}结果可能不全。`
  },
  /** `sources` is null while the discover page has not read them. */
  discover: (text: string, sources: number | null): string =>
    sources === null ? `到发现页检索“${text}”` : `在 ${sources} 个来源中检索“${text}”`
}

/** The day of a report or a search, with the year when it is not the current one. */
export const searchDay = (date: string, now = new Date()): string =>
  date.startsWith(`${now.getFullYear()}-`) ? formatZhMonthDay(date) : formatZhFullDate(date)

/** More days than this only make the line long. */
const MOST_DAYS = 3
const daysOf = (dates: readonly string[]): string =>
  dates
    .slice(0, MOST_DAYS)
    .map((date) => searchDay(date))
    .join('、') + (dates.length > MOST_DAYS ? `等 ${dates.length} 期` : '')

/** The second line of a result: where it was found, and why it is in the library. */
export const resultCopy = {
  saved: '收藏',
  queued: '待读',
  read: '已读',
  inProject: '已加入项目',
  hasNotes: '有摘记',
  inNotes: '摘记',
  analysis: '分析',
  dismissed: '已忽略',
  daily: (dates: readonly string[]): string => `日报 ${daysOf(dates)}`,
  weekly: (date: string): string => `周报 ${searchDay(date)}`,
  results: (date: string): string => `${searchDay(date)}的检索`,
  note: (excerpt: string): string => `摘记：${excerpt}`,
  project: (count: number): string => `项目，${count} 条`,
  /** A short code that a record keeps, for records that nothing else tells apart. */
  number: (code: string): string => `编号 ${code}`,
  places: (parts: readonly string[]): string => parts.join('，')
}

export const recordCopy = {
  record: '本机记录',
  loading: '正在读取记录',
  gone: '这条记录已不存在。',
  /** The version that a search or an old link names; the work itself can still be there. */
  unavailable: '这条记录已经不存在或无法读取。',
  failed: '记录读取失败',
  retry: '重试',
  fromSaved: '来自收藏',
  fromDiscover: (time: string, intent: string): string => `来自 ${localDay(time)}的检索：${intent}`,
  fromAnalysis: '来自分析记录',
  sourceMissing: '来源缺失',
  /** An old analysis names only a row, and that can be another paper now. */
  sourceUncertain: '来源不能确认'
}

export const commandCopy = {
  selectFirst: '请先选择一篇论文'
}
