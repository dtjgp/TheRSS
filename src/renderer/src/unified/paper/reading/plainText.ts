import type { ReaderState } from '../../../../../shared/readerState'
import type { ReportPaper, ReportReaderResult } from '../../../../../shared/reportReader'
import { detailCopy } from '../../copy/detail'
import { paperNumber, priorityLabel, readingCopy } from '../../copy/common'

const copy = detailCopy.plainText

const line = (...parts: readonly (string | null | undefined)[]): string =>
  parts.filter((part) => part).join(' · ')
const listed = (entries: readonly string[], empty: string): string =>
  entries.length > 0 ? entries.join('\n\n') : empty

/**
 * One paper as text for other programs: nothing is typeset or shortened. The report around it and
 * its relations have their own places in the reader.
 */
export function plainText({
  result,
  paper,
  state
}: {
  /** The complete reply for this paper, with its note. */
  readonly result: ReportReaderResult
  readonly paper: ReportPaper
  /** Undefined without any mark or note, null while the reading state is unknown. */
  readonly state: ReaderState['papers'][number] | undefined | null
}): string {
  const { kind, date, coverageStart, coverageEnd } = result
  const note = result.note?.arxivId === paper.arxivId ? result.note : undefined
  const body = note?.status === 'available' ? note.body : ''
  const projects = new Set([...(state?.projects ?? []), ...(note?.projects ?? [])])
  const ownNotes = [...(state?.notes ?? [])].reverse()
  return [
    paper.title,
    line(
      paperNumber(paper.arxivId),
      priorityLabel(paper.priority),
      paper.score === null ? null : copy.score(paper.score)
    ),
    line(
      copy.edition(kind === 'weekly', date),
      coverageStart && coverageEnd ? copy.coverage(coverageStart, coverageEnd) : null,
      paper.sourceDate ? copy.source(paper.sourceDate) : null
    ),
    `${copy.reason}\n\n${paper.reason ?? copy.noReason}`,
    `${copy.note}\n\n${body.trim() ? body : readingCopy.missingNote(note).message}`,
    `${copy.projects}\n\n${
      projects.size > 0
        ? [...projects].join('\n')
        : state === null
          ? copy.unknownState
          : copy.noProjects
    }`,
    `${copy.ownNotes}\n\n${state === null ? copy.unknownState : listed(ownNotes, copy.noOwnNotes)}`
  ].join('\n\n')
}
