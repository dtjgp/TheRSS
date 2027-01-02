import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import type { DiscoverSourceOutcome } from '../../../../shared/discover'
import { interestsCopy } from './analysisSettings'
import { filterLabel, libraryCopy, libraryProblem, scanSummary, shellCopy, tabName } from './common'
import { detailCopy } from './detail'
import { detailsCopy, discoverCopy, sourceOutcome } from './discover'
import { setLanguage } from './language'
import { workListCopy } from './library'
import { projectCopy } from './projects'
import { matchReasonText, sourceProblemText } from './reasons'
import { recordCopy, resultCopy, searchCopy } from './search'
import { sourcesCopy } from './sources'
import { countText, statisticsCopy } from './statistics'
import { withDismissed } from './today'
import { weeklySummary, weeklyTitle } from './weekly'
import { wikiCopy } from './wiki'

/** Every number that is shown in English has groups of three: 1,234. Contract: section 2. */

beforeAll(() => setLanguage('en'))
afterAll(() => setLanguage('zh'))

const papers = (count: number, traced = 0): ReportReaderResult['papers'] =>
  Array.from({ length: count }, (_, index) => ({
    sourceDate: index < traced ? '2026-12-20' : null
  })) as never
const weekly = (selected: number, found: number, traced = 0) =>
  weeklySummary({ status: 'completed', selected, papers: papers(found, traced) })
const outcome = (resultCount: number) =>
  sourceOutcome({ status: 'healthy', resultCount } as DiscoverSourceOutcome)

type Case = readonly [name: string, text: (count: number) => string | null, shown: string]
const CASES: readonly Case[] = [
  ['the badge of the navigation', shellCopy.unreadCount, '#'],
  ['the name of the navigation', shellCopy.todayWithUnread, 'Today, # unread in the latest report'],
  ['a filter', (count) => filterLabel('unread', count), 'Unread #'],
  ['the tab of the notes', (count) => tabName('notes', count), 'Notes #'],
  [
    'a scan',
    (count) => scanSummary({ scanned: count, selected: count }),
    '# papers scanned, # selected'
  ],
  ['a selection', (count) => scanSummary({ scanned: null, selected: count }), '# papers selected'],
  ['dismissed papers', (count) => withDismissed('', count), '# dismissed'],
  ['old records', libraryCopy.skipped, '# old records could not be read and were left out.'],
  [
    'old values',
    (count) =>
      libraryProblem({
        phase: 'failed',
        problem: 'old-data',
        fault: { category: 'reader-limit', count }
      } as never),
    'Can’t read # values in the old records: number of records of one report folder.'
  ],
  [
    'a weekly report',
    (count) => weekly(count, 0),
    'The report recommends # papers, but none was identified'
  ],
  [
    'its papers',
    (count) => weekly(count + 1, count, 2),
    '#+1 papers recommended, # identified, 2 with daily report references'
  ],
  [
    'its references',
    (count) => weekly(count + 1, count + 1, count),
    '#+1 papers recommended, # with daily report references'
  ],
  ['a part of a list', (count) => workListCopy.shown(50, count), 'Showing 50 of #'],
  ['its end', (count) => workListCopy.shown(count, count), 'Showing # of #'],
  ['a whole list', workListCopy.all, '# items'],
  ['more of a list', workListCopy.more, 'Show # more'],
  ['a project', (total) => projectCopy.count({ total, kind: 'items' } as never), '# items'],
  ['papers of a project', (total) => projectCopy.count({ total, kind: 'papers' }), '# papers'],
  ['a cut group', (count) => searchCopy.cutGroup('daily', count), 'Daily reports, first #'],
  [
    'the index',
    (count) => searchCopy.index({ state: 'running', done: count, total: count } as never),
    'Daily reports are still being prepared, # of # done. Results may be incomplete.'
  ],
  [
    'a search in sources',
    (count) => searchCopy.discover('edge', count),
    'Search # sources for “edge”'
  ],
  [
    'the days of a paper',
    (count) => resultCopy.daily(Array.from({ length: count + 3 }, () => '2001-01-02')),
    'Daily reports Jan 2, 2001, Jan 2, 2001, Jan 2, 2001 and # more'
  ],
  ['a found project', resultCopy.project, 'Project, # items'],
  ['chosen sources', (count) => discoverCopy.sources(count, count + 1), '# of #+1 sources'],
  ['all sources', (count) => discoverCopy.sources(count, count), 'All # sources'],
  ['the progress', (count) => discoverCopy.searching(count, count), '# of # sources done'],
  ['the end of a search', discoverCopy.finished, 'Search done: # results'],
  [
    'its unfinished part',
    (count) => discoverCopy.partlyFinished(count, count),
    'Search ended. # sources did not finish, # results found.'
  ],
  ['a canceled search', discoverCopy.canceled, 'Search canceled. # sources did not finish.'],
  ['lost results', discoverCopy.lost, '# earlier results are not in the new results.'],
  ['shown results', (count) => discoverCopy.shownCount(count, count), 'Showing # of #'],
  ['more results', discoverCopy.showMore, 'Show # more'],
  ['the results of a source', outcome, 'Done, # results'],
  ['enabled sources', (count) => sourcesCopy.enabled(count, count), '# of # on'],
  ['sources', (count) => sourcesCopy.enabled(null, count), '# sources'],
  ['dropped sources', sourcesCopy.dropped, '# saved sources are no longer available'],
  ['related items', detailCopy.relations.more, '# more items in the list below'],
  ['the limit of them', detailCopy.relations.limit, 'Shows up to # items.'],
  ['a long note', detailCopy.notes.tooLong, '# characters, the limit is 4,000'],
  ['a background', (count) => interestsCopy.count(count, count), '# / # characters'],
  [
    'a long background',
    interestsCopy.long,
    'Use at most # characters. Shorten the text, then save.'
  ],
  ['a number of the statistics', countText, '#'],
  ['other sources', statisticsCopy.others, '# other sources'],
  ['all of them', statisticsCopy.showAll, 'Show all # sources'],
  ['the first of them', statisticsCopy.showFirst, 'Show only the top # sources'],
  ['the pages of a file', (count) => wikiCopy.pdfSize(count, 3_000), '# pages, 3 KB'],
  [
    'old days',
    (count) => matchReasonText(`Published ${count} days ago`),
    'Published # days before the search'
  ],
  [
    'conditions',
    (count) => matchReasonText(`Covers all ${count} intent constraints`),
    'Covers all # search conditions'
  ],
  [
    'a part of them',
    (count) => matchReasonText(`Covers ${count} of ${count} intent constraints`),
    'Covers # of # search conditions'
  ],
  [
    'a partial match',
    (count) => matchReasonText(`Partial match: ${count} of ${count} intent constraints`),
    'Partial match: covers # of # search conditions'
  ],
  [
    'rejected items',
    (count) => sourceProblemText(`All ${count} source entries were rejected`),
    'All # items were incomplete and were not used'
  ],
  [
    'omitted items',
    (count) => sourceProblemText(`${count} entries omitted`),
    '# incomplete items were not used'
  ],
  [
    'unchanged records',
    (count) => sourceProblemText(`Stored items left unchanged because: ${count}`),
    '# records on this Mac were not updated'
  ]
]

describe('the numbers in English (R1-05)', () => {
  it.each(CASES)('groups %s', (_name, text, shown) => {
    for (const [count, number, next] of [
      [1_234, '1,234', '1,235'],
      [12_345, '12,345', '12,346']
    ] as const)
      expect(text(count)).toBe(shown.replaceAll('#+1', next).replaceAll('#', number))
  })

  it('leaves years and identifiers as they are', () => {
    const period = { date: '2026-12-26', coverageStart: '2026-12-20', coverageEnd: '2026-12-26' }
    expect(weeklyTitle(period, '2027-01-02')).toBe('Dec 20–26, 2026')
    expect(resultCopy.number('12345')).toBe('ID 12345')
    expect(recordCopy.fromDiscover('2001-01-02T12:00:00Z', 'edge')).toContain('Jan 2, 2001')
    expect(detailsCopy.list(['12345'])).toBe('12345')
  })

  it('leaves the Chinese numbers as they are', () => {
    setLanguage('zh')
    try {
      expect(shellCopy.unreadCount(1_234)).toBe('1234')
      expect(workListCopy.all(1_234)).toContain('1234')
      expect(scanSummary({ scanned: 1_234, selected: 0 })).toContain('1234')
    } finally {
      setLanguage('en')
    }
  })
})
