import type {
  LibraryEntry,
  LibraryListRequest,
  LibraryPage,
  WorkKey,
  WorkState
} from '../../../../shared/library'
import type { LlmWikiLibraryStatus } from '../../../../shared/llmWikiLibrary'

export type WorkView = LibraryListRequest['view']
export type WorkFilters = Pick<LibraryListRequest, 'type' | 'wiki'>
/** The list is the panel of the tabs of the library. A project has no tabs. */
export const TAB_PANEL = 'tr-library-list'
export const NO_FILTERS: WorkFilters = { type: 'all', wiki: 'all' }

/** The rows of a list that were read, and how many are still to come. */
export interface ReadRows {
  /** Also the rows that have left the list since. They come back when their write fails. */
  readonly rows: readonly LibraryEntry[]
  /** The works that are not read yet. */
  readonly rest: { readonly all: number; readonly others: number }
  readonly next: string | null
  /** An open work that the list does not have any more. It stays until its reader closes. */
  readonly extra: WorkKey | null
}

export const NO_ROWS: ReadRows = { rows: [], rest: { all: 0, others: 0 }, next: null, extra: null }

type Test = (entry: LibraryEntry) => boolean

export const keyOf = (entry: LibraryEntry): WorkKey => entry.state.key
const isOther: Test = ({ itemKind }) => itemKind !== 'paper'

/** The same condition as in `src/core/storage/library/lists.ts`, for what changed since. */
export function belongs(
  view: WorkView,
  { marks, projectIds, analysisCount }: Pick<WorkState, 'marks' | 'projectIds' | 'analysisCount'>
): boolean {
  if (view === 'dismissed') return marks.dismissed
  if (marks.dismissed) return false
  if (view === 'analyzed') return analysisCount > 0
  return typeof view === 'object' ? projectIds.includes(view.projectId) : marks[view]
}

/** Adds the next page. The rest is unknown until `withRest`. */
export function addRows(
  { rows: earlier, extra }: ReadRows,
  { entries, next }: Pick<LibraryPage, 'entries' | 'next'>
): ReadRows {
  const isFound = entries.some((entry) => keyOf(entry) === extra)
  const kept = isFound ? earlier.filter((entry) => keyOf(entry) !== extra) : earlier
  const known = new Set(kept.map(keyOf))
  return {
    rows: [...kept, ...entries.filter((entry) => !known.has(keyOf(entry)))],
    rest: NO_ROWS.rest,
    next,
    extra: isFound ? null : extra
  }
}

/** How many works are still to come. `isCounted` says of a row whether `counts` have it. */
export function withRest(
  read: ReadRows,
  counts: Pick<LibraryPage, 'total' | 'others'>,
  isCounted: Test
): ReadRows {
  const counted = read.rows.filter((entry) => keyOf(entry) !== read.extra && isCounted(entry))
  const restOf = (total: number, rows: number) =>
    read.next === null ? 0 : Math.max(0, total - rows)
  return {
    ...read,
    rest: {
      all: restOf(counts.total, counted.length),
      others: restOf(counts.others, counted.filter(isOther).length)
    }
  }
}

/** The status is newer or older than the filter that chose the row, so one of the two is wrong. */
export const contradicts = (
  wiki: WorkFilters['wiki'],
  status: LlmWikiLibraryStatus['status']
): boolean =>
  wiki === 'recorded'
    ? status !== 'recorded' && status !== 'unavailable'
    : wiki === 'other' && status === 'recorded'

/** A row that has to be read: the first of these works that the list still has. */
export interface Goal {
  readonly keys: readonly WorkKey[]
  /** So many visible rows behind it are needed as well. */
  readonly after: number
}

/** Without a work its nearest neighbours of the last reading take its place. */
export function goalOf(
  key: WorkKey,
  before: readonly LibraryEntry[],
  first: 'earlier' | 'later',
  after = 0
): Goal {
  const keys = before.map(keyOf)
  const index = keys.indexOf(key)
  if (index < 0) return { keys: [key], after }
  const earlier = keys.slice(0, index).reverse()
  const later = keys.slice(index + 1)
  return {
    keys: [key, ...(first === 'earlier' ? [...earlier, ...later] : [...later, ...earlier])],
    after
  }
}

/** How many of the rows are needed. Null: read on, because a later page can have what is missing. */
export function rowsFor(
  goals: readonly Goal[],
  { rows, next, extra }: Pick<ReadRows, 'rows' | 'next' | 'extra'>,
  isExpected: (key: WorkKey) => boolean,
  isIn: Test
): number | null {
  const places = new Map(rows.map((entry, place) => [keyOf(entry), place]))
  /** How many rows it takes: more than there are when something is missing. */
  const endOf = (place: number, after: number) => {
    if (after === 0) return place + 1
    const behind = rows.flatMap((entry, at) =>
      at > place && keyOf(entry) !== extra && isIn(entry) ? [at] : []
    )
    return (behind[after - 1] ?? rows.length) + 1
  }
  let needed = 0
  for (const { keys, after } of goals) {
    const found = keys.find((key) => places.has(key) || (next !== null && isExpected(key)))
    if (found === undefined) continue
    const end = endOf(places.get(found) ?? rows.length, after)
    if (end > rows.length && next !== null) return null
    needed = Math.max(needed, Math.min(end, rows.length))
  }
  return needed
}

/** Puts an open work back that a new reading of the list did not find, beside its old neighbour. */
export function keepOpen(
  read: ReadRows,
  before: readonly LibraryEntry[],
  openKey: WorkKey
): ReadRows {
  const index = before.findIndex((entry) => keyOf(entry) === openKey)
  if (index < 0 || read.rows.some((entry) => keyOf(entry) === openKey)) return read
  const places = new Map(read.rows.map((entry, place) => [keyOf(entry), place]))
  const placeOf = (entry: LibraryEntry | undefined) => entry && places.get(keyOf(entry))
  const isThere: Test = (entry) => places.has(keyOf(entry))
  const earlier = placeOf(before.slice(0, index).findLast(isThere))
  const later = placeOf(before.slice(index + 1).find(isThere))
  const place = earlier === undefined ? later : earlier + 1
  // Far from its neighbours it has no place, and the reader leads nowhere.
  if (place === undefined && read.rows.length > 0) return read
  return { ...read, rows: read.rows.toSpliced(place ?? 0, 0, before[index]!), extra: openKey }
}

export interface ShownRows {
  readonly rows: readonly LibraryEntry[]
  /** The same rows with the open work, also when its row has left. Its reader leads on from here. */
  readonly order: readonly LibraryEntry[]
  /** How many of the rows are in the list. The open one can be there only until it closes. */
  readonly count: number
  readonly total: number
  readonly others: number
}

/**
 * What is on screen now: the rows that still belong to the list. The row of the open work stays
 * until its reader closes, unless `leavesAtOnce`.
 */
export function shownRows(
  { rows, rest, extra }: ReadRows,
  isIn: Test,
  openKey: WorkKey | null,
  leavesAtOnce = false
): ShownRows {
  const inList = rows.filter((entry) => keyOf(entry) !== extra && isIn(entry))
  const known = new Set(inList)
  const order = rows.filter((entry) => known.has(entry) || keyOf(entry) === openKey)
  return {
    rows: leavesAtOnce ? inList : order,
    order,
    count: inList.length,
    total: rest.all + inList.length,
    others: rest.others + inList.filter(isOther).length
  }
}

/** The step from the last row, while the next page is not there yet. */
export const NEXT_PAGE = 'next-page'
export interface Steps {
  readonly previous: WorkKey | null
  readonly next: WorkKey | typeof NEXT_PAGE | null
}

/** Where the reader leads. Without a place of its work in the list nobody knows what is beside it. */
export function stepsOf(
  orderKeys: readonly WorkKey[],
  openKey: WorkKey | null,
  hasNextPage: boolean
): Steps {
  const at = openKey === null ? -1 : orderKeys.indexOf(openKey)
  if (at < 0) return { previous: null, next: null }
  return {
    previous: orderKeys[at - 1] ?? null,
    next: orderKeys[at + 1] ?? (hasNextPage ? NEXT_PAGE : null)
  }
}
