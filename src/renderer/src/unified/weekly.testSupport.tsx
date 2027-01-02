import type { DetailSteps } from './paper/DetailPane'
import { useEscape, useFocusReading } from './app/surface'
import { PaperPane } from './paper/PaperPane'
import { reportSubject } from './paper/subject'
import { PaperRow } from './today/PaperRow'
import { focusAfterClose } from './today/paperList'
import { useReportReader } from './today/useReportReader'
import { useReports } from './today/useReports'

/**
 * The smallest weekly page: rows, one reader and the source dates. It shows that the shared parts
 * are enough for the real page, and it lets the frame be tested before that page exists.
 */
export function SmallWeeklyPage(_props: { readonly active: boolean }) {
  const reports = useReports('weekly')
  const { snapshot, controller } = reports
  const { refreshing } = snapshot
  const reader = useReportReader(reports)
  const { openPaper, openId, papers, result, date, readerOpen, titleRef, listRef, open } = reader
  const focusReading = useFocusReading()
  const ids = papers.map(({ arxivId }) => arxivId)
  const close = () => reader.close((closed) => focusAfterClose(ids, ids, closed))
  useEscape(() => {
    if (readerOpen) close()
  })
  const steps: Omit<DetailSteps, 'onOpen'> = { previous: null, next: null }
  return (
    <main className={openPaper ? 'tr-main tr-main--split' : 'tr-main'}>
      <section className="tr-pane tr-list" aria-label="Weekly list">
        <h1 ref={titleRef} tabIndex={-1}>
          {`Weekly ${date ?? ''}`}
        </h1>
        <div className="tr-scroll" ref={listRef}>
          <ul className="tr-rows">
            {papers.map((paper) => {
              const subject = reportSubject(snapshot, paper)
              return (
                subject && (
                  <PaperRow
                    key={paper.arxivId}
                    subject={subject}
                    refreshing={refreshing}
                    selected={paper.arxivId === openId}
                    hasNotes={false}
                    onOpen={() => open(paper.arxivId)}
                  />
                )
              )
            })}
          </ul>
        </div>
      </section>
      {openPaper && (
        <PaperPane
          view={openPaper}
          result={result}
          subject={reportSubject(snapshot, openPaper.paper)}
          refreshing={refreshing}
          {...steps}
          {...focusReading}
          onClose={close}
          onOpen={open}
          onRetry={controller.retry}
          onReload={controller.reloadEdition}
          onReading={controller.setReading}
        />
      )}
    </main>
  )
}
