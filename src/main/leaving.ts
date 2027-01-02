import { randomUUID } from 'node:crypto'
import type { LeaveAnswer, LeaveMessage } from '../shared/unifiedSettings'

/** What closing and quitting do, without Electron. `W` is a window. */
export interface LeavingSteps<W> {
  ask(window: W, message: LeaveMessage): void
  confirm(window: W, kind: 'close' | 'quit', answer: LeaveAnswer): Promise<boolean>
  close(window: W): void
  stopReading(): void
  /** The ordinary end: accepted tasks, previews and preferences. It has a limit of time. */
  finish(): Promise<void>
  /** Every registered write into the wiki has ended. This has no limit. */
  confirmedWrites(): Promise<void>
  closeDatabase(): void
  quit(): void
}

export interface Leaving<W> {
  /** For quitting: the window that is asked, or null when there is none. */
  request(window: W | null, kind: 'close' | 'quit'): void
  answer(window: W, answer: LeaveAnswer): void
  /** True from the question until the user returns, and for ever after the window was left. */
  isFrozen(window: W): boolean
  isQuitting(): boolean
  /**
   * The end of a start that failed, with the same steps as a quit and another last one. Nobody is
   * asked, and from now on nothing else decides: no answer, no request and no new window. `report`
   * runs next, before the steps. Nothing happens when the quit is decided already.
   */
  fail(report: () => void, exit: () => void): void
  /** False for ever after the window was left or the application began to quit. */
  stillWanted(window: W): () => boolean
}

/** For the first answer, the end of a running save and the last look at the values, together. */
export const ANSWER_LIMIT_MS = 2_000
/** One read of a report can need 15 seconds; the other 5 are for local transactions and previews. */
export const FINISH_LIMIT_MS = 20_000

/** One request from its question to the page until the window is left or given back. */
interface Decision<W> {
  readonly window: W
  readonly requestId: string
  /** Quitting replaces closing, also while the system dialog is open. */
  kind: 'close' | 'quit'
  /** The last thing that the page said. */
  answer: LeaveAnswer | null
  /** Null after the page had its time. Then its answers do not count any more. */
  timer: ReturnType<typeof setTimeout> | null
}

/** Ends with `work`, also when it failed, but not later than the limit. */
function atMost(limit: number, work: Promise<void>): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, limit)
    const end = (): void => {
      clearTimeout(timer)
      done()
    }
    work.then(end, end)
  })
}

/**
 * Closes a window or quits, once for each. Before that the page stops editing and says what is not
 * saved. When there is something, the system asks the user. The interface has one main window, so
 * there is one decision at a time, for closing and quitting together.
 * Contract: M4_CONTRACT.md, section 10.
 */
export function createLeaving<W extends object>(steps: LeavingSteps<W>): Leaving<W> {
  const left = new WeakSet<W>()
  let isQuitting = false
  let decision: Decision<W> | null = null

  async function end(last: () => void): Promise<void> {
    // An error of one step must not keep the application open.
    const steppedOver = async (step: () => void | Promise<void>): Promise<void> => {
      try {
        await step()
      } catch {
        // The next step does not need this one.
      }
    }
    await steppedOver(steps.stopReading)
    await steppedOver(() => atMost(FINISH_LIMIT_MS, steps.finish()))
    await steppedOver(steps.confirmedWrites)
    await steppedOver(steps.closeDatabase)
    last()
  }

  function leave(window: W | null, kind: 'close' | 'quit'): void {
    decision = null
    if (kind === 'quit') {
      isQuitting = true
      void end(steps.quit)
    } else if (window) {
      left.add(window)
      steps.close(window)
    }
  }

  /** The page had its time, or it said everything. */
  async function decide(mine: Decision<W>): Promise<void> {
    if (mine.timer) clearTimeout(mine.timer)
    mine.timer = null
    const { window, answer } = mine
    if (!answer || !(answer.notes || answer.settings || answer.saving))
      return leave(window, mine.kind)
    let isConfirmed = false
    try {
      isConfirmed = await steps.confirm(window, mine.kind, answer)
    } catch {
      // Without an answer nothing is lost.
    }
    // The start failed while the question was open.
    if (decision !== mine) return
    if (isConfirmed) return leave(window, mine.kind)
    decision = null
    steps.ask(window, { kind: 'resume', requestId: mine.requestId })
  }

  return {
    request(window, kind) {
      if (isQuitting) return
      if (decision) {
        if (kind === 'quit') decision.kind = kind
        return
      }
      if (!window || left.has(window)) {
        if (kind === 'quit') leave(null, kind)
        return
      }
      const requestId = randomUUID()
      const mine: Decision<W> = { window, requestId, kind, answer: null, timer: null }
      mine.timer = setTimeout(() => void decide(mine), ANSWER_LIMIT_MS)
      decision = mine
      steps.ask(window, { kind: 'ask', requestId })
    },
    answer(window, answer) {
      const mine = decision
      if (!mine?.timer || mine.window !== window || mine.requestId !== answer.requestId) return
      mine.answer = answer
      // While something is saved, the page answers once more when that has ended.
      if (!answer.saving) void decide(mine)
    },
    isFrozen: (window) => isQuitting || left.has(window) || decision?.window === window,
    isQuitting: () => isQuitting,
    fail(report, exit) {
      if (isQuitting) return
      // Before the report, which can show a window of the system and wait for the user.
      isQuitting = true
      if (decision?.timer) clearTimeout(decision.timer)
      decision = null
      try {
        report()
      } finally {
        void end(exit)
      }
    },
    stillWanted: (window) => () => !isQuitting && !left.has(window)
  }
}
