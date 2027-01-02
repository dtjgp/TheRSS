import { workKeyOf, type WorkKey } from '../../../../shared/library'
import type { ReportPaper } from '../../../../shared/reportReader'
import type { LibrarySnapshot } from '../app/library'
import type { ShownWorks } from './lastConfirmed'
import type { PaperMarks, ReadingState } from './types'

const LOADING: ReadingState = { phase: 'loading' }
const READY: ReadingState = { phase: 'ready' }
const FAILED: ReadingState = { phase: 'failed' }

export const samePapers = (one: readonly ReportPaper[], other: readonly ReportPaper[]): boolean =>
  one.length === other.length && one.every(({ arxivId }, at) => arxivId === other[at]!.arxivId)

/**
 * Whether somebody answered for all of these at least once. What was known stays known while it is
 * read again. A paper that is no work has no marks to wait for.
 */
export const areMarksKnown = (
  works: ShownWorks,
  papers: readonly Parameters<typeof workKeyOf>[0][]
): boolean =>
  papers.every((paper) => {
    const key = workKeyOf(paper)
    return key === null || works.has(key)
  })

/** Whether the marks of all these papers are known. */
export function readingOf(
  { status, unread, works }: LibrarySnapshot,
  papers: readonly ReportPaper[]
): ReadingState {
  if (status?.phase === 'failed') return FAILED
  if (status && areMarksKnown(works, papers)) return READY
  return unread ? FAILED : LOADING
}

const sameSet = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean =>
  one.size === other.size && [...one].every((id) => other.has(id))

/**
 * `last` again as long as nothing changed, so that nothing is calculated or drawn again. `shown` can
 * know a dismissal longer than the library does; the other marks are only what the library knows.
 */
export function marksOf(
  { works }: LibrarySnapshot,
  shown: ShownWorks,
  papers: readonly ReportPaper[],
  last: PaperMarks
): PaperMarks {
  const marked = (mark: keyof PaperMarks, isMarked: (key: WorkKey) => boolean | undefined) => {
    const next = new Set(
      papers.flatMap((paper) => {
        const key = workKeyOf(paper)
        return key && isMarked(key) ? [paper.arxivId] : []
      })
    )
    return sameSet(last[mark], next) ? last[mark] : next
  }
  const next = {
    saved: marked('saved', (key) => works.get(key)?.marks.saved),
    read: marked('read', (key) => works.get(key)?.marks.read),
    dismissed: marked('dismissed', (key) => shown.get(key)?.marks.dismissed)
  }
  const isSame =
    next.saved === last.saved && next.read === last.read && next.dismissed === last.dismissed
  return isSame ? last : next
}
