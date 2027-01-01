import type { ReaderGraphNode } from './readerGraph'
import type { ReportNote, ReportPaper } from './reportReader'

function parseIsoParts(isoDate: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate)
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3])
  }
}

export function formatZhMonth(isoDate: string | null | undefined): string {
  if (!isoDate) return '无日期'
  const parts = parseIsoParts(isoDate)
  return parts ? `${parts.year}年${parts.month}月` : isoDate
}

export function formatZhMonthDay(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  const parts = parseIsoParts(isoDate)
  return parts ? `${parts.month}月${parts.day}日` : isoDate
}

export function formatZhFullDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  const parts = parseIsoParts(isoDate)
  return parts ? `${parts.year}年${parts.month}月${parts.day}日` : isoDate
}

/** A covered period. Both ends carry their year when the period crosses New Year. */
export function formatZhCoverage(
  start: string,
  end: string,
  options: { readonly year?: boolean; readonly separator?: string } = {}
): string {
  const crossesYear = start.slice(0, 4) !== end.slice(0, 4)
  const first = crossesYear || options.year ? formatZhFullDate(start) : formatZhMonthDay(start)
  const last = crossesYear ? formatZhFullDate(end) : formatZhMonthDay(end)
  return `${first}${options.separator ?? ' – '}${last}`
}

export function formatZhDayNum(isoDate: string): string {
  const parts = parseIsoParts(isoDate)
  return parts ? String(parts.day) : isoDate
}

/**
 * Pick up to `maxCount` real available dates centered around `activeDate`, ordered
 * chronologically (older left -> newer right) to match the Demo's 5-day calendar strip.
 */
export function selectVisibleDateStrip(
  datesNewestFirst: readonly string[],
  activeDate: string,
  maxCount = 5
): readonly string[] {
  if (datesNewestFirst.length === 0) return []
  const chrono = [...datesNewestFirst].reverse()
  if (chrono.length <= maxCount) return chrono
  const activeIdx = chrono.indexOf(activeDate)
  if (activeIdx < 0) return chrono.slice(-maxCount)
  let start = Math.max(0, activeIdx - (maxCount - 1))
  if (activeIdx < chrono.length - 1) {
    start = Math.max(0, Math.min(chrono.length - maxCount, activeIdx - Math.floor(maxCount / 2)))
  }
  return chrono.slice(start, start + maxCount)
}

export const ZH_PRIORITY_LABELS: Readonly<Record<ReportPaper['priority'], string>> = {
  direct: '直接相关',
  adjacent: '相邻',
  weak: '弱相关',
  unclassified: '未分类'
}

export function zhNoteBadge(note: ReportNote | undefined): {
  readonly label: string
  readonly tone: 'accent' | 'danger' | 'warning' | 'neutral'
} {
  if (!note) return { label: '未检查笔记', tone: 'neutral' }
  if (note.status === 'available') {
    return {
      label: note.level ? `${note.level} 完整笔记可用` : '完整笔记可用',
      tone: 'accent'
    }
  }
  if (note.status === 'mismatch') return { label: '笔记身份不匹配', tone: 'danger' }
  if (note.status === 'ambiguous') return { label: '笔记身份歧义', tone: 'danger' }
  if (note.status === 'unavailable') return { label: '笔记不可读', tone: 'warning' }
  if (note.status === 'disabled') return { label: '已关闭笔记关联', tone: 'neutral' }
  return { label: '仅摘要元数据（无 L1）', tone: 'neutral' }
}

export function paperShortName(title: string, arxivId: string): string {
  const colonIdx = title.indexOf(':')
  if (colonIdx > 1 && colonIdx <= 28) return title.slice(0, colonIdx).trim()
  const clean = title.trim()
  if (clean.length <= 26) return clean || arxivId
  return `${clean.slice(0, 25)}…`
}

/** Estimated width in Latin characters; one CJK character is drawn about 1.75 wide. */
export function estimateLabelWidth(value: string): number {
  return [...value].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e80 ? 1.75 : 1), 0)
}

function truncateToWidth(value: string, maxWidth: number): string {
  if (estimateLabelWidth(value) <= maxWidth) return value
  const chars = [...value]
  let used = 1
  const end = chars.findIndex((char) => (used += estimateLabelWidth(char)) > maxWidth)
  return `${chars.slice(0, end).join('')}…`
}

/**
 * Short graph label: papers use their paper name, and every cut stays visible as an ellipsis.
 * The current paper (`paper`) sits in the free center and may use a longer name than other nodes.
 */
export function graphNodeDisplayLabel(
  node: Pick<ReaderGraphNode, 'kind' | 'label' | 'arxivId'>,
  maxWidth = node.kind === 'paper' ? 28 : 20
): string {
  const isPaper = node.kind === 'paper' || node.kind === 'related-paper'
  const label =
    isPaper && !node.label.startsWith('arXiv:')
      ? paperShortName(node.label, node.arxivId ?? node.label)
      : node.label
  return truncateToWidth(label, maxWidth)
}

export const READER_NOTE_CATEGORIES = ['方法', '实验', '对比', '待核查'] as const

/** Saved notes keep their category as a leading `[分类]` marker; only known categories count. */
export function parseReaderNote(entry: string): {
  readonly category: string | null
  readonly text: string
} {
  const category = READER_NOTE_CATEGORIES.find((name) => entry.startsWith(`[${name}] `))
  return category
    ? { category, text: entry.slice(category.length + 3) }
    : { category: null, text: entry }
}

/** Show an ISO timestamp as recorded. The zone stays visible and is never converted. */
export function formatZhTimestamp(value: string): string {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/u.exec(value)
  if (!match) return value
  const zone = match[3] ? ` UTC${match[3] === 'Z' ? '' : match[3]}` : ''
  return `${formatZhFullDate(match[1])} ${match[2]}${zone}`
}
