import type { LibrarySearch, SearchGroup, SearchScope } from '../../../../../shared/library'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/search'
import { itemCopy, libraryCopy, localDay, PAGE_NAMES, TAB_NAMES } from './common'
import { formatEnFullDate, formatEnMonthDay } from './dates'

/** The texts of the search, the record page and the menu commands. */

export { localDay }

const SCOPE_NAMES: Readonly<Record<SearchScope, string>> = {
  daily: 'Daily reports',
  saved: 'Saved',
  results: 'Discover results',
  notes: TAB_NAMES.notes,
  projects: 'Projects',
  analyses: 'Analyses'
}
const GROUP_NAMES: Readonly<Record<SearchGroup, string>> = {
  ...SCOPE_NAMES,
  other: 'Read later and other'
}

export const searchCopy = {
  search: 'Search',
  placeholder: 'Search papers, notes and records',
  hint: '⌘ K',
  results: 'Search results',
  scope: 'Search in',
  scopes: { all: 'All', ...SCOPE_NAMES },
  groups: GROUP_NAMES,
  cutGroup: (group: SearchGroup, shown: number): string =>
    `${GROUP_NAMES[group]}, first ${grouped(shown)}`,
  tooShort: 'Enter at least 2 characters',
  pending: 'Searching',
  none: 'No matching records on this Mac.',
  noneOfRead: 'No matching records in the content that is ready.',
  failed: 'The search failed',
  notReady: `${libraryCopy.notReady}, so records on this Mac can’t be searched.`,
  retry: 'Try again',
  truncated: (canChooseScope: boolean): string =>
    `There are more results. Use a more specific word${canChooseScope ? ', or choose where to search' : ''}.`,
  index: ({ state, done, total }: LibrarySearch['index']): string | null => {
    if (state === 'failed')
      return 'The daily reports were not fully prepared. Results may be incomplete.'
    if (state !== 'running') return null
    // At its begin a run does not know yet how many reports there are.
    return `Daily reports are still being prepared${total > 0 ? `, ${grouped(done)} of ${grouped(total)} done` : ''}. Results may be incomplete.`
  },
  discover: (text: string, sources: number | null): string =>
    sources === null
      ? `Search for “${text}” in ${PAGE_NAMES.discover}`
      : `Search ${plural(sources, '1 source', `${grouped(sources)} sources`)} for “${text}”`
} satisfies Words<typeof zh.searchCopy>

/** The day of a report or a search, with the year when it is not the current one. */
export const searchDay = (date: string, now = new Date()): string =>
  date.startsWith(`${now.getFullYear()}-`) ? formatEnMonthDay(date) : formatEnFullDate(date)

/** More days than this only make the line long. */
const MOST_DAYS = 3

export const resultCopy = {
  saved: 'Saved',
  queued: 'Read later',
  read: 'Read',
  inProject: 'In a project',
  hasNotes: 'Has notes',
  inNotes: TAB_NAMES.notes,
  analysis: TAB_NAMES.analysis,
  dismissed: 'Dismissed',
  daily: (dates: readonly string[]): string => {
    const days = dates.slice(0, MOST_DAYS).map((date) => searchDay(date))
    const rest = dates.length > MOST_DAYS ? ` and ${grouped(dates.length - MOST_DAYS)} more` : ''
    return `${plural(dates.length, 'Daily report', 'Daily reports')} ${days.join(', ')}${rest}`
  },
  weekly: (date: string): string => `Weekly report ${searchDay(date)}`,
  results: (date: string): string => `Search of ${searchDay(date)}`,
  note: (excerpt: string): string => `Note: ${excerpt}`,
  project: (count: number): string =>
    `Project, ${plural(count, '1 item', `${grouped(count)} items`)}`,
  number: (code: string): string => `ID ${code}`,
  places: (parts: readonly string[]): string => parts.join(' · ')
} satisfies Words<typeof zh.resultCopy>

export const recordCopy = {
  record: itemCopy.record,
  loading: 'Loading the record',
  gone: 'This record no longer exists.',
  unavailable: 'This record no longer exists or can’t be read.',
  failed: itemCopy.recordFailed,
  retry: 'Try again',
  fromSaved: 'From your saved items',
  fromDiscover: (time: string, intent: string): string =>
    `From the ${localDay(time)} search: ${intent}`,
  fromAnalysis: 'From an analysis record',
  sourceMissing: 'Source missing',
  sourceUncertain: 'The source can’t be confirmed'
} satisfies Words<typeof zh.recordCopy>

export const commandCopy = {
  selectFirst: 'Select a paper first'
} satisfies Words<typeof zh.commandCopy>
