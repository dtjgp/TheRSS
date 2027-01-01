import type { LibraryApi, WorkKey, WorkRecord } from '../../../../shared/library'
import type { ServiceLibrary } from './library'
import { Published, type Observable } from './observable'

export interface WorkDetail {
  /** `failed`: nobody answered, or the library is not ready. The old record stays. */
  readonly phase: 'loading' | 'ready' | 'failed'
  /** Null when nothing is stored for the work, or while nothing is known. */
  readonly record: WorkRecord | null
  /** The last answer was a failure. It stays so while the work is read again. */
  readonly hasFailed: boolean
}

/** The versions, editions, notes and analyses of the works that are open. */
export interface WorkRecords extends Observable<ReadonlyMap<WorkKey, WorkDetail>> {
  /** Reads the work when nobody follows it yet, and after every change elsewhere, until the returned function is called. */
  readonly follow: (key: WorkKey) => () => void
  readonly read: (key: WorkKey) => void
  /** The daily reports are not used any more. This does not wait until the works are read again. */
  readonly dropEditions: () => void
}

const UNREAD: WorkDetail = { phase: 'loading', record: null, hasFailed: false }

export function createWorkRecords(
  api: LibraryApi | undefined,
  library: ServiceLibrary
): WorkRecords {
  const published = new Published<ReadonlyMap<WorkKey, WorkDetail>>(new Map())
  const followed = new Map<WorkKey, number>()
  /** The newest request for each work; an older answer has no meaning for the phase. */
  const requests = new Map<WorkKey, number>()
  let lastRequest = 0
  let { relist } = library.getSnapshot()
  const phaseOf = (key: WorkKey) => published.getSnapshot().get(key)?.phase

  const put = (key: WorkKey, change: Partial<WorkDetail>) => {
    const old = published.getSnapshot().get(key) ?? UNREAD
    published.publish(new Map(published.getSnapshot()).set(key, { ...old, ...change }))
  }
  const read = (key: WorkKey): void => {
    if (!api) return put(key, { phase: 'failed', hasFailed: true })
    const mine = ++lastRequest
    const isWanted = () => requests.get(key) === mine
    requests.set(key, mine)
    put(key, { phase: 'loading' })
    void library.readWork(key, isWanted).then((record) => {
      if (!isWanted()) return
      put(
        key,
        record === 'failed'
          ? { phase: 'failed', hasFailed: true }
          : { phase: 'ready', record, hasFailed: false }
      )
    })
  }
  library.subscribe(() => {
    const { relist: now, unverified } = library.getSnapshot()
    const isOld = now !== relist
    relist = now
    // Something newer than the shown notes can also be known without a change elsewhere.
    for (const key of followed.keys())
      if (isOld || (unverified.has(key) && phaseOf(key) === 'ready')) read(key)
  })

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    read,
    dropEditions: () => {
      for (const [key, { record }] of published.getSnapshot())
        if (record && record.editions.length > 0) put(key, { record: { ...record, editions: [] } })
    },
    follow: (key) => {
      const others = followed.get(key) ?? 0
      const release = library.keepNotes(key)
      followed.set(key, others + 1)
      // The parts of one reader follow the same work, and one answer is enough for all of them.
      if (others === 0 || phaseOf(key) === 'failed') read(key)
      return () => {
        const count = followed.get(key)! - 1
        if (count > 0) followed.set(key, count)
        else followed.delete(key)
        release()
      }
    }
  }
}
