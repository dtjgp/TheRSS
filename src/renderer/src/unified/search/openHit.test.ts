import { expect, it, vi } from 'vitest'
import type { LibraryEntry, SearchHit, WorkOrigin } from '../../../../shared/library'
import { arxivKey, FakeLibrary } from '../app/fakeLibrary.testSupport'
import { nameOfHit, openHit } from './openHit'

const KEY = arxivKey('2612.00001')
const entry: LibraryEntry = new FakeLibrary().entryOf(KEY)
const hitOf = (origin: WorkOrigin): SearchHit => ({ kind: 'work', entry, origin, found: [] })
const item: WorkOrigin = { kind: 'item', itemId: 'arxiv:2612.00001v2' }
const report: WorkOrigin = {
  kind: 'report',
  ticket: `1.${'a'.repeat(64)}`,
  arxivId: '2612.00001',
  report: 'daily',
  date: '2026-12-20'
}

const opened = (hit: SearchHit, group: 'daily' | 'saved') => {
  const navigate = { openWork: vi.fn(), openRecord: vi.fn(), openProject: vi.fn() }
  openHit(navigate, hit, group)
  return navigate.openWork.mock.calls
}

it.each([item, report, { kind: 'work' } as const])(
  'R1: a daily hit gives the reader its origin $kind, and names no version to show',
  (origin) => {
    expect(opened(hitOf(origin), 'daily')).toEqual([[KEY, { origin }]])
  }
)

it('every other hit names the version that is shown and written', () => {
  expect(opened(hitOf(item), 'saved')).toEqual([[KEY, { itemId: item.itemId }]])
})

it('a row that keeps its place but writes to another one is another action', () => {
  expect(nameOfHit(hitOf(item), 'daily')).not.toBe(nameOfHit(hitOf(report), 'daily'))
})
