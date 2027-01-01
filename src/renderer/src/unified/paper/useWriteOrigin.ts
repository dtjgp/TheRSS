import { useMemo, useState } from 'react'
import type { WorkKey, WorkOrigin, WorkState } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'
import { reportWork, type ReportSubject } from './subject'

const WORK: WorkOrigin = { kind: 'work' }

/**
 * The main process said that nothing is stored, and no write of this page is on its way that will
 * store the work. False while nobody can say it: the main process refuses a work that it does not
 * have, so only then a write needs the place where the work was found.
 */
export const isUnstoredWork = (state: WorkState | undefined): boolean =>
  state !== undefined &&
  !state.isStored &&
  !Object.values(state.marks).includes(true) &&
  state.projectIds.length === 0 &&
  state.noteCount === 0

/**
 * Where a note about one record goes when nobody can say that the row still is of its work: to the
 * work. Undefined when it goes to the record itself. A search result that the library does not have
 * is such a case too: it never changes, and the main process compares the row before it writes.
 */
export const uncertainNoteOrigin = (
  isUncertain: boolean,
  isFound: boolean,
  state: WorkState | undefined
): WorkOrigin | undefined => (isUncertain && !(isFound && isUnstoredWork(state)) ? WORK : undefined)

export interface WriteFacts {
  readonly workKey: WorkKey
  /** The version that the user or the entrance chose, when the last answer has it. */
  readonly chosenId: string | undefined
  /** The origin that the main process gave with the opened row. */
  readonly found: WorkOrigin | undefined
  /** A reading that began after the opening named the version of `found`. */
  readonly isFoundConfirmed: boolean
  /** The edition on screen. */
  readonly report: ReportSubject | null
  /** The last reading failed, or the chosen version is not in its answer. */
  readonly isUnconfirmed: boolean
  /** The main process knows nothing of the work; false also while nobody can say it. */
  readonly isUnstored: boolean
}

/**
 * Where every write of the reader of a work goes. What is on screen does not decide it. The first
 * rule that fits counts. Contract: M3_CONTRACT.md, section 8. Undefined: the edition on screen, whose
 * ticket is void.
 */
export function useWriteOrigin({
  workKey,
  chosenId,
  found,
  isFoundConfirmed,
  report,
  isUnconfirmed,
  isUnstored
}: WriteFacts): WorkOrigin | undefined {
  const { ticket: now, config } = useObservable(useServices().source)
  /** The report folder at the opening, or the first one that is known then. */
  const [opening, setOpening] = useState({ workKey, scope: now?.scope ?? null })
  const isOther = opening.workKey !== workKey
  if (isOther || (opening.scope === null && now)) setOpening({ workKey, scope: now?.scope ?? null })
  /** While no page reads reports, nobody knows the folder, and the main process checks the ticket. */
  const scope = now?.scope ?? (config ? config.sourceScope : opening.scope)
  const isMoved = !isOther && opening.scope !== null && scope !== opening.scope

  return useMemo(() => {
    // Only the notes can be written then, and they belong to the work.
    if (isUnconfirmed) return WORK
    if (chosenId !== undefined) return { kind: 'item', itemId: chosenId }
    const shown = report && reportWork(report.paper, report.edition, report.reportTicket)?.origin
    const edition = shown?.kind === 'report' ? shown : null
    // Without an origin only a paper that nothing is stored for needs the edition: the main process
    // refuses the work then.
    if (!found) {
      if (!isUnstored) return WORK
      return edition ?? (report?.isOutdated ? undefined : WORK)
    }
    if (found.kind === 'item') return isFoundConfirmed ? found : WORK
    if (found.kind !== 'report') return found
    // Another folder can have the same paper, but the user did not find it there.
    if (isMoved) return WORK
    // The edition on screen has a ticket too, and that one is renewed.
    return edition && report?.ticket.scope === scope ? edition : found
  }, [isUnconfirmed, chosenId, found, isFoundConfirmed, report, isUnstored, isMoved, scope])
}
