import { useCallback, useMemo, useState } from 'react'
import { workKeyOf, type WorkKey } from '../../../../shared/library'
import type { ReportPaper } from '../../../../shared/reportReader'
import { useAppServices } from '../app/services'
import { useEscape, useFocusReading } from '../app/surface'
import { LoadingLine } from '../components/controls'
import { setupCopy } from '../copy/common'
import { PaperPane } from '../paper/PaperPane'
import { ReportPane } from '../paper/ReportPane'
import { reportSubject } from '../paper/subject'
import { ReturnButton } from '../shell/ReturnButton'
import { Dismissals } from './Dismissals'
import { EditionList } from './EditionList'
import {
  availableFilter,
  countPapers,
  filterPapers,
  focusAfterClose,
  listedPapers,
  neighborPapers,
  NO_COUNTS,
  paperMatchesFilter,
  type PaperFilter
} from './paperList'
import { SetupPage } from './SetupPage'
import { useReportReader } from './useReportReader'
import { useReports } from './useReports'
import { useRowFocus } from './useRowFocus'

const NO_IDS: ReadonlySet<string> = new Set()
const idsOf = (papers: readonly ReportPaper[]) => papers.map(({ arxivId }) => arxivId)

const NO_CHOICE: { readonly date: string | null; readonly filter: PaperFilter } = {
  date: null,
  filter: 'all'
}

/** Today: one edition on the left and, when opened, a paper or the whole report on the right. */
export function TodayPage() {
  const { shell } = useAppServices()
  const reports = useReports('daily')
  const { snapshot, controller, annotated } = reports
  const { view, reading, marks, areMarksKnown } = snapshot
  const [chosen, setChosen] = useState(NO_CHOICE)
  const reader = useReportReader(reports, chosen.filter)
  const focusReading = useFocusReading()
  const { betweenSources, date, result, openPaper, openId, report, titleRef } = reader
  /** Papers opened since the reader appeared; they stay in the unread list until it closes. */
  const [kept, setKept] = useState(NO_IDS)

  const papers = useMemo(() => listedPapers(reader.papers, marks), [reader.papers, marks])

  if (betweenSources && chosen !== NO_CHOICE) setChosen(NO_CHOICE)
  if (openId === null && kept !== NO_IDS) setKept(NO_IDS)
  if (openId !== null && !kept.has(openId)) setKept(new Set([...kept, openId]))

  const wanted = chosen.date === date ? chosen.filter : 'all'
  const available = availableFilter(wanted, reading)
  // Reading the edition again can change the relevance of the open paper; it must stay listed.
  const leftOut =
    openPaper !== null &&
    available !== 'unread' &&
    !paperMatchesFilter(openPaper.paper, available, marks)
  const filter = leftOut ? 'all' : available
  if (filter !== wanted) setChosen({ date, filter })

  const visible = useMemo(() => {
    if (filter !== 'unread' || openId === null) return filterPapers(papers, filter, marks)
    const read = new Set([...marks.read].filter((id) => !kept.has(id)))
    return filterPapers(papers, filter, { ...marks, read }, openId)
  }, [papers, filter, marks, kept, openId])
  const counts = useMemo(
    () => (areMarksKnown ? countPapers(papers, marks, reading) : NO_COUNTS),
    [areMarksKnown, papers, marks, reading]
  )
  const visibleIds = useMemo(() => idsOf(visible), [visible])
  const isDismissed = useCallback((id: string) => marks.dismissed.has(id), [marks])
  useRowFocus(reader.listRef, titleRef, visibleIds, isDismissed)

  const close = () =>
    reader.close((closed) =>
      focusAfterClose(
        visibleIds,
        idsOf(filterPapers(papers, filter, marks)),
        closed,
        // The unread filter says nothing about a dismissed paper, which is in no list.
        isDismissed(closed) ? 'title' : 'unread-filter'
      )
    )
  const closeDismissed = (key: WorkKey) => {
    if (!openPaper || workKeyOf(openPaper.paper) !== key) return
    reader.close((closed) => {
      const after = idsOf(filterPapers(papers, filter, marks)).filter((id) => id !== closed)
      return focusAfterClose(visibleIds, after, closed, 'title')
    })
  }
  const changeFilter = (next: PaperFilter) => {
    if (next === filter) return
    if (openPaper && !paperMatchesFilter(openPaper.paper, next, marks)) controller.closePaper()
    setChosen({ date, filter: next })
    setKept(NO_IDS)
  }
  const selectDate = (next: string) => {
    if (next === date) return
    setChosen({ date: next, filter: 'all' })
    reader.closeReport()
    shell.forgetReturn()
    controller.selectDate(next)
  }
  useEscape(() => {
    if (reader.readerOpen) close()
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
        <SetupPage
          view={view}
          controller={controller}
          headingRef={titleRef}
          returnButton={<ReturnButton />}
        />
      </main>
    )
  }
  const frame = { ...focusReading, onClose: close }
  const neighbors = neighborPapers(visible, openId ?? '')
  return (
    <Dismissals onDismiss={closeDismissed}>
      <main className={reader.readerOpen ? 'tr-main tr-main--split' : 'tr-main'}>
        <EditionList
          view={view}
          snapshot={snapshot}
          annotated={annotated}
          controller={controller}
          papers={visible}
          isAllDismissed={papers.length === 0}
          counts={counts}
          filter={filter}
          titleRef={titleRef}
          listRef={reader.listRef}
          unreadFilterRef={reader.emptyListRef}
          reportButtonRef={reader.reportButtonRef}
          returnButton={!reader.readerOpen && <ReturnButton />}
          onFilter={changeFilter}
          onSelectDate={selectDate}
          onOpen={reader.open}
          onOpenReport={reader.openReport}
        />
        {openPaper && (
          <PaperPane
            view={openPaper}
            titleFocus={reader.titleFocus}
            result={result}
            subject={reportSubject(snapshot, openPaper.paper)}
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
            body={report.body}
            leading={<ReturnButton />}
            {...frame}
          />
        )}
      </main>
    </Dismissals>
  )
}
