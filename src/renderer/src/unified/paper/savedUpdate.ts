import { createElement, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import type { MenuEntry } from '../components/Menu'
import { useIsPaused, useObservable, useServices } from '../app/services'
import { useSurface } from '../app/surface'
import { detailCopy } from '../copy/detail'
import { textOf } from '../copy/language'
import { messageCopy } from '../copy/common'
import { lineKey } from './analysis/actionLines'
import { ENDING_TEXTS, type UpdateTarget } from './analysis/savedUpdates'
import { InfoLines } from './analysis/InfoLines'
import { confirmUpdate } from './analysis/confirmUpdate'
import { mayUseContent } from './reading/useOwnRecord'
import { subjectWork, type DetailSubject } from './subject'
import { useWorkRecord } from './useWorkRecord'

const copy = detailCopy.update

/** A newer search result of a saved item. */
export interface SavedUpdate {
  /** For the information line of the reader. */
  readonly notice: ReactNode
  /** For the menu “more” and the context menu. */
  readonly entry: MenuEntry | null
}

/**
 * The saved item that this object shows. Null for a daily report, whose text is not the saved one,
 * and while it is not known whether the item is saved. A page that was opened for one record names
 * only that record, and only when it is proven; no other version takes its place.
 */
function useSavedItem(subject: DetailSubject | null): string | null {
  const { library } = useServices()
  const { works } = useObservable(library)
  const work = useMemo(() => subject && subjectWork(subject), [subject])
  // The menu of a row has only the work, and its record names the stored versions.
  const { record } = useWorkRecord(subject?.kind === 'work' ? subject.key : null)
  if (!subject || subject.kind === 'report' || subject.kind === 'analysis') return null
  const marks = work ? works.get(work.key)?.marks : undefined
  if (marks?.dismissed || !mayUseContent(subject)) return null
  if (subject.kind === 'work')
    return marks?.saved ? (record?.versions.find(({ saved }) => saved)?.itemId ?? null) : null
  if (subject.checked === false) return null
  const { item } = subject
  const isSaved = marks ? marks.saved : 'triageState' in item && item.triageState === 'saved'
  return isSaved ? item.id : null
}

/** The entry of an open menu after the update went away: its place and the focus stay. */
export const NO_UPDATE: MenuEntry = {
  id: 'update',
  icon: 'refresh',
  get label() {
    return copy.entry
  },
  paused: true,
  onSelect: () => undefined
}

/** One number can stand for several objects, one after the other, and only one was confirmed. */
function sourceOf(subject: DetailSubject | null, itemId: string | null): string | null {
  if (!subject || itemId === null) return null
  const { item, sessionId } = subject.kind === 'item' ? subject : { item: null, sessionId: null }
  const number = item && 'externalId' in item ? item.externalId : null
  return JSON.stringify([itemId, subjectWork(subject)?.key, sessionId, item?.source, number])
}

/**
 * Looks for a newer result while an item is open or its menu is shown. The reader and each menu
 * call it. Its line in the reader also says how an action ended when a newer one has the message.
 * The menu of a row always goes away before the user confirms; everything else must still be there.
 */
export function useSavedUpdate(subject: DetailSubject | null, isRowMenu = false): SavedUpdate {
  const services = useServices()
  const { analysis, library, triage } = services
  const { updates, lines } = analysis
  const { checks } = useObservable(updates)
  const { writing: writingWorks, generation } = useObservable(library)
  const { changes } = useObservable(triage)
  // `isInUse` asks for it.
  useIsPaused()
  const line = useMemo(() => subject && lineKey(subject), [subject])
  useEffect(() => (line === null ? undefined : lines.show(line)), [lines, line])
  const said = useObservable(lines).get(line ?? '')
  const text = said === undefined ? null : textOf(said)

  const itemId = useSavedItem(subject)
  /** What the page shows by the time of the confirmation. */
  const source = useMemo(() => sourceOf(subject, itemId), [subject, itemId])
  const present = useRef(source)
  useLayoutEffect(() => {
    present.current = source
  }, [source])
  useLayoutEffect(
    () => () => {
      if (!isRowMenu) present.current = null
    },
    [isRowMenu]
  )
  const workKey = useMemo(() => (subject && subjectWork(subject)?.key) ?? null, [subject])
  const isWriting = workKey !== null && writingWorks.has(workKey)
  const { active } = useSurface()
  const changed = changes.get(itemId ?? '') ?? 0
  useEffect(() => {
    // What is written now can change the answer, so it is asked for afterwards. A search on another
    // page can bring a newer result, so it is also asked for when the user comes back.
    if (active && itemId !== null && !isWriting) void updates.check(itemId)
  }, [updates, active, itemId, isWriting, changed, generation])

  const check = itemId === null ? undefined : checks.get(itemId)
  const candidate = check?.candidate ?? null
  const canReread = said === ENDING_TEXTS.unknown && itemId !== null && line !== null
  const notice =
    text !== null || candidate
      ? createElement(InfoLines, {
          ...{ found: candidate?.retrievedAt ?? null, text },
          onReread: canReread ? () => updates.reread(itemId, line) : null
        })
      : null
  if (itemId === null || line === null || !check || (!candidate && check.phase !== 'failed'))
    return { notice, entry: null }

  const target: UpdateTarget = { itemId, workKey, line }
  const hint = updates.isWriting(target)
    ? copy.writing
    : !candidate
      ? copy.unchecked
      : check.phase === 'checking' || updates.isInUse(target)
        ? messageCopy.undoBusy
        : null
  return {
    notice,
    entry: {
      ...NO_UPDATE,
      paused: hint !== null,
      ...(hint === null ? {} : { hint }),
      onSelect: () => {
        if (candidate) confirmUpdate(services, target, candidate, () => present.current === source)
      }
    }
  }
}
