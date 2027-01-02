import { useEffect, useMemo } from 'react'
import type { WorkMark } from '../../../../shared/library'
import type { ReportPaper } from '../../../../shared/reportReader'
import { readerPaperArxivUrl } from '../../../../shared/readerWorkspace'
import type { WorkRef } from '../app/library'
import { useIsPaused, useObservable, useServices } from '../app/services'
import type { MenuEntry } from '../components/Menu'
import { libraryCopy, listCopy, readerCopy } from '../copy/common'
import { useWikiEntries } from '../wiki/useWikiEntries'
import { useReadingEntries } from './reading/useReadingEntries'
import {
  itemExternalId,
  itemKind,
  isTicketVoid,
  subjectWork,
  workArxivId,
  type DetailSubject,
  type ItemSubject,
  type ReportSubject,
  type WorkSubject
} from './subject'
import { useIsUnreadable } from './useFailedReading'

export interface DetailMark {
  /** Null while it is unknown. */
  readonly value: boolean | null
  /** False while it is unknown, while something else must be known first, and during a pause. */
  readonly canSet: boolean
  /**
   * Only something short is in the way: the pause of all writes, or a record that is read once more.
   * The control keeps its place and the focus, and looks off only when it takes longer.
   */
  readonly isPaused: boolean
  readonly set: (value: boolean) => void
}

/** How a control or an entry of this mark is off. */
export const offOf = ({ canSet, isPaused }: DetailMark) => ({
  disabled: !canSet && !isPaused,
  paused: isPaused
})

/** What the toolbar, both menus and the menu commands do with one object. */
export interface DetailActions {
  /** Null while the work is not known. */
  readonly work: WorkRef | null
  readonly save: DetailMark | null
  readonly queue: DetailMark | null
  /** Null for everything that is not a paper. */
  readonly read: DetailMark | null
  readonly dismissed: DetailMark | null
  readonly url: string | null
  readonly copyNumber: (() => void) | null
  /**
   * The work or the edition that a write needs could not be read, so nothing of it can be changed. An
   * open menu of projects closes.
   */
  readonly isLocked?: boolean
  /** The record is read once more. Nothing can be changed until the answer, and no menu opens for it. */
  readonly isReadAgain?: boolean
}

/** An old analysis is no work: nothing can be marked. */
export const NO_ACTIONS: DetailActions = {
  work: null,
  save: null,
  queue: null,
  read: null,
  dismissed: null,
  url: null,
  copyNumber: null
}

async function copyNumber(number: string): Promise<'copied' | 'failed'> {
  try {
    await navigator.clipboard.writeText(number)
    return 'copied'
  } catch {
    return 'failed'
  }
}
const COPY_TEXTS = {
  copied: () => readerCopy.numberCopied,
  failed: () => readerCopy.numberNotCopied
}

/** Opens the address in the browser; the main process checks it. */
export const openOriginal = (url: string): void => {
  window.open(url, '_blank', 'noreferrer')
}

/**
 * Asks for the state of a work and follows it. Every mark is null while it is unknown. While this page
 * could not read the work, its marks are shown and cannot be changed. The same is true while the
 * library takes no writes.
 */
export function useWorkMarks(work: WorkRef | null): (mark: WorkMark) => DetailMark {
  const { library } = useServices()
  const { status, works } = useObservable(library)
  const key = work?.key
  const isUnreadable = useIsUnreadable(key)
  const isPaused = useIsPaused()
  const marks = key && status?.phase === 'ready' ? works.get(key)?.marks : undefined
  useEffect(() => {
    if (key) library.request([key])
  }, [library, key])
  return useMemo(() => {
    const isKnown = marks !== undefined && !isUnreadable
    return (mark) => ({
      value: marks?.[mark] ?? null,
      canSet: isKnown && !isPaused,
      isPaused: isKnown && isPaused,
      set: (value) => {
        if (work) library.setMark(work, mark, value, 'user')
      }
    })
  }, [library, work, marks, isUnreadable, isPaused])
}

/** What the actions need to know of an object. */
interface ActionFacts {
  readonly work: WorkRef | null
  readonly isPaper: boolean
  readonly url: string | null
  readonly number: string | null
  /** False while the reader could still show something else; nothing can be changed then. */
  readonly isChecked: boolean
  /** It was checked before, and only that is repeated. */
  readonly isReadAgain?: boolean
  readonly isTicketVoid?: boolean
}

const reportFacts = (subject: ReportSubject | null, arxivId: string): ActionFacts => ({
  work: subject && subjectWork(subject),
  isPaper: true,
  url: readerPaperArxivUrl(arxivId),
  number: arxivId,
  isChecked: true,
  isTicketVoid: subject !== null && isTicketVoid(subject)
})

function factsOf(subject: ReportSubject | ItemSubject | WorkSubject): ActionFacts {
  if (subject.kind === 'report') return reportFacts(subject, subject.paper.arxivId)
  const work = subjectWork(subject)
  if (subject.kind === 'work') {
    const { key, entry } = subject
    const number = workArxivId(key)
    return {
      work,
      isPaper: number !== null || entry?.itemKind === 'paper',
      url: number === null ? null : readerPaperArxivUrl(number),
      number,
      isChecked: true
    }
  }
  const { item, checked, isReadAgain = false } = subject
  return {
    work,
    isPaper: itemKind(item) === 'paper',
    url: item.url,
    number: itemExternalId(item),
    isChecked: checked !== false,
    isReadAgain
  }
}

function useActions(facts: ActionFacts): DetailActions {
  const { notify, beginAction, analysis } = useServices()
  const mark = useWorkMarks(facts.work)
  const isUnreadable = useIsUnreadable(facts.work?.key)
  const isLocked = isUnreadable || facts.isTicketVoid === true
  return useMemo(() => {
    const { work, isPaper, url, number, isChecked, isReadAgain = false } = facts
    const known = (name: WorkMark): DetailMark => {
      const now = mark(name)
      if (isChecked && !isLocked) return now
      return { ...now, canSet: false, isPaused: isReadAgain && (now.canSet || now.isPaused) }
    }
    return {
      work,
      save: known('saved'),
      queue: known('queued'),
      read: isPaper ? known('read') : null,
      dismissed: known('dismissed'),
      url,
      isLocked,
      isReadAgain,
      copyNumber:
        number === null
          ? null
          : () => {
              const { lines } = analysis
              const line = work?.key ?? number
              const action = beginAction()
              lines.clear(line, action)
              void copyNumber(number).then((outcome) => {
                const text = COPY_TEXTS[outcome]
                // A failure is not lost when a newer action has the message bar.
                if (!notify({ text }, action) && outcome === 'failed') lines.put(line, text, action)
              })
            }
    }
  }, [facts, mark, isLocked, notify, beginAction, analysis])
}

/** The actions of a paper in a report. `subject` is null until its edition was read once. */
export function useReportActions(
  subject: ReportSubject | null,
  { arxivId }: ReportPaper
): DetailActions {
  return useActions(useMemo(() => reportFacts(subject, arxivId), [subject, arxivId]))
}

/** The actions of everything else that can be marked: an item, or a work of the library. */
export function useDetailActions(
  subject: ReportSubject | ItemSubject | WorkSubject
): DetailActions {
  return useActions(useMemo(() => factsOf(subject), [subject]))
}

/** What the menu commands do. Null while the mark cannot be switched. */
export const toggleOf = (mark: DetailMark | null): (() => void) | null =>
  mark?.canSet ? () => mark.set(!mark.value) : null

/** What pressing a control of this mark does. An unknown mark has a name of its own. */
export function markLabel(mark: WorkMark, value: boolean | null): string {
  if (value === null) return libraryCopy.unknownMarks[mark]
  switch (mark) {
    case 'saved':
      return value ? listCopy.unsave : listCopy.save
    case 'queued':
      return value ? listCopy.unqueue : listCopy.queue
    case 'read':
      return value ? readerCopy.markUnread : readerCopy.markRead
    case 'dismissed':
      return value ? readerCopy.restore : readerCopy.dismiss
  }
}

/** A dismissed work is not changed before it is restored, and an unknown one not at all. */
const blocked = ({ work, dismissed }: DetailActions) =>
  dismissed?.value === true
    ? { disabled: true, hint: readerCopy.restoreFirst }
    : work
      ? {}
      : { hint: libraryCopy.unknownWork }

/** The star as an entry; the toolbar has it as a button. */
export function saveEntry(actions: DetailActions): MenuEntry | null {
  const { save } = actions
  return (
    save && {
      id: 'save',
      icon: save.value ? 'star_fill1' : 'star',
      label: markLabel('saved', save.value),
      ...offOf(save),
      ...blocked(actions),
      onSelect: () => save.set(!save.value)
    }
  )
}

/**
 * The entries of “more”; the context menu of a row shows them after its own. `onProjects` shows the
 * projects in the place of the same menu.
 */
export function useDetailEntries(
  subject: DetailSubject,
  actions: DetailActions,
  { update, onProjects }: { readonly update: MenuEntry | null; readonly onProjects: () => void }
): readonly MenuEntry[] {
  const { queue, read, dismissed, copyNumber: copy } = actions
  const reading = useReadingEntries(subject)
  const wiki = useWikiEntries(subject)
  return [
    ...(queue
      ? [
          {
            id: 'queue',
            icon: queue.value ? 'schedule_fill1' : 'schedule',
            label: markLabel('queued', queue.value),
            ...offOf(queue),
            ...blocked(actions),
            onSelect: () => queue.set(!queue.value)
          } as const,
          {
            id: 'projects',
            icon: 'folder',
            label: readerCopy.joinProjectEntry,
            keepOpen: true,
            // The projects can still be looked at during a pause.
            disabled: offOf(queue).disabled,
            paused: actions.isReadAgain ?? false,
            ...blocked(actions),
            onSelect: onProjects
          } as const
        ]
      : []),
    ...(read
      ? [
          {
            id: 'read',
            icon: 'mark_email_read',
            label: markLabel('read', read.value),
            ...offOf(read),
            onSelect: () => read.set(!read.value)
          } as const
        ]
      : []),
    ...(copy
      ? [
          {
            id: 'copy',
            icon: 'content_copy',
            label: readerCopy.copyNumber,
            onSelect: copy
          } as const
        ]
      : []),
    ...(update ? [update] : []),
    ...reading,
    ...(dismissed
      ? [
          {
            id: 'dismiss',
            icon: 'visibility_off',
            label: markLabel('dismissed', dismissed.value),
            ...offOf(dismissed),
            onSelect: () => dismissed.set(!dismissed.value)
          } as const
        ]
      : []),
    ...wiki
  ]
}
