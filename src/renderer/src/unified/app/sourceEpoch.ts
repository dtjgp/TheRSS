/**
 * Counts how often the folder of the reports became another one. Every change starts a new epoch,
 * also the one back to an earlier folder, so a late answer of an older epoch can be told apart.
 */
export class SourceEpoch {
  private scope: string | null = null
  private epoch = 0
  private readonly listeners = new Set<() => void>()

  get sourceEpoch(): number {
    return this.epoch
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly syncScope = (scope: string | null): void => {
    if (this.scope === scope) return
    this.scope = scope
    this.epoch++
    this.listeners.forEach((listener) => listener())
  }
}
