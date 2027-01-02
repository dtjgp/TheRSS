import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { DiscoveryItemKind, DiscoverySource } from '../../../shared/discovery'
import { readRecord } from './entries'
import { judgeIdentity, type KnownItem } from './identity'
import { A, Lab, day, done, refusal, work } from './lab.testSupport'
import { readList } from './lists'

/** H02 to H06: one rule says which paper an old row is, for every read and every write. */
const P = '2612.00001'
const Q = '2612.00002'
const LONG = 'x'.repeat(301)
const arxiv = (external_id: string) => ({
  source: 'arxiv' as DiscoverySource,
  item_kind: 'paper' as DiscoveryItemKind,
  external_id
})
const ranked = (id: string, externalId: string, summary = 'Written', source = 'arxiv') => ({
  item: {
    ...{ id, externalId, title: summary, summary, url: `https://example.test/${externalId}` },
    source: source as DiscoverySource,
    kind: (source === 'arxiv' ? 'paper' : 'repository') as DiscoveryItemKind,
    ...{ publishedAt: day(1), updatedAt: day(9), authors: [], categories: [], topics: [] },
    ...{ language: null, stars: null, metrics: {} }
  },
  ...{ score: 1, excluded: false, reasons: [] }
})
const make = () => {
  const lab = new Lab()
    .item('v', { externalId: P, triage: 'saved', summary: 'Paper P', seenAt: day(1) })
    .session('s', day(5), [{ id: 'v', externalId: P, summary: 'Later P' }])
    .session('q', day(6), [{ id: 'v', externalId: Q, summary: 'Paper Q' }])
    .reader(A, P, { projects: ['Edge'], notes: ['Note'] })
    .analysis('one', 'v')
  lab.open()
  lab.repository.guardOldWrites(lab.library.oldWrite)
  return lab
}
const elsewhere = (lab: Lab, statement: string, ...values: string[]) => {
  const other = new Database(lab.path)
  other.pragma('foreign_keys = OFF')
  other.prepare(statement).run(...values)
  other.close()
}
type Batch = (lab: Lab, items: ReturnType<typeof ranked>[]) => unknown
const BATCHES: [string, Batch][] = [
  ['upsertRankedItems', (lab, items) => lab.repository.upsertRankedItems(items, day(22))],
  [
    'upsertSourceHistoryItems',
    (lab, items) => lab.repository.upsertSourceHistoryItems(items, day(22))
  ],
  [
    'replaceDailySourceItems',
    (lab, items) => lab.repository.replaceDailySourceItems(items[0]!.item.source, items, day(22))
  ]
]
const item = (lab: Lab, id = 'v') => lab.rows('SELECT * FROM discovery_item WHERE id = ?', id)
const page = (lab: Lab, view: 'saved' | 'analyzed') =>
  lab.library.read(() =>
    readList(
      lab.library.tables,
      { view, type: 'all', wiki: 'all', cursor: null },
      new Set(),
      lab.library.generation
    )
  ).value
const record = (lab: Lab) =>
  lab.library.read(() => readRecord(lab.library.tables, work(P))).value as ReturnType<
    typeof readRecord
  >
const shown = (lab: Lab) => record(lab)?.versions[0]?.summary
/** The user keeps what is theirs, and nothing of the other paper is visible. */
const expectOnlyP = (lab: Lab) => {
  const text = JSON.stringify([record(lab), page(lab, 'saved'), page(lab, 'analyzed')])
  expect(text).not.toContain('Paper Q')
  expect([lab.marks(P), lab.notes(P), lab.projects(P)]).toEqual(['saved', ['Note'], ['Edge']])
}

describe('the rule', () => {
  const none: KnownItem = { row: null, workKey: null, skipped: false }
  const known: KnownItem = { row: arxiv(P), workKey: work(P), skipped: false }
  it.each([
    ['a new item', 'v', arxiv(P), none, 'fits'],
    ['a new item without an ID', '', arxiv(P), none, 'invalid'],
    ['a new item with 300 letters', LONG.slice(1), arxiv(P), none, 'fits'],
    ['a new item with 301 letters', LONG, arxiv(P), none, 'invalid'],
    ['the same paper', 'v', arxiv(P), known, 'fits'],
    ['another number', 'v', arxiv(Q), known, 'other'],
    ['another version', 'v', arxiv(`${P}v2`), known, 'other'],
    ['another source', 'v', { ...arxiv(P), source: 'folo:64' as const }, known, 'other'],
    ['a skipped row', 'v', arxiv(P), { ...known, skipped: true }, 'damaged'],
    ['another number for a skipped row', 'v', arxiv(Q), { ...known, skipped: true }, 'other'],
    ['a row that is gone', 'v', arxiv(P), { ...known, row: null, skipped: true }, 'fits'],
    ['another number for a row that is gone', 'v', arxiv(Q), { ...known, row: null }, 'other'],
    ['a row without a baseline', LONG, arxiv(P), { ...known, workKey: null }, 'damaged'],
    ['the stored row itself', 'v', null, known, 'fits'],
    ['a stored row that is another paper', 'v', null, { ...known, row: arxiv(Q) }, 'other'],
    ['its own new number', 'v', arxiv(Q), { ...known, row: arxiv(Q) }, 'other'],
    ['the old number of such a row', 'v', arxiv(P), { ...known, row: arxiv(Q) }, 'other'],
    ['no row at all', 'v', null, none, 'fits']
  ] as const)('%s', (_name, id, found, stored, verdict) => {
    expect(judgeIdentity(id, found, stored)).toBe(verdict)
  })
})

describe('H02: the ID of an old row that is gone', () => {
  const GONE: [string, (lab: Lab) => void][] = [
    ['has another ID', (lab) => elsewhere(lab, 'UPDATE discovery_item SET id = ?', LONG)],
    ['is deleted', (lab) => elsewhere(lab, 'DELETE FROM discovery_item')]
  ]
  const WRITES: [string, (lab: Lab) => unknown, throws?: true][] = [
    ...BATCHES.map(([name, write]): [string, (lab: Lab) => unknown] => [
      name,
      (lab) => expect(write(lab, [ranked('v', Q, 'Paper Q')])).toEqual({ damaged: 0, other: 1 })
    ]),
    ['saveDiscoverResult', (lab) => lab.repository.saveDiscoverResult('q', 'v', day(22)), true],
    [
      'an analysis',
      (lab) =>
        lab.library.useSessionItem('q', 'v', (now) =>
          lab.repository.materializeDiscoverResultForAnalysis('q', 'v', now)
        ),
      true
    ]
  ]
  const cases = GONE.flatMap(([gone, remove]) =>
    [false, true].flatMap((known) =>
      WRITES.map(([name, write, throws]) => ({ gone, remove, known, name, write, throws }))
    )
  )
  it.each(cases)('$gone, seen before $known: $name gives it to no other paper', (value) => {
    const lab = make()
    value.remove(lab)
    if (value.known) lab.library.takeOver(true)
    if (value.throws) expect(() => value.write(lab)).toThrow()
    else value.write(lab)
    expect(item(lab)).toEqual([])
    expectOnlyP(lab)
  })

  it('stays with its paper for a write of the new interface', () => {
    const lab = make()
    elsewhere(lab, 'DELETE FROM discovery_item')
    const origin = { kind: 'session', sessionId: 'q', itemId: 'v' } as const
    expect(refusal(lab.mark(Q, 'saved', true, origin))).toBe('missing')
    expect(item(lab)).toEqual([])
    done(lab.mark(P, 'queued', true, { ...origin, sessionId: 's' }))
    expect(item(lab)).toMatchObject([{ summary: 'Later P', triage_state: 'new' }])
    expect(shown(lab)).toBe('Later P')
  })

  it.each(BATCHES)('%s brings the same paper back as a good row', (_name, write) => {
    const lab = make()
    elsewhere(lab, 'DELETE FROM discovery_item')
    lab.library.takeOver(true)
    done(lab.mark(P, 'saved', false))
    expect(write(lab, [ranked('v', P, 'New P')])).toEqual({ damaged: 0, other: 0 })
    expect(lab.marks(P)).toBe('')
    expect(shown(lab)).toBe('New P')
    lab.triage('v', 'saved')
    expect(lab.marks(P)).toBe('saved')
  })

  it('brings no mark back that another program restores with the row', () => {
    const lab = make()
    const [saved] = item(lab)
    done(lab.mark(P, 'saved', false))
    elsewhere(lab, 'DELETE FROM discovery_item')
    expect(lab.marks(P)).toBe('')
    elsewhere(
      lab,
      `INSERT INTO discovery_item(${Object.keys(saved!).join(', ')})
       VALUES (${Object.keys(saved!).fill('?').join(', ')})`,
      ...(Object.values(saved!) as string[])
    )
    expect(lab.marks(P)).toBe('')
    expect(shown(lab)).toBe('Paper P')
    // Its next change counts again.
    lab.triage('v', 'viewed').triage('v', 'saved')
    expect(lab.marks(P)).toBe('saved')
  })

  it('counts a save that itself brings the paper back', () => {
    const lab = make()
    elsewhere(lab, 'DELETE FROM discovery_item')
    lab.library.takeOver(true)
    done(lab.mark(P, 'saved', false))
    lab.repository.saveDiscoverResult('s', 'v', day(22))
    expect(lab.marks(P)).toBe('saved')
  })
})

describe('H02: an old row that is another paper now', () => {
  const renumber = (lab: Lab) =>
    elsewhere(
      lab,
      'UPDATE discovery_item SET external_id = ?, title = ?, summary = ?',
      Q,
      'Q',
      'Paper Q'
    )

  it('is neither shown nor written, and the work keeps what the user made', () => {
    const lab = make()
    renumber(lab)
    expectOnlyP(lab)
    expect(lab.library.status).toMatchObject({ skipped: 1 })
    expect(record(lab)).toMatchObject({ versions: [], analyses: [] })
    expect(lab.state(P).analysisCount).toBe(0)
    const before = item(lab)
    const change = lab.mark(P, 'saved', false)
    done(change)
    expect(item(lab)).toEqual(before)
    done(lab.undo(change))
    done(lab.mark(P, 'dismissed', true))
    done(lab.mark(P, 'dismissed', false))
    expect(item(lab)).toEqual(before)
    const origin = { kind: 'item', itemId: 'v' } as const
    expect(refusal(lab.mark(P, 'saved', true, origin))).toBe('missing')
    // W14: also a dismissal in the old interface has no effect on the other paper.
    elsewhere(lab, `UPDATE discovery_item SET triage_state = 'dismissed'`)
    expectOnlyP(lab)
  })

  it.each([
    ['the takeover sees it first', true],
    ['the read is the first to see it', false]
  ])('is usable again after its repair, when %s', (_name, isSeen) => {
    const lab = make()
    const [row] = item(lab)
    renumber(lab)
    if (isSeen) lab.library.takeOver(true)
    elsewhere(
      lab,
      'UPDATE discovery_item SET external_id = ?, title = ?, summary = ?',
      ...[row?.['external_id'], row?.['title'], row?.['summary']].map(String)
    )
    expect(record(lab)).toMatchObject({
      versions: [{ summary: 'Paper P' }],
      analyses: [{ artifact: { id: 'one' } }]
    })
    expect(lab.library.status).toMatchObject({ skipped: 0 })
    done(lab.mark(P, 'saved', false))
    expect(item(lab)).toMatchObject([{ triage_state: 'viewed' }])
  })

  it.each([
    ['the row', { kind: 'item', itemId: 'v' }],
    ['the search', { kind: 'session', sessionId: 's', itemId: 'v' }],
    ['the work', { kind: 'work' }]
  ] as const)(
    'a write from %s to the opened work changes nothing of the other',
    (_name, origin) => {
      const lab = make()
      renumber(lab)
      const before = item(lab)
      const write = [
        lab.mark(P, 'queued', true, origin),
        lab.mark(P, 'saved', false, origin),
        lab.mark(P, 'dismissed', true, origin),
        lab.mark(P, 'dismissed', false, origin),
        lab.change({
          kind: 'add-note',
          key: work(P),
          origin,
          noteId: randomUUID(),
          text: 'About P'
        })
      ]
      const isWork = origin.kind === 'work'
      for (const result of write)
        if (isWork) done(result)
        else expect(refusal(result)).toBe('missing')
      expect(lab.notes(P)).toEqual(isWork ? ['Note', 'About P'] : ['Note'])
      expect(lab.marks(P)).toBe(isWork ? 'queued' : 'saved')
      expect(item(lab)).toEqual(before)
      expect([lab.marks(Q), lab.notes(Q)]).toEqual(['', []])
    }
  )

  it('leaves another version of the paper in its place', () => {
    const lab = make().item('w', { source: 'folo:64', externalId: P, summary: 'Version 1' })
    lab.library.takeOver(true)
    // The renumbered one is what the work showed until now.
    expect(record(lab)?.entry.title?.text).toBe('Title of v')
    elsewhere(
      lab,
      "UPDATE discovery_item SET external_id = ?, summary = 'Paper Q' WHERE id = 'v'",
      Q
    )
    expectOnlyP(lab)
    expect(shown(lab)).toBe('Version 1')
    expect(record(lab)?.entry.title?.text).toBe('Title of w')
    done(lab.mark(P, 'saved', false))
    done(lab.mark(P, 'saved', true))
    expect(lab.rows('SELECT id, triage_state FROM discovery_item ORDER BY id')).toEqual([
      { id: 'v', triage_state: 'saved' },
      { id: 'w', triage_state: 'saved' }
    ])
  })
})

describe('H03: only a written item takes its ID', () => {
  const own = ranked('v', P, 'Fresh')
  const foreign = ranked('v', Q, 'Foreign')
  const added = ranked('new', Q, 'Added')
  const cases = BATCHES.flatMap(([name, write]) =>
    [false, true].flatMap((bad) =>
      [
        [foreign, own, added],
        [own, foreign, added],
        [added, foreign, foreign, own]
      ].map((items, order) => ({ name, write, bad, order, items }))
    )
  )
  it.each(cases)('$name, damaged $bad, order $order', ({ write, bad, items }) => {
    const lab = make()
    if (bad) elsewhere(lab, "UPDATE discovery_item SET triage_updated_at = 'bad'")
    const others = items.filter((entry) => entry === foreign).length
    expect(write(lab, items)).toEqual({ damaged: Number(bad), other: others })
    expect(item(lab)).toMatchObject([
      {
        summary: bad ? 'Paper P' : 'Fresh',
        in_daily_inbox: 1
      }
    ])
    expect(item(lab, 'new')).toMatchObject([{ summary: 'Added' }])
  })
})

describe('H04: a Reader change with a version in the number', () => {
  const change = { arxivId: `${P}v2`, expectedNotes: ['Note'], notes: ['New'] }
  it('is refused for a damaged row, and written for a good one', () => {
    const lab = make()
    const reader = () => lab.rows('SELECT arxiv_id, notes_json FROM reader_paper_state')
    elsewhere(lab, "UPDATE reader_paper_state SET updated_at = 'bad'")
    const before = lab.oldRows()
    for (let attempt = 0; attempt < 2; attempt += 1)
      expect(() => lab.repository.updateReaderState(A, change)).toThrow('Nothing was saved')
    expect(lab.oldRows()).toBe(before)
    elsewhere(lab, 'UPDATE reader_paper_state SET updated_at = ?', day(3))
    lab.repository.updateReaderState(A, change)
    expect(reader()).toEqual([{ arxiv_id: P, notes_json: '["New"]' }])
  })
})

describe('H05: the undo after a write that fails', () => {
  const use = (lab: Lab) =>
    lab.library.useSessionItem('s', 'v', (now) =>
      lab.repository.materializeDiscoverResultForAnalysis('s', 'v', now)
    )
  const stop = (lab: Lab, table: string) =>
    lab.sql(`CREATE TEMP TRIGGER stop BEFORE UPDATE ON main.${table}
             BEGIN SELECT RAISE(ABORT, 'Injected'); END`)

  it.each(['library_item', 'discovery_item'])('stays when %s refuses it', (table) => {
    const lab = make()
    const change = lab.mark(P, 'saved', false)
    stop(lab, table)
    const before = [lab.oldRows(), lab.newRows()]
    expect(() => use(lab)).toThrow('Injected')
    expect([lab.oldRows(), lab.newRows()]).toEqual(before)
    lab.sql('DROP TRIGGER stop')
    done(lab.undo(change))
    expect(lab.marks(P)).toBe('saved')
  })

  it.each(BATCHES)('stays when %s fails', (_name, write) => {
    const lab = make()
    const change = lab.mark(P, 'saved', false)
    stop(lab, 'discovery_item')
    expect(() => write(lab, [ranked('v', P)])).toThrow('Injected')
    lab.sql('DROP TRIGGER stop')
    done(lab.undo(change))
  })

  it('ends after a success, and after a change of another program that a failure follows', () => {
    const lab = make()
    let change = lab.mark(P, 'saved', false)
    use(lab)
    expect(refusal(lab.undo(change))).toBe('stale')
    change = lab.mark(P, 'queued', true)
    elsewhere(lab, "UPDATE discovery_item SET triage_state = 'saved'")
    stop(lab, 'library_item')
    // The takeover also writes this table, so the row must fail later.
    lab.sql('DROP TRIGGER stop')
    lab.sql(`CREATE TEMP TRIGGER stop BEFORE UPDATE OF summary ON main.discovery_item
             BEGIN SELECT RAISE(ABORT, 'Injected'); END`)
    lab.library.takeOver(true)
    expect(() => lab.repository.upsertRankedItems([ranked('v', P)])).toThrow('Injected')
    lab.sql('DROP TRIGGER stop')
    expect(refusal(lab.undo(change))).toBe('stale')
  })
})

describe('H06: a new item whose ID names no work', () => {
  const good = ranked('github:a/c', 'a/c', 'Good', 'github')
  const cases = BATCHES.flatMap(([name, write]) =>
    ['', LONG].map((id) => ({ name, write, id, length: id.length }))
  )
  it.each(cases)('$name leaves one with $length letters and counts it', ({ write, id }) => {
    const lab = make()
    const bad = ranked(id, 'a/b', 'Bad', 'github')
    const longest = ranked(LONG.slice(1), 'a/d', 'Longest', 'github')
    expect(write(lab, [bad, good, longest, bad])).toEqual({ damaged: 2, other: 0 })
    expect(
      lab.rows("SELECT summary FROM discovery_item WHERE source = 'github' ORDER BY 1")
    ).toEqual([{ summary: 'Good' }, { summary: 'Longest' }])
    lab.library.takeOver(true)
    expect(lab.library.status).toMatchObject({ skipped: 0 })
    expect(
      lab.rows('SELECT 1 FROM library_item WHERE length(item_id) NOT BETWEEN 1 AND 300')
    ).toEqual([])
  })

  it.each(['', LONG])('a single write refuses it', (id) => {
    const lab = make().session('bad', day(7), [{ id, externalId: Q }])
    const before = [lab.oldRows(), lab.newRows()]
    expect(() => lab.repository.saveDiscoverResult('bad', id, day(22))).toThrow('Nothing was saved')
    expect(() =>
      lab.library.useSessionItem('bad', id, (now) =>
        lab.repository.materializeDiscoverResultForAnalysis('bad', id, now)
      )
    ).toThrow('no valid ID')
    const origin = { kind: 'session', sessionId: 'bad', itemId: id } as const
    expect(refusal(lab.mark(Q, 'saved', true, origin))).toBe('missing')
    expect([lab.oldRows(), lab.newRows()]).toEqual(before)
  })

  it('is written as before without a library', () => {
    const lab = new Lab()
    lab.repository.upsertRankedItems([ranked(LONG, 'a/b', 'Bad', 'github')], day(22))
    expect(lab.rows('SELECT length(id) AS length FROM discovery_item')).toEqual([{ length: 301 }])
  })
})
