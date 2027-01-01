import type {
  LibraryEntry,
  LibrarySearch,
  SearchHit,
  SearchPlace,
  WorkKey,
  WorkState
} from '../../../../shared/library'
import { resultCopy, searchDay } from '../copy/search'
import { paperNumber } from '../copy/common'
import type { IconName } from '../icons/paths'
import { excerptText } from '../paper/notes/noteCategories'
import { workTitle } from '../paper/subject'
import { rowOf } from './searchController'

export interface DescribedRow {
  readonly title: string
  readonly line: string
  readonly icon: IconName
}

const SEPARATOR = ' · '

/** Why a work is in the library. A saved one needs no other reason. */
function reasonsOf({ marks, projectIds, noteCount }: WorkState, isNoteFound: boolean): string[] {
  if (marks.saved) return [resultCopy.saved]
  return [
    ...(marks.queued ? [resultCopy.queued] : []),
    ...(marks.read ? [resultCopy.read] : []),
    ...(projectIds.length > 0 ? [resultCopy.inProject] : []),
    ...(noteCount > 0 && !isNoteFound ? [resultCopy.hasNotes] : [])
  ]
}

/** All places that were found: first the state, then the reports and searches with their day. */
function placesLine(state: WorkState, found: readonly SearchPlace[]): string {
  const has = (group: SearchPlace['group']) => found.some((place) => place.group === group)
  const dates = (isWanted: (place: SearchPlace) => boolean) =>
    found.flatMap((place) => (place.date !== null && isWanted(place) ? [place.date] : []))
  // A work of the library can be found by the title that a report gave it.
  const daily = dates(({ group, weekly }) => group !== 'results' && !weekly)
  const weekly = dates((place) => place.weekly)
  const results = dates(({ group }) => group === 'results')
  return resultCopy.places([
    ...(has('saved') || has('other') ? reasonsOf(state, has('notes')) : []),
    ...(daily.length > 0 ? [resultCopy.daily(daily)] : []),
    ...weekly.map(resultCopy.weekly),
    ...results.map(resultCopy.results),
    ...(has('notes') ? [resultCopy.inNotes] : []),
    ...(has('analyses') ? [resultCopy.analysis] : [])
  ])
}

const entryOf = (hit: SearchHit): LibraryEntry | null => (hit.kind === 'project' ? null : hit.entry)

function iconOf(hit: SearchHit): IconName {
  if (hit.kind === 'project') return 'folder'
  if (hit.kind === 'note') return 'description'
  return hit.entry?.itemKind === 'repository' ? 'code' : 'article'
}

function describe(hit: SearchHit, works: ReadonlyMap<WorkKey, WorkState>): DescribedRow {
  const icon = iconOf(hit)
  if (hit.kind === 'project') {
    const { name, count } = hit.project
    return { title: name, line: resultCopy.project(count), icon }
  }
  const { entry } = hit
  const state = entry && (works.get(entry.state.key) ?? entry.state)
  const text =
    hit.kind === 'note'
      ? resultCopy.note(excerptText(hit.excerpt))
      : hit.kind === 'work' && state
        ? placesLine(state, hit.found)
        : resultCopy.analysis
  const line = [text, state?.marks.dismissed && resultCopy.dismissed]
  return { title: workTitle(entry), line: line.filter(Boolean).join(SEPARATOR), icon }
}

/** Eight digits that depend only on the row and on `part` (FNV-1a, 32 bits). */
function digits(row: string, part: number): string {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(`${part || ''}${row}`))
    hash = Math.imul(hash ^ byte, 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const MOST_PARTS = 4

/** The number of a record, longer only when it would be the same as that of another one. */
function shortNumber(row: string, others: readonly string[]): string {
  let own = digits(row, 0)
  let same = others.filter((other) => digits(other, 0) === own)
  for (let part = 1; same.length > 0 && part < MOST_PARTS; part++) {
    const next = digits(row, part)
    same = same.filter((other) => digits(other, part) === next)
    own += `-${next}`
  }
  return resultCopy.number(own)
}

const DIFFERENCES: readonly ((entry: LibraryEntry) => string | null)[] = [
  ({ arxivId }) => arxivId && paperNumber(arxivId),
  ({ date }) => date && searchDay(date)
]

/**
 * What each row shows, by its name. Rows that would look the same also get their number and, when
 * that is the same too, their date, and at last a short number of the record itself.
 */
export function describeResults(
  groups: LibrarySearch['groups'],
  works: ReadonlyMap<WorkKey, WorkState>
): ReadonlyMap<string, DescribedRow> {
  let rows = groups
    .flatMap(({ hits }) => hits)
    .map((hit) => {
      const entry = entryOf(hit)
      const isUntitled = hit.kind !== 'project' && !entry?.title
      return { row: rowOf(hit), entry, isUntitled, ...describe(hit, works) }
    })
  const addTo = (one: (typeof rows)[number], part: string | null) => {
    if (part === null) return one
    // A dismissed work alone has no other description.
    return { ...one, line: [one.line, part].filter(Boolean).join(SEPARATOR) }
  }
  const lookOf = ({ title, line }: DescribedRow) => JSON.stringify([title.trim(), line])
  for (const difference of DIFFERENCES) {
    const parts = rows.map((one) => ({
      look: lookOf(one),
      part: one.entry && difference(one.entry)
    }))
    rows = rows.map((one, index) => {
      const { look, part } = parts[index]!
      const differs = parts.some((other) => other.look === look && other.part !== part)
      // Without a title the number is all that the user can know the paper by.
      const isNumber = difference === DIFFERENCES[0] && one.isUntitled
      return differs || isNumber ? addTo(one, part) : one
    })
  }
  const looks = rows.map(lookOf)
  return new Map(
    rows.map((one, index) => {
      const others = rows.filter((_other, at) => at !== index && looks[at] === looks[index])
      const number =
        others.length > 0
          ? shortNumber(
              one.row,
              others.map(({ row }) => row)
            )
          : null
      const { title, line, icon } = addTo(one, number)
      return [one.row, { title, line, icon }]
    })
  )
}
