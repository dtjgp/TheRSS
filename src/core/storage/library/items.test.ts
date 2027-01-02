import { describe, expect, it } from 'vitest'
import type { WorkOrigin, WorkRecord } from '../../../shared/library'
import { hashAnalysisSource } from '../../analysis/sourceSnapshot'
import { applySavedSourceUpdate, getSavedSourceUpdate } from '../savedSourceUpdateStore'
import { readStatistics } from '../statisticsRepository'
import { contentHash, sortableTime } from './content'
import { readRecord } from './entries'
import type { FoundItem } from './items'
import { Lab, T0, day, done, work } from './lab.testSupport'

const P = '2612.00001'
const from = (sessionId: string, itemId: string): WorkOrigin => ({
  kind: 'session',
  sessionId,
  itemId
})
const version = (lab: Lab, id = P) =>
  (lab.library.read(() => readRecord(lab.library.tables, work(id))).value as WorkRecord).versions[0]
const now = new Date(day(28))

/** What an older version and the tools show of the old tables. */
const oldAnswers = (lab: Lab) => ({
  dashboard: lab.repository.getDashboardSnapshot(now),
  today: lab.repository.listDashboardItems(),
  saved: lab.repository.listSavedItems(),
  window: lab.repository.getSourceContentSnapshot('arxiv', now),
  shown: lab.rows('SELECT * FROM discovery_item WHERE excluded = 0 ORDER BY id'),
  statistics: readStatistics(lab.database, now, 7)
})

describe('D23: an inserted search result', () => {
  const session = (lab: Lab) =>
    lab.session('s1', day(10), [{ id: 'found', externalId: P, title: 'Found' }])

  it('changes no old answer when the source has items', () => {
    const lab = session(new Lab().item('other', { externalId: '2612.00002', seenAt: day(9) }))
    lab.open()
    const before = oldAnswers(lab)
    done(lab.mark(P, 'queued', true, from('s1', 'found')))
    expect(oldAnswers(lab)).toEqual(before)
    expect(
      lab.rows("SELECT triage_state, excluded, last_seen_at FROM discovery_item WHERE id = 'found'")
    ).toEqual([{ triage_state: 'new', excluded: 1, last_seen_at: day(9) }])
    expect(version(lab)).toMatchObject({ obtainedAt: day(10), about: false, title: 'Found' })
  })

  it('keeps a time of its source that cannot be read, as before', () => {
    const lab = session(new Lab().item('other', { externalId: '2612.00002', seenAt: 'never' }))
    lab.open()
    done(lab.mark(P, 'queued', true, from('s1', 'found')))
    expect(lab.rows("SELECT last_seen_at FROM discovery_item WHERE id = 'found'")).toEqual([
      { last_seen_at: 'never' }
    ])
  })

  it('changes only the time of the last refresh when it is the first of its source', () => {
    const lab = session(new Lab())
    lab.open()
    const before = oldAnswers(lab)
    done(lab.mark(P, 'queued', true, from('s1', 'found')))
    const after = oldAnswers(lab)
    const differences = Object.keys(before).filter(
      (name) =>
        JSON.stringify(after[name as keyof typeof after]) !==
        JSON.stringify(before[name as keyof typeof before])
    )
    expect(differences.every((name) => ['dashboard', 'window'].includes(name))).toBe(true)
    expect(after.today).toEqual([])
    expect(JSON.stringify(after.dashboard).replaceAll(`"${T0}"`, 'null')).toBe(
      JSON.stringify(before.dashboard)
    )
  })

  it('does not change an item that already exists', () => {
    const lab = new Lab()
      .item('found', { externalId: P, summary: 'Stored' })
      .session('s1', day(10), [{ id: 'found', externalId: P, summary: 'Another' }])
    lab.open()
    done(lab.mark(P, 'queued', true, from('s1', 'found')))
    expect(version(lab)).toMatchObject({ summary: 'Stored', about: true })
  })
})

describe('D23: the content that an analysis uses', () => {
  const make = (triage: 'saved' | 'viewed') =>
    new Lab().item('v1', { externalId: P, summary: 'Stored', triage }).session('s1', day(10), [
      { id: 'v1', externalId: P, summary: 'Newer' },
      { id: 'v2', externalId: `${P}v2` }
    ])
  const use = (lab: Lab, id = 'v1') =>
    lab.library.useSessionItem('s1', id, (time) =>
      lab.repository.materializeDiscoverResultForAnalysis('s1', id, time)
    )
  const summary = (lab: Lab) => lab.repository.getDiscoveryItem('v1')?.summary

  it('replaces an item that is not saved, with its time', () => {
    const lab = make('viewed')
    use(lab)
    expect(summary(lab)).toBe('Newer')
    expect(version(lab)).toMatchObject({ obtainedAt: day(10), about: false })
    use(lab, 'v2')
    expect(version(lab)).toMatchObject({ itemId: 'v2', obtainedAt: day(10), about: false })
    // No change of the old interface, so nothing is taken over from it.
    lab.library.takeOver(true)
    expect(lab.library.status).toMatchObject({ outside: 0 })
    expect(lab.marks(P)).toBe('')
  })

  it('keeps a saved item, also below a dismissal that the library has not taken over', () => {
    const lab = make('saved')
    lab.open()
    use(lab)
    expect(summary(lab)).toBe('Stored')
    done(lab.mark(P, 'dismissed', true))
    use(lab)
    expect(summary(lab)).toBe('Stored')
    done(lab.mark(P, 'dismissed', false))
    lab.triage('v1', 'dismissed')
    use(lab)
    expect(summary(lab)).toBe('Stored')
    expect(lab.marks(P)).toBe('saved dismissed')
  })

  it('replaces a dismissed item that was not saved, and a restore finds its state', () => {
    const lab = make('viewed')
    lab.open()
    done(lab.mark(P, 'dismissed', true))
    use(lab)
    expect(summary(lab)).toBe('Newer')
    expect(version(lab)).toMatchObject({ obtainedAt: day(10), about: false })
    expect(lab.marks(P)).toBe('dismissed')
    done(lab.mark(P, 'dismissed', false))
    expect(lab.repository.getDiscoveryItem('v1')?.triageState).toBe('viewed')
    expect(lab.marks(P)).toBe('')
  })

  it('passes an unknown result to the old check', () => {
    const lab = make('viewed')
    expect(() =>
      lab.library.useSessionItem('none', 'v1', (time) =>
        lab.repository.materializeDiscoverResultForAnalysis('none', 'v1', time)
      )
    ).toThrow('Unknown Discover result')
    expect(lab.database.inTransaction).toBe(false)
  })
})

describe('D23: the time of the content and a newer search', () => {
  const apply = (lab: Lab, id = 'v1') => {
    const update = getSavedSourceUpdate(lab.database, id)
    if (!update) throw new Error('Expected an update')
    const request = {
      itemId: id,
      sessionId: update.sessionId,
      expectedSourceHash: update.currentSourceHash,
      sourceHash: update.sourceHash
    }
    return lab.library.updateContent(id, (time, obtained) =>
      applySavedSourceUpdate(lab.database, request, time, obtained)
    )
  }

  it('is that of the first search, and a later different one is an update', () => {
    const lab = new Lab()
      .session('t1', day(1), [{ id: 'v1', externalId: P, summary: 'First' }])
      .session('t2', day(2), [{ id: 'v1', externalId: P, summary: 'Second' }])
      .session('t3', day(3), [{ id: 'v9', externalId: '2612.00009' }])
    lab.open()
    done(lab.mark(P, 'saved', true, from('t1', 'v1')))
    done(lab.mark('2612.00009', 'saved', true, from('t3', 'v9')))
    expect(version(lab)).toMatchObject({ obtainedAt: day(1), about: false })
    const item = lab.repository.getDiscoveryItem('v1')
    expect(getSavedSourceUpdate(lab.database, 'v1')).toMatchObject({
      sessionId: 't2',
      currentSourceHash: item && hashAnalysisSource(item)
    })
    expect(apply(lab)).toBe('updated')
    expect(version(lab)).toMatchObject({ summary: 'Second', obtainedAt: day(2), about: false })
    expect(getSavedSourceUpdate(lab.database, 'v1')).toBeNull()
    lab.library.takeOver(true)
    expect(lab.library.status).toMatchObject({ outside: 0 })
  })

  it('has no update when only the score differs, and one when only the authors differ', () => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved', score: 1, seenAt: day(1) })
      .session('t2', day(2), [{ id: 'v1', externalId: P, score: 9 }])
    lab.open()
    expect(getSavedSourceUpdate(lab.database, 'v1')).toBeNull()
    lab.session('t4', day(4), [{ id: 'v1', externalId: P, authors: ['B. Author'] }])
    expect(getSavedSourceUpdate(lab.database, 'v1')).toMatchObject({ sessionId: 't4' })
    expect(apply(lab)).toBe('updated')
    expect(version(lab)).toMatchObject({ authors: ['B. Author'], obtainedAt: day(4) })
  })

  it('is about when the old interface replaced the content', () => {
    const lab = new Lab().session('t1', day(1), [{ id: 'v1', externalId: P, summary: 'First' }])
    lab.open()
    done(lab.mark(P, 'saved', true, from('t1', 'v1')))
    lab.sql("UPDATE discovery_item SET summary = 'Refreshed', last_seen_at = ?", day(8))
    expect(version(lab)).toMatchObject({ obtainedAt: day(8), about: true })
    // The refreshed text is newer than the search, so that one is no update.
    lab.session('t7', day(7), [{ id: 'v1', externalId: P, summary: 'Seventh' }])
    expect(getSavedSourceUpdate(lab.database, 'v1')).toBeNull()
    lab.session('t9', day(9), [{ id: 'v1', externalId: P, summary: 'Ninth' }])
    expect(getSavedSourceUpdate(lab.database, 'v1')).toMatchObject({ sessionId: 't9' })
  })
})

describe('a paper that was looked up', () => {
  const paper: FoundItem = {
    item_id: 'arxiv:2612.00001v2',
    source: 'arxiv',
    item_kind: 'paper',
    external_id: `${P}v2`,
    title: 'Looked up',
    summary: 'Text',
    authors_json: '[]',
    url: 'https://example.test/v2',
    published_at: T0,
    updated_at: T0,
    categories_json: '[]',
    topics_json: '[]',
    language: null,
    stars: null
  }

  it('is stored once and only for its own work', () => {
    const lab = new Lab()
    expect(lab.library.addPaper(work(P), paper, day(5))).toBe('done')
    expect(version(lab)).toMatchObject({ title: 'Looked up', obtainedAt: day(5), about: false })
    expect(lab.marks(P)).toBe('')
    expect(lab.library.addPaper(work(P), { ...paper, summary: 'Other' }, day(6))).toBe('done')
    expect(version(lab)).toMatchObject({ summary: 'Text' })
    expect(() => lab.library.addPaper(work('2612.00002'), paper, day(6))).toThrow()
    expect(lab.rows('SELECT work_key FROM library_work')).toHaveLength(1)
  })

  it('R09: says that a record without a summary stayed as it is', () => {
    const lab = new Lab().item('v2', { externalId: `${P}v2`, title: 'Local', summary: ' ' })
    expect(lab.library.addPaper(work(P), { ...paper, item_id: 'v2' }, day(5))).toBe('kept')
    expect(version(lab)).toMatchObject({ title: 'Local', summary: null })
    // Another version has a summary, so the page has what it asked for.
    lab.item('v1', { externalId: `${P}v1` })
    expect(lab.library.addPaper(work(P), { ...paper, item_id: 'v2' }, day(5))).toBe('done')
    expect(lab.rows('SELECT id FROM discovery_item ORDER BY id')).toHaveLength(2)
  })
})

describe('the content hash and the times', () => {
  const row = {
    item_kind: 'paper',
    title: 'T',
    summary: 'S',
    authors_json: '["A","B"]',
    url: 'https://example.test',
    published_at: T0
  } as const

  it('hashes the values and not the spelling of the list', () => {
    expect(contentHash({ ...row, authors_json: '["A", "B"]' })).toBe(contentHash(row))
    for (const change of [
      { item_kind: 'model' },
      { title: 'U' },
      { summary: 'U' },
      { authors_json: '["B","A"]' },
      { url: 'https://example.test/u' },
      { published_at: day(2) }
    ] as const)
      expect(contentHash({ ...row, ...change })).not.toBe(contentHash(row))
  })

  it.each([
    ['2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'],
    ['2026-12-01T00:00:00Z', '2026-12-01T00:00:00.000Z'],
    ['2026-12-01T01:30+02:00', '2026-11-30T23:30:00.000Z'],
    ['2028-02-29T10:00:00Z', '2028-02-29T10:00:00.000Z'],
    ['2026-02-29T10:00:00Z', null],
    ['2026-13-01T10:00:00Z', null],
    ['2026-12-01T25:00:00Z', null],
    ['2026-12-01', null],
    ['2026-12-01T00:00:00', null],
    ['1', null],
    ['', null]
  ])('reads %s as %s', (text, expected) => {
    expect(sortableTime(text)).toBe(expected)
  })
})
