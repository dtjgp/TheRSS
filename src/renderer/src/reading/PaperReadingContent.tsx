import type { ReportNote, ReportPaper, ReportReaderResult } from '../../../shared/reportReader'
import { SafeMarkdownBlocks, type HeadingId, type RenderFormula } from './SafeMarkdownBlocks'
import type { PaperReadingCopy, ProvenanceItem } from './readingCopy'

export interface PaperReadingContentProps {
  readonly result: ReportReaderResult
  readonly paper: ReportPaper
  readonly note: ReportNote | undefined
  readonly copy: PaperReadingCopy
  readonly summaryId?: string
  /** Anchors for the headings of the note. */
  readonly headingId?: HeadingId
  /** Draws the formulas of all texts; without it they show their source. */
  readonly renderFormula?: RenderFormula
}

function Provenance({
  title,
  items
}: {
  readonly title: string
  readonly items: readonly ProvenanceItem[]
}) {
  return (
    <details className="reader-prov-details">
      <summary>{title}</summary>
      <dl>
        {items.map(({ name, value }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

/**
 * The reading content of one paper. It draws untrusted report and note text from its props only: no
 * API, storage, global state, styles or icons.
 */
export function PaperReadingContent({
  result,
  paper,
  note,
  copy,
  summaryId,
  headingId,
  renderFormula
}: PaperReadingContentProps) {
  const context = { result, paper, note }
  const shared = { labels: copy.markdown, renderFormula }
  return (
    <div className="rr-reading-body">
      <section className="rr-section-block">
        <h2 className="rr-section-head" id={summaryId}>
          <span>{copy.summary}</span>
        </h2>
        {paper.reason ? (
          <SafeMarkdownBlocks content={paper.reason} place="summary-" {...shared} />
        ) : (
          <p>{copy.noSummary}</p>
        )}
      </section>

      {note?.status === 'available' ? (
        <section tabIndex={-1} className="rr-l1-section" aria-label={copy.noteRegion}>
          <SafeMarkdownBlocks
            content={note.body}
            place="note-"
            {...shared}
            {...(headingId ? { headingId: headingId } : {})}
          />
        </section>
      ) : (
        <div className="reader-notice-box" role="status">
          <p>{copy.missingNote(note).message}</p>
        </div>
      )}

      <Provenance title={copy.provenance} items={copy.provenanceCells(context)} />
    </div>
  )
}
