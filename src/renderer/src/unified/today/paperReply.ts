import type { ReaderReportEnvelope } from '../../../../shared/readerWorkspace'
import type { ReportNote, ReportPaper, ReportReaderResult } from '../../../../shared/reportReader'
import { sourceMoved } from './todayView'

export type PaperReplyVerdict =
  | { readonly kind: 'moved' }
  | { readonly kind: 'changed' }
  | { readonly kind: 'open'; readonly paper: ReportPaper; readonly note: ReportNote | null }

/**
 * Decides whether a paper reply still belongs to the edition on screen. A file can be replaced in
 * place between two reads, so an unchanged source is not enough.
 */
export function judgePaperReply(input: {
  readonly reply: ReaderReportEnvelope
  readonly edition: ReportReaderResult
  readonly scope: string | null
  readonly arxivId: string
}): PaperReplyVerdict {
  const { reply, edition, scope, arxivId } = input
  if (sourceMoved(reply, scope)) return { kind: 'moved' }
  const { result } = reply
  const paper = result?.papers.find((entry) => entry.arxivId === arxivId)
  if (
    !result ||
    !paper ||
    result.kind !== edition.kind ||
    result.date !== edition.date ||
    (result.status !== 'completed' && result.status !== 'partial') ||
    (result.note && result.note.arxivId !== arxivId) ||
    !result.editionToken ||
    result.editionToken !== edition.editionToken
  ) {
    return { kind: 'changed' }
  }
  return { kind: 'open', paper, note: result.note ?? null }
}
