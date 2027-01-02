import type { ReactNode, Ref, RefObject } from 'react'
import type { ReportPaper } from '../../../../shared/reportReader'
import {
  Button,
  FilterChip,
  LinkButton,
  LoadingLine,
  Notice,
  StateBlock
} from '../components/controls'
import { LibraryNotice } from '../components/LibraryNotice'
import { useOnePress } from '../components/onePress'
import { dismissedCopy, withDismissed } from '../copy/today'
import {
  editionTitle,
  emptyEditionCopy,
  failureCopy,
  filterLabel,
  listCopy,
  scanSummary
} from '../copy/common'
import { reportSubject } from '../paper/subject'
import { DateStrip } from './DateStrip'
import { OpenDismissed } from './Dismissals'
import { EditionActions } from './EditionActions'
import type { PaperCounts, PaperFilter } from './paperList'
import { PaperRow } from './PaperRow'
import type { TodayController, TodaySnapshot, TodayView } from './types'

const FILTERS: readonly PaperFilter[] = ['all', 'direct', 'adjacent', 'unread']

export type ListView = Exclude<TodayView, { phase: 'starting' | 'setup' }>

const viewDate = (view: ListView): string | null =>
  view.phase === 'edition' ? view.result.date : view.date

export interface EditionListProps {
  readonly view: ListView
  readonly snapshot: TodaySnapshot
  readonly annotated: ReadonlySet<string>
  readonly controller: Pick<TodayController, 'reloadEdition' | 'setFormat'>
  readonly papers: readonly ReportPaper[]
  /** No paper of the edition is left; without papers of its own, the edition says so itself. */
  readonly isAllDismissed: boolean
  readonly counts: PaperCounts
  readonly filter: PaperFilter
  readonly titleRef: RefObject<HTMLHeadingElement | null>
  /** The scrolling element of the rows. */
  readonly listRef: Ref<HTMLDivElement>
  readonly unreadFilterRef: Ref<HTMLButtonElement>
  readonly reportButtonRef: Ref<HTMLButtonElement>
  /** Above the title, when the user came from another page. */
  readonly returnButton?: ReactNode
  readonly onFilter: (filter: PaperFilter) => void
  readonly onSelectDate: (date: string) => void
  readonly onOpen: (arxivId: string) => void
  readonly onOpenReport: () => void
}

type ListBodyProps = Pick<
  EditionListProps,
  | 'view'
  | 'snapshot'
  | 'controller'
  | 'papers'
  | 'isAllDismissed'
  | 'annotated'
  | 'onFilter'
  | 'onOpen'
>

function ListBody(props: ListBodyProps) {
  const { view, snapshot, controller, papers, isAllDismissed, annotated } = props
  if (view.phase === 'loading') return <LoadingLine>{listCopy.loading}</LoadingLine>
  if (view.phase === 'failed') {
    const message = failureCopy(view.code, view.format, view.directories, snapshot.format !== null)
    return (
      <StateBlock heading={message.heading} text={message.text}>
        <EditionActions snapshot={snapshot} controller={controller} reload />
      </StateBlock>
    )
  }
  const { status, papers: listed } = view.result
  if (status === 'no-results' || status === 'no-source') {
    return (
      <StateBlock {...emptyEditionCopy[status]}>
        <EditionActions snapshot={snapshot} controller={controller} />
      </StateBlock>
    )
  }
  const open = snapshot.paper.phase === 'closed' ? null : snapshot.paper.paper.arxivId
  return (
    <>
      {status === 'partial' && <Notice>{listCopy.partial}</Notice>}
      {listed.length === 0 && <EditionActions snapshot={snapshot} controller={controller} />}
      {listed.length > 0 && isAllDismissed ? (
        <StateBlock {...dismissedCopy.edition}>
          <EditionActions snapshot={snapshot} controller={controller} />
        </StateBlock>
      ) : listed.length > 0 && papers.length === 0 ? (
        <StateBlock heading={listCopy.noMatch}>
          <div className="tr-state-actions">
            <Button onClick={() => props.onFilter('all')}>{listCopy.showAll}</Button>
          </div>
        </StateBlock>
      ) : (
        <ul className="tr-rows" aria-label={listCopy.papers}>
          {papers.map((paper) => {
            const { arxivId } = paper
            const subject = reportSubject(snapshot, paper)
            return (
              subject && (
                <PaperRow
                  key={arxivId}
                  subject={subject}
                  selected={arxivId === open}
                  hasNotes={annotated.has(arxivId)}
                  onOpen={() => props.onOpen(arxivId)}
                />
              )
            )
          })}
        </ul>
      )}
    </>
  )
}

/** The page of one edition: date, summary, filters and papers, or the state that replaces them. */
export function EditionList({
  titleRef,
  listRef,
  unreadFilterRef,
  reportButtonRef,
  returnButton,
  counts,
  filter,
  onSelectDate,
  onOpenReport,
  ...body
}: EditionListProps) {
  const { view, snapshot, onFilter } = body
  const date = viewDate(view)
  const edition = view.phase === 'edition' ? view.result : null
  const {
    marks: { dismissed },
    areMarksKnown
  } = snapshot
  const summary = edition
    ? withDismissed(
        scanSummary(edition),
        areMarksKnown ? edition.papers.filter(({ arxivId }) => dismissed.has(arxivId)).length : 0
      )
    : ''
  const open = snapshot.paper.phase === 'closed' ? null : snapshot.paper.paper
  const onePress = useOnePress()
  const showFilters = edition !== null && edition.papers.length > 0
  return (
    <section className="tr-pane tr-list" aria-label={listCopy.region}>
      <div className={showFilters ? 'tr-page-header' : 'tr-page-header tr-page-header--plain'}>
        {returnButton}
        <div className="tr-page-title">
          <h1 ref={titleRef} tabIndex={-1}>
            {editionTitle(date, view.dates[0])}
          </h1>
          <DateStrip dates={view.dates} active={date ?? ''} onSelect={onSelectDate} />
        </div>
        {edition && (
          <div className="tr-summary">
            {summary && <span>{summary}</span>}
            <LinkButton buttonRef={reportButtonRef} onClick={onOpenReport}>
              {listCopy.fullReport}
            </LinkButton>
          </div>
        )}
        {showFilters && (
          <div className="tr-chips" role="group" aria-label={listCopy.filters}>
            {FILTERS.map((id) => (
              <FilterChip
                key={id}
                pressed={filter === id}
                disabled={id === 'unread' && snapshot.reading.phase !== 'ready'}
                {...(id === 'unread' ? { buttonRef: unreadFilterRef } : {})}
                onClick={() => onFilter(id)}
              >
                {filterLabel(id, counts[id])}
              </FilterChip>
            ))}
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
