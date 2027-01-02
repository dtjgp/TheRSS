import { isDiscoverySource } from '../../../../../shared/sourceIdentity'
import type { Statistics, StatisticsDay } from '../../../../../shared/unifiedSettings'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/statistics'
import { formatEnCoverage, formatEnFullDate, formatEnMonthDay } from './dates'
import { sourceName } from './sourceNames'

export const countText = grouped

export const statisticsCopy = {
  range: 'Time range',
  days: { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days' },
  loading: 'Loading the statistics',
  failed: 'Can’t load the statistics',
  failedText:
    'The records in the database on this Mac could not be read. Your saved searches and analyses have not changed.',
  retry: 'Try again',
  notUpdated: 'Not updated. Try again.',
  empty: 'No searches or analyses in this period',
  searches: 'Searches',
  results: 'Results',
  analyses: 'Analyses',
  daily: 'Results per day',
  dailyCounts: 'Numbers per day',
  showTable: 'Show table',
  showChart: 'Show chart',
  date: 'Date',
  sources: 'Sources of the results',
  source: 'Source',
  others: (count: number) => plural(count, '1 other source', `${grouped(count)} other sources`),
  showAll: (count: number) => plural(count, 'Show 1 source', `Show all ${grouped(count)} sources`),
  showFirst: (count: number) =>
    plural(count, 'Show only the top source', `Show only the top ${grouped(count)} sources`),
  legacy: 'Historical data',
  legacyText:
    'The number of results of the old “Today” feature. It is not part of the numbers, sources and chart above.',
  meaning: 'What these numbers mean'
} satisfies Words<typeof zh.statisticsCopy>

export const rangeText = (first: string, last: string): string =>
  formatEnCoverage(first, last, { year: true })

const searchesText = (count: number) => plural(count, '1 search', `${countText(count)} searches`)
const resultsText = (count: number) => plural(count, '1 result', `${countText(count)} results`)
const analysesText = (count: number) => plural(count, '1 analysis', `${countText(count)} analyses`)

export const allTimeText = ({
  searches,
  results,
  analyses,
  analyzedPapers
}: Statistics['allTime']): string =>
  `All time: ${searchesText(searches)}, ${resultsText(results)} and ${analysesText(analyses)}. ` +
  `${plural(analyzedPapers, '1 paper', `${countText(analyzedPapers)} papers`)} analyzed.`

export const dayText = ({ date, searches, results }: StatisticsDay): string =>
  `${formatEnMonthDay(date)}: ${resultsText(results)}, ${searchesText(searches)}`

export const sourceText = (source: string): string =>
  isDiscoverySource(source) ? sourceName(source) : source

export const legacyCounts = ({
  inRange,
  allTime,
  firstDate,
  lastDate
}: NonNullable<Statistics['legacyToday']>): string =>
  `${countText(inRange)} in this range, ${countText(allTime)} in total. ` +
  `First on ${formatEnFullDate(firstDate)}, last on ${formatEnFullDate(lastDate)}.`

type Meaning = readonly [term: string, text: string]
const MEANINGS: readonly Meaning[] = [
  [
    statisticsCopy.searches,
    'Saved search sessions, counted on the day they were created. This includes saved failures, cancellations, searches without results and retries. If making the plan failed or was canceled, there is no session, so it does not count.'
  ],
  [
    statisticsCopy.results,
    'What these sessions returned. The same paper in two searches counts twice, and earlier results that a retry kept count too.'
  ],
  [
    statisticsCopy.analyses,
    'Saved analyses, counted on the day they were created. Items that no longer exist do not count. Two analyses of one item count twice.'
  ],
  ['Papers', 'How many different items of the type paper were analyzed, over all time.'],
  [
    statisticsCopy.source,
    'The results in this range by source, from most to fewest. Equal numbers follow the fixed order of the sources. A source that is no longer known shows its ID.'
  ]
]
export const meanings = (hasLegacy: boolean): readonly Meaning[] =>
  hasLegacy
    ? [
        ...MEANINGS,
        [
          statisticsCopy.legacy,
          'The sum of what each update of the old “Today” feature returned, counted on the day it finished.'
        ]
      ]
    : MEANINGS
