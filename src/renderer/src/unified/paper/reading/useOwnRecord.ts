import { useEffect, useRef, useState } from 'react'
import type { DashboardItem } from '../../../../../shared/api'
import type { WorkKey, WorkRecord, WorkVersion } from '../../../../../shared/library'
import { useServices } from '../../app/services'
import type { DetailSubject, OpenedState, ResearchItem } from '../subject'
import { useItemRecord, type ItemRecord } from '../useItemRecord'

/**
 * The rule of the detail pages. A local item is a row whose content another program can replace
 * with another paper, so its identifier proves nothing. A content is of the opened work only when
 * - it is what a search returned, which has its own number and never changes, or
 * - the record of the work names the row as one of its versions.
 * Until then it is not shown. One state says how far that is; see `mayUseContent`.
 */

interface Settled {
  readonly object: string
  /** The answer that was judged; another one is not judged yet. */
  readonly record: ItemRecord | null
  readonly state: OpenedState
  /** The work could not be read, so the state is unknown. */
  readonly isWorkFailed?: boolean
  /** What is on screen: the last judged row, also while a newer answer is judged. */
  readonly saved: DashboardItem | null
  /** Something was judged for this object before, so what is on screen can only be old. */
  readonly isKnown: boolean
  /** The last content of the row that was proven to be of this object. */
  readonly proven: ResearchItem | null
}

const nothingSettled = (object: string): Settled => ({
  object,
  record: null,
  state: 'checking',
  saved: null,
  isKnown: false,
  proven: null
})

const MOST_READS = 3

/** A search result has its own number. A row of this computer has none. */
const hasNumber = (item: ResearchItem): boolean => 'externalId' in item

const isSameText = (item: ResearchItem, { title, summary, url }: WorkVersion): boolean =>
  // A blank summary has no text in a version.
  (summary ?? '') === (item.summary.trim() ? item.summary : '') &&
  title === item.title &&
  url === item.url

/** The version of the work that this row is; null when the row is of something else. */
function versionOf(
  { id }: ResearchItem,
  work: WorkRecord | null,
  opened: { readonly source: string; readonly externalId: string | null }
): WorkVersion | null {
  const version = work?.versions.find(({ itemId }) => itemId === id)
  if (!version || version.source !== opened.source) return null
  return opened.externalId === null || version.externalId === opened.externalId ? version : null
}

/** The row was read at another moment than the work, and only the work is certain. */
const withText = (
  item: ResearchItem,
  { title, summary, url, publishedAt }: WorkVersion
): ResearchItem => ({ ...item, title, summary: summary ?? '', url, publishedAt, reasons: [] })

export interface OwnRecord {
  /** The saved record of exactly this item; null when there is none, or none that can be used. */
  readonly saved: DashboardItem | null
  /** What can be shown and used of the opened object; null while nothing is proven to be of it. */
  readonly content: ResearchItem | null
  /** The saved row was read. The marks belong to the work and do not wait for the comparison. */
  readonly isRead: boolean
  /** It was read before and is only read once more, because something may have changed. */
  readonly isReadAgain: boolean
  /**
   * `own`: the row was compared too, and nothing has changed since. A row that is not proven, or not
   * of this work, stays so while it is asked for again; it allows nothing in both cases.
   */
  readonly state: OpenedState
  /**
   * The row or its work could not be read. It stays so while they are read again. Two answers that do
   * not agree are no failure, although the state is unknown then too.
   */
  readonly hasFailed: boolean
  /** Something was known before, so what is on screen can only be old. */
  readonly isKnown: boolean
  readonly retry: () => void
}

/**
 * The saved record of the opened item, and what may be shown of the item itself. A record that
 * nobody can name a work for cannot be compared; it is then the row itself that was opened.
 */
export function useOwnRecord(given: ResearchItem, workKey: WorkKey | null): OwnRecord {
  const { library } = useServices()
  const { id, source } = given
  const externalId = 'externalId' in given ? given.externalId : null
  const { record, checked, doubtful, retry } = useItemRecord(id, workKey)
  const object = JSON.stringify([id, source, externalId, workKey])
  const [state, setState] = useState(() => nothingSettled(object))
  const settled = state.object === object ? state : nothingSettled(object)
  const isSettled = settled.record === record
  const row = record.phase === 'known' ? record.item : null
  const isCompared = workKey !== null && (row !== null || !hasNumber(given))
  if (!isSettled && record.phase === 'known' && !isCompared)
    setState({
      ...{ object, record, state: 'own', isKnown: true },
      ...{ saved: row, proven: row ?? settled.proven }
    })

  const moves = useRef(0)
  useEffect(() => {
    if (isSettled || record.phase !== 'known' || !isCompared) return
    let wanted = true
    void library
      .readWork(workKey, () => wanted)
      .then((work) => {
        if (!wanted) return
        const version =
          work === 'failed' ? null : versionOf(row ?? given, work, { source, externalId })
        // The two answers are from different moments, so they prove nothing together.
        const hasMoved = version !== null && row !== null && !isSameText(row, version)
        if (hasMoved && ++moves.current < MOST_READS) {
          retry()
          return
        }
        moves.current = 0
        setState((last) => {
          const before = last.object === object ? last : nothingSettled(object)
          if (work === 'failed' || hasMoved)
            return { ...before, record, state: 'unknown', isWorkFailed: work === 'failed' }
          const known = { object, record, isKnown: true }
          if (!version) return { ...known, state: 'other', saved: null, proven: before.proven }
          const proven = row ?? (isSameText(given, version) ? given : withText(given, version))
          return { ...known, state: 'own', saved: row, proven }
        })
      })
    return () => {
      wanted = false
    }
    // `retry` and `given` are new in each render; `object` names what is compared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library, object, record, isSettled])

  const { saved, proven, isKnown } = settled
  const isRowFailed = record.phase === 'failed' || doubtful
  const isStale = settled.state === 'own' && !(isSettled && checked)
  const shown = isRowFailed ? 'unknown' : isStale ? 'checking' : settled.state
  const [last, setLast] = useState({ object, hasFailed: false })
  const hasFailed =
    isRowFailed ||
    (shown === 'unknown' && settled.isWorkFailed === true) ||
    (!(isSettled && checked) && last.object === object && last.hasFailed)
  if (last.object !== object || last.hasFailed !== hasFailed) setLast({ object, hasFailed })
  return {
    saved,
    hasFailed,
    content: saved ?? (hasNumber(given) || workKey === null ? given : proven),
    isRead: checked,
    isReadAgain: !checked && record.phase === 'known' && !hasFailed,
    state: shown,
    isKnown,
    retry
  }
}

/**
 * The one question of every action that needs the content: to share, analyze, update, promote or
 * capture it. A page that was not opened for one record has only proven contents.
 */
export const mayUseContent = (subject: DetailSubject): boolean =>
  subject.kind === 'report' ||
  subject.kind === 'analysis' ||
  (subject.opened?.state ?? 'own') === 'own'
