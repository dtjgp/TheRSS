import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type {
  LibraryEntry,
  LibrarySearch,
  SearchHit,
  SearchPlace,
  WorkKey,
  WorkState
} from '../../../../shared/library'
import { arxivKey, itemKey, uuid } from '../app/fakeLibrary.testSupport'
import { READER_NOTE_CATEGORIES } from '../../../../shared/readerDisplay'
import { setLanguage } from '../copy/language'
import { describeResults } from './describeResults'
import { rowOf } from './searchController'

const YEAR = new Date().getFullYear()
const ONE = arxivKey('2601.00001')
const TWO = arxivKey('2601.00002')
/** The first eight digits of the short numbers of these two notes are the same. */
const COLLISION = ['00000000-0000-4000-8000-0000000088eb', '00000000-0000-4000-8000-000000043938']
type Marks = Partial<WorkState['marks']>

const state = (key: WorkKey, marks: Marks = {}, more: Partial<WorkState> = {}): WorkState => ({
  key,
  marks: { saved: false, queued: false, read: false, dismissed: false, ...marks },
  projectIds: [],
  noteCount: 0,
  analysisCount: 0,
  isStored: true,
  ...more
})
const entry = (own: WorkState, more: Partial<LibraryEntry> = {}): LibraryEntry => ({
  state: own,
  arxivId: own.key.startsWith('arxiv:') ? own.key.slice(6) : null,
  itemKind: 'paper',
  title: { text: 'Same title', from: 'item' },
  reason: null,
  priority: null,
  source: null,
  date: null,
  ...more
})
const place = (group: SearchPlace['group'], date: string | null = null, weekly = false) => ({
  group,
  date: date && `${YEAR}-${date}`,
  weekly
})
const work = (
  own: WorkState,
  found: readonly SearchPlace[],
  more: Partial<LibraryEntry> = {}
): SearchHit => ({ kind: 'work', entry: entry(own, more), origin: { kind: 'work' }, found })
const describeAll = (hits: readonly SearchHit[], works = new Map<WorkKey, WorkState>()) => {
  const groups: LibrarySearch['groups'] = [{ group: 'saved', hits, more: false }]
  const rows = describeResults(groups, works)
  return hits.map((hit) => rows.get(rowOf(hit))!)
}
const lines = (...hits: readonly SearchHit[]) => describeAll(hits).map(({ line }) => line)

it('writes every place that was found, the state first', () => {
  expect(
    lines(work(state(ONE, { saved: true }), [place('daily', '12-20'), place('saved')]))
  ).toEqual(['收藏，日报 12月20日'])
  expect(
    lines(
      work(state(ONE, { saved: true, queued: true }), [
        place('daily', '12-20'),
        place('daily', '12-19'),
        place('saved', '12-21', true),
        place('results', '12-18'),
        place('notes'),
        place('analyses')
      ])
    )
  ).toEqual(['收藏，日报 12月20日、12月19日，周报 12月21日，12月18日的检索，摘记，分析'])
})

it('writes the real reason of a work that is not saved, and never “收藏”', () => {
  const other = [place('other')]
  expect(lines(work(state(ONE, { queued: true }), [place('other', '12-21', true)]))).toEqual([
    '待读，周报 12月21日'
  ])
  expect(lines(work(state(ONE, { read: true }), [place('other', '12-20')]))).toEqual([
    '已读，日报 12月20日'
  ])
  expect(lines(work(state(ONE, {}, { projectIds: [uuid(1)] }), other))).toEqual(['已加入项目'])
  expect(lines(work(state(ONE, {}, { noteCount: 2 }), other))).toEqual(['有摘记'])
  expect(lines(work(state(ONE, {}, { noteCount: 2 }), [...other, place('notes')]))).toEqual([
    '摘记'
  ])
})

it('writes “已忽略” after the description, also for a note', () => {
  const own = state(ONE, { dismissed: true, queued: true }, { noteCount: 1 })
  expect(
    lines(work(own, [place('daily', '12-20'), place('other')]), {
      kind: 'note',
      entry: entry(own),
      noteId: uuid(1),
      excerpt: 'a KV cache'
    })
  ).toEqual(['待读，有摘记，日报 12月20日 · 已忽略', '摘记：a KV cache · 已忽略'])
  expect(lines(work(state(ONE, { dismissed: true }), [place('other')]))).toEqual(['已忽略'])
})

it('uses the state that the library has now', () => {
  const hit = work(state(ONE, { saved: true }), [place('saved')])
  const now = new Map([[ONE, state(ONE, { queued: true })]])
  expect(describeAll([hit], now)[0]!.line).toBe('待读')
})

it('shows a project, a note and an analysis with their own titles', () => {
  const project = { id: uuid(1), name: '边缘推理', count: 4 }
  const own = state(ONE)
  expect(
    describeAll([
      { kind: 'project', project },
      { kind: 'note', entry: entry(own), noteId: uuid(2), excerpt: 'KV' },
      { kind: 'analysis', entry: entry(own), analysisId: 'a' },
      { kind: 'analysis', entry: null, analysisId: 'b' }
    ])
  ).toEqual([
    { title: '边缘推理', line: '项目，4 条', icon: 'folder' },
    { title: 'Same title', line: '摘记：KV', icon: 'description' },
    { title: 'Same title', line: '分析', icon: 'article' },
    { title: '标题未知', line: '分析', icon: 'article' }
  ])
  const code = work(own, [place('other')], { itemKind: 'repository' })
  expect(describeAll([code])[0]!.icon).toBe('code')
})

it('adds the number to equal titles, and to a paper without a title', () => {
  const saved = [place('saved')]
  const mark = { saved: true }
  expect(
    lines(
      work(state(ONE, mark), saved),
      work(state(TWO, mark), saved),
      work(state(arxivKey('2601.00003'), mark), saved, { title: { text: 'Other', from: 'item' } }),
      work(state(arxivKey('2601.00004'), mark), saved, { title: null })
    )
  ).toEqual([
    '收藏 · arXiv 2601.00001',
    '收藏 · arXiv 2601.00002',
    '收藏',
    '收藏 · arXiv 2601.00004'
  ])
})

it('adds the date, and then a short number, to other records that look the same', () => {
  const repo = (name: string, date: string) =>
    work(state(itemKey(name), { saved: true }), [place('saved')], {
      source: 'github',
      itemKind: 'repository',
      date
    })
  const [first, second, third] = lines(
    repo('one', `${YEAR}-12-01`),
    repo('two', `${YEAR}-12-01`),
    repo('three', `${YEAR}-12-02`)
  )
  expect(third).toBe('收藏 · 12月2日')
  expect(first).toMatch(/^收藏 · 12月1日 · 编号 [0-9a-f]{8}$/u)
  expect(second).toMatch(/^收藏 · 12月1日 · 编号 [0-9a-f]{8}$/u)
  expect(first).not.toBe(second)
})

it('tells two equal notes of one paper apart, the same way beside any others', () => {
  const note = (id: number): SearchHit => ({
    kind: 'note',
    entry: entry(state(ONE)),
    noteId: uuid(id),
    excerpt: 'KV'
  })
  const [first, second] = lines(note(1), note(2))
  expect(first).toMatch(/^摘记：KV · 编号 [0-9a-f]{8}$/u)
  expect(first).not.toBe(second)
  expect(lines(note(3), note(2))[1]).toBe(second)
})

it.each([[false], [true]])('makes equal short numbers longer, in any order: %s', (reversed) => {
  const note = (noteId: string): SearchHit => ({
    kind: 'note',
    entry: entry(state(ONE)),
    noteId,
    excerpt: 'KV'
  })
  const hits = [...COLLISION, uuid(1)].map(note)
  const all = reversed ? hits.toReversed() : hits
  const found = new Map(lines(...all).map((line, index) => [rowOf(all[index]!), line]))
  expect(new Set(found.values()).size).toBe(3)
  const [first, second] = COLLISION.map((id) => found.get(`note:${id}`)!)
  expect(first).toMatch(/ · 编号 [0-9a-f]{8}-[0-9a-f]{8}$/u)
  expect(second!.slice(0, -9)).toBe(first!.slice(0, -9))
  expect(found.get(`note:${uuid(1)}`)).toMatch(/ · 编号 [0-9a-f]{8}$/u)
})

describe('in English', () => {
  beforeEach(() => setLanguage('en'))
  afterEach(() => setLanguage('zh'))

  it('gives a project whose name is “Untitled” no number', () => {
    const project = { id: uuid(1), name: 'Untitled', count: 1 }
    expect(
      describeAll([
        { kind: 'project', project },
        work(state(ONE, { saved: true }), [place('saved')], { title: null })
      ])
    ).toEqual([
      { title: 'Untitled', line: 'Project, 1 item', icon: 'folder' },
      { title: 'Untitled', line: 'Saved · arXiv 2601.00001', icon: 'article' }
    ])
  })

  it('takes a title that a source gave as a title, also “Untitled”', () => {
    const named = { title: { text: 'Untitled', from: 'item' } } as const
    expect(lines(work(state(ONE, { saved: true }), [place('saved')], named))).toEqual(['Saved'])
  })

  it('shows the category of a note by its name of this language', () => {
    const note = (excerpt: string): SearchHit => ({
      ...{ kind: 'note', entry: entry(state(ONE)), noteId: uuid(1), excerpt }
    })
    const [method] = READER_NOTE_CATEGORIES
    expect(lines(note(`[${method}] a KV cache`))).toEqual(['Note: [Method] a KV cache'])
    expect(lines(note('[Method] typed'))).toEqual(['Note: [Method] typed'])
    setLanguage('zh')
    expect(lines(note(`[${method}] a KV cache`))).toEqual(['摘记：[方法] a KV cache'])
  })
})
