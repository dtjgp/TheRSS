import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LibraryEntry, LibraryPage, WorkKey, WorkState } from '../../../../shared/library'
import type { LibrarySnapshot } from '../app/library'
import { useObservable, useServices } from '../app/services'
import { useSurface } from '../app/surface'
import { wikiFolderOf } from '../settings/connections/wikiFolder'
import { goalAfter, isGivenUp, startAgain, type ReadingGoal } from './readingGoal'
import {
  addRows,
  belongs,
  goalOf,
  keepOpen,
  keyOf,
  NO_ROWS,
  rowsFor,
  shownRows,
  withRest,
  type Goal,
  type ReadRows,
  type ShownRows,
  type WorkFilters,
  type WorkView
} from './workRows'

interface Loaded extends ReadRows {
  /** The view, the filters and the wiki that the rows belong to. */
  readonly name: string
  /** The view and the filters alone, which only the user changes. */
  readonly choice: string
  /**
   * The rows of the same choice from an earlier wiki. They are no results any more and are never
   * shown. They only say how much the user had read and where they were.
   */
  readonly past: readonly LibraryEntry[]
  readonly phase: 'loading' | 'ready' | 'failed'
  /** The read of the next page; the rows stay while it runs and after it failed. */
  readonly more: 'idle' | 'loading' | 'failed'
  /** Whether the pages behind these rows are searched for the open work. */
  readonly locating: 'idle' | 'running' | 'failed'
  /** An open work that is in this view, but not in the whole list: it does not fit the filters. */
  readonly missing: WorkKey | null
  /** The rows could not be read again, and they can be older than the library. */
  readonly isStale: boolean
  /** They are read again, and that is not done with the first page. */
  readonly isChecking: boolean
  /** False: the filter for the wiki has no effect. */
  readonly wikiReadable: boolean
  /** Grows with every reading from the start. */
  readonly build: number
  /** What was known when the works were counted, which every page does. */
  readonly seen: LibrarySnapshot | null
  /** Their writes were on the way then, and nobody knows whether they were counted. */
  readonly doubts: readonly WorkKey[]
}

/** What the list must have when it was read. */
export interface Wanted {
  readonly open: LibraryEntry | null
  /** The row at the top and the one with the focus. */
  readonly place: readonly WorkKey[]
}

type Hidden =
  'choice' | 'past' | 'rows' | 'rest' | 'extra' | 'missing' | 'isChecking' | 'seen' | 'doubts'
export interface WorkPages extends Omit<ShownRows, 'total'>, Omit<Loaded, Hidden> {
  /** Null while it is not certain, like `others`: old rows can stay without a number. */
  readonly total: number | null
  /** The view and the filters. Another wiki is no other list for the user. */
  readonly name: string
  /** The open work does not fit the filters. That is certain. */
  readonly isMissing: boolean
  /** Reads on behind the last row, or behind the open work when its reader wants the next one. */
  readonly readMore: (readerKey: WorkKey | null) => void
  readonly readAgain: () => void
  /** Searches for the open work again after that has failed. */
  readonly locate: () => void
}

const nothing = (name: string, choice: string, past: Loaded['past'] = []): Loaded => ({
  ...{ ...NO_ROWS, name, choice, past },
  phase: 'loading',
  more: 'idle',
  locating: 'idle',
  missing: null,
  isStale: false,
  isChecking: false,
  wikiReadable: true,
  build: 0,
  seen: null,
  doubts: []
})
/** What is left of a list for the reading that takes its place. */
const pastOf = ({ phase, rows, extra, past }: Loaded): Loaded['past'] =>
  phase === 'ready' ? rows.filter((entry) => keyOf(entry) !== extra) : past

/** The user wants to see more than the row `after`. It stays so until that is there. */
interface WantedMore {
  readonly name: string
  readonly after: WorkKey | null
  /** The reader of `after` asked. Without that reader, or after a failure, nobody waits for it. */
  readonly isOfReader: boolean
}

/** So many answers in a row can be too old before it is a failure. */
const MOST_REFUSALS = 5

/**
 * The works without a row that left the list since it was counted. After an undo or a change by
 * somebody else a work can also have come back.
 */
function movedSince(
  seen: LibrarySnapshot,
  { works, relist }: Pick<LibrarySnapshot, 'works' | 'relist'>,
  { rows, extra }: ReadRows,
  viewName: string
): WorkKey[] {
  if (works === seen.works) return []
  const view = JSON.parse(viewName) as WorkView
  const loaded = new Set(rows.map(keyOf).filter((key) => key !== extra))
  const isMoved = (key: WorkKey, now: WorkState) => {
    const then = seen.works.get(key)
    if (!then || then === now || loaded.has(key)) return false
    const wasIn = belongs(view, then)
    return wasIn !== belongs(view, now) && (wasIn || relist !== seen.relist)
  }
  return [...works].flatMap(([key, now]) => (isMoved(key, now) ? [key] : []))
}

/**
 * The rows of one view, read page by page. They are read again when the page is shown again and
 * when old rows may have come back.
 */
export function useWorkPages(
  view: WorkView,
  { type, wiki }: WorkFilters,
  openKey: WorkKey | null,
  wanted: () => Wanted
): WorkPages {
  const { library } = useServices()
  const { active } = useSurface()
  const { relist, generation, status, works, writing } = useObservable(library)
  const isReady = status?.phase === 'ready'
  const viewName = JSON.stringify(view)
  // With this filter, the works of an earlier wiki are no result, like those of other filters.
  const { round } = useObservable(wikiFolderOf(useServices()))
  const choice = JSON.stringify([view, type, wiki])
  const name = wiki === 'all' ? choice : JSON.stringify([choice, round])
  const [loaded, setLoaded] = useState(() => nothing(name, choice))
  const shown =
    loaded.name === name
      ? loaded
      : nothing(name, choice, loaded.choice === choice ? pastOf(loaded) : [])
  const latest = useRef({ shown, wanted })
  useLayoutEffect(() => {
    latest.current = { shown, wanted }
  })
  const running = useRef(0)
  const builds = useRef(0)
  /** Rows that were seen outside the list. One that is back can have another place there. */
  const left = useRef(new Set<WorkKey>())
  /** The open work was outside the view, or perhaps was, since the list was begun. */
  const hasLeft = useRef(false)
  const wantedMore = useRef<WantedMore | null>(null)
  /** Null when the last reading has come to its end. */
  const unfinished = useRef<ReadingGoal | null>(null)
  const forgetReader = () => {
    if (wantedMore.current?.isOfReader) wantedMore.current = null
  }
  // Another open work is another goal, also when no list was read for it.
  useLayoutEffect(() => {
    unfinished.current = null
    forgetReader()
  }, [openKey])
  useEffect(() => {
    if (!active) forgetReader()
  }, [active])
  /** The rows on screen are being replaced, so the next page must not follow them. */
  const isRenewing = useRef(false)

  /** By what the library knows at this moment. */
  const isInNow = useCallback(
    (entry: LibraryEntry) =>
      belongs(
        JSON.parse(viewName) as WorkView,
        library.getSnapshot().works.get(keyOf(entry)) ?? entry.state
      ),
    [library, viewName]
  )

  /**
   * Reads on from the rows that are there, or from the start, until there are `least` rows, the
   * open work and the place of the user. New rows are shown as soon as there are enough of them,
   * and the search goes on behind them. Old rows stay until all the others can take their place.
   */
  const read = useCallback(
    async (from: Loaded | null, least: number): Promise<void> => {
      const mine = ++running.current
      const { relist: since, generation: started } = library.getSnapshot()
      // After an undo or a change by somebody else the next reading follows at once.
      const isMine = () => running.current === mine && library.getSnapshot().relist === since
      const view = JSON.parse(viewName) as WorkView
      if (wantedMore.current?.name !== name) wantedMore.current = null
      const after = wantedMore.current?.after ?? null
      const openEntry = latest.current.wanted().open
      // A request for more rows begins its own count, and its end changes nothing here.
      const id = JSON.stringify([name, openEntry && keyOf(openEntry)])
      let goal = goalAfter(unfinished.current, id, started)
      const keepGoal = (next: ReadingGoal) => {
        goal = next
        unfinished.current = next
        if (isGivenUp(next)) throw new Error('The list changes all the time')
      }
      // After a change of the filters these are no rows.
      let before = latest.current.shown
      let known = new Map(before.rows.map((entry) => [keyOf(entry), entry]))
      let hasOldRows = from === null && before.phase === 'ready'
      /** The part that is on screen already; the search goes on behind it. */
      let first: Loaded | null = null
      /** One for each page, so that no more is shown than what is needed. */
      let parts: Loaded[] = from ? [from] : []
      let wikiReadable = from?.wikiReadable ?? true
      let build = from?.build ?? 0
      let last: LibraryPage | null = null
      let refusals = 0

      const change = (next: (current: Loaded) => Loaded) =>
        setLoaded((current) => (current.name === name ? next(current) : current))
      const markChecking = () =>
        change((current) => (current.isChecking ? current : { ...current, isChecking: true }))
      const openNow = () => latest.current.wanted().open
      /** With a write on its way, the library can have it outside although it is shown inside. */
      const isOpenOut = () => {
        const open = openNow()
        const isWriting = open !== null && library.getSnapshot().writing.has(keyOf(open))
        return open !== null && (isWriting || !isInNow(open))
      }
      if (from === null) hasLeft.current = isOpenOut()
      const beginAgain = () => {
        hasLeft.current = isOpenOut()
        before = latest.current.shown
        known = new Map(before.rows.map((entry) => [keyOf(entry), entry]))
        hasOldRows = before.phase === 'ready'
        if (hasOldRows) {
          isRenewing.current = true
          markChecking()
        }
        from = null
        first = null
        parts = []
      }
      const goals = (): Goal[] => {
        const { open, place } = latest.current.wanted()
        const rows = before.phase === 'ready' ? before.rows : before.past
        const had = new Set(rows.map(keyOf))
        return [
          ...(open ? [goalOf(keyOf(open), rows, 'earlier')] : []),
          ...place.filter((key) => had.has(key)).map((key) => goalOf(key, rows, 'later'))
        ]
      }
      const goalOfMore = () => (after === null ? [] : [goalOf(after, before.rows, 'earlier', 1)])
      const isExpected = (key: WorkKey) => {
        const open = openNow()
        const entry = open !== null && keyOf(open) === key ? open : known.get(key)
        return entry !== undefined && isInNow(entry)
      }
      /** The open work, if this is the whole list and only the filters can be why it is not here. */
      const absentFrom = ({ rows, next }: ReadRows): WorkKey | null => {
        const open = openNow()
        if (open === null || next !== null) return null
        // It was in this very list, so it fits the filters.
        if (known.has(keyOf(open)) && before.extra !== keyOf(open)) return null
        const { writing } = library.getSnapshot()
        if (writing.has(keyOf(open)) || !isInNow(open)) return null
        return rows.some((entry) => keyOf(entry) === keyOf(open)) ? null : keyOf(open)
      }
      const countRefusal = () => {
        refusals += 1
        if (refusals > MOST_REFUSALS) throw new Error('The library changes all the time')
      }
      /** With the newest numbers, which came with the last page. */
      const show = (part: Loaded, locating: Loaded['locating'], missing: WorkKey | null = null) => {
        const { seen, doubts: writes, extra } = parts.at(-1)!
        let read: ReadRows = { ...part, extra }
        let { doubts } = part
        if (last) {
          const { writing } = library.getSnapshot()
          // A write that is on its way has perhaps not reached the library, which then counts it.
          read = withRest(read, last, (entry) => isInNow(entry) || writing.has(keyOf(entry)))
          // The last page also counted the rows that it has, if they are shown.
          const certain = new Set(last.entries.map(keyOf))
          for (const { state } of parts.at(-1)!.rows.slice(part.rows.length))
            certain.delete(state.key)
          doubts = writes.filter((key) => !certain.has(key))
        }
        if (from === null && !first) {
          build = ++builds.current
          left.current.clear()
          isRenewing.current = false
          const open = openNow()
          if (open) read = keepOpen(read, before.rows, keyOf(open))
        }
        wantedMore.current = null
        const next: Loaded = { ...part, ...read, build, seen, doubts, phase: 'ready' }
        const isDone = { more: 'idle', isStale: false, isChecking: false } as const
        setLoaded({ ...next, ...isDone, locating, missing })
      }

      try {
        keepGoal(goal)
        /** These rows were compared with the newest state of the open work. */
        let compared: Loaded | null = null
        for (;;) {
          const part = parts.at(-1)
          const isEnough = (rows: ReadRows) =>
            rows.next === null ||
            (shownRows(rows, isInNow, null).count >= least &&
              rowsFor(goalOfMore(), rows, isExpected, isInNow) !== null)
          if (part && isEnough(part)) {
            const needed = rowsFor(goals(), part, isExpected, isInNow)
            const absent = needed === null ? null : absentFrom(part)
            if (needed !== null && (absent === null || compared === part)) {
              const start = first ? parts.indexOf(first) : 0
              const isWhole = (rows: ReadRows) => isEnough(rows) && rows.rows.length >= needed
              show(parts.slice(start).find(isWhole) ?? part, 'idle', absent)
              unfinished.current = null
              return
            }
            if (hasOldRows) markChecking()
            else if (!first) {
              show(part, 'running')
              first = part
            }
            if (absent !== null) {
              if (hasLeft.current) {
                keepGoal(startAgain(goal))
                beginAgain()
                continue
              }
              const state = await library.read('states', (api) => api.states([absent]), isMine)
              if (!isMine()) return
              if (state === 'failed') throw new Error('The library is not open')
              if (state === 'refused') countRefusal()
              else compared = part
              continue
            }
          }
          const request = {
            view,
            type,
            wiki: wikiReadable ? wiki : 'all',
            cursor: part?.next ?? null
          } as const
          const result = await library.read(
            `list:${JSON.stringify(request)}`,
            (api) => api.list(request),
            isMine
          )
          if (!isMine()) return
          if (result === 'failed') throw new Error('The library is not open')
          if (result === 'refused') {
            countRefusal()
            continue
          }
          refusals = 0
          const page = result.value
          if (page === 'expired') {
            keepGoal(startAgain(goal))
            beginAgain()
            continue
          }
          if (!page.wikiReadable && request.wiki !== 'all') {
            beginAgain()
            wikiReadable = false
            continue
          }
          const seen = library.getSnapshot()
          const added = addRows(part ?? NO_ROWS, page)
          const read = new Set(added.rows.map(keyOf))
          // Two choices in a row can show a work in the view while the library has it outside.
          const isDoubtful = (key: WorkKey) => {
            const state = seen.works.get(key)
            const isOutside = state !== undefined && !belongs(view, state)
            return left.current.has(key) || isOutside || !read.has(key) || added.extra === key
          }
          last = page
          parts.push({
            ...(part ?? nothing(name, choice)),
            ...added,
            seen,
            doubts: [...seen.writing].filter(isDoubtful),
            wikiReadable: request.wiki === wiki && page.wikiReadable
          })
        }
      } catch {
        if (!isMine()) return
        forgetReader()
        change((current) => {
          const locating = current.locating === 'running' ? 'failed' : current.locating
          if (first) return { ...current, locating: 'failed' }
          const more = current.more === 'loading' ? 'failed' : current.more
          if (hasOldRows) return { ...current, more, locating, isStale: true, isChecking: false }
          return from
            ? { ...current, more, locating }
            : { ...nothing(name, choice, before.past), phase: 'failed' }
        })
      }
    },
    [library, name, choice, viewName, type, wiki, isInNow]
  )

  const readAgain = useCallback(() => {
    const { shown: before } = latest.current
    const { past } = before
    if (before.phase !== 'ready') setLoaded(nothing(name, choice, past))
    const rows = before.phase === 'ready' ? before : { ...NO_ROWS, rows: past }
    const { count } = shownRows(rows, isInNow, null)
    isRenewing.current = true
    void read(null, count + (wantedMore.current?.name === name ? 1 : 0))
  }, [read, name, choice, isInNow])

  useEffect(() => {
    if (isReady && active) readAgain()
    else unfinished.current = null
    // Nothing that was asked for before may be shown afterwards.
    return () => {
      running.current += 1
    }
  }, [readAgain, relist, isReady, active])

  const openState = openKey === null ? undefined : works.get(openKey)
  // While a write is on its way, nobody knows.
  const isOpenIn =
    openKey !== null && openState !== undefined && !writing.has(openKey) && belongs(view, openState)
  const isIn = (entry: LibraryEntry) => belongs(view, works.get(keyOf(entry)) ?? entry.state)
  useEffect(() => {
    for (const entry of shown.rows) if (!isIn(entry)) left.current.add(keyOf(entry))
    if (openKey !== null && !isOpenIn) hasLeft.current = true
  })

  const { seen, doubts } = shown
  // The loaded rows are always counted. While there are such works, no number is certain.
  const uncounted = useMemo(
    () => [...doubts, ...(seen ? movedSince(seen, { works, relist }, shown, viewName) : [])],
    [doubts, seen, works, relist, shown, viewName]
  )
  const isSettled =
    active &&
    seen?.relist === relist &&
    uncounted.length > 0 &&
    !uncounted.some((key) => writing.has(key))
  useEffect(() => {
    if (isSettled) readAgain()
  }, [isSettled, readAgain])

  // A restored work leaves the dismissed ones at once, although its reader stays.
  const list = shownRows(shown, isIn, openKey, view === 'dismissed')
  const { missing } = shown
  const isLocated = shown.extra !== openKey && shown.rows.some((entry) => keyOf(entry) === openKey)
  /** The list was read while the work seemed to have left, but it is in the view. */
  const isUnsearched =
    active &&
    isReady &&
    isOpenIn &&
    missing !== openKey &&
    shown.phase === 'ready' &&
    shown.locating === 'idle' &&
    shown.more !== 'loading' &&
    !shown.isStale &&
    !shown.isChecking &&
    seen?.relist === relist &&
    !isLocated
  const search = useCallback(() => {
    const { shown: before } = latest.current
    // After a failure its notice stays until the work is found.
    if (before.locating === 'idle') setLoaded({ ...before, locating: 'running' })
    if (isRenewing.current || hasLeft.current) readAgain()
    else void read(before, shownRows(before, isInNow, null).count)
  }, [read, readAgain, isInNow])
  useEffect(() => {
    if (isUnsearched) search()
  }, [isUnsearched, search])

  const readMore = (readerKey: WorkKey | null) => {
    if (shown.phase !== 'ready' || shown.next === null) return
    // The step of the reader takes the place of a request that ends before the row it needs.
    if (shown.more === 'loading' && (readerKey === null || wantedMore.current?.isOfReader)) return
    setLoaded({ ...shown, more: 'loading' })
    unfinished.current = null
    const last = shownRows(shown, isIn, null).rows.at(-1)
    const after = readerKey ?? (last ? keyOf(last) : null)
    wantedMore.current = { name, after, isOfReader: readerKey !== null }
    // Its place in the list of the library is another one now.
    const isMoved = shown.rows.some((entry) => left.current.has(keyOf(entry)) && isIn(entry))
    void read(isMoved || isRenewing.current ? null : shown, list.count + 1)
  }
  const locate = () => {
    if (shown.locating !== 'failed') return
    unfinished.current = null
    search()
  }
  const retry = () => {
    unfinished.current = null
    readAgain()
  }
  const { phase, next, more, isStale, isChecking, wikiReadable, build } = shown
  const isCertain =
    isReady &&
    phase === 'ready' &&
    !isStale &&
    !isChecking &&
    seen?.generation === generation &&
    uncounted.length === 0
  return {
    ...list,
    total: isCertain ? list.total : null,
    name: choice,
    phase,
    next,
    more,
    // A work that has left is not looked for.
    locating: shown.locating === 'failed' && !isOpenIn ? 'idle' : shown.locating,
    isMissing: isOpenIn && missing === openKey,
    isStale,
    wikiReadable,
    build,
    readMore,
    readAgain: retry,
    locate
  }
}
