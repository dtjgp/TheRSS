import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { READER_NOTE_CATEGORIES } from '../../../../shared/readerDisplay'
import type { ReportPaper } from '../../../../shared/reportReader'
import {
  componentCopy,
  dayLabel,
  editionTitle,
  emptyEditionCopy,
  failureCopy,
  filterLabel,
  fullDate,
  itemCopy,
  itemDate,
  itemOrigin,
  itemProvenance,
  libraryCopy,
  libraryProblem,
  listCopy,
  messageCopy,
  PAGE_NAMES,
  priorityLabel,
  readerCopy,
  readingCopy,
  readStateLabel,
  runnerCopy,
  scanSummary,
  shellCopy,
  shortDate,
  TAB_NAMES,
  tabName,
  wikiStatusCopy
} from './common'
import { detailCopy } from './detail'
import {
  blockMessage,
  detailsCopy,
  discoverCopy,
  localTime,
  sourceOutcome,
  unfinishedSource,
  WIKI_FILTERS
} from './discover'
import * as zhDetail from './zh/detail'
import { setLanguage } from './language'
import { matchReasonsText, matchReasonText, sourceProblemText } from './reasons'
import { recordCopy, resultCopy, searchCopy, searchDay } from './search'
import { dismissedCopy, withDismissed } from './today'
import {
  weeklyCopy,
  weeklyEmpty,
  weeklyFailure,
  weeklyReportTitle,
  weeklySummary,
  weeklyTitle
} from './weekly'

/** The English of the pages for reading and discovery. */
beforeAll(() => setLanguage('en'))
afterAll(() => setLanguage('zh'))

const WRITTEN = ['common', 'detail', 'today', 'weekly', 'discover', 'search', 'reasons']
const THIS_YEAR = new Date().getFullYear()
const three = (text: (count: number) => string) => [0, 1, 2].map(text)

function textsIn(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(textsIn)
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : []
}

describe.each(WRITTEN)('the English of %s', (name) => {
  const texts = async () => textsIn({ ...(await import(`./en/${name}.ts`)) })

  it('is no copy of the Chinese, and has no Chinese letter', async () => {
    const isChinese = (text: string) => /\p{Script=Han}|[，。：；？！（）、]/u.test(text)
    expect((await texts()).filter(isChinese)).toEqual([])
  })

  it('follows the rules of the contract for the words', async () => {
    const all = await texts()
    expect(all.filter((text) => /successfully|\bplease\b/iu.test(text))).toEqual([])
    expect(all.filter((text) => /^(?!arXiv)\p{Ll}/u.test(text))).toEqual([])
    // One kind of apostrophe and of quotation marks.
    expect(all.filter((text) => /['"]/u.test(text))).toEqual([])
  })
})

describe('the terms of the contract', () => {
  it('names the pages, the tabs and the parts of the reader', () => {
    expect(Object.values(PAGE_NAMES)).toEqual([
      ...['Today', 'Weekly', 'Discover', 'Library', 'Statistics', 'Settings']
    ])
    expect(Object.values(TAB_NAMES)).toEqual(['Reading', 'Related', 'Notes', 'Analysis'])
    expect(readingCopy.summary).toBe('At a glance')
    expect([readingCopy.provenance, itemCopy.provenance, detailCopy.analysis.provenance]).toEqual([
      ...['Source details', 'Source details', 'Source details']
    ])
    expect([readerCopy.focus, itemCopy.unknownTitle, shellCopy.projects]).toEqual([
      ...['Focus mode', 'Untitled', 'Projects']
    ])
    expect(componentCopy.closeDialog).toBe('Close dialog')
  })

  it('names the marks, their controls and the repetitions', () => {
    expect([listCopy.save, listCopy.unsave, listCopy.queue, readerCopy.dismiss]).toEqual([
      ...['Save', 'Remove from saved', 'Add to Read later', 'Not interested']
    ])
    expect(libraryCopy.marks.saved.on).toBe('Saved')
    expect([messageCopy.undo, listCopy.retry, listCopy.reload]).toEqual([
      ...['Undo', 'Try again', 'Reload']
    ])
    expect((['direct', 'adjacent', 'weak'] as const).map(priorityLabel)).toEqual([
      ...['Direct', 'Adjacent', 'Weak']
    ])
  })

  it('names the categories of notes; the Chinese names are the saved ones', () => {
    expect(Object.values(detailCopy.notes.categoryNames)).toEqual([
      ...['Method', 'Experiment', 'Comparison', 'To verify']
    ])
    expect(Object.values(zhDetail.detailCopy.notes.categoryNames)).toEqual(READER_NOTE_CATEGORIES)
  })
})

describe('texts with a number: 0, 1 and 2', () => {
  it('of the reports', () => {
    expect(three(shellCopy.todayWithUnread)).toEqual([
      'Today, 0 unread in the latest report',
      'Today, 1 unread in the latest report',
      'Today, 2 unread in the latest report'
    ])
    expect(three((count) => filterLabel('unread', count))).toEqual([
      ...['Unread 0', 'Unread 1', 'Unread 2']
    ])
    expect(filterLabel('all', null)).toBe('All')
    expect(three((count) => scanSummary({ scanned: count, selected: count }))).toEqual([
      ...['0 papers scanned, 0 selected', '1 paper scanned, 1 selected'],
      '2 papers scanned, 2 selected'
    ])
    expect(three((selected) => scanSummary({ scanned: null, selected }))).toEqual([
      ...['0 papers selected', '1 paper selected', '2 papers selected']
    ])
    expect(three((scanned) => scanSummary({ scanned, selected: null }))).toEqual([
      ...['0 papers scanned', '1 paper scanned', '2 papers scanned']
    ])
    expect(three((count) => withDismissed('2 papers selected', count))).toEqual([
      '2 papers selected',
      '2 papers selected, 1 dismissed',
      '2 papers selected, 2 dismissed'
    ])
    expect(three((count) => tabName('notes', count))).toEqual(['Notes', 'Notes 1', 'Notes 2'])
  })

  const papers = (count: number, traced = 0) =>
    Array.from({ length: count }, (_, index) => ({
      sourceDate: index < traced ? '2026-12-30' : null
    })) as unknown as readonly ReportPaper[]
  const summary = (selected: number | null, found: number, traced = 0) =>
    weeklySummary({
      ...{ status: found ? 'available' : 'no-results', selected },
      papers: papers(found, traced)
    } as Parameters<typeof weeklySummary>[0])

  it('of the weekly reports', () => {
    expect(three((count) => summary(count, count))).toEqual([
      ...['0 papers recommended', '1 paper recommended', '2 papers recommended']
    ])
    expect(summary(null, 0)).toBe('')
    expect([1, 2].map((count) => summary(count, 0))).toEqual([
      'The report recommends 1 paper, but none was identified',
      'The report recommends 2 papers, but none was identified'
    ])
    expect([1, 2].map((count) => summary(count, count, count))).toEqual([
      '1 paper recommended, with a daily report reference',
      '2 papers recommended, all with daily report references'
    ])
    expect([1, 2].map((traced) => summary(3, 3, traced))).toEqual([
      '3 papers recommended, 1 with a daily report reference',
      '3 papers recommended, 2 with daily report references'
    ])
    expect([1, 2].map((found) => summary(3, found))).toEqual([
      ...['3 papers recommended, 1 identified', '3 papers recommended, 2 identified']
    ])
    expect(summary(1, 2, 1)).toBe(
      '1 paper recommended, 2 identified, 1 with a daily report reference'
    )
  })

  it('of the details', () => {
    expect(three(detailCopy.notes.tooLong)).toEqual([
      ...['0 characters, the limit is 4,000', '1 character, the limit is 4,000'],
      '2 characters, the limit is 4,000'
    ])
    expect(detailCopy.notes.tooLong(4001)).toBe('4,001 characters, the limit is 4,000')
    expect(three(detailCopy.relations.more)).toEqual([
      ...['0 more items in the list below', '1 more item in the list below'],
      '2 more items in the list below'
    ])
    expect(three(detailCopy.relations.limit)).toEqual([
      ...['Shows up to 0 items.', 'Shows up to 1 item.', 'Shows up to 2 items.']
    ])
    const { documentLimitDetail, tableTooLarge } = readingCopy.markdown!
    expect(three(documentLimitDetail)).toEqual([
      'The document has more than 0 lines. The full original text is shown below.',
      'The document has more than 1 line. The full original text is shown below.',
      'The document has more than 2 lines. The full original text is shown below.'
    ])
    expect(three(tableTooLarge)).toEqual([
      'The table has more than 0 cells. All of its content is shown below.',
      'The table has more than 1 cell. All of its content is shown below.',
      'The table has more than 2 cells. All of its content is shown below.'
    ])
  })

  it('of the library that did not open', () => {
    expect(three(libraryCopy.skipped)).toEqual([
      '0 old records could not be read and were left out.',
      '1 old record could not be read and was left out.',
      '2 old records could not be read and were left out.'
    ])
    const fault = (count: number) =>
      libraryProblem({
        ...{ phase: 'failed', problem: 'old-data' },
        fault: { category: 'item-id', count }
      } as Parameters<typeof libraryProblem>[0])
    expect(three(fault)).toEqual([
      'Can’t read 0 values in the old records: item IDs.',
      'Can’t read 1 value in the old records: item IDs.',
      'Can’t read 2 values in the old records: item IDs.'
    ])
  })

  it('of a search', () => {
    expect(three((count) => discoverCopy.sources(count, 22))).toEqual([
      ...['0 of 22 sources', '1 of 22 sources', '2 of 22 sources']
    ])
    expect(three((total) => discoverCopy.sources(total, total))).toEqual([
      ...['All 0 sources', '1 source', 'All 2 sources']
    ])
    expect(discoverCopy.sources(null, 22)).toBe('Sources')
    expect(three((done) => discoverCopy.searching(done, 2))).toEqual([
      ...['0 of 2 sources done', '1 of 2 sources done', '2 of 2 sources done']
    ])
    expect(discoverCopy.searching(0, 1)).toBe('0 of 1 source done')
    expect(three(discoverCopy.finished)).toEqual([
      ...['Search done: 0 results', 'Search done: 1 result', 'Search done: 2 results']
    ])
    expect(three((count) => discoverCopy.partlyFinished(count, count))).toEqual([
      'Search ended. 0 sources did not finish, 0 results found.',
      'Search ended. 1 source did not finish, 1 result found.',
      'Search ended. 2 sources did not finish, 2 results found.'
    ])
    expect(three(discoverCopy.canceled)).toEqual([
      'Search canceled. 0 sources did not finish.',
      'Search canceled. 1 source did not finish.',
      'Search canceled. 2 sources did not finish.'
    ])
    expect([['a'], ['a', 'b']].map(discoverCopy.unfinished)).toEqual([
      ...['1 source did not finish: a', '2 sources did not finish: a, b']
    ])
    expect(three(discoverCopy.lost)).toEqual([
      '0 earlier results are not in the new results.',
      '1 earlier result is not in the new results.',
      '2 earlier results are not in the new results.'
    ])
    expect(three(discoverCopy.resultCount)).toEqual(['0 results', '1 result', '2 results'])
    expect(three((shown) => discoverCopy.shownCount(shown, 2))).toEqual([
      ...['Showing 0 of 2', 'Showing 1 of 2', 'Showing 2 of 2']
    ])
    expect(three(discoverCopy.showMore)).toEqual(['Show 0 more', 'Show 1 more', 'Show 2 more'])
    expect(discoverCopy.showMore(null)).toBe('Show more')
    expect(
      three((resultCount) =>
        sourceOutcome({ status: 'partial', resultCount } as Parameters<typeof sourceOutcome>[0])
      )
    ).toEqual(['Partly done, 0 results', 'Partly done, 1 result', 'Partly done, 2 results'])
  })

  it('of the search on this computer', () => {
    expect(three((shown) => searchCopy.cutGroup('notes', shown))).toEqual([
      ...['Notes, first 0', 'Notes, first 1', 'Notes, first 2']
    ])
    expect(three((count) => searchCopy.discover('x', count))).toEqual([
      ...['Search 0 sources for “x”', 'Search 1 source for “x”', 'Search 2 sources for “x”']
    ])
    expect(searchCopy.discover('x', null)).toBe('Search for “x” in Discover')
    const index = (done: number, total: number) =>
      searchCopy.index({ state: 'running', done, total })
    expect([index(0, 0), index(0, 1), index(1, 2)]).toEqual([
      'Daily reports are still being prepared. Results may be incomplete.',
      'Daily reports are still being prepared, 0 of 1 done. Results may be incomplete.',
      'Daily reports are still being prepared, 1 of 2 done. Results may be incomplete.'
    ])
    expect(three(resultCopy.project)).toEqual([
      ...['Project, 0 items', 'Project, 1 item', 'Project, 2 items']
    ])
    const days = (count: number) =>
      Array.from({ length: count }, (_, index) => `${THIS_YEAR}-12-0${index + 1}`)
    expect([1, 2, 4, 5].map((count) => resultCopy.daily(days(count)))).toEqual([
      'Daily report Dec 1',
      'Daily reports Dec 1, Dec 2',
      'Daily reports Dec 1, Dec 2, Dec 3 and 1 more',
      'Daily reports Dec 1, Dec 2, Dec 3 and 2 more'
    ])
  })

  it('of the reasons and problems', () => {
    expect(
      ['1 GitHub stars', '2 GitHub stars', '1,234 GitHub stars', '0 downloads', '1 downloads'].map(
        matchReasonText
      )
    ).toEqual([
      ...['1 GitHub star', '2 GitHub stars', '1,234 GitHub stars', '0 downloads', '1 download']
    ])
    expect(['0 likes', '1 likes', '2 likes'].map(matchReasonText)).toEqual([
      ...['0 likes', '1 like', '2 likes']
    ])
    expect(
      ['Published 0 days ago', 'Published 1 day ago', 'Updated 2 days ago'].map(matchReasonText)
    ).toEqual([
      'Published 0 days before the search',
      'Published 1 day before the search',
      'Updated 2 days before the search'
    ])
    expect(
      [0, 1, 2].map((count) => matchReasonText(`Covers all ${count} intent constraints`))
    ).toEqual([
      'Covers all 0 search conditions',
      'Covers the 1 search condition',
      'Covers all 2 search conditions'
    ])
    expect(matchReasonText('Covers 1 of 2 intent constraints')).toBe(
      'Covers 1 of 2 search conditions'
    )
    expect(matchReasonText('Partial match: 1 of 2 intent constraints')).toBe(
      'Partial match: covers 1 of 2 search conditions'
    )
    expect(
      [0, 1, 2].map((count) => sourceProblemText(`${count} entries omitted: incomplete`))
    ).toEqual([
      '0 incomplete items were not used',
      '1 incomplete item was not used',
      '2 incomplete items were not used'
    ])
    expect(
      [1, 2].map((count) =>
        sourceProblemText(`All ${count} source entries were rejected as invalid`)
      )
    ).toEqual([
      'The only item was incomplete and was not used',
      'All 2 items were incomplete and were not used'
    ])
    expect(
      [0, 1, 2].map((count) => sourceProblemText(`Stored items left unchanged: ${count}`))
    ).toEqual([
      '0 records on this Mac were not updated',
      '1 record on this Mac was not updated',
      '2 records on this Mac were not updated'
    ])
  })
})

describe('dates and texts with names', () => {
  it('writes the dates of the reports', () => {
    expect(editionTitle('2026-12-30', '2026-12-31')).toBe('Dec 30')
    expect(editionTitle('2025-12-30', '2026-12-31')).toBe('Dec 30, 2025')
    expect(editionTitle(null, undefined)).toBe('Today')
    expect(dayLabel('2026-12-05', '2026-12-30')).toBe('5')
    expect(dayLabel('2026-11-05', '2026-12-30')).toBe('Nov 5')
    expect(fullDate('2026-12-30')).toBe('Dec 30, 2026')
    expect(shortDate('2026-12-30')).toBe('Dec 30')
    expect(readerCopy.reportTitle('2026-12-30')).toBe('Full report, Dec 30')
    expect(readerCopy.fromDaily('2026-12-30')).toBe('From the Dec 30 daily report')
    expect(itemCopy.titleFrom({ report: 'weekly', date: '2026-12-30' })).toBe(
      'Title from the Dec 30 weekly report'
    )
  })

  it('names a week and its report', () => {
    const week = { date: '2026-12-30', coverageStart: '2026-12-24', coverageEnd: '2026-12-30' }
    expect(weeklyTitle(week, '2026-12-30')).toBe('Dec 24–30')
    expect(weeklyTitle(week, '2027-01-06')).toBe('Dec 24–30, 2026')
    expect(weeklyTitle({ ...week, coverageStart: undefined }, '2026-12-30')).toBe(
      'Weekly report, Dec 30'
    )
    expect(
      weeklyTitle({ date: null, coverageStart: undefined, coverageEnd: undefined }, undefined)
    ).toBe('Weekly')
    expect(weeklyTitle({ ...week, coverageStart: '2026-11-28' }, '2026-12-30')).toBe(
      'Nov 28 – Dec 30'
    )
    expect(weeklyTitle({ ...week, coverageEnd: '2027-01-02' }, '2027-01-02')).toBe(
      'Dec 24, 2026 – Jan 2, 2027'
    )
    expect(weeklyReportTitle(week, '2026-12-30')).toBe('Full weekly report, Dec 24–30')
    expect(
      weeklyReportTitle({ date: null, coverageStart: undefined, coverageEnd: undefined }, undefined)
    ).toBe('Full weekly report')
  })

  it('writes the times and the origin of an item', () => {
    const time = new Date(THIS_YEAR, 11, 30, 15, 5)
    expect(localTime(time.toISOString())).toMatch(/^Dec 30, (?:3:05 PM|15:05)$/u)
    expect(searchDay(`${THIS_YEAR}-12-30`)).toBe('Dec 30')
    expect(recordCopy.fromDiscover(time.toISOString(), 'x')).toBe('From the Dec 30 search: x')
    expect(itemCopy.obtained({ obtainedAt: time.toISOString(), about: true })).toBe(
      'Retrieved around Dec 30'
    )
    expect(itemOrigin({ source: 'github' }, 'repository', null)).toBe('GitHub repository')
    expect(itemOrigin({ source: 'arxiv' }, 'paper', '2612.00001')).toBe('arXiv 2612.00001')
    const item = {
      ...{ source: 'arxiv', url: 'https://arxiv.org/abs/2612.00001' },
      ...{ publishedAt: '2025-12-30T10:00:00Z', updatedAt: '2026-01-02T10:00:00Z' }
    } as Parameters<typeof itemProvenance>[0]
    expect(itemDate(item)).toBe('Dec 30, 2025')
    expect(itemProvenance(item, '2612.00001')).toEqual([
      { name: 'Source', value: 'arXiv' },
      { name: 'ID', value: '2612.00001' },
      { name: 'Address', value: 'https://arxiv.org/abs/2612.00001' },
      { name: 'Published', value: 'Dec 30, 2025' },
      { name: 'Updated', value: 'Jan 2, 2026' }
    ])
  })

  it('names what an open button opens; the verb is the start of the whole name', () => {
    const { open, openOriginal, ...names } = detailCopy.relations
    expect(names.openPaper('A')).toBe(`${open} A`)
    expect(names.openProject('A')).toBe(`${open} project A`)
    expect(names.openDaily('Dec 30')).toBe(`${open} Dec 30 daily report`)
    expect(names.openSource('A').startsWith(`${open} A`)).toBe(true)
    expect(names.openAnyway('A')).toBe(`${openOriginal} A`)
  })

  it('claims only what the report says about its sources (R1-06)', () => {
    expect(emptyEditionCopy['no-source'].heading).toBe(
      'No paper announcements were retrieved for this day'
    )
    expect(weeklyEmpty({ status: 'no-source', selected: null }).heading).toBe(
      'No sources were retrieved for this report'
    )
  })

  it('joins the reasons and the places of a result', () => {
    const reasons = ['Title matches “edge”', 'Published today']
    expect(matchReasonsText(reasons)).toBe(
      'Title contains “edge” · Published within 24 hours before the search'
    )
    expect(resultCopy.places(['Saved', 'Has notes'])).toBe('Saved · Has notes')
    setLanguage('zh')
    try {
      expect(matchReasonsText(reasons)).toBe('标题包含“edge”，检索前 24 小时内发布')
      expect(resultCopy.places(['收藏', '有摘记'])).toBe('收藏，有摘记')
    } finally {
      setLanguage('en')
    }
  })

  it('says what failed before it says what to do', () => {
    expect(messageCopy.notSaved).toBe('Not saved. Try again.')
    expect(messageCopy.undone('Saved')).toBe('Undone: Saved')
    expect(libraryCopy.member('Edge', true)).toBe('Added to Edge')
    expect(libraryCopy.member('Edge', false)).toBe('Removed from Edge')
    expect(failureCopy('empty', 'json', [])).toEqual({
      heading: 'No daily reports in JSON format',
      text: 'The settings read only JSON, but the folder may have daily reports in another format. You can change this in “Settings”, “Reading”.'
    })
    expect(failureCopy('empty', 'auto', ['a', 'b']).text).toBe('Looked in: a, b')
    expect(failureCopy('missing', 'json', [], true).text).toBe(
      'Only JSON is read for this report now, but the folder may have it in another format.'
    )
    expect(weeklyFailure('missing', 'markdown', ['a'], true)).toEqual({
      heading: 'No weekly reports in Markdown format',
      text: 'Only Markdown is read for this report now, but the folder may have it in another format. Looked in: a'
    })
    expect(weeklyEmpty({ status: 'no-results', selected: 0 }).heading).toBe(
      'No papers were recommended this week'
    )
    expect(emptyEditionCopy['no-results'].heading).toBe('No papers were selected on this day')
    expect(blockMessage('runner-unavailable', 'Local Codex')).toBe(
      'Local Codex is not available now. Choose another one, or check it in “Settings”, “Analysis”.'
    )
    expect(unfinishedSource('github', 'failed')).toBe('GitHub (Failed)')
  })

  it('has the texts of the states and of the lists', () => {
    expect([readStateLabel(null), readStateLabel(true), readStateLabel(false)]).toEqual([
      ...['', ', read', ', unread']
    ])
    expect(wikiStatusCopy.list({ status: 'recorded', notePath: null } as never)).toBe(
      'In knowledge base, no note'
    )
    // The same words as in the library.
    expect(WIKI_FILTERS).toEqual({
      ...{ all: 'All', collected: 'In knowledge base' },
      uncollected: 'Not in it or not confirmed'
    })
    expect(runnerCopy.provider('Local', 'small')).toBe('Uses your service: Local, small')
    expect(detailsCopy.constraint(['a', 'b'])).toBe('a or b')
    expect(weeklyCopy.groups.unclassified).toBe('Unclassified')
    expect(dismissedCopy.openPaper).toBe('This paper is dismissed.')
    expect(detailCopy.analysis.row('Initial paper assessment', null, 'Dec 30', 'Local Codex')).toBe(
      'Initial paper assessment · Dec 30 · Local Codex'
    )
  })
})
