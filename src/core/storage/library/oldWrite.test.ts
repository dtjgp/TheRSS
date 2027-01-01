import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import type { DiscoveryItemKind, DiscoverySource } from '../../../shared/discovery'
import type { SavedSourceUpdateRequest } from '../../../shared/savedSourceUpdate'
import { A, Lab, day, done, refusal, work } from './lab.testSupport'

/** F04 and F05: every write of the old interface against every kind of row it must not change. */
const P = '2612.00001'
const Q = '2612.00002'
const OTHER = 'other'
const PRIVATE_TEXT = 'Private-marker-text'
const LONG = 'v'.repeat(301)
const REFUSED = 'A stored row is damaged or belongs to another item. Nothing was saved.'

/** What the write has for the item. The stored item is an arXiv paper with the number P. */
interface Incoming {
  readonly id: string
  readonly externalId: string
  readonly source: DiscoverySource
  readonly kind: DiscoveryItemKind
}
const fitting: Incoming = { id: 'v1', externalId: P, source: 'arxiv', kind: 'paper' }

const ranked = ({ id, externalId, source, kind }: Incoming, summary = 'Written') => ({
  item: {
    ...{ id, source, kind, externalId, title: 'Written', summary },
    url: `https://example.test/${id}`,
    ...{ publishedAt: day(1), updatedAt: day(9) },
    ...{ authors: [], categories: [], topics: [], language: null, stars: null, metrics: {} }
  },
  ...{ score: 1, excluded: false, reasons: [] }
})
const asRanked = (item: Incoming) => ranked(item)
const setSession = (lab: Lab, incoming: Incoming) => {
  const { id, ...values } = incoming
  lab.session('s', day(9), [{ id, ...values, summary: 'Written', published: day(9) }])
}
const request = (lab: Lab, id: string): SavedSourceUpdateRequest => {
  const update = lab.repository.getSavedSourceUpdate(id)
  const hash = 'a'.repeat(64)
  return {
    ...{ itemId: id, sessionId: 's' },
    expectedSourceHash: update?.currentSourceHash ?? hash,
    sourceHash: update?.sourceHash ?? hash
  }
}

type ItemWrite = (lab: Lab, incoming: Incoming) => unknown
const throughLibrary =
  (use: 'Analysis' | 'LlmWikiPromotion' | 'LlmWikiInboxCapture'): ItemWrite =>
  (lab, { id }) =>
    lab.library.useSessionItem('s', id, (now) =>
      lab.repository[`materializeDiscoverResultFor${use}`]('s', id, now)
    )
/** The writes with many items, each for the rows of one source. */
const BATCH_WRITES: [string, (lab: Lab, items: readonly Incoming[]) => unknown][] = [
  [
    'upsertRankedItems',
    (lab, items) => lab.repository.upsertRankedItems(items.map(asRanked), day(22))
  ],
  [
    'upsertSourceHistoryItems',
    (lab, items) => lab.repository.upsertSourceHistoryItems(items.map(asRanked), day(22))
  ],
  [
    'replaceDailySourceItems',
    (lab, items) =>
      lab.repository.replaceDailySourceItems(items[0]!.source, items.map(asRanked), day(22))
  ]
]
/** Each write with a content. The last value says that it leaves a bad row without an error. */
const CONTENT_WRITES: [string, ItemWrite, silent?: true][] = [
  ['saveDiscoverResult', (lab, { id }) => lab.repository.saveDiscoverResult('s', id, day(22))],
  ...BATCH_WRITES.map(([name, write]): [string, ItemWrite, true] => [
    name,
    (lab, item) => write(lab, [item]),
    true
  ]),
  ['an analysis', throughLibrary('Analysis'), true],
  ['a promotion', throughLibrary('LlmWikiPromotion'), true],
  [
    'the saved source update',
    (lab, { id }) =>
      lab.library.updateContent(id, (now, obtained) =>
        lab.repository.applySavedSourceUpdate(request(lab, id), now, obtained)
      ),
    true
  ]
]
const ITEM_WRITES: typeof CONTENT_WRITES = [
  ...CONTENT_WRITES,
  ['setTriageState', (lab, { id }) => lab.repository.setTriageState(id, 'viewed', day(22))]
]

const setup = (id = 'v1', triage: 'saved' | 'viewed' = 'saved') => {
  const lab = new Lab()
    .item(id, { externalId: P, triage, at: day(2), seenAt: day(2) })
    .item(OTHER, { source: 'github', kind: 'repository' })
  lab.open()
  lab.repository.guardOldWrites(lab.library.oldWrite)
  return lab
}
const elsewhere = (lab: Lab, ...statements: string[]) => {
  const other = new Database(lab.path)
  for (const statement of statements) other.exec(statement)
  other.close()
}
const SAVE_OTHER = `UPDATE discovery_item SET triage_state = 'saved', triage_updated_at = '${day(8)}' WHERE id = '${OTHER}'`
/** Without the place in the daily list, which a refresh may change. It has its own tests. */
const itemRow = (lab: Lab) =>
  lab
    .rows('SELECT * FROM discovery_item WHERE id <> ?', OTHER)
    .map((row) => ({ ...row, in_daily_inbox: null }))
/** The takeover before the check is stored, so no read is needed to see the change of the other. */
const absorbed = (lab: Lab) =>
  lab.rows('SELECT 1 FROM library_work WHERE work_key = ? AND saved_at = ?', work(OTHER), day(8))
    .length === 1

describe('F05: a stored item that the library skips', () => {
  const BAD_ROWS: [string, string, id?: string][] = [
    ['a saved item without a time', "UPDATE discovery_item SET triage_updated_at = 'bad'"],
    [
      'a dismissed item without a time',
      "UPDATE discovery_item SET triage_state = 'dismissed', triage_updated_at = ''"
    ],
    ['another number', `UPDATE discovery_item SET external_id = '${Q}'`],
    ['another source', "UPDATE discovery_item SET source = 'github'"],
    ['an ID that is too long', `UPDATE discovery_item SET id = '${LONG}'`, LONG]
  ]
  // Only a saved or dismissed item needs its time, so that damage alone skips no other one.
  const starts = [
    ...BAD_ROWS.map((bad) => ({ bad, triage: 'saved' as const })),
    ...BAD_ROWS.slice(1).map((bad) => ({ bad, triage: 'viewed' as const }))
  ]
  const cases = starts.flatMap(({ bad: [row, damage, id = 'v1'], triage }) =>
    ITEM_WRITES.map(([name, write, silent]) => ({ row, triage, name, damage, id, write, silent }))
  )

  it.each(cases)('$row, before $triage: $name changes nothing in it', (bad) => {
    const { triage, damage, id, write, silent } = bad
    const lab = setup('v1', triage)
    const incoming = { ...fitting, id }
    setSession(lab, incoming)
    elsewhere(lab, `${damage} WHERE id = 'v1'`, SAVE_OTHER)
    const before = itemRow(lab)
    let error = ''
    try {
      write(lab, incoming)
    } catch (reason) {
      error = (reason as Error).message
    }
    expect(itemRow(lab)).toEqual(before)
    expect(absorbed(lab)).toBe(true)
    if (!silent) expect(error).toBe(REFUSED)
    // A second time, when the library already knows the row.
    expect(() => write(lab, incoming)).not.toThrow(PRIVATE_TEXT)
    lab.library.takeOver(true)
    expect(itemRow(lab)).toEqual(before)
  })
})

describe('F04: an ID that is stored for another item', () => {
  const incoming: [string, Partial<Incoming>][] = [
    ['another number', { externalId: Q }],
    ['another version of the number', { externalId: `${P}v2` }],
    ['another source', { source: 'folo:64' }],
    ['a source without papers', { source: 'github', kind: 'repository' }]
  ]
  const cases = incoming.flatMap(([what, change]) =>
    CONTENT_WRITES.map(([name, write, silent]) => ({ what, name, change, write, silent }))
  )
  it.each(cases)('$what: $name writes nothing into it', ({ name, change, write }) => {
    const lab = setup()
    const other = { ...fitting, ...change }
    setSession(lab, other)
    elsewhere(lab, SAVE_OTHER)
    const before = itemRow(lab)
    if (name === 'the saved source update' || BATCH_WRITES.some(([batch]) => batch === name))
      write(lab, other)
    else expect(() => write(lab, other)).toThrow()
    expect(itemRow(lab)).toEqual(before)
    expect(lab.marks(P)).toBe('saved')
    expect(lab.marks(OTHER)).toBe('saved')
  })
})

describe('a batch with rows that it must leave', () => {
  const GOOD: Incoming = { ...fitting, id: 'v2', externalId: Q }
  const NEW: Incoming = { ...fitting, id: 'n1', externalId: '2612.00009' }
  const WRONG: Incoming = { ...fitting, id: 'v3', externalId: '2612.00004' }
  const DAMAGE = "UPDATE discovery_item SET triage_updated_at = 'bad' WHERE id = 'v1'"
  const REPAIR = `UPDATE discovery_item SET triage_updated_at = '${day(2)}' WHERE id = 'v1'`
  const make = () => {
    const lab = setup()
      .item('v2', { externalId: Q })
      .item('v3', { externalId: '2612.00003', triage: 'saved', at: day(3), seenAt: day(3) })
      .item('gone', { externalId: '2612.00008' })
    lab.library.takeOver(true)
    lab.sql('UPDATE discovery_item SET in_daily_inbox = 1')
    elsewhere(lab, DAMAGE)
    lab.library.takeOver(true)
    return lab
  }
  const contentOf = (lab: Lab, ...ids: string[]) =>
    itemRow(lab).filter((row) => ids.includes(String((row as { id?: unknown }).id)))
  const written = (lab: Lab) =>
    lab
      .rows("SELECT id FROM discovery_item WHERE summary = 'Written' ORDER BY id")
      .map((r) => r['id'])
  const listed = (lab: Lab) =>
    lab
      .rows(
        "SELECT id FROM discovery_item WHERE in_daily_inbox = 1 AND source = 'arxiv' ORDER BY id"
      )
      .map((row) => row['id'])

  it.each(BATCH_WRITES)('%s leaves them, writes the others and says how many', (name, write) => {
    const lab = make()
    const before = contentOf(lab, 'v1', 'v3')
    expect(lab.library.status).toMatchObject({ skipped: 1 })
    for (const order of [
      [fitting, WRONG, GOOD, NEW],
      [NEW, GOOD, WRONG, fitting]
    ]) {
      expect(write(lab, order)).toEqual({ damaged: 1, other: 1 })
      expect(contentOf(lab, 'v1', 'v3')).toEqual(before)
      expect(written(lab)).toEqual(['n1', 'v2'])
      expect(lab.library.status).toMatchObject({ skipped: 1 })
    }
    expect(lab.marks('2612.00003')).toBe('saved')
    // The daily list still names the damaged paper, but not the ID that stands for another one.
    if (name === 'replaceDailySourceItems') expect(listed(lab)).toEqual(['n1', 'v1', 'v2'])
    expect(lab.repository.listSavedItems().filter(({ id }) => id === 'v1')).toHaveLength(1)
  })

  it('names a damaged paper in the daily list only while the ranking has it', () => {
    const lab = make()
    lab.repository.replaceDailySourceItems('arxiv', [asRanked(GOOD)], day(22))
    expect(listed(lab)).toEqual(['v2'])
    // The history of a source is not the daily list.
    lab.repository.upsertSourceHistoryItems([asRanked(fitting)], day(22))
    expect(listed(lab)).toEqual(['v2'])
    lab.repository.replaceDailySourceItems('arxiv', [asRanked(fitting)], day(23))
    expect(listed(lab)).toEqual(['v1'])
    // The number itself was damaged, so the row would show another paper.
    elsewhere(lab, `UPDATE discovery_item SET external_id = '2612.00077' WHERE id = 'v1'`)
    lab.repository.replaceDailySourceItems('arxiv', [asRanked(fitting)], day(25))
    expect(listed(lab)).toEqual([])
  })

  it.each(BATCH_WRITES)('%s with only such rows writes nothing and does not fail', (_n, write) => {
    const lab = make()
    elsewhere(lab, "UPDATE discovery_item SET triage_updated_at = '' WHERE id = 'v3'")
    const before = itemRow(lab)
    const third = { ...WRONG, externalId: '2612.00003' }
    expect(write(lab, [fitting, third])).toEqual({ damaged: 2, other: 0 })
    expect(itemRow(lab)).toEqual(before)
    expect(lab.library.status).toMatchObject({ skipped: 2 })
  })

  it.each(BATCH_WRITES)('%s writes the row again after its repair', (_name, write) => {
    const lab = make()
    expect(write(lab, [fitting, GOOD])).toEqual({ damaged: 1, other: 0 })
    elsewhere(lab, REPAIR)
    expect(write(lab, [fitting, GOOD])).toEqual({ damaged: 0, other: 0 })
    expect(written(lab)).toEqual(['v1', 'v2'])
    expect(lab.library.status).toMatchObject({ skipped: 0 })
    expect(lab.marks(P)).toBe('saved')
  })

  it.each(BATCH_WRITES)('%s takes everything back after an error of the database', (_n, write) => {
    const lab = make()
    lab.sql(`CREATE TEMP TRIGGER stop BEFORE INSERT ON main.discovery_item
             WHEN NEW.id = 'n1' BEGIN SELECT RAISE(ABORT, 'Injected'); END`)
    elsewhere(lab, SAVE_OTHER)
    const before = lab.rows("SELECT * FROM discovery_item WHERE source = 'arxiv'")
    expect(() => write(lab, [fitting, GOOD, NEW])).toThrow('Injected')
    expect(lab.rows("SELECT * FROM discovery_item WHERE source = 'arxiv'")).toEqual(before)
    expect(absorbed(lab)).toBe(true)
    expect(lab.database.inTransaction).toBe(false)
  })

  it.each(BATCH_WRITES)('%s writes the first of two items with one ID', (_name, write) => {
    const lab = make()
    const second = { ...NEW, externalId: Q }
    expect(write(lab, [NEW, second, NEW])).toEqual({ damaged: 0, other: 1 })
    expect(lab.rows("SELECT external_id FROM discovery_item WHERE id = 'n1'")).toEqual([
      { external_id: NEW.externalId }
    ])
  })

  it('checks no row without a library', () => {
    const lab = new Lab().item('v1', { externalId: P, triage: 'saved', at: 'bad' })
    for (const [, write] of BATCH_WRITES)
      expect(write(lab, [fitting, GOOD])).toEqual({ damaged: 0, other: 0 })
    expect(written(lab)).toEqual(['v1', 'v2'])
  })
})

describe('a capture, which only takes items that are no papers (J02)', () => {
  const repository: Incoming = {
    ...{ id: 'r1', externalId: 'a/b' },
    ...{ source: 'github', kind: 'repository' }
  }
  const make = (incoming: Incoming, triage: 'saved' | 'viewed') => {
    const lab = setup().item('r1', {
      ...{ source: 'github', kind: 'repository', externalId: 'a/b', triage },
      ...{ at: day(2), seenAt: day(2) }
    })
    lab.library.takeOver(true)
    setSession(lab, incoming)
    return lab
  }
  const direct: ItemWrite = (lab, { id }) =>
    lab.repository.materializeDiscoverResultForLlmWikiInboxCapture('s', id, day(22))
  const ways: [string, ItemWrite][] = [
    ['through the library', throughLibrary('LlmWikiInboxCapture')],
    ['directly', direct]
  ]
  const attempt = (write: () => unknown) => {
    try {
      write()
    } catch (reason) {
      expect((reason as Error).message).not.toContain(PRIVATE_TEXT)
    }
  }

  it.each(ways)('%s writes a good item and a new one', (_name, write) => {
    const lab = make(repository, 'viewed')
    write(lab, repository)
    expect(lab.rows("SELECT summary FROM discovery_item WHERE id = 'r1'")).toEqual([
      { summary: 'Written' }
    ])
    lab.sql('DELETE FROM discover_result').sql('DELETE FROM discover_session')
    const added = { ...repository, id: 'r2', externalId: 'a/c' }
    setSession(lab, added)
    write(lab, added)
    expect(lab.rows("SELECT 1 FROM discovery_item WHERE id = 'r2'")).toHaveLength(1)
  })

  const damages: [string, string][] = [
    ['another source', "source = 'folo:64'"],
    ['an arXiv number', `source = 'arxiv', external_id = '${Q}'`],
    ['another name', "external_id = 'a/z'"],
    ['no time', "triage_state = 'dismissed', triage_updated_at = ''"]
  ]
  it.each(ways.flatMap((way) => damages.map((damage) => [...way, ...damage] as const)))(
    '%s changes nothing in a row with $3',
    (_name, write, _damage, change) => {
      const lab = make(repository, 'viewed')
      elsewhere(lab, `UPDATE discovery_item SET ${change} WHERE id = 'r1'`)
      const before = itemRow(lab)
      attempt(() => write(lab, repository))
      attempt(() => write(lab, repository))
      expect(itemRow(lab)).toEqual(before)
    }
  )

  const wrong: [string, Partial<Incoming>][] = [
    ['another source', { source: 'folo:64' }],
    ['another name', { externalId: 'a/z' }],
    ['a kind with an arXiv number', { source: 'arxiv', externalId: Q }]
  ]
  it.each(ways.flatMap((way) => wrong.map((item) => [...way, ...item] as const)))(
    '%s writes nothing for $3',
    (_name, write, _what, change) => {
      const incoming = { ...repository, ...change }
      const lab = make(incoming, 'viewed')
      const before = itemRow(lab)
      expect(() => write(lab, incoming)).toThrow()
      expect(itemRow(lab)).toEqual(before)
    }
  )
})

describe('F05: a Reader row that the library skips', () => {
  const change = { arxivId: P, read: true }
  it.each([
    ['projects that are no JSON', `projects_json = '${PRIVATE_TEXT}'`],
    ['notes that are no list', "notes_json = '{}'"],
    ['an empty note', `notes_json = '[""]'`],
    ['a time that is none', "updated_at = 'bad'"],
    ['no time', "updated_at = ''"]
  ])('%s: updateReaderState changes nothing in it', (_name, damage) => {
    const lab = setup().reader(A, P, { bookmarked: true, notes: ['X'] })
    lab.state(P)
    elsewhere(lab, `UPDATE reader_paper_state SET ${damage}`, SAVE_OTHER)
    const rows = () => lab.rows('SELECT * FROM reader_paper_state')
    const before = rows()
    expect(() => lab.repository.updateReaderState(A, change)).toThrow(REFUSED)
    expect(absorbed(lab)).toBe(true)
    expect(() => lab.repository.updateReaderState(A, change)).toThrow(REFUSED)
    expect(rows()).toEqual(before)
    // Another paper of the source is not affected by a time that is damaged.
    if (damage.startsWith('updated_at')) {
      lab.repository.updateReaderState(A, { ...change, arxivId: Q })
      expect(lab.marks(Q)).toBe('read')
    }
  })
})

describe('the way of the old writes', () => {
  it.each(CONTENT_WRITES)(
    '%s still writes a good item, a new one and a repaired one',
    (name, write) => {
      const lab = setup()
      lab.item('v0', { externalId: Q, triage: 'viewed', at: day(2) }).state(Q)
      const summaryOf = (id: string) =>
        lab.rows('SELECT summary FROM discovery_item WHERE id = ?', id)[0]?.['summary']
      const isUpdate = name === 'the saved source update'
      const target = { ...fitting, ...(isUpdate ? {} : { id: 'v0', externalId: Q }) }
      setSession(lab, target)
      elsewhere(lab, "UPDATE discovery_item SET source = 'github'")
      try {
        write(lab, target)
      } catch {
        // Most of them say that they refused it.
      }
      expect(summaryOf(target.id)).not.toBe('Written')
      elsewhere(lab, "UPDATE discovery_item SET source = 'arxiv' WHERE id <> 'other'")
      write(lab, target)
      expect(summaryOf(target.id)).toBe('Written')
      if (isUpdate) return
      lab.sql('DELETE FROM discover_result').sql('DELETE FROM discover_session')
      const added = { ...fitting, id: 'n1', externalId: '2612.00009' }
      setSession(lab, added)
      write(lab, added)
      expect(summaryOf('n1')).toBe('Written')
    }
  )

  it('ends the undo after a change, keeps it without one, and takes the mark over', () => {
    const lab = setup()
    const queued = () => lab.mark(P, 'queued', true)
    let change = queued()
    lab.repository.setTriageState(OTHER, 'new', day(22))
    done(lab.undo(change))
    change = queued()
    lab.repository.setTriageState(OTHER, 'saved', day(22))
    expect(refusal(lab.undo(change))).toBe('stale')
    expect(lab.marks(OTHER)).toBe('saved')
  })

  it('keeps the takeover and nothing else after an error in the write', () => {
    const lab = setup()
    elsewhere(lab, SAVE_OTHER)
    const write = () =>
      lab.library.oldWrite(
        () => ({ table: 'discovery_item', items: [] }),
        () => {
          lab.sql("UPDATE discovery_item SET summary = 'Half' WHERE id = 'v1'")
          throw new Error('Injected')
        }
      )
    expect(write).toThrow('Injected')
    expect(absorbed(lab)).toBe(true)
    expect(lab.rows("SELECT 1 FROM discovery_item WHERE summary = 'Half'")).toEqual([])
    expect(lab.database.inTransaction).toBe(false)
    expect(() => lab.repository.setTriageState('none', 'saved')).toThrow('Unknown discovery item')
  })

  it('checks and writes under one lock', () => {
    const lab = setup()
    const other = new Database(lab.path, { timeout: 0 })
    const attempt = vi.fn(() => other.exec("UPDATE discovery_item SET triage_updated_at = 'bad'"))
    lab.library.oldWrite(
      () => {
        expect(attempt).toThrow('locked')
        return { table: 'discovery_item', items: [{ id: 'v1' }] }
      },
      () => expect(attempt).toThrow('locked')
    )
    expect(attempt).toHaveBeenCalledTimes(2)
    other.close()
  })

  it('has every method that writes an old table', () => {
    const lab = setup()
    setSession(lab, fitting)
    const guard = vi.fn((_rows: unknown, _write: unknown) => {
      throw new Error('Guarded')
    })
    lab.repository.guardOldWrites(guard as never)
    const { repository } = lab
    const update = request(lab, 'v1')
    const before = lab.oldRows()
    for (const write of [
      () => repository.saveDiscoverResult('s', 'v1'),
      () => repository.setTriageState('v1', 'viewed'),
      () => repository.upsertRankedItems([ranked(fitting)]),
      () => repository.upsertSourceHistoryItems([ranked(fitting)]),
      () => repository.replaceDailySourceItems('arxiv', []),
      () => repository.materializeDiscoverResultForAnalysis('s', 'v1'),
      () => repository.materializeDiscoverResultForLlmWikiPromotion('s', 'v1'),
      () => repository.materializeDiscoverResultForLlmWikiInboxCapture('s', 'v1'),
      () => repository.applySavedSourceUpdate(update),
      () => repository.updateReaderState(A, { arxivId: P, read: true })
    ])
      expect(write).toThrow('Guarded')
    expect(lab.oldRows()).toBe(before)

    // A new statement elsewhere must come here first.
    const root = join(__dirname, '../../..')
    const statement =
      /(?:INSERT INTO|UPDATE|DELETE FROM|REPLACE INTO)\s+(?:discovery_item|reader_paper_state)\b/u
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !/\.(?:test|testSupport)\.ts$/u.test(file))
      .filter((file) => statement.test(readFileSync(join(root, file), 'utf8')))
      .map((file) => relative('.', file))
    expect(files.sort()).toEqual([
      'core/storage/discoverSnapshotStore.ts',
      'core/storage/library/absorb.ts',
      'core/storage/library/items.ts',
      'core/storage/library/oldWrites.ts',
      'core/storage/readerStateStore.ts',
      'core/storage/researchRepository.ts',
      'core/storage/researchSchema.ts',
      // The trial fills a database of its own before its service exists.
      'main/trial/syntheticLibrary.ts'
    ])
  })
})
