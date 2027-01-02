import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { LibraryListRequest, LibraryPage } from '../../../shared/library'
import { readRecord } from './entries'
import { A, B, Lab, day, done, work } from './lab.testSupport'
import { readList } from './lists'

const P = '2612.00001'
const FIRST: LibraryListRequest = { view: 'saved', type: 'all', wiki: 'all', cursor: null }
const NONE: ReadonlySet<string> = new Set()
const read = (
  lab: Lab,
  request: Partial<LibraryListRequest>,
  recorded: ReadonlySet<string> | null = NONE
) =>
  lab.library.read(() =>
    readList(lab.library.tables, { ...FIRST, ...request }, recorded, lab.library.generation)
  ).value as LibraryPage | 'expired'
const page = (...of: Parameters<typeof read>): LibraryPage => {
  const result = read(...of)
  if (result === 'expired') throw new Error('Expected a page')
  return result
}
const keys = ({ entries }: LibraryPage) => entries.map(({ state }) => String(state.key))
/** Follows the cursors to the end and returns every key. */
const all = (lab: Lab, request: Partial<LibraryListRequest>, recorded = NONE): string[] => {
  const found: string[] = []
  let cursor: string | null = null
  do {
    const next: LibraryPage = page(lab, { ...request, cursor }, recorded)
    found.push(...keys(next))
    expect(next.next === null).toBe(found.length === next.total)
    cursor = next.next
  } while (cursor)
  return found
}
/** In these tests only the papers have a number of arXiv. */
const isOther = (key: string): boolean => !key.startsWith('arxiv:')
const repo = (index: number) => `repo-${String(index).padStart(3, '0')}`
const saved = (count: number) => {
  const lab = new Lab()
  lab.database.transaction(() => {
    for (let index = 0; index < count; index += 1)
      lab.item(repo(index), {
        source: 'github',
        kind: 'repository',
        triage: 'saved',
        // Many works have the same time.
        at: day(1 + Math.min(20, Math.floor(index / 3)))
      })
  })()
  lab.open()
  return lab
}

describe('D22: every tab, type and wiki filter', () => {
  const lab = () => {
    const made = new Lab()
    const kinds = ['paper', 'repository', 'model', 'dataset', 'article', 'post']
    made.database.transaction(() => {
      for (let index = 0; index < 120; index += 1) {
        const kind = String(kinds[index % 6])
        const id = `${kind}-${index}`
        made.item(id, {
          source: kind === 'paper' ? 'arxiv' : 'github',
          kind,
          externalId: kind === 'paper' ? `2612.${String(index + 1).padStart(5, '0')}` : id,
          triage: index % 5 === 4 ? 'dismissed' : index % 2 === 0 ? 'saved' : 'new',
          at: day(1 + (index % 9))
        })
        if (index % 4 === 0) made.analysis(`analysis-${index}`, id)
        if (index % 8 === 0) made.analysis(`again-${index}`, id)
      }
    })()
    made.open()
    const projectId = randomUUID()
    done(made.change({ kind: 'create-project', projectId, name: 'Edge', first: null }))
    made.rows('SELECT work_key FROM library_item ORDER BY 1').forEach((row, index) => {
      const key = String(row['work_key']).replace(/^(?:arxiv|item):/u, '')
      if (index % 3 === 0) {
        const origin = { kind: 'work' } as const
        made.change({ kind: 'member', key: work(key), origin, projectId, value: true })
      }
      if (index % 2 === 0) made.mark(key, 'queued', true)
    })
    return { made, projectId }
  }

  it('counts the entries that are no papers over all pages, in every view and filter', () => {
    const { made, projectId } = lab()
    const recorded = new Set(['2612.00001', '2612.00013', '2612.00025'])
    const counts = new Set<number>()
    for (const view of ['queued', 'saved', 'analyzed', 'dismissed', { projectId }] as const)
      for (const wiki of ['all', 'recorded', 'other'] as const) {
        const of = (type: LibraryListRequest['type']) => page(made, { view, type, wiki }, recorded)
        const { others } = of('all')
        counts.add(others)
        expect(others).toBe(all(made, { view, wiki }, recorded).filter(isOther).length)
        expect(others).toBe(of('all').total - of('paper').total)
        expect(of('paper').others).toBe(0)
        for (const type of ['code', 'article'] as const)
          expect(of(type).others).toBe(of(type).total)
      }
    expect(counts.size).toBeGreaterThan(4)
  })

  it('S02: counts a paper without a number of arXiv as a paper', () => {
    const lab = new Lab()
      .item('x', { source: 'folo:302', externalId: 'not-arxiv', triage: 'saved' })
      .item('tool', { source: 'github', kind: 'repository', triage: 'saved' })
    expect(page(lab, {})).toMatchObject({ total: 2, others: 1 })
    expect(page(lab, { type: 'paper' })).toMatchObject({ total: 1, others: 0 })
  })

  it('has a total that equals the works of all pages', () => {
    const { made, projectId } = lab()
    const recorded = new Set(['2612.00001', '2612.00013', '2612.00025', '2612.09999'])
    const sizes = new Set<number>()
    for (const view of ['queued', 'saved', 'analyzed', 'dismissed', { projectId }] as const)
      for (const type of ['all', 'paper', 'code', 'article'] as const) {
        const found = Object.fromEntries(
          (['all', 'recorded', 'other'] as const).map((wiki) => {
            const list = all(made, { view, type, wiki }, recorded)
            expect(new Set(list).size).toBe(list.length)
            expect(page(made, { view, type, wiki }, recorded).total).toBe(list.length)
            return [wiki, list]
          })
        ) as Record<'all' | 'recorded' | 'other', string[]>
        sizes.add(found.all.length)
        expect([...found.recorded, ...found.other].sort()).toEqual([...found.all].sort())
        expect(found.recorded.every((key) => recorded.has(key.slice(6)))).toBe(true)
      }
    expect(sizes.size).toBeGreaterThan(5)
  })

  it('has every kind of each type', () => {
    const made = new Lab()
    const kinds = ['paper', 'repository', 'model', 'dataset', 'article', 'post']
    for (const kind of kinds) made.item(kind, { source: 'github', kind, triage: 'saved' })
    made.open()
    const keys = (type: 'all' | 'paper' | 'code' | 'article') => all(made, { type }).sort()
    expect(keys('paper')).toEqual(['item:paper'])
    expect(keys('code')).toEqual(['item:dataset', 'item:model', 'item:repository'])
    expect(keys('article')).toEqual(['item:article', 'item:post'])
    expect(keys('all')).toHaveLength(6)
  })

  it('has no result for a wiki filter when the wiki cannot be read', () => {
    const { made } = lab()
    expect(page(made, { wiki: 'other' }, null)).toEqual({
      entries: [],
      total: 0,
      others: 0,
      next: null,
      wikiReadable: false
    })
    expect(page(made, {}, null)).toMatchObject({ wikiReadable: false, total: 48 })
  })

  it('has an empty page for an unknown project', () => {
    expect(page(new Lab(), { view: { projectId: randomUUID() } })).toMatchObject({ total: 0 })
  })
})

describe('L1 and D26: browsing', () => {
  it('says on each page whether the whole list has something else than papers', () => {
    const lab = new Lab()
    const paper = (index: number) => `2612.${String(index + 1).padStart(5, '0')}`
    lab.database.transaction(() => {
      for (let index = 0; index < 50; index += 1)
        lab.item(`p${index}`, { externalId: paper(index), triage: 'saved', at: day(5) })
      lab.item('old', { source: 'github', kind: 'repository', triage: 'saved', at: day(1) })
      lab.item('new', { source: 'github', kind: 'repository' })
      lab.item('other', { source: 'github', kind: 'model' })
    })()
    lab.open()
    const projectId = randomUUID()
    const view = { projectId }
    done(lab.change({ kind: 'create-project', projectId, name: 'Edge', first: null }))
    const add = (key: string) =>
      done(
        lab.change({
          ...{ kind: 'member', key: work(key), origin: { kind: 'work' } as const },
          ...{ projectId, value: true }
        })
      )
    for (const key of ['old', ...Array.from({ length: 50 }, (_, index) => paper(index))]) add(key)

    for (const request of [{}, { view }]) {
      // Entry 51 is the only code, so the first page does not show it.
      const first = page(lab, request)
      expect(first.entries.map(({ itemKind }) => itemKind)).toEqual(Array(50).fill('paper'))
      expect(first).toMatchObject({ total: 51, others: 1 })
      expect(page(lab, { ...request, cursor: first.next })).toMatchObject({
        ...{ entries: [{ itemKind: 'repository' }], total: 51, others: 1 }
      })
      expect(page(lab, { ...request, type: 'paper' })).toMatchObject({ total: 50, others: 0 })
      expect(page(lab, { ...request, type: 'code' })).toMatchObject({ total: 1, others: 1 })
      expect(page(lab, { ...request, type: 'article' })).toMatchObject({ total: 0, others: 0 })
    }

    // What came after the start of this browsing is in neither number.
    const [saves, members] = [page(lab, {}), page(lab, { view })]
    done(lab.mark('new', 'saved', true))
    done(lab.mark('other', 'queued', true))
    add('other')
    expect(page(lab, { cursor: saves.next })).toMatchObject({ total: 51, others: 1 })
    expect(page(lab, { view, cursor: members.next })).toMatchObject({ total: 51, others: 1 })
    expect(page(lab, {})).toMatchObject({ total: 52, others: 2 })
    expect(page(lab, { view })).toMatchObject({ total: 52, others: 2 })

    // A dismissed work leaves every list except its own.
    const again = page(lab, { view })
    done(lab.mark('old', 'dismissed', true))
    expect(page(lab, { view, cursor: again.next })).toMatchObject({ total: 51, others: 1 })
    expect(page(lab, {})).toMatchObject({ total: 51, others: 1 })
    expect(page(lab, { view: 'dismissed' })).toMatchObject({ total: 1, others: 1 })
  })

  it('reaches 150 different works with the same total on each page', () => {
    const lab = saved(150)
    const first = page(lab, {})
    expect(first.entries).toHaveLength(50)
    expect(first.total).toBe(150)
    expect(new Set(all(lab, {})).size).toBe(150)
  })

  it('leaves out what came later and what left', () => {
    const lab = saved(150)
    lab.item('later', { source: 'github', kind: 'repository' }).library.takeOver(true)
    const first = page(lab, {})
    done(lab.mark('later', 'saved', true))
    const unseen = keys(page(lab, { cursor: first.next })).at(-1) as string
    done(lab.mark(unseen.slice(5), 'saved', false))
    const rest: string[] = []
    let cursor = first.next
    while (cursor) {
      const next = page(lab, { cursor })
      expect(next.total).toBe(149)
      rest.push(...keys(next))
      cursor = next.next
    }
    const browsed = [...keys(first), ...rest]
    expect(new Set(browsed).size).toBe(149)
    expect(browsed).not.toContain('item:later')
    expect(browsed).not.toContain(unseen)
    expect(keys(page(lab, {}))[0]).toBe('item:later')
  })

  it('orders and bounds the analyses by the last one of each work', () => {
    const lab = saved(120)
    lab.database.transaction(() => {
      for (let index = 0; index < 110; index += 1) lab.analysis(`one-${index}`, repo(index))
    })()
    const first = page(lab, { view: 'analyzed' })
    expect(keys(first)[0]).toBe(`item:${repo(109)}`)
    // A new analysis of an unseen and of a new work leaves this browsing as it is.
    lab.analysis('two', repo(0)).analysis('three', repo(115))
    const second = page(lab, { view: 'analyzed', cursor: first.next })
    const third = page(lab, { view: 'analyzed', cursor: second.next })
    expect(new Set([first, second, third].flatMap(keys)).size).toBe(110)
    expect([first, second, third].map(({ total }) => total)).toEqual([110, 110, 110])
    expect(keys(page(lab, { view: 'analyzed' })).slice(0, 2)).toEqual([
      `item:${repo(115)}`,
      `item:${repo(0)}`
    ])
  })

  it('expires when an older entry can return', () => {
    const lab = saved(151)
    const newest = keys(page(lab, {}))[0]?.slice(5) as string
    done(lab.mark(newest, 'dismissed', true))
    const cursor = () => page(lab, {}).next
    const expired = (request: Partial<LibraryListRequest>) => read(lab, request) === 'expired'

    let old = cursor()
    expect(page(lab, {}).total).toBe(150)
    done(lab.mark(newest, 'dismissed', false))
    expect(expired({ cursor: old })).toBe(true)
    expect(new Set(all(lab, {})).size).toBe(151)

    const unsaved = lab.mark(newest, 'saved', false)
    old = cursor()
    done(lab.undo(unsaved))
    expect(expired({ cursor: old })).toBe(true)

    old = cursor()
    lab.reader(A, P, { bookmarked: true }).library.takeOver(true)
    expect(expired({ cursor: old })).toBe(true)

    old = cursor()
    lab.library.relist()
    expect(expired({ cursor: old })).toBe(true)

    old = cursor()
    expect(expired({ cursor: old })).toBe(false)
    expect(expired({ cursor: old, type: 'code' })).toBe(true)
    expect(expired({ cursor: 'bm90IGpzb24' })).toBe(true)
    lab.restart()
    expect(expired({ cursor: old })).toBe(true)
  })
})

describe('the entries and the record of a work', () => {
  const record = (lab: Lab, id: string) =>
    lab.library.read(() => readRecord(lab.library.tables, work(id))).value

  it('names the source of each title', () => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved', at: day(1) })
      .reader(A, '2612.00002', { bookmarked: true, at: day(2) })
      .reader(A, '2612.00003', { bookmarked: true, at: day(3) })
      .reader(B, '2612.00004', { bookmarked: true, at: day(4) })
    lab.open()
    lab
      .sql(
        `UPDATE library_work SET fallback_title = 'Weekly', fallback_kind = 'weekly',
           fallback_date = '2026-12-14' WHERE arxiv_id IN ('2612.00002', '2612.00003')`
      )
      .sql("INSERT INTO library_report_edition VALUES ('s', '2026-12-15', 'completed', 'now')")
      .sql(
        `INSERT INTO library_report_paper VALUES
           ('s', '2026-12-15', '2612.00003', 'Daily', 'Because', 'high', 9)`
      )
    lab.library.tables.openReports = () => 's'
    expect(
      page(lab, {}).entries.map(({ title, reason, priority, source, date, arxivId }) => [
        arxivId,
        title,
        reason,
        priority,
        source,
        date
      ])
    ).toEqual([
      ['2612.00004', null, null, null, null, null],
      [
        '2612.00003',
        { text: 'Daily', from: { report: 'daily', date: '2026-12-15' } },
        'Because',
        'high',
        null,
        '2026-12-15'
      ],
      [
        '2612.00002',
        { text: 'Weekly', from: { report: 'weekly', date: '2026-12-14' } },
        null,
        null,
        null,
        '2026-12-14'
      ],
      [P, { text: 'Title of v1', from: 'item' }, null, null, 'arxiv', '2026-12-01']
    ])
    expect(record(lab, '2612.00003')).toMatchObject({ editions: ['2026-12-15'], versions: [] })
  })

  it('L2: has every version, note and analysis, each with its own content', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'saved', summary: 'First' })
      .item('v2', { externalId: `${P}v2`, summary: ' ', seenAt: day(9) })
      .item('hf', { externalId: P, source: 'folo:64' })
      .analysis('one', 'v1')
      .analysis('two', 'v2')
      .reader(A, P, { notes: ['X'], read: true })
    lab.sql("UPDATE analysis_artifact SET source_hash = 'legacy-unavailable' WHERE id = 'two'")
    expect(record(lab, P)).toMatchObject({
      entry: { state: { marks: { saved: true, read: true }, noteCount: 1, analysisCount: 2 } },
      versions: [
        { itemId: 'v2', summary: null, about: true, obtainedAt: day(9), saved: false },
        { itemId: 'v1', summary: 'First', saved: true, authors: ['A. Author'] },
        { itemId: 'hf' }
      ],
      notes: [{ text: 'X' }],
      analyses: [
        { artifact: { id: 'two', itemId: 'v2' }, freshness: 'legacy_unavailable' },
        { artifact: { id: 'one', itemId: 'v1' }, freshness: 'stale' }
      ]
    })
    expect(record(lab, P)?.analyses[1]?.currentSourceHash).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('knows a search result without marks, and no unknown work', () => {
    const lab = new Lab().item('repo', { source: 'github', kind: 'repository' })
    expect(record(lab, 'repo')).toMatchObject({ entry: { itemKind: 'repository' }, notes: [] })
    expect(record(lab, P)).toBeUndefined()
  })

  it('keeps a saved version saved while the work is dismissed', () => {
    const lab = new Lab().item('v1', { externalId: P, triage: 'saved' })
    done(lab.mark(P, 'dismissed', true))
    expect(record(lab, P)?.versions).toMatchObject([{ saved: true }])
  })
})
