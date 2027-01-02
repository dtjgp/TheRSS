import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  discoverSessionSummariesSchema,
  localPaperIdSchema,
  localPaperLookupSchema
} from '../../shared/discoverHistory'
import { ResearchRepository } from './researchRepository'

function setup() {
  const database = new Database(':memory:')
  const repository = new ResearchRepository(database)
  const session = (id: string, createdAt: string, intent = `Question ${id}`) =>
    database
      .prepare(
        `INSERT INTO discover_session(id, intent, runner, status, plan_json, provenance_json, created_at)
         VALUES (?, ?, 'codex', 'completed', '{}', '{}', ?)`
      )
      .run(id, intent, createdAt)
  const result = (
    sessionId: string,
    externalId: string,
    options: { rank?: number; source?: string; kind?: string; id?: string; title?: string } = {}
  ) => {
    const { rank = 0, source = 'arxiv', kind = 'paper' } = options
    database
      .prepare(
        `INSERT INTO discover_result(session_id, item_id, source, item_kind, external_id, title,
           summary, url, published_at, updated_at, authors_json, categories_json, topics_json,
           language, stars, score, reasons_json, result_rank)
         VALUES (?, ?, ?, ?, ?, ?, '', 'https://arxiv.org/', '', '', '[]', '[]', '[]', NULL, NULL,
           1, '[]', ?)`
      )
      .run(
        sessionId,
        options.id ?? `${source}:${externalId}`,
        source,
        kind,
        externalId,
        options.title ?? `Result ${externalId}`,
        rank
      )
  }
  const stored = (
    externalId: string,
    options: { source?: string; kind?: string; id?: string } = {}
  ) =>
    database
      .prepare(
        `INSERT INTO discovery_item(id, source, item_kind, external_id, title, summary, url,
           published_at, updated_at, authors_json, categories_json, topics_json, language, stars,
           score, excluded, reasons_json, in_daily_inbox, triage_state, triage_updated_at,
           first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, '', 'https://arxiv.org/', '', '', '[]', '[]', '[]', NULL, NULL, 1,
           0, '[]', 0, 'saved', '', '', '')`
      )
      .run(
        options.id ?? `${options.source ?? 'arxiv'}:${externalId}`,
        options.source ?? 'arxiv',
        options.kind ?? 'paper',
        externalId,
        `Stored ${externalId}`
      )
  return { database, repository, session, result, stored }
}

const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`

describe('recent Discover sessions', () => {
  it('is empty without a session', () => {
    expect(setup().repository.getRecentDiscover()).toEqual([])
  })

  it('returns five sessions, newest first, with the best result of each', () => {
    const f = setup()
    for (let day = 1; day <= 7; day += 1) f.session(`s${day}`, at(day))
    f.result('s7', '2612.00002', { rank: 1 })
    f.result('s7', '2612.00004', { rank: 0 })
    f.result('s7', '2612.00003', { rank: 0 })
    const recent = f.repository.getRecentDiscover()
    expect(recent.map(({ id }) => id)).toEqual(['s7', 's6', 's5', 's4', 's3'])
    expect(recent[0]).toEqual({
      id: 's7',
      intent: 'Question s7',
      createdAt: at(7),
      resultCount: 3,
      firstItemId: 'arxiv:2612.00003'
    })
    expect(recent[1]).toMatchObject({ resultCount: 0, firstItemId: null })
    expect(discoverSessionSummariesSchema.parse(recent)).toEqual(recent)
  })

  it('keeps the latest session of a question and orders equal times by identifier', () => {
    const f = setup()
    f.session('a', at(1), 'Same question')
    f.session('b', at(3), '  Same question\n')
    f.session('c', at(2), 'same question')
    f.session('d', at(3), 'Other')
    expect(f.repository.getRecentDiscover().map(({ id, intent }) => [id, intent])).toEqual([
      ['d', 'Other'],
      ['b', 'Same question'],
      ['c', 'same question']
    ])
  })
})

describe('local paper lookup', () => {
  it('finds nothing in an empty database, and no similar identifier', () => {
    const f = setup()
    expect(f.repository.findLocalPaper('2612.24109')).toEqual({ status: 'none' })
    f.stored('2612.2410')
    f.stored('2612.241091')
    expect(f.repository.findLocalPaper('2612.24109')).toEqual({ status: 'none' })
    expect(f.repository.findLocalPaper('2612.2410')).toMatchObject({ externalId: '2612.2410' })
  })

  it('selects the numerically highest version, and an exact version only when it is asked for', () => {
    const f = setup()
    f.session('s1', at(1))
    f.stored('2612.24109v2')
    f.result('s1', '2612.24109v10')
    f.result('s1', '2612.24109')
    expect(f.repository.findLocalPaper('2612.24109')).toEqual({
      status: 'found',
      itemId: 'arxiv:2612.24109v10',
      externalId: '2612.24109v10',
      title: 'Result 2612.24109v10',
      sessionId: 's1'
    })
    expect(f.repository.findLocalPaper('2612.24109v2')).toEqual({
      status: 'found',
      itemId: 'arxiv:2612.24109v2',
      externalId: '2612.24109v2',
      title: 'Stored 2612.24109v2',
      sessionId: null
    })
    expect(f.repository.findLocalPaper('2612.24109v3')).toEqual({ status: 'none' })
  })

  it('does not mix up versions that are too large for a number', () => {
    const f = setup()
    const [low, high] = ['2612.24109v9007199254740992', '2612.24109v9007199254740993']
    f.stored(low!)
    expect(f.repository.findLocalPaper(high!)).toEqual({ status: 'none' })
    f.stored(high!)
    f.stored('2612.24109v999')
    expect(f.repository.findLocalPaper('2612.24109')).toMatchObject({ externalId: high })
    for (const id of [low!, high!])
      expect(f.repository.findLocalPaper(id)).toMatchObject({ status: 'found', externalId: id })
  })

  it('uses an item without a version only when there is no other', () => {
    const f = setup()
    f.stored('2612.24109')
    expect(f.repository.findLocalPaper('2612.24109')).toMatchObject({ externalId: '2612.24109' })
    f.stored('2612.24109v1')
    expect(f.repository.findLocalPaper('2612.24109')).toMatchObject({ externalId: '2612.24109v1' })
  })

  it('prefers the stored record of an item, otherwise its latest session', () => {
    const f = setup()
    f.session('s1', at(1))
    f.session('s3', at(3))
    f.session('s2', at(3))
    for (const id of ['s1', 's2', 's3']) f.result(id, '2612.24109v1', { title: `From ${id}` })
    expect(f.repository.findLocalPaper('2612.24109')).toMatchObject({
      sessionId: 's3',
      title: 'From s3'
    })
    f.stored('2612.24109v1')
    expect(f.repository.findLocalPaper('2612.24109')).toMatchObject({
      sessionId: null,
      title: 'Stored 2612.24109v1'
    })
  })

  it('ignores other sources and kinds, and reports two items with one version as ambiguous', () => {
    const f = setup()
    f.stored('2612.24109v3', { source: 'folo:302' })
    f.stored('2612.24109v3', { kind: 'article', id: 'arxiv:article' })
    expect(f.repository.findLocalPaper('2612.24109')).toEqual({ status: 'none' })
    f.stored('2612.24109v2', { id: 'arxiv:one' })
    f.stored('2612.24109v2', { id: 'arxiv:two' })
    for (const id of ['2612.24109', '2612.24109v2']) {
      const lookup = f.repository.findLocalPaper(id)
      expect(lookup).toEqual({ status: 'ambiguous' })
      expect(localPaperLookupSchema.parse(lookup)).toEqual(lookup)
    }
  })

  it('accepts only a complete arXiv identifier', () => {
    for (const valid of ['2612.2410', '2612.24109', '2612.24109v12'])
      expect(localPaperIdSchema.parse(valid)).toBe(valid)
    for (const invalid of [
      '',
      '2612.24109v0',
      'arxiv:2612.24109',
      '2612.%',
      ' 2612.24109',
      'cs/0112017'
    ])
      expect(() => localPaperIdSchema.parse(invalid)).toThrow()
  })

  it('leaves the database structure as it is', () => {
    const f = setup()
    const schema = () => f.database.prepare('SELECT * FROM sqlite_master ORDER BY name').all()
    const before = schema()
    f.repository.getRecentDiscover()
    f.repository.findLocalPaper('2612.24109')
    expect(schema()).toEqual(before)
  })
})
