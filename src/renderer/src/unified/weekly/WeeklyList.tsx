import { useEffect, useRef, useState, type RefObject } from 'react'
import { IconButton, LinkButton, LoadingLine, Notice, StateBlock } from '../components/controls'
import { LibraryNotice } from '../components/LibraryNotice'
import { useOnePress } from '../components/onePress'
import { withDismissed } from '../copy/today'
import {
  weeklyCopy,
  weeklyDismissed,
  weeklyEmpty,
  weeklyFailure,
  weeklySummary,
  weeklyTitle
} from '../copy/weekly'
import { listCopy } from '../copy/common'
import { reportSubject } from '../paper/subject'
import { OpenDismissed } from '../today/Dismissals'
import { EditionActions } from '../today/EditionActions'
import { PaperRow } from '../today/PaperRow'
import type { TodayController, TodaySnapshot, TodayView } from '../today/types'
import { neighborEditions, type PaperGroup } from './weeklyView'

export type WeeklyListView = Exclude<TodayView, { phase: 'starting' | 'setup' }>

export interface WeeklyListProps {
  readonly view: WeeklyListView
  readonly snapshot: TodaySnapshot
  readonly annotated: ReadonlySet<string>
  readonly controller: Pick<TodayController, 'reloadEdition' | 'setFormat'>
  readonly groups: readonly PaperGroup[]
  readonly titleRef: RefObject<HTMLHeadingElement | null>
  /** The scrolling element of the rows. */
  readonly listRef: RefObject<HTMLDivElement | null>
  readonly reportButtonRef: RefObject<HTMLButtonElement | null>
  readonly onSelectDate: (date: string) => void
  readonly onOpen: (arxivId: string) => void
  readonly onOpenReport: () => void
}

/** The way to the edition before and after the shown one. */
function EditionSteps({
  dates,
  date,
  titleRef,
  onSelect
}: {
  readonly dates: readonly string[]
  readonly date: string | null
  readonly titleRef: WeeklyListProps['titleRef']
  readonly onSelect: (date: string) => void
}) {
  const { previous, next } = neighborEditions(dates, date)
  const boxRef = useRef<HTMLDivElement>(null)
  // At the first and at the last edition the used button ends, and the keyboard needs a new place.
  useEffect(() => {
    const used = document.activeElement
    if (boxRef.current?.contains(used) && (used as HTMLButtonElement).disabled)
      titleRef.current?.focus({ preventScroll: true })
  }, [previous, next, titleRef])
  return (
    <div className="tr-weekly-steps" role="group" aria-label={weeklyCopy.steps} ref={boxRef}>
      <IconButton
        icon="chevron_left"
        label={weeklyCopy.previous}
        disabled={previous === null}
        onClick={() => previous && onSelect(previous)}
      />
      <IconButton
        icon="chevron_right"
        label={weeklyCopy.next}
        disabled={next === null}
        onClick={() => next && onSelect(next)}
      />
    </div>
  )
}

/** The reason is a text of the service and is shown as it is, when the user asks for it. */
function PartialNotice({ detail }: { readonly detail: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Notice>
      {weeklyCopy.partial}
      {detail && (
        <button
          type="button"
          className="tr-link tr-weekly-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {weeklyCopy.showReason}
        </button>
      )}
      {open && <span className="tr-weekly-reason">{detail}</span>}
    </Notice>
  )
}

type ListBodyProps = Pick<
  WeeklyListProps,
  'view' | 'snapshot' | 'annotated' | 'controller' | 'groups' | 'onOpen'
>

function ListBody({ view, snapshot, annotated, controller, groups, onOpen }: ListBodyProps) {
  if (view.phase === 'loading') return <LoadingLine>{weeklyCopy.loading}</LoadingLine>
  if (view.phase === 'failed') {
    const chosen = snapshot.format !== null
    return (
      <StateBlock {...weeklyFailure(view.code, view.format, view.directories, chosen)}>
        <EditionActions snapshot={snapshot} controller={controller} reload />
      </StateBlock>
    )
  }
  const { status, date, detail, papers: listed } = view.result
  const { refreshing, paper: open } = snapshot
  const openId = open.phase === 'closed' ? null : open.paper.arxivId
  return (
    <>
      {status === 'partial' && <PartialNotice key={date} detail={detail} />}
      {groups.length === 0 && listed.length > 0 && (
        <StateBlock {...weeklyDismissed(view.result)}>
          <EditionActions snapshot={snapshot} controller={controller} />
        </StateBlock>
      )}
      {listed.length === 0 && (
        <StateBlock {...weeklyEmpty(view.result)}>
          <EditionActions snapshot={snapshot} controller={controller} />
        </StateBlock>
      )}
      {groups.map(({ priority, papers }) => (
        <section key={priority}>
          <h2 className="tr-weekly-group">{weeklyCopy.groups[priority]}</h2>
          <ul className="tr-rows" aria-label={weeklyCopy.groups[priority]}>
            {papers.map((paper) => {
              const { arxivId } = paper
              const subject = reportSubject(snapshot, paper)
              return (
                subject && (
                  <PaperRow
                    key={arxivId}
                    subject={subject}
                    refreshing={refreshing}
                    selected={arxivId === openId}
                    hasNotes={annotated.has(arxivId)}
                    onOpen={() => onOpen(arxivId)}
                  />
                )
              )
            })}
          </ul>
        </section>
      ))}
    </>
  )
}

/** One weekly edition: its period, its summary and its papers, or the state that replaces them. */
export function WeeklyList({
  titleRef,
  listRef,
  reportButtonRef,
  onSelectDate,
  onOpenReport,
  ...body
}: WeeklyListProps) {
  const { view, snapshot } = body
  const {
    marks: { dismissed },
    areMarksKnown
  } = snapshot
  const open = snapshot.paper.phase === 'closed' ? null : snapshot.paper.paper
  const onePress = useOnePress()
  const edition = view.phase === 'edition' ? view.result : null
  const period = view.phase === 'edition' ? view.result : { date: view.date }
  const summary = edition
    ? withDismissed(
        weeklySummary(edition),
        areMarksKnown ? edition.papers.filter(({ arxivId }) => dismissed.has(arxivId)).length : 0
      )
    : ''
  return (
    <section className="tr-pane tr-list" aria-label={listCopy.region}>
      <div className="tr-page-header tr-page-header--plain">
        <div className="tr-page-title tr-weekly-title">
          <h1 ref={titleRef} tabIndex={-1}>
            {weeklyTitle(period, view.dates[0])}
          </h1>
          <EditionSteps
            dates={view.dates}
            date={period.date}
            titleRef={titleRef}
            onSelect={onSelectDate}
          />
        </div>
        {edition && (
          <div className="tr-summary">
            {summary && <span>{summary}</span>}
            <LinkButton buttonRef={reportButtonRef} onClick={onOpenReport}>
              {listCopy.fullReport}
            </LinkButton>
          </div>
        )}
      </div>
      <div className="tr-scroll" ref={listRef} {...onePress}>
        <LibraryNotice />
        {open && (
          <OpenDismissed
            subject={reportSubject(snapshot, open)}
            paper={open}
            onRestore={() => titleRef.current?.focus({ preventScroll: true })}
          />
        )}
        <ListBody {...body} />
      </div>
    </section>
  )
}
