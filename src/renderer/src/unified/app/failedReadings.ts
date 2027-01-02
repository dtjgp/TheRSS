import type { WorkKey } from '../../../../shared/library'
import type { SurfaceId } from './navigator'
import { Published, type Observable } from './observable'

/** After this time the user is told why nothing can be saved. */
export const LONG_PAUSE_MS = 1000

const nameOf = (surface: SurfaceId | null, key: WorkKey) => `${surface ?? ''} ${key}`

export interface WritePause {
  readonly isOn: boolean
  readonly isLong: boolean
}

/**
 * Whether the library may be written, for everything that writes it. The first part are the works
 * that a page has open and could not read. Everything of the same page that marks such a work asks
 * here: the reader, the buttons and the menu of its row, and the menu commands. Another page has
 * its own readings. The second part is a pause of all writes on all pages.
 */
export interface FailedReadings extends Observable<ReadonlyMap<string, number>> {
  readonly has: (surface: SurfaceId | null, key: WorkKey) => boolean
  /** The work counts as unreadable until the returned function is called. */
  readonly add: (surface: SurfaceId | null, key: WorkKey) => () => void
  /** The saved text of a work is replaced now. A press meanwhile is not kept for later. */
  readonly pause: Observable<WritePause>
  /** The pause lasts until the returned function is called. There is one at a time. */
  readonly beginPause: () => () => void
}

export function createFailedReadings(): FailedReadings {
  const published = new Published<ReadonlyMap<string, number>>(new Map())
  const pause = new Published<WritePause>({ isOn: false, isLong: false })
  const change = (name: string, by: 1 | -1) => {
    const next = new Map(published.getSnapshot())
    const count = (next.get(name) ?? 0) + by
    if (count > 0) next.set(name, count)
    else next.delete(name)
    published.publish(next)
  }
  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    has: (surface, key) => published.getSnapshot().has(nameOf(surface, key)),
    add: (surface, key) => {
      const name = nameOf(surface, key)
      change(name, 1)
      return () => change(name, -1)
    },
    pause,
    beginPause: () => {
      pause.publish({ isOn: true, isLong: false })
      const timer = setTimeout(() => pause.publish({ isOn: true, isLong: true }), LONG_PAUSE_MS)
      return () => {
        clearTimeout(timer)
        pause.publish({ isOn: false, isLong: false })
      }
    }
  }
}
