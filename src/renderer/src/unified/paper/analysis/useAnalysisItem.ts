import { useEffect, useMemo, useState } from 'react'
import type { WorkKey, WorkRecord, WorkVersion } from '../../../../../shared/library'
import type { PaperMatch } from '../../app/localPapers'
import { useObservable, useServices } from '../../app/services'
import type { WorkDetail } from '../../app/workRecords'
import { detailCopy } from '../../copy/detail'
import { paperNumber, readerCopy } from '../../copy/common'
import { offOf, useWorkMarks } from '../detailActions'
import {
  itemKind,
  itemTarget,
  subjectWork,
  type ItemSubject,
  type ReportSubject,
  type WorkSubject
} from '../subject'
import { useWorkRecord } from '../useWorkRecord'
import type { AnalysisTarget } from './analysisRuns'
import { describedVersion, hasSummary, versionName } from './versions'

const copy = detailCopy.analysis

/** Why the item cannot be analyzed now, and what the user can do about it. */
export interface Obstacle {
  readonly text: string
  readonly action?: {
    readonly label: string
    readonly run: () => void
    /** It is only off while the library takes no writes. */
    readonly isPaused?: boolean
  }
}

export interface AnalysisItem {
  readonly isPaper: boolean
  /** Null while no local item is known. */
  readonly target: AnalysisTarget | null
  /** The local item is looked up, for the first time or again; `target` is the last known one. */
  readonly isSearching: boolean
  readonly obstacle: Obstacle | null
  /** The local record that stands for a report paper. */
  readonly record: string | null
  /** No version of the work has a text. An analysis then cannot start, whatever is chosen. */
  readonly isEmpty: boolean
}

type FoundPaper = Extract<PaperMatch, { status: 'found' }>

const versionTarget = (
  { itemId, title, summary, externalId }: WorkVersion,
  workKey: WorkKey
): AnalysisTarget => ({
  ...{ itemId, itemKind: 'paper', title, summary, externalId, sessionId: null, workKey },
  shows: 'stored'
})

/** Whether a search result has a text. Only the stored search can tell; the lookup cannot. */
type FoundText = 'loading' | 'failed' | 'text' | 'blank'

function useFoundText(found: FoundPaper | null): FoundText {
  const { api } = useServices()
  const [answer, setAnswer] = useState<{ readonly of: FoundPaper; readonly text: FoundText }>()
  useEffect(() => {
    if (!found || found.sessionId === null) return
    let wanted = true
    const show = (text: FoundText) => {
      if (wanted) setAnswer({ of: found, text })
    }
    const { sessionId, itemId, externalId } = found
    api.getLocalResearch({ kind: 'discover', sessionId, itemId }).then(
      (reply) => {
        const items = reply?.kind === 'discover' ? reply.snapshot.items : []
        const item = items.find(({ id }) => id === itemId)
        // Without exactly this result nothing is known of its text.
        if (item?.externalId !== externalId) show('failed')
        else show(hasSummary(item) ? 'text' : 'blank')
      },
      () => show('failed')
    )
    return () => {
      wanted = false
    }
  }, [api, found])
  return answer && answer.of === found ? answer.text : 'loading'
}

/** Always calls the hooks of every kind, because the kind of a mounted tab does not change. */
function useReportPaper(
  subject: ReportSubject | null,
  workKey: WorkKey | null,
  { phase, record }: WorkDetail
): AnalysisItem | null {
  const { localPapers, records } = useServices()
  const matches = useObservable(localPapers)
  const arxivId = subject?.paper.arxivId
  const match = arxivId === undefined ? undefined : matches.get(arxivId)
  // Every stored change makes the lookup run again; the known item stays on the page meanwhile.
  const [last, setLast] = useState<FoundPaper | null>(null)
  if (match?.status === 'found' && match !== last) setLast(match)
  const isUnknown = match === undefined
  useEffect(() => {
    if (arxivId !== undefined && isUnknown) localPapers.request(arxivId)
  }, [localPapers, arxivId, isUnknown])
  const status = match?.status ?? 'pending'
  const known = match?.status === 'found' ? match : status === 'pending' ? last : null
  const text = useFoundText(known)
  if (arxivId === undefined) return null

  const stored = record?.versions.find(({ itemId }) => itemId === known?.itemId)
  // What only a search found is not in the record, so its own text decides.
  const isSearched = known !== null && !stored && known.sessionId !== null
  const isUsable = stored ? hasSummary(stored) : isSearched && text === 'text'
  const isTextUnknown = isSearched && (text === 'loading' || text === 'failed')
  const other = isUsable || isTextUnknown ? null : describedVersion(record)
  const target: AnalysisTarget | null =
    known && isUsable
      ? {
          itemId: known.itemId,
          itemKind: 'paper',
          title: known.title,
          summary: stored?.summary ?? null,
          externalId: known.externalId,
          sessionId: known.sessionId,
          workKey,
          shows: known.sessionId === null ? 'stored' : 'search'
        }
      : other && workKey && versionTarget(other, workKey)
  const isRead = workKey === null || record !== null || phase === 'ready'
  const obstacles: Readonly<Record<PaperMatch['status'], Obstacle | null>> = {
    found: null,
    none: null,
    pending: { text: copy.searching },
    failed: {
      text: copy.searchFailed,
      action: { label: copy.retry, run: () => localPapers.request(arxivId) }
    },
    ambiguous: { text: copy.ambiguous }
  }
  const isFound = status === 'found' || status === 'none'
  const isLoading = isTextUnknown ? text === 'loading' : phase === 'loading'
  const unread: Obstacle | null =
    !isFound || isUsable || (isRead && !isTextUnknown)
      ? null
      : isLoading
        ? { text: copy.searching }
        : {
            text: copy.searchFailed,
            action: {
              label: copy.retry,
              run: () => {
                // The lookup itself can be old, for example when the search is gone.
                if (isTextUnknown) localPapers.invalidate()
                else if (workKey) records.read(workKey)
              }
            }
          }
  return {
    isPaper: true,
    target,
    isSearching: status === 'pending' || (unread !== null && isLoading),
    obstacle: obstacles[status] ?? unread,
    record: target && copy.localRecord(paperNumber(target.externalId ?? arxivId), target.title),
    isEmpty: isFound && isRead && !isTextUnknown && target === null
  }
}

function useLocalItem(
  subject: ItemSubject | null,
  workKey: WorkKey | null,
  { phase, record }: WorkDetail
): AnalysisItem | null {
  const { triage, records, navigate } = useServices()
  const { busy } = useObservable(triage)
  const work = useMemo(() => subject && subjectWork(subject), [subject])
  const marks = useWorkMarks(work)
  const save = marks('saved')
  if (!subject) return null
  // Only what a search returned has a number of its own.
  const shows = subject.sessionId !== null && 'externalId' in subject.item ? 'search' : 'stored'
  const target: AnalysisTarget = { ...itemTarget(subject), shows, summary: subject.item.summary }
  const isPaper = itemKind(subject.item) === 'paper'
  const { item } = subject
  const isBlank = !hasSummary(item)
  const isRead = workKey === null || record !== null || phase === 'ready'
  const other = isBlank ? describedVersion(record) : null
  // The main process accepts only saved ones of this kind, and nothing dismissed can be saved.
  const isDismissed = !isPaper && marks('dismissed').value === true
  const isEmpty = isBlank && isRead && !other && !isDismissed
  // The record of an old item is the saved one, also when nobody can name its work.
  const isSaved = work ? save.value === true : 'triageState' in item && item.triageState === 'saved'
  const mustSave = !isPaper && !isSaved && !isEmpty

  const obstacleOf = (): Obstacle | null => {
    if (isDismissed) return { text: readerCopy.restoreFirst }
    if (other && workKey) {
      const { itemId } = other
      const label = copy.showVersion(versionName(other))
      const run = () => navigate.openWork(workKey, { tab: 'analysis', itemId })
      return { text: copy.noSummaryHere, action: { label, run } }
    }
    if (subject.checked === false) return { text: copy.unchecked }
    if (isBlank && !isRead)
      return phase === 'loading'
        ? { text: copy.unchecked }
        : {
            text: copy.unchecked,
            action: { label: copy.retry, run: () => workKey && records.read(workKey) }
          }
    if (!mustSave) return null
    if (work && save.value === null) return { text: copy.unchecked }
    return {
      text: copy.saveFirst,
      ...(busy.has(target.itemId) || offOf(save).disabled
        ? {}
        : {
            action: { label: copy.save, run: () => save.set(true), isPaused: save.isPaused }
          })
    }
  }
  return { isPaper, target, isSearching: false, obstacle: obstacleOf(), record: null, isEmpty }
}

/** A work without any content of its own: nothing can be analyzed. */
function useWorkItem(workKey: WorkKey | null, { phase, record }: WorkDetail): AnalysisItem {
  const { records } = useServices()
  const isRead = record !== null || phase === 'ready'
  const retry = { label: copy.retry, run: () => workKey && records.read(workKey) }
  return {
    isPaper: workKey?.startsWith('arxiv:') === true,
    target: null,
    isSearching: false,
    obstacle: isRead
      ? null
      : { text: copy.unchecked, ...(phase === 'failed' ? { action: retry } : {}) },
    record: null,
    isEmpty: isRead
  }
}

/**
 * Why the record that the page was opened for cannot be analyzed. Another version is offered only
 * when the record is certainly not of this work. Null when the content decides.
 */
function useOpenedObstacle(
  subject: ReportSubject | ItemSubject | WorkSubject,
  workKey: WorkKey | null,
  record: WorkRecord | null
): Obstacle | null {
  const { navigate } = useServices()
  const state = subject.kind === 'report' ? undefined : subject.opened?.state
  if (state === undefined || state === 'own') return null
  if (state === 'checking') return { text: copy.checkingRecord }
  if (workKey === null) return { text: copy.unnamedSource }
  const other = state === 'other' ? describedVersion(record) : null
  if (other)
    return {
      text: copy.notThisRecord,
      action: {
        label: copy.showVersion(versionName(other)),
        run: () => navigate.openWork(workKey, { tab: 'analysis', itemId: other.itemId })
      }
    }
  // Without any text of this work arXiv can be asked for one.
  return state === 'other' && subject.kind === 'work' ? null : { text: copy.unchecked }
}

/** The local item behind a report paper, a search result, a saved item or a work of the library. */
export function useAnalysisItem(subject: ReportSubject | ItemSubject | WorkSubject): AnalysisItem {
  const { library } = useServices()
  const { status } = useObservable(library)
  const workKey = useMemo(() => subjectWork(subject)?.key ?? null, [subject])
  const detail = useWorkRecord(workKey)
  const paper = useReportPaper(subject.kind === 'report' ? subject : null, workKey, detail)
  const local = useLocalItem(subject.kind === 'item' ? subject : null, workKey, detail)
  const work = useWorkItem(workKey, detail)
  const item = paper ?? local ?? work
  const opened = useOpenedObstacle(subject, workKey, detail.record)
  // The main process refuses a new analysis then; the old ones stay readable.
  if (status?.phase === 'failed') return { ...item, obstacle: { text: copy.libraryFailed } }
  return opened ? { ...item, obstacle: opened, isEmpty: false } : item
}
