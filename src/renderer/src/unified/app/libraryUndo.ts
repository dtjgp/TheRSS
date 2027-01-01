import type { LibraryChange } from '../../../../shared/library'
import type { UndoOutcome } from './undo'

/** One stored change that may be taken back. Its number names it everywhere. */
export interface Reversal {
  readonly changeId: string
  readonly change: LibraryChange
  /** Hears every attempt. Somebody who listens can offer the undo again beside the message. */
  readonly onUndo?: ((outcome: UndoOutcome) => void) | undefined
  /**
   * `offered`: never sent. `tried`: sent, and it can be sent again with the same number. `void`: the
   * number is never sent again; only reading can still tell whether the change was taken back.
   */
  readonly phase: 'offered' | 'tried' | 'void'
  /**
   * The generation in which it was sent first. A repeated request gets the answer of the first one,
   * so that answer proves nothing newer.
   */
  readonly since: number | null
  /** The result of the attempt on its way, the same for everybody who asks meanwhile. */
  readonly running: Promise<UndoOutcome> | null
}

/**
 * The changes that can still be taken back: the one that is offered, the one on its way, and those
 * that somebody shows beside the message after a failed attempt. Nothing else is kept, because a
 * change contains the text of a note.
 */
export class Reversals {
  private readonly entries = new Map<string, Reversal>()
  /** The change that the message and the menu command take back. */
  private offered: string | null = null

  readonly find = (changeId: string): Reversal | null => this.entries.get(changeId) ?? null

  get isRunning(): boolean {
    return [...this.entries.values()].some(({ running }) => running)
  }
  get voided(): readonly Reversal[] {
    return [...this.entries.values()].filter(({ phase, running }) => phase === 'void' && !running)
  }

  /** The new change takes the place of every other one; call `withdraw` before. */
  offer(change: Pick<Reversal, 'changeId' | 'change' | 'onUndo'>): void {
    this.offered = change.changeId
    this.entries.set(change.changeId, {
      ...{ ...change, phase: 'offered', since: null, running: null }
    })
  }

  /**
   * No earlier change is offered any more, and no number of one is sent again. `kept` is the change
   * whose own attempt had no answer: its number still tells what became of it.
   */
  withdraw(kept: string | null = null): void {
    if (this.offered !== kept) this.offered = null
    for (const { changeId, phase, running } of [...this.entries.values()]) {
      if (changeId === kept) continue
      if (phase === 'offered' && !running) this.entries.delete(changeId)
      else {
        this.set(changeId, { phase: 'void' })
        this.dropUnused(changeId)
      }
    }
  }

  begin(changeId: string, running: Promise<UndoOutcome>, since: number): void {
    this.set(changeId, { running, since: this.entries.get(changeId)?.since ?? since })
  }

  /** `void` for a number that the main process refused, before what is stored was read again. */
  end(changeId: string, outcome: UndoOutcome | 'void'): void {
    const old = this.entries.get(changeId)
    if (!old) return
    const isOver = outcome !== 'retry' && outcome !== 'void'
    if (this.offered === changeId && outcome !== 'retry') this.offered = null
    if (isOver) this.entries.delete(changeId)
    else {
      const isVoid = outcome === 'void' || old.phase === 'void'
      this.set(changeId, { phase: isVoid ? 'void' : 'tried', running: null })
      this.dropUnused(changeId)
    }
  }

  private set(changeId: string, change: Partial<Reversal>): void {
    const old = this.entries.get(changeId)
    if (old) this.entries.set(changeId, { ...old, ...change })
  }

  private dropUnused(changeId: string): void {
    const entry = this.entries.get(changeId)
    if (!entry || entry.running || this.offered === changeId) return
    const isShown = entry.onUndo !== undefined && entry.phase !== 'offered'
    if (!isShown) this.entries.delete(changeId)
  }
}
