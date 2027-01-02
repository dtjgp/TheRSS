import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DiscoverResultItem } from '../../../../shared/discover'
import { workKeyOf, type WorkKey } from '../../../../shared/library'
import type { RunnerSnapshot } from '../app/runners'
import { useAppServices, useObservable } from '../app/services'
import { useEscape, usePageLeave } from '../app/surface'
import { LinkButton, LoadingLine, Notice } from '../components/controls'
import { onHeldKey } from '../components/keyboard'
import { LibraryNotice } from '../components/LibraryNotice'
import { useOnePress } from '../components/onePress'
import { discoverCopy } from '../copy/discover'
import { PAGE_NAMES } from '../copy/common'
import { ItemPane } from '../paper/ItemPane'
import { Dismissals } from '../today/Dismissals'
import { areMarksKnown } from '../today/paperMarks'
import { focusedRow } from '../today/useRowFocus'
import { problemText } from './discoverController'
import { QuestionCard } from './QuestionCard'
import { listedResults, ownership, repeatable, resultRows } from './resultList'
import { ResultSection } from './ResultSection'
import { RunStatus } from './RunStatus'
import type { DiscoverController, DiscoverState } from './types'
import { useOpenedPaper } from './useOpenedPaper'
import { useResultReader } from './useResultReader'

const NO_ITEMS: readonly DiscoverResultItem[] = []

/** Whose results are below. It does not scroll away with them. */
function ResultOwner({ state }: { readonly state: DiscoverState }) {
  const shown = ownership(state)
  if (!shown) return null
  const { isUnsearched, owner } = shown
  return (
    <div className="tr-owner">
      <Notice>
        {owner === null ? (
          discoverCopy.notSearched
        ) : (
          <span className="tr-owner-text">
            <span>{isUnsearched ? discoverCopy.notSearchedBefore : discoverCopy.ownerBefore}</span>
            <span title={owner}>{owner}</span>
            <span>{discoverCopy.ownerAfter}</span>
          </span>
        )}
      </Notice>
    </div>
  )
}

/** What the page reads, or could not do, and what the user can do about it. */
function PageNotices({
  state,
  runners,
  controller,
  onSearchAgain
}: {
  readonly state: DiscoverState
  readonly runners: RunnerSnapshot
  readonly controller: DiscoverController
  readonly onSearchAgain: () => void
}) {
  const { problem, history, latest } = state
  return (
    <>
      {problem && (
        <Notice>
          {problemText(problem)}
          {repeatable(state, runners) && (
            <LinkButton onClick={onSearchAgain}>{discoverCopy.retry}</LinkButton>
          )}
        </Notice>
      )}
      {latest === 'reading' && <LoadingLine>{discoverCopy.readingLatest}</LoadingLine>}
      {/* Without it nobody knows whether the shown search is the newest one and can be retried. */}
      {latest === 'failed' && (
        <Notice>
          {discoverCopy.latestFailed}
          <LinkButton onClick={controller.retryLatest}>{discoverCopy.readLatest}</LinkButton>
        </Notice>
      )}
      {history?.phase === 'reading' && <LoadingLine>{discoverCopy.readingRecord}</LoadingLine>}
      {history?.phase === 'missing' && <Notice>{discoverCopy.recordMissing}</Notice>}
      {history?.phase === 'failed' && (
        <Notice>
          {discoverCopy.recordFailed}
          <LinkButton onClick={() => controller.openRecent(history.summary)}>
            {discoverCopy.retry}
          </LinkButton>
        </Notice>
      )}
    </>
  )
}

function RecentSearches({
  state: { recent, run },
  onOpen
}: {
  readonly state: DiscoverState
  readonly onOpen: DiscoverController['openRecent']
}) {
  if (recent.length === 0) return null
  return (
    <section aria-label={discoverCopy.recent}>
      <div className="tr-group-heading">
        <h2>{discoverCopy.recent}</h2>
      </div>
      <ul className="tr-recent">
        {recent.map((summary) => (
          <li key={summary.id}>
            <button
              type="button"
              title={summary.intent}
              disabled={run !== null}
              onClick={() => onOpen(summary)}
            >
              <span>{summary.intent}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Asks a question, follows the search and shows one stored search. */
export function DiscoverPage({ active }: { readonly active: boolean }) {
  const { discover: controller, runners: runnerStore, wikiStatus, library } = useAppServices()
  const state = useObservable(controller)
  const runners = useObservable(runnerStore)
  const statuses = useObservable(wikiStatus)
  const { run, session, works, open, filters, referenceTime, limit } = state
  const openId = open?.item.id ?? null
  const items = session?.snapshot.items

  const titleRef = useRef<HTMLHeadingElement>(null)
  const paneRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const clearRef = useRef<HTMLButtonElement>(null)
  const actionRef = useRef<HTMLButtonElement>(null)
  const listed = useMemo(() => (items ? listedResults(items, works) : NO_ITEMS), [items, works])
  const list = useMemo(
    () => resultRows({ items: listed, filters, referenceTime, statuses, openId, limit }),
    [listed, filters, referenceTime, statuses, openId, limit]
  )
  const rowIds = useMemo(() => list.rows.map(({ id }) => id), [list])
  const isDismissed = useCallback(
    (itemId: string) => !listed.some(({ id }) => id === itemId),
    [listed]
  )
  const reader = useResultReader(
    { titleRef, paneRef, listRef, clearRef, actionRef },
    openId,
    rowIds,
    isDismissed,
    [
      run,
      state.problem,
      state.history,
      state.latest,
      state.sources.phase,
      runners.phase,
      filters,
      statuses
    ]
  )

  // A result that comes back must not push the row with the focus out of the shown ones. The rows are
  // still the old ones when the library tells its listeners.
  useEffect(
    () =>
      library.subscribe(() => {
        const itemId = focusedRow(listRef.current)
        if (itemId !== null) controller.keepShown(itemId)
      }),
    [controller, library]
  )
  useEffect(() => controller.start(), [controller])
  useEffect(() => {
    controller.setActive(active)
    return () => controller.setActive(false)
  }, [controller, active])

  const openResult = (itemId: string) => {
    reader.beforeOpen()
    controller.openResult(itemId)
  }
  /** The open work can be dismissed, and then the filters have nothing to do with its place. */
  const closeOpen = (left: readonly DiscoverResultItem[]) => {
    const after = resultRows({ items: left, filters, referenceTime, statuses, openId: null, limit })
    reader.beforeClose(
      after.rows.map(({ id }) => id),
      left.some(({ id }) => id === openId) ? 'unread-filter' : 'title'
    )
    controller.closeResult()
  }
  const close = () => {
    if (open) closeOpen(listed)
  }
  const closeDismissed = (key: WorkKey) => {
    if (open && workKeyOf(open.item) === key)
      closeOpen(listed.filter((item) => workKeyOf(item) !== key))
  }
  const [readingId, setReadingId] = useState<string | null>(null)
  useOpenedPaper(open, readingId, active)
  useEscape(close)
  usePageLeave(controller.closeResult)

  /** A link comes back when the run fails, maybe already under the rest of a double click. */
  const onePress = useOnePress()
  const startWith = (start: () => void) => () => {
    reader.focusAction()
    start()
  }
  const index = openId === null ? -1 : rowIds.indexOf(openId)
  // A new search has its own results; those of the last one come back only if it makes none.
  // “No results” must not look like the answer to the question that is just being read.
  const isHidden =
    run?.kind === 'search' || (state.history?.phase === 'reading' && items?.length === 0)
  const shown = isHidden ? null : session
  return (
    <Dismissals onDismiss={closeDismissed}>
      <main className={open ? 'tr-main tr-main--split' : 'tr-main'}>
        <section
          className="tr-pane tr-list tr-discover tr-scroll"
          aria-label={PAGE_NAMES.discover}
          ref={paneRef}
          onKeyDown={onHeldKey}
        >
          <div className="tr-page-header tr-page-header--plain">
            <div className="tr-page-title">
              <h1 ref={titleRef} tabIndex={-1}>
                {PAGE_NAMES.discover}
              </h1>
            </div>
            <QuestionCard
              state={state}
              controller={controller}
              runners={runners}
              runnerStore={runnerStore}
              actionRef={actionRef}
            />
          </div>
          <ResultOwner state={state} />
          <div className="tr-scroll" ref={listRef} {...onePress}>
            <LibraryNotice />
            {run && <RunStatus run={run} />}
            {run?.kind !== 'search' && (
              <PageNotices
                state={state}
                runners={runners}
                controller={controller}
                onSearchAgain={startWith(controller.searchAgain)}
              />
            )}
            {shown && (
              <ResultSection
                state={state}
                session={shown}
                controller={controller}
                listed={listed}
                areMarksKnown={areMarksKnown(works, shown.snapshot.items)}
                list={list}
                statuses={statuses}
                wikiStatus={wikiStatus}
                clearRef={clearRef}
                onOpen={openResult}
                onRetry={startWith(controller.retry)}
                onMore={() => {
                  reader.beforeMore()
                  controller.showMore()
                }}
              />
            )}
            <RecentSearches
              state={state}
              onOpen={(summary) => {
                reader.toTop()
                controller.openRecent(summary)
              }}
            />
          </div>
        </section>
        {open && (
          <ItemPane
            item={open.item}
            sessionId={open.sessionId}
            steps={{
              previous: rowIds[index - 1] ?? null,
              next: index < 0 ? null : (rowIds[index + 1] ?? null),
              onOpen: openResult
            }}
            onReading={setReadingId}
            onClose={close}
          />
        )}
      </main>
    </Dismissals>
  )
}
