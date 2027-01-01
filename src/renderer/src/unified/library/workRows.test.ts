import { describe, expect, it } from 'vitest'
import type { LibraryEntry, WorkKey, WorkMark, WorkState } from '../../../../shared/library'
import {
  addRows,
  belongs,
  goalOf,
  keepOpen,
  NEXT_PAGE,
  NO_ROWS,
  rowsFor,
  shownRows,
  stepsOf,
  withRest,
  type ReadRows
} from './workRows'

const key = (id: string) => `item:${id}` as WorkKey
const state = (id: string, marks: Partial<Record<WorkMark, boolean>> = {}): WorkState => ({
  key: key(id),
  marks: { saved: false, queued: false, read: false, dismissed: false, ...marks },
  projectIds: [],
  noteCount: 0,
  analysisCount: 0,
  isStored: true
})
const entry = (id: string, itemKind: LibraryEntry['itemKind'] = 'paper'): LibraryEntry => ({
  state: state(id),
  arxivId: null,
  itemKind,
  title: null,
  reason: null,
  priority: null,
  source: null,
  date: null
})
const ids = ({ rows }: Pick<ReadRows, 'rows'>) => rows.map((row) => row.state.key.slice(5)).join('')
const page = (rows: readonly LibraryEntry[], total: number, next: string | null, others = 0) => ({
  entries: rows,
  total,
  others,
  next
})
const always = () => true
/** Every page is counted anew. */
const addPage = (
  earlier: ReadRows,
  added: ReturnType<typeof page>,
  isCounted: (row: LibraryEntry) => boolean
) => withRest(addRows(earlier, added), added, isCounted)
const without =
  (...gone: string[]) =>
  (row: LibraryEntry) =>
    !gone.some((id) => row.state.key === key(id))

describe('what belongs to a list', () => {
  it('follows the mark of the tab, and a dismissed work is only in its own tab', () => {
    expect(belongs('queued', state('a', { queued: true }))).toBe(true)
    expect(belongs('saved', state('a', { queued: true }))).toBe(false)
    const dismissed = state('a', { queued: true, dismissed: true })
    expect(belongs('queued', dismissed)).toBe(false)
    expect(belongs('dismissed', dismissed)).toBe(true)
    expect(belongs('analyzed', { ...state('a'), analysisCount: 1 })).toBe(true)
    expect(belongs('analyzed', state('a'))).toBe(false)
    const joined = { ...state('a'), projectIds: ['one'] }
    expect(belongs({ projectId: 'one' }, joined)).toBe(true)
    expect(belongs({ projectId: 'two' }, joined)).toBe(false)
  })
})

describe('the pages', () => {
  const first = addPage(NO_ROWS, page([entry('a'), entry('b', 'post')], 6, '2', 3), always)

  it('say how many works are still to come', () => {
    expect(first.rest).toEqual({ all: 4, others: 2 })
    expect(shownRows(first, always, null)).toMatchObject({ count: 2, total: 6, others: 3 })
  })

  it('count an earlier row only when the library did', () => {
    // “a” was removed, and a work that was not read yet too.
    const second = addPage(first, page([entry('c'), entry('d')], 4, '4', 2), without('a'))
    expect(ids(second)).toBe('abcd')
    expect(second.rest).toEqual({ all: 1, others: 1 })
    expect(shownRows(second, without('a'), null)).toMatchObject({ count: 3, total: 4, others: 2 })
  })

  it('end with the rows that are there, whatever the total was', () => {
    const last = addPage(first, page([entry('c')], 9, null, 9), always)
    expect(shownRows(last, always, null)).toMatchObject({ count: 3, total: 3, others: 1 })
  })

  it('never show a work twice', () => {
    expect(ids(addPage(first, page([entry('b'), entry('c')], 3, null), always))).toBe('abc')
  })
})

describe('the open work', () => {
  const read = addPage(NO_ROWS, page([entry('a'), entry('b'), entry('c')], 3, null), always)

  it('stays when it leaves the list, but is not counted', () => {
    expect(shownRows(read, without('b'), key('b'))).toMatchObject({ count: 2, total: 2 })
    expect(ids(shownRows(read, without('b'), key('b')))).toBe('abc')
    expect(ids(shownRows(read, without('b'), null))).toBe('ac')
  })

  it('still has its place between the others when its row leaves at once', () => {
    const { rows, order } = shownRows(read, without('b'), key('b'), true)
    expect(ids({ rows })).toBe('ac')
    expect(ids({ rows: order })).toBe('abc')
  })

  it('stays at its place when a new reading does not have it', () => {
    const again = addPage(NO_ROWS, page([entry('x'), entry('a'), entry('c')], 3, null), always)
    const kept = keepOpen(again, read.rows, key('b'))
    expect(ids(kept)).toBe('xabc')
    expect(shownRows(kept, always, key('b'))).toMatchObject({ count: 3, total: 3 })
    expect(ids(shownRows(kept, always, null))).toBe('xac')
  })

  it('goes before its later neighbour without an earlier one, and has no place without any', () => {
    const again = addPage(NO_ROWS, page([entry('x'), entry('c')], 2, null), always)
    expect(ids(keepOpen(again, read.rows, key('a')))).toBe('xac')
    const others = addPage(NO_ROWS, page([entry('x')], 1, null), always)
    expect(keepOpen(others, read.rows, key('a'))).toBe(others)
    expect(ids(keepOpen(NO_ROWS, read.rows, key('a')))).toBe('a')
  })

  it('is not added when it is there, or when it was not there before', () => {
    expect(keepOpen(read, read.rows, key('a'))).toBe(read)
    expect(keepOpen(read, read.rows, key('z'))).toBe(read)
  })

  it('belongs to the list again when a later page has it', () => {
    const again = addPage(NO_ROWS, page([entry('a')], 3, '1'), always)
    const kept = keepOpen(again, read.rows, key('b'))
    const more = addPage(kept, page([entry('c'), entry('b')], 3, null), always)
    expect(ids(more)).toBe('acb')
    expect(more.extra).toBeNull()
    expect(shownRows(more, always, null)).toMatchObject({ count: 3, total: 3 })
  })

  it('does not hide a work that is still to come', () => {
    const again = addPage(NO_ROWS, page([entry('a')], 5, '1'), always)
    const kept = keepOpen(again, read.rows, key('b'))
    const more = addPage(kept, page([entry('c')], 5, '2'), always)
    expect(shownRows(more, always, key('b'))).toMatchObject({ count: 2, total: 5 })
  })
})

describe('the rows that have to be read', () => {
  const before = [entry('a'), entry('b'), entry('c')]
  const rowsOf = (names: string, isEnd: boolean) => ({
    rows: [...names].map((name) => entry(name)),
    next: isEnd ? null : 'more',
    extra: null
  })
  const isIn = (names: string) => (work: WorkKey) => names.includes(work.slice(5))

  it('end with the work, or go on while a later page can have it', () => {
    const goal = goalOf(key('b'), before, 'earlier')
    expect(rowsFor([goal], rowsOf('xaby', false), isIn('abc'), always)).toBe(3)
    expect(rowsFor([goal], rowsOf('xa', false), isIn('abc'), always)).toBeNull()
    expect(rowsFor([goal], rowsOf('xa', true), isIn('abc'), always)).toBe(2)
    expect(
      rowsFor([goalOf(key('z'), before, 'earlier')], rowsOf('x', true), isIn('z'), always)
    ).toBe(0)
  })

  it('end with the nearest neighbour of a work that has gone', () => {
    const rows = rowsOf('xaycz', false)
    expect(rowsFor([goalOf(key('b'), before, 'earlier')], rows, isIn('ac'), always)).toBe(2)
    expect(rowsFor([goalOf(key('b'), before, 'later')], rows, isIn('ac'), always)).toBe(4)
    expect(
      rowsFor([goalOf(key('b'), before, 'earlier')], rowsOf('x', false), isIn('ac'), always)
    ).toBeNull()
    expect(
      rowsFor([goalOf(key('b'), before, 'earlier')], rowsOf('x', false), isIn(''), always)
    ).toBe(0)
  })

  it('have the row behind the work when the reader waits for it, unless nothing follows', () => {
    const goal = goalOf(key('b'), before, 'earlier', 1)
    expect(rowsFor([goal], rowsOf('ab', false), isIn('abc'), always)).toBeNull()
    expect(rowsFor([goal], rowsOf('ab', true), isIn('abc'), always)).toBe(2)
    expect(rowsFor([goal], rowsOf('abxy', false), isIn('abc'), always)).toBe(3)
  })

  it('have a row behind the work that can be seen', () => {
    const goal = goalOf(key('b'), before, 'earlier', 1)
    const rows = { ...rowsOf('abcdy', false), extra: key('d') }
    expect(rowsFor([goal], rows, isIn('abc'), without('c'))).toBe(5)
    expect(rowsFor([goal], rows, isIn('abc'), without('c', 'y'))).toBeNull()
  })

  it('are enough for the goal that is farthest behind', () => {
    const goals = [goalOf(key('a'), before, 'later'), goalOf(key('c'), before, 'later')]
    expect(rowsFor(goals, rowsOf('abcd', false), isIn('abc'), always)).toBe(3)
  })
})

describe('the steps of the reader', () => {
  const keys = ['a', 'b', 'c'].map(key)

  it('lead to the rows beside its work, and from the last one to the next page', () => {
    expect(stepsOf(keys, key('b'), true)).toEqual({ previous: key('a'), next: key('c') })
    expect(stepsOf(keys, key('a'), false)).toEqual({ previous: null, next: key('b') })
    expect(stepsOf(keys, key('c'), true)).toEqual({ previous: key('b'), next: NEXT_PAGE })
    expect(stepsOf(keys, key('c'), false)).toEqual({ previous: key('b'), next: null })
  })

  it('lead nowhere without a place of its work', () => {
    expect(stepsOf(keys, key('z'), true)).toEqual({ previous: null, next: null })
    expect(stepsOf(keys, null, true)).toEqual({ previous: null, next: null })
  })
})
