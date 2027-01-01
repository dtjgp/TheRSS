import { useCallback, useMemo } from 'react'
import { workKeyOf, type WorkKey } from '../../../../shared/library'
import { useEscape, useFocusReading } from '../app/surface'
import { LoadingLine } from '../components/controls'
import { weeklyReportTitle } from '../copy/weekly'
import { setupCopy } from '../copy/common'
import { PaperPane } from '../paper/PaperPane'
import { ReportPane } from '../paper/ReportPane'
import { reportSubject } from '../paper/subject'
import { Dismissals } from '../today/Dismissals'
import { focusAfterClose, listedPapers, neighborPapers } from '../today/paperList'
import { SetupPage } from '../today/SetupPage'
import { useReportReader } from '../today/useReportReader'
import { useReports } from '../today/useReports'
import { useRowFocus } from '../today/useRowFocus'
import { WeeklyList } from './WeeklyList'
import { groupPapers } from './weeklyView'

/** One weekly edition on the left and, when opened, a paper or the whole report on the right. */
export function WeeklyPage(_props: { readonly active: boolean }) {
  const reports = useReports('weekly')
  const { snapshot, controller, annotated } = reports
  const { view, refreshing, marks } = snapshot
  const reader = useReportReader(reports)
  const focusReading = useFocusReading()
  const { date, result, papers, openPaper, openId, report, titleRef, readerOpen } = reader
  const groups = useMemo(() => groupPapers(listedPapers(papers, marks)), [papers, marks])

  // The rows, the steps in the reader and the focus after it all follow the order of the groups.
  const listed = useMemo(() => groups.flatMap((group) => group.papers), [groups])
  const ids = useMemo(() => listed.map(({ arxivId }) => arxivId), [listed])
  const isDismissed = useCallback((id: string) => marks.dismissed.has(id), [marks])
  useRowFocus(reader.listRef, titleRef, ids, isDismissed)
  const close = () => reader.close((closed) => focusAfterClose(ids, ids, closed, 'title'))
  const closeDismissed = (key: WorkKey) => {
    if (!openPaper || workKeyOf(openPaper.paper) !== key) return
    reader.close((closed) => {
      const after = ids.filter((id) => id !== closed)
      return focusAfterClose(ids, after, closed, 'title')
    })
  }
  useEscape(() => {
    if (readerOpen) close()
  })

  if (view.phase === 'starting') {
    return (
      <main className="tr-main">
        <LoadingLine>{setupCopy.starting}</LoadingLine>
      </main>
    )
  }
  if (view.phase === 'setup') {
    return (
      <main className="tr-main">
        <SetupPage view={view} controller={controller} headingRef={titleRef} />
      </main>
    )
  }
  const frame = { ...focusReading, onClose: close }
  const neighbors = neighborPapers(listed, openId ?? '')
  return (
    <Dismissals onDismiss={closeDismissed}>
      <main className={readerOpen ? 'tr-main tr-main--split' : 'tr-main'}>
        <WeeklyList
          view={view}
          snapshot={snapshot}
          annotated={annotated}
          controller={controller}
          groups={groups}
          titleRef={titleRef}
          listRef={reader.listRef}
          reportButtonRef={reader.reportButtonRef}
          onSelectDate={(next) => {
            reader.closeReport()
            controller.selectDate(next)
          }}
          onOpen={reader.open}
          onOpenReport={reader.openReport}
        />
        {openPaper && (
          <PaperPane
            view={openPaper}
            titleFocus={reader.titleFocus}
            result={result}
            subject={reportSubject(snapshot, openPaper.paper)}
            refreshing={refreshing}
            previous={neighbors.previous}
            next={neighbors.next}
            {...frame}
            onOpen={reader.open}
            onRetry={controller.retry}
            onReload={controller.reloadEdition}
            onReading={controller.setReading}
          />
        )}
        {report && (
          <ReportPane
            key={date}
            date={date!}
            title={weeklyReportTitle(report, view.dates[0])}
            body={report.body}
            {...frame}
          />
        )}
      </main>
    </Dismissals>
  )
}
