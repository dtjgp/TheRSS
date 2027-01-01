import { describe, expect, it } from 'vitest'
import { paper } from '../today/today.testSupport'
import { groupPapers, neighborEditions } from './weeklyView'

describe('the groups of a weekly', () => {
  it('follow the relevance, keep the order of the report and leave out empty ones', () => {
    const papers = [
      paper('2601.00001', { priority: 'unclassified' }),
      paper('2601.00002', { priority: 'adjacent' }),
      paper('2601.00003', { priority: 'direct' }),
      paper('2601.00004', { priority: 'adjacent' })
    ]
    expect(
      groupPapers(papers).map((group) => [
        group.priority,
        group.papers.map(({ arxivId }) => arxivId)
      ])
    ).toEqual([
      ['direct', ['2601.00003']],
      ['adjacent', ['2601.00002', '2601.00004']],
      ['unclassified', ['2601.00001']]
    ])
    expect(groupPapers([])).toEqual([])
  })
})

describe('the editions beside the shown one', () => {
  const DATES = ['2026-12-20', '2026-12-13', '2026-12-06']
  it.each([
    ['2026-12-20', '2026-12-13', null],
    ['2026-12-13', '2026-12-06', '2026-12-20'],
    ['2026-12-06', null, '2026-12-13'],
    // An edition that has gone is no longer in the list.
    ['2026-12-10', '2026-12-06', '2026-12-13']
  ])('of %s are %s and %s', (date, previous, next) => {
    expect(neighborEditions(DATES, date)).toEqual({ previous, next })
  })

  it('are unknown until a date is shown', () => {
    expect(neighborEditions(DATES, null)).toEqual({ previous: null, next: null })
    expect(neighborEditions([], '2026-12-20')).toEqual({ previous: null, next: null })
  })
})
