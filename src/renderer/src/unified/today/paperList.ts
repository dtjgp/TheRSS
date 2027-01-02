import type { ReportPaper } from '../../../../shared/reportReader'
import type { PaperMarks, ReadingState } from './types'

export type PaperFilter = 'all' | 'direct' | 'adjacent' | 'unread'

/** The papers that are not dismissed. One that nobody knows yet is listed. */
export function listedPapers(
  papers: readonly ReportPaper[],
  { dismissed }: PaperMarks
): readonly ReportPaper[] {
  const listed = papers.filter(({ arxivId }) => !dismissed.has(arxivId))
  return listed.length === papers.length ? papers : listed
}

export function paperMatchesFilter(
  paper: ReportPaper,
  filter: PaperFilter,
  marks: PaperMarks
): boolean {
  if (filter === 'all') return true
  if (filter === 'unread') return !marks.read.has(paper.arxivId)
  return paper.priority === filter
}

/** Keeps the returned order. An open paper stays in the unread list until it is closed. */
export function filterPapers(
  papers: readonly ReportPaper[],
  filter: PaperFilter,
  marks: PaperMarks,
  openArxivId: string | null = null
): readonly ReportPaper[] {
  return papers.filter(
    (paper) =>
      paperMatchesFilter(paper, filter, marks) ||
      (filter === 'unread' && paper.arxivId === openArxivId)
  )
}

/** Null while the marks that a number depends on are unknown; the page then hides the number. */
export interface PaperCounts {
  readonly all: number | null
  readonly direct: number | null
  readonly adjacent: number | null
  readonly unread: number | null
}
export const NO_COUNTS: PaperCounts = { all: null, direct: null, adjacent: null, unread: null }

export function countPapers(
  papers: readonly ReportPaper[],
  marks: PaperMarks,
  reading: ReadingState
): PaperCounts {
  const count = (filter: PaperFilter) => filterPapers(papers, filter, marks).length
  return {
    all: papers.length,
    direct: count('direct'),
    adjacent: count('adjacent'),
    unread: reading.phase === 'ready' ? count('unread') : null
  }
}

/** The unread filter cannot be used while the reading state is unknown. */
export function availableFilter(filter: PaperFilter, reading: ReadingState): PaperFilter {
  return filter === 'unread' && reading.phase !== 'ready' ? 'all' : filter
}

export function neighborPapers(
  visible: readonly ReportPaper[],
  arxivId: string
): { readonly previous: string | null; readonly next: string | null } {
  const index = visible.findIndex((paper) => paper.arxivId === arxivId)
  if (index < 0) return { previous: null, next: null }
  return {
    previous: visible[index - 1]?.arxivId ?? null,
    next: visible[index + 1]?.arxivId ?? null
  }
}

export type CloseFocus =
  | { readonly target: 'paper'; readonly arxivId: string }
  | { readonly target: 'unread-filter' }
  | { readonly target: 'title' }

/**
 * Focus after a paper leaves: its row, the next row, the previous row, then the place `empty`. The
 * next row can be one that was not shown before, because it filled the list.
 */
export function focusAfterClose(
  before: readonly string[],
  after: readonly string[],
  closed: string,
  empty: 'unread-filter' | 'title' = 'unread-filter'
): CloseFocus {
  const index = before.indexOf(closed)
  if (index < 0) return { target: empty }
  if (after.includes(closed)) return { target: 'paper', arxivId: closed }
  const previous = before.slice(0, index).findLast((id) => after.includes(id))
  const next = after[previous === undefined ? 0 : after.indexOf(previous) + 1]
  const arxivId = next ?? previous
  return arxivId === undefined ? { target: empty } : { target: 'paper', arxivId }
}
