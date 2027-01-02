import type { LiveText } from '../copy/language'
import { Published, type Observable } from './observable'

/**
 * `stale`: something newer was changed, so there is nothing to take back. `retry`: it was not done,
 * and the same action can be tried again.
 */
export type UndoOutcome = 'done' | 'failed' | 'busy' | 'stale' | 'retry'

export interface UndoAction {
  /** An item, a paper or the question. */
  readonly owner: string
  /** The number of the change, when there is one. A message and a retry belong to this change. */
  readonly id?: string
  /** Names what was done, for an undo whose own message is not on screen. */
  readonly done?: LiveText
  readonly isValid: () => boolean
  readonly run: () => Promise<UndoOutcome>
}

export interface UndoSlot extends Observable<{ readonly available: boolean }> {
  /** A new action replaces the old one. */
  readonly set: (action: UndoAction) => void
  /**
   * Removes the action of this owner for good, together with its button in the message; with
   * `isMeant` only when that is true for its `id`.
   */
  readonly expire: (owner: string, isMeant?: (id: string | undefined) => boolean) => void
  /** Runs an action once. Only `busy` and `retry` keep it. With `only`, never another action. */
  readonly run: (only?: UndoAction) => Promise<UndoOutcome | 'expired' | 'none'>
}

/** Tells the message bar which action it belongs to. Other code sees only `UndoSlot`. */
export interface SharedUndoSlot extends UndoSlot {
  readonly current: () => UndoAction | null
  /** False when another action took its place, or when it could only expire. */
  readonly isCurrent: (action: UndoAction) => boolean
}

/** The one undo of the application. The message and the menu command use the same action. */
export function createUndoSlot(): SharedUndoSlot {
  let action: UndoAction | null = null
  let running = false
  const published = new Published({ available: false })
  const current = () => (running ? null : action)
  const publish = () => published.publish({ available: current() !== null })
  const replace = (next: UndoAction | null) => {
    action = next
    running = false
    publish()
  }
  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    current,
    isCurrent: (given) => given === current() && given.isValid(),
    set: replace,
    expire: (owner, isMeant = () => true) => {
      if (action?.owner === owner && isMeant(action.id)) replace(null)
    },
    run: async (only) => {
      const mine = current()
      if (!mine || (only && only !== mine)) return 'none'
      if (!mine.isValid()) {
        replace(null)
        return 'expired'
      }
      running = true
      publish()
      let outcome: UndoOutcome = 'failed'
      try {
        outcome = await mine.run()
      } catch {
        // The owner of the action knows the reason; here it only did not succeed.
      }
      // A newer action or `expire` already took the place of this one.
      if (action === mine) replace(outcome === 'busy' || outcome === 'retry' ? mine : null)
      return outcome
    }
  }
}
