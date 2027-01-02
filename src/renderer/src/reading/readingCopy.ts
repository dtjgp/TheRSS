import type { ReportNote, ReportPaper, ReportReaderResult } from '../../../shared/reportReader'

/** Messages that the Markdown renderer adds itself. Source text is never translated. */
export interface MarkdownLabels {
  readonly documentLimit: string
  readonly documentLimitDetail: (maxLines: number) => string
  readonly tableLiteral: string
  readonly tableRagged: string
  readonly tableTooLarge: (maxCells: number) => string
}

export interface ReadingContext {
  readonly result: ReportReaderResult
  readonly paper: ReportPaper
  readonly note: ReportNote | undefined
}

export interface ProvenanceItem {
  readonly name: string
  readonly value: string
}

/** The text around the reading content. */
export interface PaperReadingCopy {
  readonly summary: string
  readonly noSummary: string
  readonly noteRegion: string
  readonly missingNote: (note: ReportNote | undefined) => { readonly message: string }
  readonly provenance: string
  readonly provenanceCells: (context: ReadingContext) => readonly ProvenanceItem[]
  readonly markdown: MarkdownLabels
}
