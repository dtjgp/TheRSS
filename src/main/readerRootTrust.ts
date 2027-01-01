import { randomBytes } from 'node:crypto'
import type { ReaderSourceOrigin } from '../shared/readerWorkspace'

/** One verified folder at one configured path. Main process only: `identity` is a native file id. */
export interface ReaderRootCandidate {
  readonly root: string
  readonly identity: string
  readonly origin: ReaderSourceOrigin
  readonly configuredRoot: string
  readonly generation: number
}

export type ReaderRootVerdict =
  | { readonly trusted: true; readonly newlyConfirmed: boolean }
  | { readonly trusted: false; readonly confirmationToken?: string }

function sameCandidate(left: ReaderRootCandidate, right: ReaderRootCandidate): boolean {
  return (
    left.root === right.root &&
    left.identity === right.identity &&
    left.origin === right.origin &&
    left.configuredRoot === right.configuredRoot &&
    left.generation === right.generation
  )
}

/**
 * Process-lifetime trust in the folder behind each configured path. The first stable check pins a
 * folder; afterwards only an accepted one-time confirmation of an exact candidate moves the pin.
 * Pins are never evicted, because eviction would silently trust whatever is at the path next. At
 * most one confirmation is outstanding: the latest replacement that was observed. A confirmation
 * that is still being verified stays revocable: any request that sees another folder there, or
 * cannot verify the folder, voids it even when the accepted folder returns afterwards.
 */
export class ReaderRootTrust {
  /** `null` marks a path whose first check already raced with a replacement. */
  readonly #pins = new Map<string, string | null>()
  #pending: { readonly token: string; readonly candidate: ReaderRootCandidate } | null = null
  /** Spent confirmations whose folder is still being verified again. */
  readonly #confirming = new Set<ReaderRootCandidate>()

  /** Void every prompt and running confirmation that does not describe the folder just seen. */
  observe(candidate: ReaderRootCandidate): void {
    if (this.#pending && !sameCandidate(this.#pending.candidate, candidate)) this.#pending = null
    for (const accepted of this.#confirming) {
      if (!sameCandidate(accepted, candidate)) this.#confirming.delete(accepted)
    }
  }

  /** Call without an await after the final liveness check of the request. */
  evaluate(
    candidate: ReaderRootCandidate,
    preflightIdentity: string,
    accepted: ReaderRootCandidate | null
  ): ReaderRootVerdict {
    this.observe(candidate)
    const { root, identity } = candidate
    const pinned = this.#pins.get(root)
    if (preflightIdentity === identity) {
      const newlyConfirmed =
        pinned !== undefined &&
        pinned !== identity &&
        accepted !== null &&
        this.#confirming.has(accepted) &&
        sameCandidate(accepted, candidate)
      if (pinned === undefined || pinned === identity || newlyConfirmed) {
        this.#pins.set(root, identity)
        this.invalidate()
        return { trusted: true, newlyConfirmed }
      }
    } else if (pinned === undefined) {
      this.#pins.set(root, null)
    }
    if (pinned === identity) {
      this.invalidate()
      return { trusted: false }
    }
    this.#pending ??= { token: randomBytes(32).toString('hex'), candidate }
    return { trusted: false, confirmationToken: this.#pending.token }
  }

  /**
   * Spend a token synchronously. An unknown token leaves the current prompt intact. Every returned
   * candidate must be passed to `settle` once its verification has ended.
   */
  consume(token: string, generation: number): ReaderRootCandidate | null {
    const pending = this.#pending
    if (pending?.token !== token) return null
    this.#pending = null
    if (pending.candidate.generation !== generation) return null
    this.#confirming.add(pending.candidate)
    return pending.candidate
  }

  settle(accepted: ReaderRootCandidate): void {
    this.#confirming.delete(accepted)
  }

  /** Nothing accepted or offered earlier is known to describe the folder any more. */
  invalidate(): void {
    this.#pending = null
    this.#confirming.clear()
  }
}
