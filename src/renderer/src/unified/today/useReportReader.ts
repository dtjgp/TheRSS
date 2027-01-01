import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ReportPaper, ReportReaderResult } from '../../../../shared/reportReader'
import { useAppServices, useObservable } from '../app/services'
import { usePageLeave, useSurface } from '../app/surface'
import type { TitleFocus } from '../app/titleFocus'
import type { OpenPaperView } from '../paper/PaperPane'
import type { CloseFocus, PaperFilter } from './paperList'
import { useLostFocus } from './useLostFocus'
import { focusRow, rowTitle } from './useRowFocus'
import type { TodayView } from './types'
import type { Reports } from './useReports'

const NO_PAPERS: readonly ReportPaper[] = []

/** True on every page between two sources; what the user chose in the old one ends there. */
const isBetweenSources = (view: TodayView): boolean =>
  view.phase === 'starting' ||
  view.phase === 'setup' ||
  (view.phase === 'failed' && view.code === 'interrupted')

function dateOf(view: TodayView): string | null {
  if (view.phase === 'edition') return view.result.date
  return 'date' in view ? view.date : null
}

export interface ReportReader {
  readonly betweenSources: boolean
  readonly date: string | null
  /** Null while no edition is shown. */
  readonly result: ReportReaderResult | null
  readonly papers: readonly ReportPaper[]
  readonly openPaper: OpenPaperView | null
  readonly openId: string | null
  /** For the open paper: one that was not chosen on this page can open after a wait. */
  readonly titleFocus: TitleFocus
  /** The edition whose whole text is shown in place of a paper. */
  readonly report: ReportReaderResult | null
  readonly readerOpen: boolean
  readonly titleRef: RefObject<HTMLHeadingElement | null>
  /** The scrolling element of the rows. A row title has the attribute `data-paper`. */
  readonly listRef: RefObject<HTMLDivElement | null>
  readonly reportButtonRef: RefObject<HTMLButtonElement | null>
  /** Gets the focus when a paper closes and no row is left; without one the title gets it. */
  readonly emptyListRef: RefObject<HTMLButtonElement | null>
  readonly open: (arxivId: string) => void
  readonly openReport: () => void
  /** `focus` tells where the focus goes when a paper closes; see `focusAfterClose`. */
  readonly close: (focus: (openId: string) => CloseFocus) => void
  /** Another edition was chosen, so its whole text is not shown. */
  readonly closeReport: () => void
}

/**
 * The place beside the list of a report page: one paper or the whole report, the scroll position
 * of the list from before it opened, and the focus after it closed. The page can have a `filter`.
 */
export function useReportReader(
  { snapshot, controller }: Reports,
  filter: PaperFilter = 'all'
): ReportReader {
  const { shell } = useAppServices()
  const { active } = useSurface()
  const { focusMode } = useObservable(shell)
  const { view, paper } = snapshot
  const [reportFor, setReportFor] = useState<string | null>(null)
  const [chosenId, setChosenId] = useState<string | null>(null)

  const titleRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const reportButtonRef = useRef<HTMLButtonElement>(null)
  const emptyListRef = useRef<HTMLButtonElement>(null)
  const listTop = useRef(0)
  const nextFocus = useRef<CloseFocus | 'report-button' | null>(null)
  const wasOpen = useRef(false)
  const shownId = useRef<string | null>(null)

  const betweenSources = isBetweenSources(view)
  const date = dateOf(view)
  const result = view.phase === 'edition' ? view.result : null
  const openPaper = paper.phase === 'closed' ? null : paper
  const openId = openPaper?.paper.arxivId ?? null
  // A paper can also be opened from another place, and it always takes the place of the report.
  if (reportFor !== null && (betweenSources || openPaper)) setReportFor(null)
  if (openId === null && chosenId !== null) setChosenId(null)
  const report = !openPaper && result && date !== null && reportFor === date ? result : null
  const readerOpen = openPaper !== null || report !== null

  const rememberList = () => {
    if (!readerOpen) listTop.current = listRef.current?.scrollTop ?? 0
  }
  usePageLeave(() => setReportFor(null))

  useLayoutEffect(() => {
    // Nothing on a hidden page can scroll or take the focus; this runs again when it is shown.
    if (!active) return
    const list = listRef.current
    if (readerOpen) {
      // The rows are shorter beside the reader, so the open one may have moved out of view.
      if (!wasOpen.current || shownId.current !== openId)
        rowTitle(list, openId)?.closest('li')?.scrollIntoView({ block: 'nearest' })
    } else if (wasOpen.current) {
      if (focusMode) {
        // The list is hidden and cannot take the focus until focus reading has ended.
        shell.setFocusMode(false)
        return
      }
      if (list) list.scrollTop = listTop.current
      const target = nextFocus.current
      if (target === 'report-button') reportButtonRef.current?.focus({ preventScroll: true })
      else if (target?.target === 'unread-filter')
        (emptyListRef.current ?? titleRef.current)?.focus()
      else if (target?.target === 'title') titleRef.current?.focus({ preventScroll: true })
      else if (target) focusRow(list, target.arxivId)
    }
    nextFocus.current = null
    wasOpen.current = readerOpen
    shownId.current = openId
    if (betweenSources) listTop.current = 0
  }, [active, readerOpen, openId, focusMode, shell, betweenSources])

  useLostFocus(
    titleRef,
    [view.phase, date, readerOpen, focusMode, filter],
    view.phase === 'starting' || view.phase === 'loading'
  )

  return {
    betweenSources,
    date,
    result,
    papers: result?.papers ?? NO_PAPERS,
    openPaper,
    openId,
    titleFocus: openId === chosenId ? 'page' : 'lost',
    report,
    readerOpen,
    titleRef,
    listRef,
    reportButtonRef,
    emptyListRef,
    open: (arxivId) => {
      rememberList()
      setChosenId(arxivId)
      controller.openPaper(arxivId)
    },
    openReport: () => {
      rememberList()
      setReportFor(date)
      controller.closePaper()
    },
    close: (focus) => {
      if (openId === null) {
        nextFocus.current = 'report-button'
        setReportFor(null)
        return
      }
      nextFocus.current = focus(openId)
      controller.closePaper()
    },
    closeReport: () => setReportFor(null)
  }
}
