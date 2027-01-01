import { useEffect, useMemo, useRef, useState } from 'react'
import type { DiscoverResultItem } from '../../../../shared/discover'
import type { LibraryEntry, WorkKey, WorkOrigin, WorkVersion } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'
import { useFocusReading, useSurface } from '../app/surface'
import type { WorkDetail } from '../app/workRecords'
import { LinkButton, LoadingLine, Notice, StateBlock } from '../components/controls'
import { recordCopy } from '../copy/search'
import {
  itemCopy,
  itemDate,
  itemOrigin,
  paperNumber,
  priorityLabel,
  readerCopy,
  shortDate,
  type PaperTabId
} from '../copy/common'
import { hasSummary } from './analysis/versions'
import { DetailPane, type DetailSteps } from './DetailPane'
import { NO_ACTIONS, useDetailActions } from './detailActions'
import { ItemReading, WikiLine } from './ItemPane'
import { OnShown } from './OnShown'
import { PaperInfo } from './PaperInfo'
import { PaperReading } from './PaperPane'
import { ReportPageContext } from './reportPage'
import { RetryButton } from './RetryButton'
import {
  isTicketVoid,
  reportSubject,
  workArxivId,
  workTitle,
  type DetailSubject,
  type ItemSubject,
  type Opened,
  type OpenedState,
  type ReportSubject,
  type WorkSubject
} from './subject'
import { useDailyPaper } from './useDailyPaper'
import { useFailedReading } from './useFailedReading'
import { useWorkRecord } from './useWorkRecord'
import { isUnstoredWork, useWriteOrigin } from './useWriteOrigin'

export interface WorkPaneProps {
  readonly workKey: WorkKey
  /** The row that was opened; it is shown until the whole record is read. */
  readonly entry: LibraryEntry | null
  readonly steps?: DetailSteps
  readonly initialTab?: PaperTabId
  /** The note to show first, in the tab “notes”. */
  readonly noteId?: string
  /** The version to show in place of the daily report or the newest one, and no other one. */
  readonly itemId?: string
  /** From the main process, with the row that was opened. It does not choose what is shown. */
  readonly origin?: WorkOrigin
  readonly onClose: () => void
}

/** A stored version in the form of a search result, without what only a search knows. */
function versionItem(
  { itemId, about: _about, obtainedAt: _obtainedAt, summary, ...version }: WorkVersion,
  { itemKind }: LibraryEntry
): DiscoverResultItem {
  return {
    ...version,
    id: itemId,
    kind: itemKind,
    summary: summary ?? '',
    updatedAt: '',
    categories: [],
    topics: [],
    language: null,
    stars: null,
    metrics: {},
    score: 0,
    reasons: []
  }
}

const NOT_OPENED = {}
const DAILY = 'daily'
type Content = typeof DAILY | WorkVersion

const contentName = (content: Content): string =>
  content === DAILY
    ? itemCopy.daily
    : (/v\d+$/u.exec(content.externalId)?.[0] ?? itemCopy.noVersion)
const contentId = (content: Content): string => (content === DAILY ? DAILY : content.itemId)

/** For a button that goes away with its press. */
const focusTitle = (button: Element): void =>
  button.closest('.tr-article')?.querySelector('h1')?.focus()

/** The shown content and the others of the same work: its daily report and its stored versions. */
function ContentsLine({
  contents,
  shown,
  onChoose
}: {
  readonly contents: readonly Content[]
  readonly shown: Content
  readonly onChoose: (id: string) => void
}) {
  if (contents.length < 2) return null
  return (
    <span>
      {itemCopy.shownVersion(contentName(shown))}
      {contents
        .filter((content) => contentId(content) !== contentId(shown))
        .map((content) => (
          <span key={contentId(content)}>
            {' '}
            <LinkButton
              onClick={({ currentTarget }) => {
                // This button names the shown content next, and it is no button then.
                focusTitle(currentTarget)
                onChoose(contentId(content))
              }}
            >
              {contentName(content)}
            </LinkButton>
          </span>
        ))}
    </span>
  )
}

/**
 * A paper becomes read once each time it is opened, so the user can mark it as unread again. Another
 * paper ends the opening, also one that cannot be read.
 */
function useReadOnce(subject: DetailSubject, workKey: WorkKey, isReading: boolean): void {
  const { library } = useServices()
  const { active } = useSurface()
  const { work, read } = useDetailActions(subject as WorkSubject)
  const opening = useRef({ workKey, isTried: false })
  const isKnown = read?.canSet !== false
  useEffect(() => {
    if (opening.current.workKey !== workKey) opening.current = { workKey, isTried: false }
    if (!active || !isReading || !work || !read || !isKnown || opening.current.isTried) return
    opening.current = { workKey, isTried: true }
    library.setMark(work, 'read', true, 'opening')
  }, [active, isReading, workKey, isKnown, work, read, library])
}

interface CheckedRecord extends WorkDetail {
  /** A reading that began after the opening has an answer. */
  readonly isConfirmed: boolean
}

/**
 * The record of the work. An older answer, also of a page behind this one, can name a version that
 * is not valid any more. For a version that the page was opened for, `itemId`, the record is unknown
 * until it is confirmed. A version that only the search found, `foundId`, does not decide what is
 * shown, so the older record is still shown then.
 */
function useCheckedRecord(
  workKey: WorkKey,
  itemId: string | undefined,
  foundId: string | undefined
): CheckedRecord {
  const { records } = useServices()
  const awaitedId = itemId ?? foundId
  const begin = () => ({
    workKey,
    awaitedId,
    old: records.getSnapshot().get(workKey),
    isRead: awaitedId === undefined
  })
  const [check, setCheck] = useState(begin)
  const isOther = check.workKey !== workKey || check.awaitedId !== awaitedId
  if (isOther) setCheck(begin)

  const before = useRef<WorkDetail>(undefined)
  useEffect(() => {
    before.current = records.getSnapshot().get(workKey)
  }, [records, workKey, awaitedId])
  // Its effect stands between these two: it reads only when no other page follows the work.
  const detail = useWorkRecord(workKey)
  useEffect(() => {
    if (awaitedId === undefined) return
    const now = () => records.getSnapshot().get(workKey)
    if (now() === before.current) records.read(workKey)
    const stop = records.subscribe(() => {
      if (now()?.phase !== 'ready') return
      stop()
      setCheck((last) =>
        last.workKey === workKey && last.awaitedId === awaitedId ? { ...last, isRead: true } : last
      )
    })
    return stop
  }, [records, workKey, awaitedId])

  const isConfirmed = check.isRead && !isOther
  if (isConfirmed || itemId === undefined) return { ...detail, isConfirmed }
  const hasFailed = !isOther && detail.phase === 'failed' && detail !== check.old
  return {
    phase: hasFailed ? 'failed' : 'loading',
    record: null,
    hasFailed: detail.hasFailed,
    isConfirmed
  }
}

/**
 * One work of the library, a project or a search. It shows the newest daily report of the current
 * source, else the stored version that stands for the work, else only what is known of it. A version
 * that the page was opened for has no such substitute: when it is gone, the reader says so.
 */
export function WorkPane({
  workKey,
  entry: row,
  steps,
  initialTab,
  noteId,
  itemId,
  origin: found,
  onClose
}: WorkPaneProps) {
  const { records, library } = useServices()
  const foundId = found?.kind === 'item' ? found.itemId : undefined
  const { phase, record, hasFailed, isConfirmed } = useCheckedRecord(workKey, itemId, foundId)
  useFailedReading(workKey, hasFailed)
  const state = useObservable(library).works.get(workKey)
  const [attempt, setAttempt] = useState(0)
  const given = { workKey, itemId, id: itemId, isGiven: true }
  const [choice, setChoice] = useState(given)
  const isSame = choice.workKey === workKey && choice.itemId === itemId
  if (!isSame) setChoice(given)
  const { id: chosenId, isGiven } = isSame ? choice : given

  const entry = record?.entry ?? row
  const arxivId = entry?.arxivId ?? workArxivId(workKey)
  const versions = record?.versions ?? []
  const newest = record?.editions[0] ?? null
  const chosen = versions.find((version) => version.itemId === chosenId)
  const isFound = (version: WorkVersion) => version.itemId === foundId
  /** The version that this page was opened for is not known, or not any more. */
  const isUnknown = isGiven && chosenId !== undefined && !chosen
  /** It is not in the last answer. */
  const isMissing = isUnknown && (record !== null || phase === 'ready')
  const daily = useDailyPaper(chosen || isMissing ? null : newest, arxivId, attempt)
  const version =
    isMissing || (daily && daily.phase !== 'failed')
      ? null
      : (chosen ?? versions.find(isFound) ?? versions[0] ?? null)

  // An older answer without the version proves nothing while a newer one is on its way.
  const isUnread = !record || isMissing
  const isLoading = (phase === 'loading' && isUnread) || daily?.phase === 'loading'
  /** The work itself is known then, so it can still be marked. */
  const isDailyFailed = !isUnread && daily?.phase === 'failed' && !version
  const isFailed = (phase === 'failed' && isUnread) || isDailyFailed
  /** Something has changed, and the record on screen could not be read again. */
  const isDoubtful = phase === 'failed' && record !== null && !isMissing
  const isDaily = daily?.phase === 'open' || daily?.phase === 'changed'
  const paper = daily && daily.snapshot.paper.phase !== 'closed' ? daily.snapshot.paper : null

  /** The same states as those of an opened record, so that every action asks one question. */
  const openedState: OpenedState = !isMissing
    ? isDoubtful
      ? 'unknown'
      : 'own'
    : phase === 'loading'
      ? 'checking'
      : phase === 'failed'
        ? 'unknown'
        : 'other'
  const opened = useMemo<{ readonly opened?: Opened }>(
    () =>
      isGiven && itemId !== undefined ? { opened: { itemId, state: openedState } } : NOT_OPENED,
    [isGiven, itemId, openedState]
  )
  const known = useMemo<WorkSubject>(
    // The title can be the one of another version, and a menu would share it.
    () => ({
      kind: 'work',
      key: workKey,
      entry: entry && isMissing ? { ...entry, title: null } : entry,
      ...opened
    }),
    [workKey, entry, isMissing, opened]
  )
  const item = useMemo<ItemSubject | null>(
    () =>
      version &&
      entry && {
        kind: 'item',
        item: versionItem(version, entry),
        sessionId: null,
        checked: !isDoubtful,
        workKey,
        ...opened
      },
    [version, entry, workKey, isDoubtful, opened]
  )
  const snapshot = daily?.snapshot
  const report = useMemo(
    () => (isDaily && snapshot && paper ? reportSubject(snapshot, paper.paper) : null),
    [isDaily, snapshot, paper]
  )
  const stored = state ?? record?.entry.state
  const origin = useWriteOrigin({
    workKey,
    chosenId: chosen?.itemId,
    found,
    isFoundConfirmed: isConfirmed && versions.some(isFound),
    report,
    isUnconfirmed: hasFailed || isUnknown,
    isUnstored: isUnstoredWork(stored)
  })
  const subject = useMemo<ReportSubject | ItemSubject | WorkSubject>(
    () => ({ ...(report ?? item ?? known), ...(origin && { origin }) }),
    [report, item, known, origin]
  )
  /** The notes are of the work, so they wait for no content, but a new one can need the edition. */
  const notesSubject = useMemo<DetailSubject>(
    () => (isTicketVoid(subject) ? subject : { ...known, ...(origin && { origin }) }),
    [subject, known, origin]
  )
  const knownActions = useDetailActions(subject)
  // A write would start from another version, or from none.
  const actions = isUnknown ? NO_ACTIONS : knownActions
  const [readingKey, setReadingKey] = useState<string | null>(null)
  useReadOnce(subject, workKey, readingKey === workKey)

  const retry = () => {
    records.read(workKey)
    setAttempt(attempt + 1)
  }
  const choose = (id: string) => setChoice({ workKey, itemId, id, isGiven: false })
  const contents: readonly Content[] = [...(newest ? ([DAILY] as const) : []), ...versions]
  const hasTitle = entry?.title != null
  const result = report?.edition ?? null
  const title = report
    ? report.paper.title
    : version
      ? version.title
      : !isMissing && (hasTitle || (!isLoading && !isFailed))
        ? workTitle(entry)
        : arxivId
          ? paperNumber(arxivId)
          : itemCopy.record

  const meta = (
    <>
      {arxivId ? (
        <span>{paperNumber(arxivId)}</span>
      ) : (
        entry?.source && <span>{itemOrigin({ source: entry.source }, entry.itemKind, null)}</span>
      )}
      {report && result?.date && (
        <>
          <span>{shortDate(result.date)}</span>
          <span>{priorityLabel(report.paper.priority)}</span>
        </>
      )}
      {item && version && (
        <>
          <span>{itemDate(item.item)}</span>
          <span>{itemCopy.obtained(version)}</span>
        </>
      )}
      {subject.kind === 'work' && !isMissing && entry?.title && entry.title.from !== 'item' && (
        <span>{itemCopy.titleFrom(entry.title.from)}</span>
      )}
      {(report ?? item) && (
        <ContentsLine contents={contents} shown={version ?? DAILY} onChoose={choose} />
      )}
      {!report && arxivId && <WikiLine arxivId={arxivId} />}
    </>
  )

  const content = isLoading ? (
    <LoadingLine>{readerCopy.loadingPaper}</LoadingLine>
  ) : isFailed ? (
    <StateBlock heading={isDailyFailed ? itemCopy.dailyFailedAlone : itemCopy.recordFailed}>
      <RetryButton isAlone onClick={retry} />
    </StateBlock>
  ) : isMissing ? (
    <StateBlock heading={recordCopy.unavailable}>
      <RetryButton isAlone onClick={retry} />
    </StateBlock>
  ) : daily && report && paper ? (
    <>
      {report.isOutdated && (
        <Notice>
          {itemCopy.dailyOutdated}
          <RetryButton onClick={daily.controller.retry} />
        </Notice>
      )}
      <PaperReading view={paper} result={result} onRetry={daily.controller.retry} />
    </>
  ) : item && version ? (
    <>
      {daily?.phase === 'failed' && (
        <Notice>
          {itemCopy.dailyFailed}
          <RetryButton onClick={retry} />
        </Notice>
      )}
      {version.authors.length > 0 && (
        <p className="tr-secondary">{itemCopy.authors(version.authors)}</p>
      )}
      <ItemReading item={item.item} />
    </>
  ) : (
    <>
      <p>{arxivId ? itemCopy.noContent : itemCopy.noItemContent}</p>
      {actions.url && (
        <p>
          <a className="tr-link" href={actions.url} target="_blank" rel="noreferrer">
            {readerCopy.openOriginal}
          </a>
        </p>
      )}
      <PaperInfo workKey={workKey} arxivId={arxivId} />
    </>
  )
  /**
   * What a report has of the paper is on screen, also when it has no text, as on the page of today;
   * or the summary of a version, which is not blank.
   */
  const isTextShown =
    report && paper
      ? paper.phase === 'open' && result !== null
      : item !== null && hasSummary(item.item)
  const reading = isDoubtful ? (
    <>
      <Notice>
        {itemCopy.mayHaveChanged}
        <RetryButton onClick={retry} />
      </Notice>
      {content}
    </>
  ) : (
    <>
      {!isLoading && !isFailed && !hasFailed && isTextShown && (
        <OnShown id={workKey} onShown={setReadingKey} />
      )}
      {content}
    </>
  )

  return (
    <ReportPageContext value={report && daily ? daily.controller : null}>
      <DetailPane
        // Nothing is said about the content, its analysis or its links before it is known.
        // Of a missing version the work is known, so its notes stay within reach.
        subject={(isLoading || isFailed) && !(isMissing && record) ? null : subject}
        notesSubject={notesSubject}
        objectKey={workKey}
        title={title}
        meta={meta}
        reading={reading}
        actions={actions}
        {...(steps ? { steps } : {})}
        replaced={
          daily?.phase === 'changed'
            ? { heading: readerCopy.changedHeading, onReload: daily.controller.reloadEdition }
            : null
        }
        initialTab={initialTab ?? (noteId === undefined ? 'reading' : 'notes')}
        {...(noteId === undefined ? {} : { noteId })}
        {...useFocusReading()}
        onClose={onClose}
      />
    </ReportPageContext>
  )
}
