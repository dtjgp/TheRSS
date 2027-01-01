import { useId, useState } from 'react'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import { PaperReadingContent } from '../../reading/PaperReadingContent'
import { Button, LinkButton, LoadingLine, Notice, StateBlock } from '../components/controls'
import { paperNumber, priorityLabel, readerCopy, readingCopy, shortDate } from '../copy/common'
import { useFormulaRenderer } from '../formula/renderFormula'
import type { PaperView } from '../today/types'
import { DetailPane, type DetailPaneProps } from './DetailPane'
import { useReportActions } from './detailActions'
import {
  noteContents,
  noteHeadingIds,
  withoutRepeatedTitle,
  type ContentsEntry
} from './noteOutline'
import { OnShown } from './OnShown'
import { RetryButton } from './RetryButton'
import { SourceDateButton } from './SourceDateButton'
import type { ReportSubject } from './subject'

export type OpenPaperView = Exclude<PaperView, { phase: 'closed' }>

export interface PaperPaneProps extends Pick<DetailPaneProps, 'titleFocus'> {
  readonly view: OpenPaperView
  /** Null while the edition itself is read again. */
  readonly result: ReportReaderResult | null
  /** Null together with `result`. */
  readonly subject: ReportSubject | null
  /** The edition is read again in the background; its links to other editions may be old. */
  readonly refreshing?: boolean
  readonly previous: string | null
  readonly next: string | null
  readonly focusMode: boolean
  readonly onToggleFocus: () => void
  readonly onClose: () => void
  readonly onOpen: (arxivId: string) => void
  readonly onRetry: () => void
  readonly onReload: () => void
  /** Hears the paper whose text the tab “reading” shows; null when it shows none. */
  readonly onReading: (arxivId: string | null) => void
}

/** Another page can have the same anchors, so the heading is searched in this article only. */
function jumpTo(from: Element, id: string): void {
  const headings = from.closest('.tr-article')?.querySelectorAll<HTMLElement>('[id]') ?? []
  const heading = [...headings].find((element) => element.id === id)
  if (!heading) return
  heading.tabIndex = -1
  heading.focus({ preventScroll: true })
  heading.scrollIntoView({ block: 'start' })
}

function Contents({ entries }: { readonly entries: readonly ContentsEntry[] }) {
  if (entries.length < 2) return null
  return (
    <nav className="tr-contents" aria-label={readerCopy.contents}>
      {entries.map(({ id, label }) => (
        <LinkButton key={id} onClick={(event) => jumpTo(event.currentTarget, id)}>
          {label}
        </LinkButton>
      ))}
    </nav>
  )
}

/** The tab “reading” of a report paper. */
export function PaperReading({
  view,
  result,
  onRetry
}: Pick<PaperPaneProps, 'view' | 'result' | 'onRetry'>) {
  const { paper } = view
  const body = view.phase === 'open' && view.note?.status === 'available' ? view.note.body : ''
  const renderFormula = useFormulaRenderer(paper.reason ?? '', body)
  const prefix = useId()
  const summaryId = `${prefix}-summary`
  if (view.phase === 'loading') return <LoadingLine>{readerCopy.loadingPaper}</LoadingLine>
  if (view.phase !== 'open' || !result) {
    return (
      <StateBlock heading={readerCopy.paperFailed}>
        <div className="tr-state-actions">
          <Button onClick={onRetry}>{readerCopy.retry}</Button>
        </div>
      </StateBlock>
    )
  }
  const note =
    view.note?.status === 'available'
      ? { ...view.note, body: withoutRepeatedTitle(view.note.body, paper.title) }
      : (view.note ?? undefined)
  const sections = note?.status === 'available' ? noteContents(note.body, prefix) : []
  return (
    <>
      <Contents entries={[{ id: summaryId, label: readingCopy.summary }, ...sections]} />
      <div className="tr-reading">
        <PaperReadingContent
          result={result}
          paper={paper}
          note={note}
          copy={readingCopy}
          summaryId={summaryId}
          headingId={noteHeadingIds(prefix)}
          renderFormula={renderFormula}
        />
      </div>
    </>
  )
}

/** One paper of a daily or weekly report. */
export function PaperPane(props: PaperPaneProps) {
  const { view, subject } = props
  const result = props.result ?? subject?.edition ?? null
  const { paper } = view
  const { arxivId } = paper
  // While the edition is read again, the marks still belong to the same work.
  const [lastSubject, setLastSubject] = useState(subject)
  if (subject && subject !== lastSubject) setLastSubject(subject)
  const known = subject ?? (lastSubject?.paper.arxivId === arxivId ? lastSubject : null)
  const actions = useReportActions(known, paper)
  const isWeekly = result?.kind === 'weekly'
  return (
    <DetailPane
      subject={subject}
      objectKey={arxivId}
      {...(props.titleFocus ? { titleFocus: props.titleFocus } : {})}
      title={paper.title}
      meta={
        <>
          <span>{paperNumber(arxivId)}</span>
          {isWeekly
            ? paper.sourceDate && (
                <SourceDateButton
                  date={paper.sourceDate}
                  arxivId={arxivId}
                  disabled={props.refreshing === true}
                />
              )
            : result?.date && <span>{shortDate(result.date)}</span>}
          <span>{priorityLabel(paper.priority)}</span>
          {subject?.isOutdated && (
            <Notice>
              {readerCopy.outdated}
              <RetryButton onClick={props.onRetry} />
            </Notice>
          )}
        </>
      }
      reading={
        <>
          {view.phase === 'open' && result && <OnShown id={arxivId} onShown={props.onReading} />}
          <PaperReading view={view} result={result} onRetry={props.onRetry} />
        </>
      }
      actions={actions}
      steps={{ previous: props.previous, next: props.next, onOpen: props.onOpen }}
      replaced={
        view.phase === 'changed'
          ? {
              heading: isWeekly ? readerCopy.weeklyChangedHeading : readerCopy.changedHeading,
              onReload: props.onReload
            }
          : null
      }
      focusMode={props.focusMode}
      onToggleFocus={props.onToggleFocus}
      onClose={props.onClose}
    />
  )
}
