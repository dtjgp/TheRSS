import { describe, expect, it } from 'vitest'
import type { PaperMarks } from './types'
import {
  availableFilter,
  countPapers,
  filterPapers,
  focusAfterClose,
  listedPapers,
  neighborPapers,
  paperMatchesFilter
} from './paperList'
import { paper } from './today.testSupport'

const papers = [
  paper('2601.00004', { priority: 'weak' }),
  paper('2601.00001'),
  paper('2601.00003', { priority: 'unclassified' }),
  paper('2601.00002', { priority: 'adjacent' })
]
const marks = (...read: string[]): PaperMarks => ({
  saved: new Set(),
  read: new Set(read),
  dismissed: new Set()
})
const ids = (list: readonly { arxivId: string }[]) => list.map(({ arxivId }) => arxivId)

describe('filterPapers', () => {
  it('keeps the returned order and shows weak and unclassified papers only in two filters', () => {
    expect(ids(filterPapers(papers, 'all', marks()))).toEqual(ids(papers))
    expect(ids(filterPapers(papers, 'direct', marks()))).toEqual(['2601.00001'])
    expect(ids(filterPapers(papers, 'adjacent', marks()))).toEqual(['2601.00002'])
    expect(ids(filterPapers(papers, 'unread', marks('2601.00001')))).toEqual([
      '2601.00004',
      '2601.00003',
      '2601.00002'
    ])
  })

  it('keeps the open paper in the unread list only', () => {
    const read = marks('2601.00001')
    expect(ids(filterPapers(papers, 'unread', read, '2601.00001'))).toEqual(ids(papers))
    expect(ids(filterPapers(papers, 'adjacent', read, '2601.00001'))).toEqual(['2601.00002'])
  })

  it('tells whether the open paper still belongs to a newly chosen filter', () => {
    const [weak, direct] = papers
    expect(paperMatchesFilter(direct!, 'direct', marks())).toBe(true)
    expect(paperMatchesFilter(weak!, 'direct', marks())).toBe(false)
    expect(paperMatchesFilter(direct!, 'unread', marks('2601.00001'))).toBe(false)
  })
})

describe('listedPapers', () => {
  it('leaves out only what is known as dismissed, in the returned order', () => {
    const dismissed = { ...marks(), dismissed: new Set(['2601.00001', '2601.00009']) }
    expect(ids(listedPapers(papers, dismissed))).toEqual(['2601.00004', '2601.00003', '2601.00002'])
  })
  it('keeps the same list while nothing is dismissed', () => {
    expect(listedPapers(papers, marks('2601.00001'))).toBe(papers)
  })
})

describe('reading state limits', () => {
  it('counts unread papers only when the reading state is known', () => {
    expect(countPapers(papers, marks('2601.00001'), { phase: 'ready' })).toEqual({
      all: 4,
      direct: 1,
      adjacent: 1,
      unread: 3
    })
    expect(countPapers(papers, marks(), { phase: 'loading' }).unread).toBeNull()
    expect(countPapers(papers, marks(), { phase: 'failed' }).unread).toBeNull()
  })

  it('replaces the unread filter while the reading state is unknown', () => {
    expect(availableFilter('unread', { phase: 'ready' })).toBe('unread')
    expect(availableFilter('unread', { phase: 'failed' })).toBe('all')
    expect(availableFilter('unread', { phase: 'loading' })).toBe('all')
    expect(availableFilter('direct', { phase: 'failed' })).toBe('direct')
  })
})

describe('neighborPapers', () => {
  it('follows the visible order and stops at both ends', () => {
    expect(neighborPapers(papers, '2601.00004')).toEqual({ previous: null, next: '2601.00001' })
    expect(neighborPapers(papers, '2601.00001')).toEqual({
      previous: '2601.00004',
      next: '2601.00003'
    })
    expect(neighborPapers(papers, '2601.00002')).toEqual({ previous: '2601.00003', next: null })
    expect(neighborPapers(papers, '2601.09999')).toEqual({ previous: null, next: null })
  })
})

describe('focusAfterClose', () => {
  const before = ['a', 'b', 'c']
  it('returns to the row of the closed paper when it is still listed', () => {
    expect(focusAfterClose(before, before, 'b')).toEqual({ target: 'paper', arxivId: 'b' })
  })
  it('moves to the next row when the closed paper left the unread list', () => {
    expect(focusAfterClose(before, ['a', 'c'], 'b')).toEqual({ target: 'paper', arxivId: 'c' })
  })
  it('moves to the previous row when the closed paper was last', () => {
    expect(focusAfterClose(before, ['a', 'b'], 'c')).toEqual({ target: 'paper', arxivId: 'b' })
  })
  it('skips neighbors that left the list as well', () => {
    expect(focusAfterClose(before, ['c'], 'a')).toEqual({ target: 'paper', arxivId: 'c' })
    expect(focusAfterClose(before, ['a'], 'c')).toEqual({ target: 'paper', arxivId: 'a' })
  })
  it('moves to the unread filter when the list is empty or the row is unknown', () => {
    expect(focusAfterClose(['a'], [], 'a')).toEqual({ target: 'unread-filter' })
    expect(focusAfterClose(before, ['a'], 'x')).toEqual({ target: 'unread-filter' })
  })
  it('moves to the row that took the place of the last one', () => {
    expect(focusAfterClose(before, ['a', 'b', 'd'], 'c')).toEqual({ target: 'paper', arxivId: 'd' })
  })
  it('moves to the page title when nothing is left after a dismissal', () => {
    expect(focusAfterClose(before, ['a', 'c'], 'b', 'title')).toEqual({
      target: 'paper',
      arxivId: 'c'
    })
    expect(focusAfterClose(['a'], [], 'a', 'title')).toEqual({ target: 'title' })
    expect(focusAfterClose(before, ['a'], 'x', 'title')).toEqual({ target: 'title' })
  })
})
