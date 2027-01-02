import { useEffect, useRef, type ReactNode } from 'react'
import { SafeMarkdownBlocks } from '../../reading/SafeMarkdownBlocks'
import { readerCopy, readingCopy } from '../copy/common'
import { useFormulaRenderer } from '../formula/renderFormula'
import { ReaderFrame } from './ReaderFrame'

/** The text of a whole edition in the same place as a paper, without the paper's actions. */
export function ReportPane({
  date,
  title = readerCopy.reportTitle(date),
  body,
  leading,
  focusMode,
  onToggleFocus,
  onClose
}: {
  readonly date: string
  /** For a weekly report, whose title is the period that it covers. */
  readonly title?: string
  readonly body: string
  readonly leading?: ReactNode
  readonly focusMode: boolean
  readonly onToggleFocus: () => void
  readonly onClose: () => void
}) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), [])
  const renderFormula = useFormulaRenderer(body)
  return (
    <ReaderFrame
      region={readerCopy.reportRegion}
      leading={leading}
      focusMode={focusMode}
      scrollKey={date}
      onClose={onClose}
      onToggleFocus={onToggleFocus}
    >
      <h1 ref={titleRef} tabIndex={-1}>
        {title}
      </h1>
      <div className="tr-reading tr-report-body">
        {body.trim() ? (
          <SafeMarkdownBlocks
            content={body}
            labels={readingCopy.markdown}
            renderFormula={renderFormula}
          />
        ) : (
          <p>{readerCopy.noReportBody}</p>
        )}
      </div>
    </ReaderFrame>
  )
}
