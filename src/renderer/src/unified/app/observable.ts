/** A value outside React. `getSnapshot` returns the same reference until something changes. */
export interface Observable<T> {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => T
}

/** Fields decide for an object. A map is always replaced as a whole, so its identity decides. */
function isEqual<T extends object>(next: T, last: T): boolean {
  if (next === last) return true
  if (next instanceof Map) return false
  return (Object.keys(next) as (keyof T)[]).every((key) => next[key] === last[key])
}

/** Holds the last snapshot and tells listeners only when it changed. */
export class Published<T extends object> implements Observable<T> {
  private readonly listeners = new Set<() => void>()

  constructor(private value: T) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getSnapshot = (): T => this.value

  /** Takes the next value and returns the call that informs the listeners; null when it is equal. */
  readonly replace = (next: T): (() => void) | null => {
    if (isEqual(next, this.value)) return null
    this.value = next
    return () => {
      for (const listener of [...this.listeners]) listener()
    }
  }

  readonly publish = (next: T): void => this.replace(next)?.()
}
