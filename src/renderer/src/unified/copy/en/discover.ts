import type {
  DiscoverRunner,
  DiscoverSource,
  DiscoverSourceOutcome,
  DiscoverSourceStatus
} from '../../../../../shared/discover'
import type { SearchBlock } from '../../discover/resultList'
import { clockTime } from '../clock'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/discover'
import { runnerCopy } from './common'
import { formatEnFullDate, formatEnMonthDay } from './dates'
import { sourceName } from './sourceNames'

const sourceCount = (count: number): string =>
  plural(count, '1 source', `${grouped(count)} sources`)
const resultCount = (count: number): string =>
  plural(count, '1 result', `${grouped(count)} results`)

/** The texts of the discover page. */
export const discoverCopy = {
  question: 'Research question',
  placeholder: 'Enter a research question, in full sentences if you like',
  questionLimit: 'Up to 2,000 characters',
  search: 'Search',
  cancel: 'Cancel',
  canceling: 'Canceling',
  sources: (selected: number | null, total: number): string =>
    selected === null
      ? 'Sources'
      : selected === total
        ? plural(total, '1 source', `All ${grouped(total)} sources`)
        : `${grouped(selected)} of ${sourceCount(total)}`,
  sourceMenu: 'Choose sources',
  onlyThisSearch: 'Only for this search',
  allSources: 'Select all',
  defaultSources: 'Restore defaults',
  runner: (name: string | null): string => (name === null ? 'Plan' : `Plan: ${name}`),
  runnerMenu: 'Choose how to make the plan',
  mayCost: 'Making a search plan may cost money.',

  planning: 'Making the search plan',
  searching: (completed: number, total: number): string =>
    `${grouped(completed)} of ${sourceCount(total)} done`,
  progress: 'Search progress',
  readingLatest: 'Loading the last search',
  readingRecord: 'Loading this search',

  finished: (count: number): string => `Search done: ${resultCount(count)}`,
  partlyFinished: (unfinished: number, count: number): string =>
    `Search ended. ${sourceCount(unfinished)} did not finish, ${resultCount(count)} found.`,
  view: 'View',
  nothingNew: 'Canceled. There are no new results.',
  notCanceled: 'Not canceled. Try again.',
  replaced: 'Question replaced',
  problems: {
    plan: 'No search plan was made. Your question and choices are kept.',
    search: 'The search did not finish. Your question and choices are kept.',
    retry: 'The retry did not finish. The earlier results have not changed.',
    busy: 'The last search has not ended yet. Wait a moment, then try again.'
  },
  retry: 'Try again',
  retrySources: 'Try unfinished sources again',
  retryBefore: '“',
  retryAfter: '”: ',

  notSearched: 'Not searched yet',
  notSearchedBefore: 'Not searched yet. These are the results for “',
  ownerBefore: 'These are the results for “',
  ownerAfter: '”.',
  canceled: (count: number): string => `Search canceled. ${sourceCount(count)} did not finish.`,
  allFailed: 'None of the sources finished.',
  unfinished: (names: readonly string[]): string =>
    `${sourceCount(names.length)} did not finish: ${names.join(', ')}`,
  earlierSearch: 'This is an earlier search. To include the unfinished sources, search again.',
  noMatch: 'No matching results.',
  noMatchInFinished: 'No matching results in the sources that finished.',
  lost: (count: number): string =>
    plural(
      count,
      '1 earlier result is not in the new results.',
      `${grouped(count)} earlier results are not in the new results.`
    ),
  searchedAt: (time: string): string => `Searched ${time}`,

  results: 'Search results',
  resultCount,
  shownCount: (shown: number, total: number): string =>
    `Showing ${grouped(shown)} of ${grouped(total)}`,
  showMore: (count: number | null): string =>
    count === null ? 'Show more' : `Show ${grouped(count)} more`,
  filters: 'Filters',
  clearFilters: 'Clear filters',
  nothingLeft: 'No results match the filters',
  allDismissed: {
    heading: 'All results of this search are dismissed',
    text: 'You can restore them in “Dismissed” in the library.'
  },
  type: 'Type',
  time: 'Time',
  sort: 'Sort by',
  wiki: 'Knowledge base',

  recent: 'Recent searches',
  recordMissing: 'The record of this search no longer exists.',
  recordFailed: 'Can’t load the record',
  latestFailed: 'Can’t load the last search.',
  readLatest: 'Load the last search again'
} satisfies Words<typeof zh.discoverCopy>

export const KIND_FILTERS = {
  all: 'All',
  paper: 'Papers',
  repository: 'Repositories',
  other: 'Other'
} satisfies Words<typeof zh.KIND_FILTERS>
export const TIME_FILTERS = {
  all: 'All',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days'
} satisfies Words<typeof zh.TIME_FILTERS>
export const SORT_ORDERS = {
  relevance: 'Relevance',
  newest: 'Newest'
} satisfies Words<typeof zh.SORT_ORDERS>
export const WIKI_FILTERS = {
  all: 'All',
  collected: 'In knowledge base',
  uncollected: 'Not in it or not confirmed'
} satisfies Words<typeof zh.WIKI_FILTERS>

/** Why the search button cannot be used; `runner` is the name of the chosen way. */
export function blockMessage(block: SearchBlock, runner: string): string {
  switch (block) {
    case 'question':
      return 'Enter a research question first.'
    case 'sources-loading':
      return 'Loading the default sources.'
    case 'sources-failed':
      return 'Can’t load the default sources'
    case 'no-source':
      return 'Choose at least one source.'
    case 'runner-loading':
      return 'Loading the ways to make a plan.'
    case 'runner-failed':
      return 'Can’t load the ways to make a plan'
    case 'runner-unavailable':
      return `${runner} is not available now. Choose another one, or check it in “Settings”, “Analysis”.`
    case 'no-runner':
      return 'There is no way to make a plan. Set up a model service in “Settings”, “Analysis”, or install Codex or Claude Code on this Mac.'
  }
}

const OUTCOME_NAMES: Readonly<Record<DiscoverSourceStatus, string>> = {
  healthy: 'Done',
  partial: 'Partly done',
  no_results: 'No results',
  failed: 'Failed',
  canceled: 'Canceled',
  not_searched: 'Not searched'
}
export const unfinishedSource = (source: DiscoverSource, status: DiscoverSourceStatus): string =>
  `${sourceName(source)} (${OUTCOME_NAMES[status]})`

/** A source that was not searched has no number. */
export const sourceOutcome = ({ status, resultCount: count }: DiscoverSourceOutcome): string =>
  status === 'not_searched' || status === 'no_results'
    ? OUTCOME_NAMES[status]
    : `${OUTCOME_NAMES[status]}, ${resultCount(count)}`

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** Date and time on the clock of this computer; the year appears when it is not the current one. */
export function localTime(value: string, now = new Date()): string {
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  const day = [time.getFullYear(), twoDigits(time.getMonth() + 1), twoDigits(time.getDate())]
  const date = (time.getFullYear() === now.getFullYear() ? formatEnMonthDay : formatEnFullDate)(
    day.join('-')
  )
  return `${date}, ${clockTime(time)}`
}

export const detailsCopy = {
  title: 'Search details',
  search: 'Search',
  time: 'Time of the search',
  status: 'Status',
  statuses: {
    completed: 'Done',
    partial: 'Partly done',
    no_results: 'No results',
    failed: 'Failed',
    canceled: 'Canceled'
  },
  plan: 'Search plan',
  summary: 'Summary',
  rationale: 'Reason',
  categories: 'arXiv categories',
  keywords: 'arXiv keywords',
  excluded: 'Excluded keywords',
  githubKeywords: 'GitHub keywords',
  topics: 'GitHub topics',
  languages: 'GitHub languages',
  constraints: 'Must match all',
  constraint: (terms: readonly string[]): string => terms.join(' or '),
  none: 'None',
  outcomes: 'Results by source',
  origin: 'Origin of the plan',
  runner: 'Made with',
  runnerValue: (runner: DiscoverRunner, provider: string): string =>
    `${runnerCopy.names[runner]} (${provider})`,
  model: 'Model',
  prompt: 'Prompt version',
  personal: 'Uses research background',
  yes: 'Yes',
  no: 'No',
  hash: 'Input checksum',
  planTime: 'Time of the plan',
  list: (values: readonly string[]): string => values.join(', ')
} satisfies Words<typeof zh.detailsCopy>
