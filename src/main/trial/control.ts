import type { DiscoverSource } from '../../shared/discover'
import type { LeaveAnswer } from '../../shared/unifiedSettings'

/** The simulated calls that a test can hold back or answer. */
export type TrialCall =
  | 'plan'
  | `source:${DiscoverSource}`
  | 'analysis'
  | 'pdf'
  | 'inspect-pdf'
  | 'codex'
  | 'codex-available'
  | 'lease'
  | 'paper-info'
  | 'leave'

export type TrialAnswer = { readonly value: unknown } | { readonly error: string }

export interface TrialExternalOpen {
  /** The kind of address, for example `https` or `obsidian`. */
  readonly type: string
  readonly host: string
}

/** A question before a window closes, with what is not saved. */
export type TrialLeave = Omit<LeaveAnswer, 'requestId'> & { readonly kind: 'close' | 'quit' }

/** Runs the real function that ends in an intercepted system call. */
export type TrialRealCalls = Readonly<Record<string, () => unknown>>

/** Waits, or ends early with the reason of the signal. */
function wait(delay: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done, failed) => {
    const cancel = () => {
      clearTimeout(timer)
      failed(new Error('Canceled'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel)
      done()
    }, delay)
    if (signal?.aborted) cancel()
    else signal?.addEventListener('abort', cancel, { once: true })
  })
}

/**
 * Lets a desktop test drive the simulated services of a trial. It exists in the main process only,
 * after the launch check has passed, and is never given to the page.
 */
export class TrialControl {
  readonly #calls = new Map<string, number>()
  readonly #waiting = new Map<string, number>()
  readonly #paused = new Map<string, { promise: Promise<void>; release: () => void }>()
  readonly #answers = new Map<string, Map<number, TrialAnswer>>()
  readonly #blocked = new Map<string, number>()
  readonly #opened: TrialExternalOpen[] = []
  readonly #shared: { title: string; url: string }[] = []
  readonly #leaves: TrialLeave[] = []

  constructor(
    readonly id: string,
    readonly realCalls: TrialRealCalls = {}
  ) {}

  /** Holds every following call of this name until `release`. */
  pause(name: TrialCall): void {
    if (this.#paused.has(name)) return
    let release = () => {}
    const promise = new Promise<void>((done) => (release = done))
    this.#paused.set(name, { promise, release })
  }

  release(name: TrialCall): void {
    this.#paused.get(name)?.release()
    this.#paused.delete(name)
  }

  /** Answers the given call of this name, or the next one. Calls are numbered from 1. */
  answer(name: TrialCall, answer: TrialAnswer, call = (this.#calls.get(name) ?? 0) + 1): void {
    const answers = this.#answers.get(name) ?? new Map<number, TrialAnswer>()
    answers.set(call, answer)
    this.#answers.set(name, answers)
  }

  /** How often each simulated service was called. */
  calls(): Readonly<Record<string, number>> {
    return Object.fromEntries(this.#calls)
  }

  /** How many calls of this name are held back now. */
  waiting(name: TrialCall): number {
    return this.#waiting.get(name) ?? 0
  }

  /** Refused system calls and page requests by class. All are 0 in a normal trial. */
  blocked(): Readonly<Record<string, number>> {
    return Object.fromEntries(this.#blocked)
  }

  opened(): readonly TrialExternalOpen[] {
    return [...this.#opened]
  }

  shared(): readonly { readonly title: string; readonly url: string }[] {
    return [...this.#shared]
  }

  /** Every question before a window closed. Answer it with `answer('leave', …)`. */
  leaves(): readonly TrialLeave[] {
    return [...this.#leaves]
  }

  /** One simulated call: counted, held back or delayed, and then answered. */
  async run<T>(
    name: TrialCall,
    delay: number,
    result: () => T | Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    const call = (this.#calls.get(name) ?? 0) + 1
    this.#calls.set(name, call)
    const paused = this.#paused.get(name)
    if (paused) await this.#hold(name, paused.promise, signal)
    else if (delay > 0 || signal?.aborted) await wait(delay, signal)
    const answer = this.#answers.get(name)?.get(call)
    if (!answer) return result()
    if ('error' in answer) throw new Error(answer.error)
    return answer.value as T
  }

  async #hold(name: TrialCall, released: Promise<void>, signal?: AbortSignal): Promise<void> {
    this.#waiting.set(name, this.waiting(name) + 1)
    try {
      await new Promise<void>((done, failed) => {
        const cancel = () => failed(new Error('Canceled'))
        if (signal?.aborted) cancel()
        signal?.addEventListener('abort', cancel, { once: true })
        void released.then(() => {
          signal?.removeEventListener('abort', cancel)
          done()
        })
      })
    } finally {
      this.#waiting.set(name, this.waiting(name) - 1)
    }
  }

  countBlocked(kind: string, amount = 1): void {
    this.#blocked.set(kind, (this.#blocked.get(kind) ?? 0) + amount)
  }

  recordOpen(open: TrialExternalOpen): void {
    this.#opened.push(open)
  }

  recordLeave({ kind, notes, settings, saving }: TrialLeave): void {
    this.#leaves.push({ kind, notes, settings, saving })
  }

  recordShare(request: { readonly title: string; readonly url: string }): void {
    this.#shared.push({ title: request.title, url: request.url })
  }
}
