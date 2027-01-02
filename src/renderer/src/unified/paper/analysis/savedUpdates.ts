import type { DiscoverResultItem } from '../../../../../shared/discover'
import type { WorkKey, WorkVersion } from '../../../../../shared/library'
import type { SavedSourceUpdateCandidate } from '../../../../../shared/savedSourceUpdate'
import { Published, type Observable } from '../../app/observable'
import type { BaseServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { messageCopy } from '../../copy/common'
import type { ActionLines } from './actionLines'

const copy = detailCopy.update
/** Nothing else can be written meanwhile, so the wait for the answer and the check have an end. */
export const ANSWER_MS = 10_000
export const CHECK_MS = 5_000
/** The stored content is, or can be, another one now. */
const isChange = (ending: Ending): boolean => ending === 'updated' || ending === 'unknown'

export interface UpdateCheck {
  /** `failed`: nobody can tell whether there is a newer result. */
  readonly phase: 'checking' | 'known' | 'failed'
  /** While it is checked again this is the one known before. */
  readonly candidate: SavedSourceUpdateCandidate | null
}

export interface SavedUpdatesSnapshot {
  readonly checks: ReadonlyMap<string, UpdateCheck>
  /** The work that is written now, or the item when nobody knows its work. */
  readonly writing: string | null
}

export interface UpdateTarget {
  readonly itemId: string
  readonly workKey: WorkKey | null
  /** Where the end is said when the message bar has something newer. */
  readonly line: string
}

/** Newer results of saved items. It outlives the reader that asked. */
export interface SavedUpdates extends Observable<SavedUpdatesSnapshot> {
  /** Asks again, also when the answer is known. */
  readonly check: (itemId: string) => Promise<void>
  /** What nobody could tell is read again everywhere; `line` says so until then. */
  readonly reread: (itemId: string, line: string) => void
  /** Another version of the same work counts too. */
  readonly isWriting: (target: UpdateTarget) => boolean
  /** An update has no answer yet, also when nobody waits for it any more. */
  readonly isSaving: () => boolean
  /** Something writes the library or uses this item. The menu and the write ask the same question. */
  readonly isInUse: (target: UpdateTarget) => boolean
  /**
   * Replaces the saved content once. Does nothing while something else writes the library, and
   * nothing else can write it until this has an answer or nobody waits for one any more.
   */
  readonly write: (target: UpdateTarget, candidate: SavedSourceUpdateCandidate) => Promise<void>
}

/** Everything that an update replaces. A blank summary has no text in a version. */
function hasContentOf(row: WorkVersion, found: DiscoverResultItem): boolean {
  const { source, externalId, title, url, publishedAt, summary, authors } = found
  return (
    row.source === source &&
    row.externalId === externalId &&
    row.title === title &&
    row.url === url &&
    row.publishedAt === publishedAt &&
    (row.summary ?? '') === (summary.trim() ? summary : '') &&
    JSON.stringify(row.authors) === JSON.stringify(authors)
  )
}

/** The first value, or null after this time. */
function within<T>(running: Promise<T>, time: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), time)
    void running.then((value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })
}

type Ending = 'updated' | 'unchanged' | 'conflict' | 'unavailable' | 'failed' | 'unknown'

/** Another part asks for the very function of an ending, because its words are not unique. */
export const ENDING_TEXTS = {
  conflict: () => copy.conflict,
  unavailable: () => copy.unavailable,
  failed: () => copy.failed,
  unknown: () => copy.unknown
} satisfies Partial<Record<Ending, () => string>>

const lockOf = ({ itemId, workKey }: UpdateTarget): string => workKey ?? itemId

export function createSavedUpdates(base: BaseServices, lines: ActionLines): SavedUpdates {
  const { api, library, triage, localPapers, failedReadings, notify, beginAction } = base
  const published = new Published<SavedUpdatesSnapshot>({ checks: new Map(), writing: null })
  /** The newest question for each item; an older answer means nothing. */
  const requests = new Map<string, number>()
  let lastRequest = 0
  /** Each one ends with its own answer. The pause of the other writes can end earlier. */
  let unanswered = 0
  const change = (next: Partial<SavedUpdatesSnapshot>) =>
    published.publish({ ...published.getSnapshot(), ...next })
  const put = (itemId: string, check: UpdateCheck) =>
    change({ checks: new Map(published.getSnapshot().checks).set(itemId, check) })

  const ask = async (itemId: string) => api.getSavedSourceUpdate(itemId)
  const check = async (itemId: string): Promise<void> => {
    const mine = ++lastRequest
    requests.set(itemId, mine)
    const candidate = published.getSnapshot().checks.get(itemId)?.candidate ?? null
    put(itemId, { phase: 'checking', candidate })
    const next = await ask(itemId).then(
      (found): UpdateCheck => ({ phase: 'known', candidate: found }),
      (): UpdateCheck => ({ phase: 'failed', candidate: null })
    )
    if (requests.get(itemId) === mine) put(itemId, next)
  }

  /**
   * The reply was lost, and nothing is sent again. The check values cannot tell the end: they do not
   * have the authors, and the row can be of another paper now. The same candidate is still offered
   * only for a row that was not replaced. A row is this candidate when the work has it with the
   * time and with everything of the stored search. In every other case nobody knows.
   */
  const lookForLost = async (
    workKey: WorkKey | null,
    wanted: SavedSourceUpdateCandidate
  ): Promise<Ending> => {
    try {
      const { itemId, sessionId, sourceHash, currentSourceHash, retrievedAt } = wanted
      const left = await ask(itemId)
      if (
        left?.sessionId === sessionId &&
        left.sourceHash === sourceHash &&
        left.currentSourceHash === currentSourceHash
      )
        return 'failed'
      if (workKey === null) return 'unknown'
      const [reply, work] = await Promise.all([
        api.getLocalResearch({ kind: 'discover', sessionId, itemId }),
        library.readWork(workKey)
      ])
      const items = reply?.kind === 'discover' ? reply.snapshot.items : []
      const found = items.find(({ id }) => id === itemId)
      const row = work === 'failed' ? null : work?.versions.find((one) => one.itemId === itemId)
      const isThis =
        found && row && !row.about && row.obtainedAt === retrievedAt && hasContentOf(row, found)
      return isThis ? 'updated' : 'unknown'
    } catch {
      return 'unknown'
    }
  }

  const apply = async (
    itemId: string,
    { sessionId, currentSourceHash: expectedSourceHash, sourceHash }: SavedSourceUpdateCandidate
  ): Promise<Ending> => {
    unanswered += 1
    try {
      const request = { itemId, sessionId, expectedSourceHash, sourceHash }
      return (await api.applySavedSourceUpdate(request)).status
    } finally {
      unanswered -= 1
    }
  }

  const readAgain = (itemId: string): Promise<void> => {
    triage.hold(itemId)(true)
    library.sourceChanged()
    localPapers.invalidate()
    return check(itemId)
  }

  /** Every path has an end, also when the main process never answers. */
  const replace = async (
    { itemId, workKey }: UpdateTarget,
    candidate: SavedSourceUpdateCandidate
  ): Promise<Ending> => {
    const answer = apply(itemId, candidate).catch(() => 'lost' as const)
    const first = await within(answer, ANSWER_MS)
    if (first !== null && first !== 'lost') return first
    const look = lookForLost(workKey, candidate)
    if (first === 'lost') return (await within(look, CHECK_MS)) ?? 'unknown'
    // The request can still be on its way, so the old candidate proves nothing.
    const seen = look.then((ending) => (ending === 'failed' ? 'unknown' : ending))
    const own = answer.then((ending) => (ending === 'lost' ? seen : ending))
    const last = await within(Promise.race([seen, own]), CHECK_MS)
    if (last !== null && last !== 'unknown') return last
    // Nobody waits for this answer any more, so it is only a reason to read everything again.
    void answer.then(() => readAgain(itemId))
    return 'unknown'
  }

  const isWriting: SavedUpdates['isWriting'] = (target) =>
    published.getSnapshot().writing === lockOf(target)
  const isInUse: SavedUpdates['isInUse'] = (target) =>
    failedReadings.pause.getSnapshot().isOn ||
    library.getSnapshot().isWriting ||
    triage.getSnapshot().busy.has(target.itemId)

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    check,
    reread: (itemId, line) => {
      const action = beginAction()
      void readAgain(itemId).then(() => {
        if (published.getSnapshot().checks.get(itemId)?.phase === 'known') lines.clear(line, action)
      })
    },
    isWriting,
    isSaving: () => unanswered > 0 || published.getSnapshot().writing !== null,
    isInUse,
    write: async (target, candidate) => {
      const { itemId, line } = target
      if (isInUse(target)) {
        notify({ text: () => messageCopy.undoBusy })
        return
      }
      const action = beginAction()
      lines.clear(line, action)
      const release = triage.hold(itemId)
      const resume = failedReadings.beginPause()
      change({ writing: lockOf(target) })
      let ending: Ending = 'unknown'
      try {
        ending = await replace(target, candidate)
        // The title and the marks of the old analyses can be different now, on every page.
        if (isChange(ending)) {
          library.sourceChanged()
          localPapers.invalidate()
        }
      } finally {
        // An earlier change can be of another paper, and the message speaks of this one. So it is
        // gone before the commands work again.
        if (ending === 'unknown') library.withdrawUndo()
        change({ writing: null })
        release(isChange(ending))
        void check(itemId)
        resume()
      }
      if (ending === 'updated') lines.tell(line, () => copy.done(candidate.retrievedAt), action)
      else if (ending !== 'unchanged' && !lines.put(line, ENDING_TEXTS[ending], action))
        notify({ text: ENDING_TEXTS[ending] }, action)
    }
  }
}
