import { useEffect, useRef } from 'react'
import type { LibraryEntry, WorkKey } from '../../../../../shared/library'
import { useObservable, useServices } from '../../app/services'
import { readList } from './readList'
import { MOST_NODES, type Peer } from './relations'
import { useRead, type ReadPhase } from './useRead'

/** Reads the first works of these projects into the library, so that related papers are known. */
export function useProjectWorks(projectIds: readonly string[] = []): {
  readonly phase: ReadPhase
  /** Reads all of them again, also when nothing else changed. */
  readonly retry: () => void
} {
  const { library } = useServices()
  // The numbers decide, not the array, which the caller can make again for every render.
  return useRead(projectIds.join(' '), async (isWanted) => {
    await Promise.all(projectIds.map((projectId) => readList(library, { projectId }, isWanted)))
  })
}

/** More than are shown, so that some can leave the project before the lists are read again. */
const WANTED = 2 * MOST_NODES
/** Dismissed works are in no list of a project, so theirs is searched, but not without end. */
const MOST_PAGES = 20

const NONE: readonly Peer[] = []

/** What the lists name as other works of these projects. Their states can have changed since. */
export function useProjectPeers(
  key: WorkKey,
  projectIds: readonly string[]
): {
  readonly phase: ReadPhase
  readonly peers: readonly Peer[]
  /** The dismissed works have more pages than were read. */
  readonly isPartial: boolean
  readonly retry: () => void
} {
  const { library } = useServices()
  const { works } = useObservable(library)
  const what = projectIds.length === 0 ? '' : JSON.stringify([key, projectIds])
  const { phase, value, retry } = useRead(what, async (isWanted) => {
    const found = new Map<WorkKey, Peer>()
    const add = (entry: LibraryEntry) => {
      const { key: other } = entry.state
      if (other !== key && !found.has(other)) found.set(other, { entry })
    }
    const lists = await Promise.all(
      projectIds.map((projectId) => readList(library, { projectId }, isWanted))
    )
    for (const list of lists) if (list !== 'expired') list.entries.forEach(add)
    let cursor: string | null = null
    let pages = 0
    do {
      if (found.size >= WANTED || !isWanted()) break
      const page = await readList(library, 'dismissed', isWanted, cursor)
      if (page === 'expired') throw new Error('The list has changed')
      page.entries
        .filter(({ state }) => projectIds.some((id) => state.projectIds.includes(id)))
        .forEach(add)
      cursor = page.next
      pages += 1
    } while (cursor !== null && pages < MOST_PAGES)
    return { peers: [...found.values()], isPartial: cursor !== null && found.size < WANTED }
  })
  const peers = value?.peers ?? NONE

  // A work that was put into a project here is in no list that was read before.
  const known = new Set(peers.map(({ entry }) => entry.state.key))
  const missing =
    phase !== 'ready' || peers.length >= WANTED
      ? ''
      : [...works]
          .filter(([other, state]) => {
            const isPeer = projectIds.some((id) => state.projectIds.includes(id))
            return isPeer && other !== key && !known.has(other)
          })
          .map(([other]) => other)
          .join(' ')
  const asked = useRef('')
  useEffect(() => {
    if (missing === '' || missing === asked.current) return
    // Once for the same works: a list that still does not have them will not have them later.
    asked.current = missing
    retry()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `retry` is new in each render
  }, [missing])
  return { phase, peers, isPartial: value?.isPartial ?? false, retry }
}
