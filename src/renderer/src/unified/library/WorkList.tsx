import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { LIBRARY_PAGE_SIZE, type LibraryEntry, type WorkKey } from '../../../../shared/library'
import { libraryPhase } from '../app/libraryPhase'
import { useAppServices, useObservable } from '../app/services'
import { useEscape, useSurface } from '../app/surface'
import type { WikiMatch } from '../app/wikiStatus'
import { Button, LinkButton, LoadingLine, Notice, StateBlock } from '../components/controls'
import { LibraryNotice } from '../components/LibraryNotice'
import { LibraryState, SkippedNotice } from '../components/LibraryState'
import { useOnePress } from '../components/onePress'
import { workListCopy } from '../copy/library'
import { libraryCopy } from '../copy/common'
import { WorkPane } from '../paper/WorkPane'
import { ListFilters } from './ListFilters'
import { ListPlace } from './ListPlace'
import { useWorkPages, type WorkPages } from './useWorkPages'
import { WorkRow } from './WorkRow'
import {
  contradicts,
  keyOf,
  NEXT_PAGE,
  NO_FILTERS,
  stepsOf,
  TAB_PANEL,
  type WorkFilters,
  type WorkView
} from './workRows'

/** What the list knows of all its works, also of those that are not read yet. */
export interface WorkListSummary {
  /** Null while it is unknown. */
  readonly total: number | null
  /** `papers`: only papers. `mixed`: something else too. `unknown`: nobody counted the kinds. */
  readonly kind: 'papers' | 'mixed' | 'unknown'
}

export interface WorkListProps {
  /** It can change without a new instance: the tabs of the library share one list. */
  readonly view: WorkView
  /** The accessible name of the list. */
  readonly label: string
  /** The page header with the title, and the tabs or the menu of the page. */
  readonly header: ReactNode | ((summary: WorkListSummary) => ReactNode)
  /** The title in `header`. It gets the focus when no row is left for it. */
  readonly titleRef: RefObject<HTMLElement | null>
  /** Shown when nothing is in this view, but not when a filter hides everything. */
  readonly empty: { readonly heading: string; readonly text: string }
}

function PageEnd({
  pages: { count, total, next, more },
  moreRef,
  onMore
}: {
  readonly pages: WorkPages
  readonly moreRef: RefObject<HTMLButtonElement | null>
  readonly onMore: () => void
}) {
  if (next === null)
    return total === null ? null : <p className="tr-list-end">{workListCopy.all(total)}</p>
  const hasFailed = more === 'failed'
  return (
    <div className="tr-list-end">
      {hasFailed && <span role="status">{workListCopy.moreFailed}</span>}
      {/* One button with two names, so that it keeps the focus. */}
      <Button buttonRef={moreRef} onClick={onMore}>
        {hasFailed ? workListCopy.retry : workListCopy.more(LIBRARY_PAGE_SIZE)}
      </Button>
      {total !== null && <span>{workListCopy.shown(count, total)}</span>}
    </div>
  )
}

/**
 * One press is for one row. When its row leaves the list, the next one is under the pointer, and
 * the rest of a double click is not for that one.
 */
function useOneRow() {
  const pressed = useRef<Element | null>(null)
  return (event: MouseEvent<HTMLElement>) => {
    const row = (event.target as Element).closest('li')
    if (event.detail > 1 && row !== pressed.current) event.stopPropagation()
    else pressed.current = row
  }
}

interface OpenWork {
  readonly entry: LibraryEntry
  readonly view: string
  /** The list that was seen to have it. */
  readonly list: string
}

/**
 * The works of one tab of the library or of one project, with the reader beside them: the whole
 * main surface of such a page. Everything stays as it is while another page is shown.
 */
export function WorkList({ view, label, header, titleRef, empty }: WorkListProps) {
  const { library, shell, wikiStatus, notify, beginAction } = useAppServices()
  const { active } = useSurface()
  const known = useObservable(library)
  const statuses = useObservable(wikiStatus)
  const { focusMode } = useObservable(shell)
  const phase = libraryPhase(known)
  const [filters, setFilters] = useState<WorkFilters>(NO_FILTERS)
  const [open, setOpen] = useState<OpenWork | null>(null)
  /** The open work whose reader goes on as soon as the next page is there. */
  const [step, setStep] = useState<WorkKey | null>(null)
  const [failedSteps, setFailedSteps] = useState(0)
  const placeRef = useRef<ListPlace>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const clearRef = useRef<HTMLButtonElement>(null)
  const allRef = useRef<HTMLButtonElement>(null)
  const wikiRef = useRef<HTMLDivElement>(null)
  const recheckRef = useRef<HTMLButtonElement>(null)
  const onePress = useOnePress()
  const oneRow = useOneRow()

  const viewName = JSON.stringify(view)
  const openKey = open && keyOf(open.entry)
  const pages = useWorkPages(view, filters, openKey, () => ({
    open: open?.entry ?? null,
    place: placeRef.current?.keys() ?? []
  }))
  const { rows, order, name } = pages
  const keys = useMemo(() => rows.map(keyOf), [rows])
  // Where the reader is, also when the row of its work has left.
  const orderKeys = useMemo(() => order.map(keyOf), [order])
  const at = openKey === null ? -1 : orderKeys.indexOf(openKey)
  const steps = stepsOf(orderKeys, openKey, pages.next !== null)

  const isDismissed = openKey !== null && known.works.get(openKey)?.marks.dismissed === true
  /** After a change of the filters only a work that certainly does not fit them loses its reader. */
  const isElsewhere = open !== null && open.list !== name
  if (open && (open.view !== viewName || (isDismissed && view !== 'dismissed'))) setOpen(null)
  else if (isElsewhere && at >= 0) setOpen({ ...open, list: name })
  else if (isElsewhere && pages.isMissing) setOpen(null)
  const openRow = (entry: LibraryEntry) => setOpen({ entry, view: viewName, list: name })
  if (step !== null) {
    if (step !== openKey || !active) setStep(null)
    else if (pages.more === 'failed') {
      // Only the user begins it again. No later reading may change the work under their eyes.
      setStep(null)
      setFailedSteps(failedSteps + 1)
    } else if (pages.more === 'idle' && pages.locating !== 'running') {
      setStep(null)
      if (steps.next !== null && steps.next !== NEXT_PAGE) openRow(order[at + 1]!)
    }
  }
  useEffect(() => {
    if (failedSteps > 0) notify({ text: () => workListCopy.moreFailed }, beginAction())
  }, [failedSteps, notify, beginAction])
  // Focus reading hides the list, and only an open work can end it.
  const isClosed = open === null
  useEffect(() => {
    if (active && isClosed && focusMode) shell.setFocusMode(false)
  }, [active, isClosed, focusMode, shell])

  const close = () => setOpen(null)
  useEscape(close)
  const readMore = (from: WorkKey | null) => {
    pages.readMore(from)
    setStep(from)
  }

  // Every reading of a row also asks for its status, which can be older than the filter.
  const { build, wikiReadable } = pages
  const asked = useRef({ build: 0, papers: new Set<string>() })
  useEffect(() => {
    if (!active || !wikiReadable) return
    if (asked.current.build !== build) asked.current = { build, papers: new Set() }
    const { papers } = asked.current
    const added = rows.flatMap(({ arxivId }) => (arxivId && !papers.has(arxivId) ? arxivId : []))
    for (const arxivId of added) papers.add(arxivId)
    if (added.length > 0) wikiStatus.request(added, true)
  }, [wikiStatus, rows, build, active, wikiReadable])
  const statusOf = ({ arxivId }: LibraryEntry): WikiMatch | undefined => {
    const match = wikiReadable && arxivId ? statuses.get(arxivId) : undefined
    return typeof match === 'object' && contradicts(filters.wiki, match.status) ? undefined : match
  }
  const recheck = () => {
    wikiStatus.refresh(rows.flatMap(({ arxivId }) => arxivId ?? []))
    pages.readAgain()
  }

  const { total, others } = pages
  const summary: WorkListSummary = {
    total,
    kind: total === null ? 'unknown' : others > 0 ? 'mixed' : 'papers'
  }
  const isFiltered = filters.type !== 'all' || (filters.wiki !== 'all' && pages.wikiReadable)
  // Without rows and without a number nobody knows whether something is here.
  const isLoading =
    pages.phase === 'loading' ||
    (pages.phase === 'ready' &&
      rows.length === 0 &&
      total === null &&
      pages.next === null &&
      !pages.isStale)
  /** They are above the part that scrolls, so that they are seen at every place of the list. */
  const notices = (
    <>
      {pages.phase !== 'failed' && <LibraryNotice />}
      {pages.isStale && !known.unread && (
        <Notice>
          {workListCopy.stale}
          <LinkButton onClick={pages.readAgain}>{workListCopy.retry}</LinkButton>
        </Notice>
      )}
      {isElsewhere && pages.locating === 'failed' && !pages.isStale && (
        <Notice>
          {workListCopy.notLocated}
          <LinkButton onClick={pages.locate}>{workListCopy.retry}</LinkButton>
        </Notice>
      )}
    </>
  )
  const list = (
    <>
      <SkippedNotice />
      {isLoading && <LoadingLine>{workListCopy.loading}</LoadingLine>}
      {pages.phase === 'failed' && (
        <StateBlock heading={libraryCopy.unread}>
          <div className="tr-state-actions">
            <Button onClick={known.unread ? library.retry : pages.readAgain}>
              {workListCopy.retry}
            </Button>
          </div>
        </StateBlock>
      )}
      {pages.phase === 'ready' &&
        rows.length === 0 &&
        total === 0 &&
        (isFiltered ? (
          <StateBlock heading={workListCopy.noMatch}>
            <div className="tr-state-actions">
              <Button buttonRef={clearRef} onClick={() => setFilters(NO_FILTERS)}>
                {workListCopy.clearFilters}
              </Button>
            </div>
          </StateBlock>
        ) : (
          <StateBlock {...empty} />
        ))}
      {rows.length > 0 && (
        <ul className="tr-rows" aria-label={workListCopy.works} onClickCapture={oneRow}>
          {rows.map((entry) => (
            <WorkRow
              key={keyOf(entry)}
              entry={entry}
              selected={keyOf(entry) === openKey}
              wiki={statusOf(entry)}
              onOpen={() => openRow(entry)}
            />
          ))}
        </ul>
      )}
      {(rows.length > 0 || pages.next !== null) && (
        <PageEnd pages={pages} moreRef={moreRef} onMore={() => readMore(null)} />
      )}
    </>
  )

  return (
    <main className={open === null ? 'tr-main' : 'tr-main tr-main--split'}>
      <section className="tr-pane tr-list" aria-label={label} {...onePress}>
        {typeof header === 'function' ? header(summary) : header}
        {phase === 'ready' && (
          <ListFilters
            filters={filters}
            wikiReadable={pages.wikiReadable}
            refs={{ allRef, wikiRef, recheckRef }}
            onChange={setFilters}
            onRecheck={recheck}
          />
        )}
        {phase === 'ready' && notices}
        <ListPlace
          ref={placeRef}
          listId={name}
          rowKeys={keys}
          orderKeys={orderKeys}
          openKey={openKey}
          isReadingMore={pages.more === 'loading'}
          isShown={active && !focusMode}
          titleRef={titleRef}
          moreRef={moreRef}
          successors={[
            [clearRef, () => allRef.current],
            [recheckRef, () => wikiRef.current?.querySelector('select')]
          ]}
          panel={
            typeof view === 'string'
              ? { id: TAB_PANEL, labelledBy: `${TAB_PANEL}-${view}` }
              : undefined
          }
        >
          {phase === 'ready' ? list : <LibraryState />}
        </ListPlace>
      </section>
      {open !== null && (
        <WorkPane
          workKey={keyOf(open.entry)}
          entry={order[at] ?? open.entry}
          steps={{
            ...steps,
            onOpen: (key) => {
              const entry = order.find((row) => keyOf(row) === key)
              if (entry) openRow(entry)
              else readMore(openKey)
            }
          }}
          onClose={close}
        />
      )}
    </main>
  )
}
