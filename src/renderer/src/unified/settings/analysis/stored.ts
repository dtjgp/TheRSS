import { Published, type Observable } from '../../app/observable'

export interface StoredSnapshot<T> {
  /** `ready` stays when a later read fails; the status under the setting says so then. */
  readonly phase: 'loading' | 'ready' | 'failed'
  /** Null when nothing is stored, or nothing is known yet. */
  readonly value: T | null
}

/** What the main process has stored, as the page knows it. */
export interface Stored<T> extends Observable<StoredSnapshot<T>> {
  /** False when it cannot be read. */
  readonly read: () => Promise<boolean>
  /** The answer to a write. A read that was sent before it knows less. */
  readonly put: (value: T) => void
}

export function createStored<T>(load: () => Promise<T | null>): Stored<T> {
  const published = new Published<StoredSnapshot<T>>({ phase: 'loading', value: null })
  /** The newest read or answer decides what is shown. */
  let latest: Promise<boolean> | null = null
  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    put: (value) => {
      latest = Promise.resolve(true)
      published.publish({ phase: 'ready', value })
    },
    read: () => {
      const { phase, value: known } = published.getSnapshot()
      if (phase === 'failed') published.publish({ phase: 'loading', value: null })
      // A call that throws at once has failed, too.
      const read: Promise<boolean> = (async () => load())().then(
        (value) => {
          if (latest !== read) return latest!
          published.publish({ phase: 'ready', value })
          return true
        },
        () => {
          if (latest !== read) return latest!
          if (phase !== 'ready') published.publish({ phase: 'failed', value: known })
          return false
        }
      )
      return (latest = read)
    }
  }
}
