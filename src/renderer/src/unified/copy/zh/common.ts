import type { DiscoveryItemKind, DiscoverySource } from '../../../../../shared/discovery'
import type { LlmWikiLibraryStatus } from '../../../../../shared/llmWikiLibrary'
import {
  formatZhDayNum,
  formatZhFullDate,
  formatZhMonth,
  formatZhMonthDay,
  formatZhTimestamp,
  ZH_PRIORITY_LABELS
} from '../../../../../shared/readerDisplay'
import {
  LIBRARY_WORK_NOTES_MAX,
  LIBRARY_WORK_PROJECTS_MAX,
  type LibraryStatus,
  type OldDataFault,
  type ReportEdition,
  type WorkVersion
} from '../../../../../shared/library'
import {
  READER_NOTE_MAX_LENGTH,
  READER_PROJECT_MAX_LENGTH,
  type ReaderSettings
} from '../../../../../shared/readerState'
import type {
  ReportNote,
  ReportPaper,
  ReportReaderResult
} from '../../../../../shared/reportReader'
import { hasPublicationMonthOnly } from '../../../../../shared/sourceDate'
import type { PaperReadingCopy } from '../../../reading/readingCopy'
import type { PaperFilter } from '../../today/paperList'
import type { EditionFailure, SetupReason, TodayNotice } from '../../today/types'
import { clockTime } from '../clock'
import type { PageId, PaperTabId, StateMessage } from '../common'
import { sourceName } from './sourceNames'

/** The Chinese texts that several pages share. Components never contain a text of their own. */

export const PAGE_NAMES: Readonly<Record<PageId, string>> = {
  today: '今日',
  weekly: '周报',
  discover: '发现',
  library: '资料库',
  statistics: '统计',
  settings: '设置'
}

export const shellCopy = {
  brand: 'TheRSS',
  navigation: '主导航',
  toggleNavigation: '收起或展开导航',
  projects: '项目',
  todayWithUnread: (count: number) => `${PAGE_NAMES.today}，最新一期 ${count} 篇未读`,
  unreadCount: (count: number) => String(count),
  closeMessage: '关闭',
  back: '返回',
  backToWeekly: '返回周报',
  trial: '试用：论文、检索、分析和知识库都是模拟数据，不连接网络。',
  testPackage: '测试版：使用单独的数据，不影响已安装的 TheRSS。'
}

export const componentCopy = {
  closeDialog: '关闭对话框'
}

const reload = '重新读取'
const retry = '重试'

export const listCopy = {
  region: '论文列表',
  papers: '论文',
  chooseDate: '选择日期',
  moreDates: '更多日期',
  filters: '筛选',
  loading: '正在读取日报',
  fullReport: '查看完整报告',
  reload,
  /** Ends the format that was chosen for this edition only. */
  resetFormat: '恢复自动',
  retry,
  partial: '这次扫描没有完成，结果可能不全。',
  stateFailed: '读不到收藏和阅读记录',
  hasNotes: '有摘记',
  save: '收藏',
  unsave: '取消收藏',
  queue: '加入待读',
  unqueue: '移出待读',
  noMatch: '没有符合条件的论文',
  showAll: '显示全部'
}

const FILTER_NAMES: Readonly<Record<PaperFilter, string>> = {
  all: '全部',
  direct: ZH_PRIORITY_LABELS.direct,
  adjacent: ZH_PRIORITY_LABELS.adjacent,
  unread: '未读'
}

export const filterLabel = (filter: PaperFilter, count: number | null): string =>
  count === null ? FILTER_NAMES[filter] : `${FILTER_NAMES[filter]} ${count}`

/** The year appears only when it differs from the newest edition; the system clock is not used. */
export function editionTitle(date: string | null, newest: string | undefined): string {
  if (!date) return PAGE_NAMES.today
  const sameYear = !newest || newest.slice(0, 4) === date.slice(0, 4)
  return sameYear ? formatZhMonthDay(date) : formatZhFullDate(date)
}

/** A day of the title's month shows its number only; its accessible name is the full date. */
export const dayLabel = (date: string, active: string): string =>
  date.slice(0, 7) === active.slice(0, 7) ? formatZhDayNum(date) : formatZhMonthDay(date)

export const fullDate = (date: string): string => formatZhFullDate(date)

/** An unknown number is left out and never written as 0. */
export function scanSummary(result: Pick<ReportReaderResult, 'scanned' | 'selected'>): string {
  return [
    result.scanned === null ? null : `扫描 ${result.scanned} 篇`,
    result.selected === null ? null : `入选 ${result.selected} 篇`
  ]
    .filter((part) => part !== null)
    .join('，')
}

export const priorityLabel = (priority: ReportPaper['priority']): string =>
  ZH_PRIORITY_LABELS[priority]

export const paperNumber = (arxivId: string): string => `arXiv ${arxivId}`

export const shortDate = (date: string): string => formatZhMonthDay(date)

export const emptyEditionCopy: Readonly<Record<'no-results' | 'no-source', StateMessage>> = {
  'no-results': {
    heading: '这一天没有入选论文',
    text: '扫描已经完成，没有论文达到入选条件。'
  },
  'no-source': { heading: '这一天没有取得论文公告', text: '这不表示没有相关论文。' }
}

const requestedFormat = (format: 'json' | 'markdown'): string =>
  format === 'json' ? 'JSON' : 'Markdown'

function emptyFolderCopy(
  format: ReaderSettings['format'],
  directories: readonly string[]
): StateMessage {
  if (format === 'auto') {
    return {
      heading: '没有找到日报',
      ...(directories.length > 0 ? { text: `查找过的位置：${directories.join('、')}` } : {})
    }
  }
  const name = requestedFormat(format)
  return {
    heading: `没有找到 ${name} 格式的日报`,
    text: `阅读设置只读取 ${name}，文件夹中可能有其他格式的日报。可以在“设置”的“阅读资料”中修改。`
  }
}

/** `chosen`: the format is a choice for this edition, so the settings are not the reason. */
export function failureCopy(
  code: EditionFailure,
  format: ReaderSettings['format'],
  directories: readonly string[],
  chosen = false
): StateMessage {
  if (chosen && format !== 'auto' && (code === 'empty' || code === 'missing')) {
    const { heading } = failureCopy(code, format, directories)
    const name = requestedFormat(format)
    return { heading, text: `这一期现在只读取 ${name}，文件夹中可能有其他格式的日报。` }
  }
  switch (code) {
    case 'invalid':
      return {
        heading: '文件读取失败',
        text: '文件存在，但内容不完整或格式不对。原文件没有改动。'
      }
    case 'missing':
      return { heading: '没有找到这一期日报' }
    case 'empty':
      return emptyFolderCopy(format, directories)
    case 'unavailable':
      return { heading: '暂时读不到这一期日报' }
    case 'interrupted':
      return { heading: '日报来源已改变' }
    case 'request-failed':
      return { heading: '读取失败' }
  }
}

const chooseHeading = '选择报告文件夹'
const chooseText = 'TheRSS 只读取你选择的文件夹，不修改其中的文件。选择之前不会读取任何报告。'

export const setupMessages: Readonly<Record<SetupReason, StateMessage>> = {
  unconfigured: { heading: chooseHeading, text: chooseText },
  environment: { heading: chooseHeading, text: chooseText },
  unavailable: {
    heading: '报告文件夹不可用',
    text: '文件夹可能已移动、改名或断开。收藏和阅读记录没有删除。'
  },
  replaced: {
    heading: '报告文件夹已被替换',
    text: '同一位置现在是另一个文件夹。确认后才会读取。'
  },
  'daily-off': { heading: '日报已关闭' },
  'weekly-off': { heading: '周报已关闭' },
  'config-error': { heading: '读不到阅读设置' }
}

export const setupCopy = {
  starting: '正在读取阅读设置',
  choose: '选择文件夹',
  chooseOther: '选择其他文件夹',
  useEnvironment: '使用这个文件夹',
  confirm: '使用当前文件夹',
  recheck: '重新检查',
  enableDaily: '打开日报',
  enableWeekly: '打开周报',
  retry,
  notSaved: '没有保存。请重试。'
}

/** Results of operations that are not tied to one page. */
export const messageCopy = {
  undo: '撤销',
  notSaved: '没有保存。请重试。',
  recordUnknown: '无法确认本机记录。请重试。',
  undoExpired: '来源已更换，不能撤销。',
  /** Only when the message of that change is not on screen. */
  undone: (done: string) => `已撤销：${done}`,
  undoBusy: '正在处理这条内容。请稍候。',
  /** The same for an analysis, a search and the test of the connection. */
  keyUnreadable: '读不到已保存的密钥。请在系统询问时允许，或在设置中重新输入。'
}

/** Why a change of the library was not stored, and what a stored one did. */
export const libraryCopy = {
  marks: {
    saved: { on: '已收藏', off: '已取消收藏' },
    queued: { on: '已加入待读', off: '已移出待读' },
    read: { on: '已标为已读', off: '已标为未读' },
    dismissed: { on: '已忽略，可在资料库恢复', off: '已恢复' }
  },
  /** The names of the controls while nobody knows the mark; they do nothing then. */
  unknownMarks: {
    saved: '收藏状态未知',
    queued: '待读状态未知',
    read: '已读状态未知',
    dismissed: '忽略状态未知'
  },
  /** Only the main process can name the work of an old record. */
  unknownWork: '还没有对应到资料库，不能更改',
  member: (project: string, joined: boolean) =>
    joined ? `已加入 ${project}` : `已从 ${project} 移除`,
  projectCreated: (name: string) => `已新建项目 ${name}`,
  projectRenamed: (name: string) => `项目已改名为 ${name}`,
  projectDeleted: (name: string) => `已删除项目 ${name}，论文没有删除`,
  noteSaved: '已保存',
  noteRemoved: '已删除摘记',
  /** Where the message of a change does not name it well after it was taken back. */
  undoable: {
    dismissed: '已忽略',
    noteEdited: '已修改摘记',
    projectDeleted: (name: string) => `已删除项目 ${name}`
  },
  /** The title of the library and project pages after a failed start, and a hint elsewhere. */
  notReady: '资料库没有准备好',
  opening: '正在整理资料库',
  unread: '读不到资料库',
  untouched: '原来的数据没有改变。',
  retry,
  skipped: (count: number) => `有 ${count} 条旧记录读不出，没有带入。`,
  /** Above a list of today, the weekly reports or a search while the library is not ready. */
  paused: '暂时不能收藏、标记和写摘记。',
  notSaved: '没有保存。请重试。',
  /** The reply was lost and the state could not be read afterwards. */
  unknown: '无法确认是否已保存。请重新读取。',
  /** The reply was lost, and the new note or project is not there; the same request can go again. */
  unknownAddition: '无法确认是否已保存。再次保存不会重复。',
  deletedLater: '已保存，但之后又被删除。',
  /** A stored change that the library does not have any more, because another process wrote. */
  changedLater: '已保存，但之后又有新的改动。',
  undoStale: '没有撤销：之后又有新的改动。',
  undoFailed: '没有撤销。请重试。',
  /** It was not taken back, and it is not offered any more. */
  undoLost: '没有撤销。',
  refused: {
    dismissed: '这篇已忽略。先恢复，再更改。',
    duplicate: '已有同名项目',
    conflict: '内容已经改变，没有保存。',
    missingProject: '项目已经不存在。',
    missingReport: '这期报告已改变或读不到，没有保存。',
    missingWork: '这条记录已经不存在或无法读取，没有保存。',
    missingNoteWork:
      '没有保存。文字已保留。请重新读取并核对记录。如果编号对应另一篇论文，仍无法保存。',
    noteLimit: `每篇最多 ${LIBRARY_WORK_NOTES_MAX} 条摘记。`,
    noteLength: `每条摘记最多 ${READER_NOTE_MAX_LENGTH.toLocaleString('en-US')} 字`,
    projectLimit: `每篇论文最多加入 ${LIBRARY_WORK_PROJECTS_MAX} 个项目`,
    nameLimit: `项目名称最多 ${READER_PROJECT_MAX_LENGTH} 字`
  }
}

const OLD_DATA_NAMES: Readonly<Record<OldDataFault['category'], string>> = {
  'reader-json': '阅读记录的格式',
  'reader-values': '阅读记录的项目、摘记或编号',
  'reader-scope': '报告文件夹的标识',
  'reader-time': '阅读记录的时间',
  'reader-limit': '一个报告文件夹的记录数量',
  'item-time': '收藏或忽略的时间',
  'item-id': '条目编号'
}

/** Why the library did not open. */
export function libraryProblem({
  problem,
  fault
}: Extract<LibraryStatus, { phase: 'failed' }>): string {
  switch (problem) {
    case 'busy':
      return '另一个 TheRSS 正在使用数据库。请关闭它，或稍后重试。'
    case 'backup':
      return '没有完成备份，因此没有开始整理。请检查磁盘空间。'
    case 'old-data':
      return fault
        ? `旧记录中有 ${fault.count} 处无法读取：${OLD_DATA_NAMES[fault.category]}。`
        : '整理没有完成。'
    case 'counts':
      return '整理后的数量与原来不符，已全部撤回。'
    case 'newer':
      return '资料库由更新版本的 TheRSS 创建，这个版本不能打开。'
    case 'other':
      return '整理没有完成。'
  }
}

/** The ways to make a search plan or an analysis. */
export const runnerCopy = {
  names: { 'model-provider': '模型服务', codex: '本机 Codex', claude: '本机 Claude Code' },
  provider: (name: string, model: string) => `使用已配置的服务：${name}，${model}`,
  agent: '在本机运行，内容会发送给该工具使用的服务',
  noProvider: '没有配置模型服务',
  noAgent: '本机没有安装这个工具'
}

export const noticeCopy: Readonly<Record<TodayNotice['kind'], string>> = {
  'paper-gone': '这篇论文已不在这一期中'
}

/** The full accessible name of a row title; the state is left out while it is unknown. */
export const readStateLabel = (read: boolean | null): string =>
  read === null ? '' : `，${read ? '已读' : '未读'}`

export const TAB_NAMES: Readonly<Record<PaperTabId, string>> = {
  reading: '阅读',
  relations: '关联',
  notes: '摘记',
  analysis: '分析'
}

/** The number of saved notes is part of the name of their tab. */
export const tabName = (tab: PaperTabId, noteCount: number | null): string =>
  tab === 'notes' && noteCount ? `${TAB_NAMES.notes} ${noteCount}` : TAB_NAMES[tab]

export const readerCopy = {
  paperRegion: '论文详情',
  reportRegion: '完整报告',
  tabs: '论文内容',
  close: '关闭',
  previous: '上一篇',
  next: '下一篇',
  open: '打开',
  openOriginal: '打开原文',
  rowMenu: '论文操作',
  dismiss: '不感兴趣',
  /** Ends “不感兴趣”; everything else of the work was kept. */
  restore: '恢复',
  dismissed: '已忽略',
  /** The hint of the controls that wait for “恢复”. */
  restoreFirst: '先恢复，再更改',
  joinProject: '加入项目',
  joinProjectEntry: '加入项目…',
  fromDaily: (date: string) => `来自 ${formatZhMonthDay(date)}日报`,
  focus: '专注阅读',
  leaveFocus: '退出专注阅读',
  more: '更多',
  markRead: '标为已读',
  markUnread: '标为未读',
  copyNumber: '复制论文编号',
  numberCopied: '已复制论文编号',
  numberNotCopied: '没有复制。请重试。',
  contents: '目录',
  loadingPaper: '正在读取论文',
  changedHeading: '这一期日报已更新',
  weeklyChangedHeading: '这一期周报已更新',
  paperFailed: '这篇论文读取失败',
  outdated: '没有重新读到这一期，现在不能更改标记，也不能保存新的摘记。',
  reload,
  retry,
  reportTitle: (date: string) => `${formatZhMonthDay(date)} 完整报告`,
  noReportBody: '这一期没有报告正文。论文列表来自结构化数据文件。'
}

const two = (value: number): string => String(value).padStart(2, '0')

/** Searches, analyses and saved versions are made on this computer, so their day is the local one. */
export function localDay(time: string, now = new Date()): string {
  const date = new Date(time)
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return date.getFullYear() === now.getFullYear() ? formatZhMonthDay(day) : formatZhFullDate(day)
}

const localTime = (time: string): string => {
  const date = new Date(time)
  return `${localDay(time)} ${clockTime(date)}`
}

export const itemCopy = {
  abstractOnly: '下面是来源提供的摘要，不是全文。',
  summaryOnly: '下面是来源提供的简介。',
  noSummary: '来源没有提供文字。',
  reasons: '匹配原因',
  provenance: '出处',
  savedVersion: '显示的是收藏中保存的版本',
  /** No report and no local item of the work has a title. */
  unknownTitle: '标题未知',
  /** The daily report cannot be read, and a local item takes its place. */
  dailyOutdated: '没有重新读到这一期日报，下面是原来的内容。',
  dailyFailed: '读不到日报原文，下面是本机保存的摘要。',
  /** Nothing takes its place, but the work itself is known. */
  dailyFailedAlone: '日报内容读取失败',
  recordFailed: '记录读取失败',
  record: '本机记录',
  noContent: '本机没有保存这篇的摘要。',
  noItemContent: '本机没有保存它的内容。',
  titleFrom: ({ report, date }: ReportEdition) =>
    `标题来自 ${formatZhMonthDay(date)}${report === 'daily' ? '日报' : '周报'}`,
  obtained: ({ obtainedAt, about }: Pick<WorkVersion, 'obtainedAt' | 'about'>) =>
    about ? `约 ${localDay(obtainedAt)}取得` : `取得于 ${localTime(obtainedAt)}`,
  daily: '日报',
  /** An arXiv item without a version in its number. */
  noVersion: '未注明版本',
  shownVersion: (name: string) => `${/^v/u.test(name) ? '版本 ' : ''}${name}，另有`,
  authors: (names: readonly string[]) => names.join('，'),
  recordUnknown: '无法确认本机记录，因此暂时不能收藏或分析。',
  /** The record on screen could not be read again after something had changed. */
  mayHaveChanged: '内容可能已改变',
  retry
}

const KIND_NAMES: Readonly<Record<DiscoveryItemKind, string>> = {
  paper: '论文',
  repository: '仓库',
  article: '文章',
  model: '模型',
  dataset: '数据集',
  post: '帖子'
}

/** The number of an arXiv paper, or the source and the kind of everything else. */
export const itemOrigin = (
  item: { readonly source: DiscoverySource },
  kind: DiscoveryItemKind,
  arxivId: string | null
): string => (arxivId ? paperNumber(arxivId) : `${sourceName(item.source)} ${KIND_NAMES[kind]}`)

type DatedItem = Parameters<typeof hasPublicationMonthOnly>[0]

/** Items carry a time; the reader names the day that the source wrote. */
const dayOf = (time: string): string => time.slice(0, 10)

/** The year appears when it is not the current one. A source that gives a month gets no day. */
export function itemDate(item: DatedItem, now = new Date()): string {
  const day = dayOf(item.publishedAt)
  if (hasPublicationMonthOnly(item)) return formatZhMonth(day)
  return day.startsWith(`${now.getFullYear()}-`) ? formatZhMonthDay(day) : formatZhFullDate(day)
}

export function itemProvenance(
  item: DatedItem & {
    readonly source: DiscoverySource
    readonly url: string
    readonly updatedAt?: string
  },
  externalId: string | null
): readonly { readonly name: string; readonly value: string }[] {
  return [
    ['来源', sourceName(item.source)],
    ['编号', externalId],
    ['地址', item.url],
    [
      '发布日期',
      hasPublicationMonthOnly(item)
        ? `${formatZhMonth(dayOf(item.publishedAt))}，来源只提供月份`
        : formatZhFullDate(dayOf(item.publishedAt))
    ],
    ['更新日期', item.updatedAt ? formatZhFullDate(dayOf(item.updatedAt)) : null]
  ].flatMap(([name, value]) => (name && value ? [{ name, value }] : []))
}

const WIKI_UNAVAILABLE = '读不到知识库'

/** The same status in a list and in the information line of a paper. */
export const wikiStatusCopy = {
  checking: '正在检查',
  checkingDetail: '正在检查知识库',
  unavailable: WIKI_UNAVAILABLE,
  unselected: '还没有选择知识库',
  recheck: '重新检查',
  /** Empty when the wiki does not have the paper. */
  list: ({ status, notePath }: LlmWikiLibraryStatus): string =>
    ({
      recorded: notePath ? '已收录' : '已收录，无笔记',
      'note-missing': '笔记缺失',
      ambiguous: '记录重复',
      'not-found': '',
      unavailable: WIKI_UNAVAILABLE
    })[status],
  detail: ({ status, notePath }: LlmWikiLibraryStatus): string =>
    ({
      recorded: notePath ? '已收录到知识库' : '已收录到知识库，只有记录，没有笔记',
      'note-missing': '知识库有记录，但笔记文件已不存在',
      ambiguous: '知识库中有多条记录对应这篇论文',
      'not-found': '知识库中没有',
      unavailable: WIKI_UNAVAILABLE
    })[status]
}

const missingNote = '这篇论文还没有本地笔记。'
const uncertainNote = '找到的笔记不能确认属于这篇论文，因此没有显示。'

const NOTE_MESSAGES: Readonly<Record<Exclude<ReportNote['status'], 'available'>, string>> = {
  missing: missingNote,
  mismatch: uncertainNote,
  ambiguous: uncertainNote,
  unavailable: '笔记暂时读不到。',
  disabled: '笔记关联已关闭。'
}

const formatName = (format: ReportReaderResult['format']): string | null =>
  format === 'json-v1' ? 'JSON' : format === 'markdown' ? 'Markdown' : null

export const readingCopy: PaperReadingCopy = {
  summary: '速览',
  noSummary: '这一期没有提供速览。',
  noteRegion: '完整笔记',
  missingNote: (note) => ({
    message: !note || note.status === 'available' ? missingNote : NOTE_MESSAGES[note.status]
  }),
  provenance: '出处',
  provenanceCells: ({ result, paper, note }) =>
    [
      ['arXiv 编号', paper.arxivId],
      [
        result.kind === 'weekly' ? '周报日期' : '日报日期',
        result.date ? formatZhFullDate(result.date) : null
      ],
      ['文件格式', formatName(result.format)],
      ['评分', paper.score === null ? null : `${paper.score} / 10`],
      ['扫描执行时间', result.executedAt ? formatZhTimestamp(result.executedAt) : null],
      ['笔记等级', note?.status === 'available' ? note.level : null]
    ].flatMap(([name, value]) => (name && value ? [{ name, value }] : [])),
  markdown: {
    documentLimit: '文档过长',
    documentLimitDetail: (maxLines) => `文档超过 ${maxLines} 行，下面显示完整的原始文本。`,
    tableLiteral: '表格按原始文本显示',
    tableRagged: '各行的列数不同，下面保留全部内容。',
    tableTooLarge: (maxCells) => `表格超过 ${maxCells} 个单元格，下面保留全部内容。`
  }
}
