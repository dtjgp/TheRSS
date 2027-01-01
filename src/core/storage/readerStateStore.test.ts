import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_READER_SETTINGS,
  READER_STATE_MAX_PAPERS,
  type ReaderSettings
} from '../../shared/readerState'
import { ResearchRepository } from './researchRepository'

const SCOPE_A = 'a'.repeat(64)
const SCOPE_B = 'b'.repeat(64)
const ID = '2612.01234'
const CUSTOM: ReaderSettings = {
  root: '/tmp/fixture-reports',
  daily: true,
  weekly: false,
  linkNotes: false,
  obsidian: true,
  format: 'markdown',
  dailyDir: 'Reports/Daily',
  weeklyDir: 'Reports/Weekly',
  notesDir: 'Notes',
  enabled: true
}

describe('reader state storage', () => {
  let database: Database.Database
  let repository: ResearchRepository

  beforeEach(() => {
    database = new Database(':memory:')
    repository = new ResearchRepository(database)
  })

  afterEach(() => database.close())

  it('returns no papers for an unknown scope without writing a row', () => {
    expect(repository.getReaderState(SCOPE_A)).toEqual({ papers: [] })
    expect(database.prepare('SELECT * FROM reader_paper_state').all()).toEqual([])
  })

  it('keeps the same paper independent in two sources', () => {
    repository.updateReaderState(SCOPE_A, {
      arxivId: ID,
      read: true,
      notes: ['Only in A'],
      expectedNotes: []
    })
    repository.updateReaderState(SCOPE_B, { arxivId: ID, bookmarked: true })

    expect(repository.getReaderState(SCOPE_A).papers).toEqual([
      { arxivId: ID, read: true, bookmarked: false, projects: [], notes: ['Only in A'] }
    ])
    expect(repository.getReaderState(SCOPE_B).papers).toEqual([
      { arxivId: ID, read: false, bookmarked: true, projects: [], notes: [] }
    ])
  })

  it('changes only the supplied fields and treats versions as one paper', () => {
    repository.updateReaderState(SCOPE_A, {
      arxivId: ID,
      bookmarked: true,
      projects: ['Edge'],
      expectedProjects: []
    })
    repository.updateReaderState(SCOPE_A, {
      arxivId: `${ID}v2`,
      read: true,
      notes: ['Mine'],
      expectedNotes: []
    })
    expect(repository.updateReaderState(SCOPE_A, { arxivId: ID, bookmarked: false })).toEqual({
      papers: [{ arxivId: ID, bookmarked: false, read: true, projects: ['Edge'], notes: ['Mine'] }]
    })
    expect(
      repository.updateReaderState(SCOPE_A, {
        arxivId: ID,
        read: false,
        projects: [],
        expectedProjects: ['Edge'],
        notes: [],
        expectedNotes: ['Mine']
      })
    ).toEqual({
      papers: [{ arxivId: ID, bookmarked: false, read: false, projects: [], notes: [] }]
    })
  })

  it('returns papers in a stable identifier order', () => {
    for (const arxivId of ['2612.00003', '2612.00001', '2612.00002'])
      repository.updateReaderState(SCOPE_A, { arxivId, read: true })
    expect(repository.getReaderState(SCOPE_A).papers.map((paper) => paper.arxivId)).toEqual([
      '2612.00001',
      '2612.00002',
      '2612.00003'
    ])
  })

  it('stores hostile text literally', () => {
    const text = `'); DROP TABLE reader_paper_state; -- <script>alert(1)</script>`
    repository.updateReaderState(SCOPE_A, {
      arxivId: ID,
      notes: [text],
      expectedNotes: [],
      projects: [text],
      expectedProjects: []
    })
    expect(repository.getReaderState(SCOPE_A).papers[0]).toMatchObject({
      notes: [text],
      projects: [text]
    })
  })

  it('rejects an unsafe scope or change and preserves the previous state', () => {
    const before = repository.updateReaderState(SCOPE_A, { arxivId: ID, read: true })
    expect(() => repository.getReaderState('/tmp/vault')).toThrow()
    expect(() => repository.updateReaderState('', { arxivId: ID, read: false })).toThrow()
    expect(() => repository.updateReaderState(SCOPE_A, { arxivId: ID })).toThrow()
    expect(() =>
      repository.updateReaderState(SCOPE_A, {
        arxivId: ID,
        read: false,
        notes: ['\u0000'],
        expectedNotes: []
      })
    ).toThrow(/Notes must be plain text/u)
    expect(() =>
      repository.updateReaderState(SCOPE_A, { arxivId: ID, read: false, notes: ['Unchecked'] })
    ).toThrow(/expectedNotes/u)
    expect(repository.getReaderState(SCOPE_A)).toEqual(before)
    expect(database.prepare('SELECT count(*) AS n FROM reader_paper_state').get()).toEqual({ n: 1 })
  })

  it('refuses a new paper at the scope limit but still updates existing papers', () => {
    const insert = database.prepare(
      `INSERT INTO reader_paper_state(
         scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, updated_at
       ) VALUES (?, ?, 0, 0, '[]', '[]', '2026-12-24T00:00:00.000Z')`
    )
    database.transaction(() => {
      for (let index = 0; index < READER_STATE_MAX_PAPERS; index += 1)
        insert.run(SCOPE_A, `2612.${String(index).padStart(5, '0')}`)
    })()

    expect(() =>
      repository.updateReaderState(SCOPE_A, { arxivId: '2611.00001', read: true })
    ).toThrow(/limit/u)
    const updated = repository.updateReaderState(SCOPE_A, { arxivId: '2612.00000', read: true })
    expect(updated.papers).toHaveLength(READER_STATE_MAX_PAPERS)
    expect(updated.papers[0]?.read).toBe(true)
    expect(
      repository.updateReaderState(SCOPE_B, { arxivId: '2611.00001', read: true }).papers
    ).toHaveLength(1)
  })

  it('fails closed on an unreadable stored row', () => {
    repository.updateReaderState(SCOPE_A, { arxivId: ID, read: true })
    database.prepare("UPDATE reader_paper_state SET notes_json = '[1]'").run()
    expect(() => repository.getReaderState(SCOPE_A)).toThrow()
    expect(() => repository.updateReaderState(SCOPE_A, { arxivId: ID, read: false })).toThrow()
    expect(database.prepare('SELECT is_read, notes_json FROM reader_paper_state').get()).toEqual({
      is_read: 1,
      notes_json: '[1]'
    })
  })
})

describe('reader state conflicts', () => {
  const CONFLICT = /Reader state changed/u
  let directory: string
  let databases: Database.Database[]
  let first: ResearchRepository
  let second: ResearchRepository

  const open = () => {
    const database = new Database(join(directory, 'research.sqlite'))
    databases.push(database)
    return new ResearchRepository(database)
  }
  const rows = () =>
    databases[0]!.prepare('SELECT * FROM reader_paper_state ORDER BY scope, arxiv_id').all()
  const paper = (repository: ResearchRepository, scope = SCOPE_A) =>
    repository.getReaderState(scope).papers[0]!
  const seed = () =>
    first.updateReaderState(SCOPE_A, {
      arxivId: ID,
      notes: ['One', 'Two'],
      expectedNotes: [],
      projects: ['Edge', 'Grid'],
      expectedProjects: []
    })

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'therss-reader-conflict-'))
    databases = []
    first = open()
    second = open()
  })

  afterEach(() => {
    for (const database of databases) database.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it.each([
    ['notes', 'expectedNotes'],
    ['projects', 'expectedProjects']
  ] as const)('rejects a stale %s write after another connection appended', (field, expected) => {
    seed()
    const seen = paper(second)[field]
    const appended = [...paper(first)[field], 'Appended']
    first.updateReaderState(SCOPE_A, { arxivId: ID, [field]: appended, [expected]: seen })
    const before = rows()

    for (const stale of [[...seen, 'Late'], seen.slice(1), []])
      expect(() =>
        second.updateReaderState(SCOPE_A, { arxivId: ID, [field]: stale, [expected]: seen })
      ).toThrow(CONFLICT)
    expect(rows()).toEqual(before)

    const merged = [...paper(second)[field], 'Late']
    second.updateReaderState(SCOPE_A, { arxivId: ID, [field]: merged, [expected]: appended })
    expect(paper(first)[field]).toEqual([...seen, 'Appended', 'Late'])
  })

  it('rejects the second of two writes that share one read', () => {
    const { notes } = seed().papers[0]!
    first.updateReaderState(SCOPE_A, { arxivId: ID, notes: [...notes, 'A'], expectedNotes: notes })
    expect(() =>
      first.updateReaderState(SCOPE_A, {
        arxivId: ID,
        notes: [...notes, 'B'],
        expectedNotes: notes
      })
    ).toThrow(CONFLICT)
    expect(paper(first).notes).toEqual([...notes, 'A'])
  })

  it.each([
    ['notes', { expectedNotes: ['Stale'], expectedProjects: ['Edge', 'Grid'] }],
    ['projects', { expectedNotes: ['One', 'Two'], expectedProjects: ['Stale'] }]
  ])('writes no part of a combined change when only the %s conflict', (_label, expected) => {
    seed()
    const before = rows()
    expect(() =>
      second.updateReaderState(SCOPE_A, {
        arxivId: ID,
        bookmarked: true,
        read: true,
        notes: ['Replaced'],
        projects: ['Replaced'],
        ...expected
      })
    ).toThrow(CONFLICT)
    expect(rows()).toEqual(before)
  })

  it('compares order and boundaries and keeps note text out of the error', () => {
    seed()
    const before = rows()
    for (const expectedNotes of [['Two', 'One'], ['One'], ['One', 'Two', 'Two'], ['One\nTwo']]) {
      const write = () =>
        first.updateReaderState(SCOPE_A, { arxivId: ID, notes: ['Draft'], expectedNotes })
      expect(write).toThrow(CONFLICT)
      expect(write).not.toThrow(/One|Two|Draft/u)
    }
    expect(rows()).toEqual(before)
  })

  it('deletes entries only when the prior values are current', () => {
    seed()
    first.updateReaderState(SCOPE_A, {
      arxivId: ID,
      notes: ['Two'],
      expectedNotes: ['One', 'Two'],
      projects: [],
      expectedProjects: ['Edge', 'Grid']
    })
    expect(paper(second)).toMatchObject({ notes: ['Two'], projects: [] })
    expect(() =>
      second.updateReaderState(SCOPE_A, { arxivId: ID, notes: [], expectedNotes: ['One', 'Two'] })
    ).toThrow(CONFLICT)
    expect(paper(first).notes).toEqual(['Two'])
  })

  it('treats an absent row as empty and creates nothing on a conflict', () => {
    expect(() =>
      first.updateReaderState(SCOPE_A, {
        arxivId: ID,
        read: true,
        notes: ['New'],
        expectedNotes: ['Never stored']
      })
    ).toThrow(CONFLICT)
    expect(rows()).toEqual([])

    first.updateReaderState(SCOPE_A, { arxivId: ID, notes: ['First'], expectedNotes: [] })
    expect(() =>
      second.updateReaderState(SCOPE_A, { arxivId: ID, notes: ['Second'], expectedNotes: [] })
    ).toThrow(CONFLICT)
    expect(paper(second).notes).toEqual(['First'])
  })

  it('compares only the same scope and paper', () => {
    seed()
    second.updateReaderState(SCOPE_B, { arxivId: ID, notes: ['In B'], expectedNotes: [] })
    second.updateReaderState(SCOPE_A, {
      arxivId: '2612.09999',
      notes: ['Other'],
      expectedNotes: []
    })
    expect(paper(first, SCOPE_B).notes).toEqual(['In B'])
    expect(first.getReaderState(SCOPE_A).papers.map(({ notes }) => notes)).toEqual([
      ['One', 'Two'],
      ['Other']
    ])
  })

  it('applies flag changes independently of a concurrent append', () => {
    seed()
    first.updateReaderState(SCOPE_A, {
      arxivId: ID,
      notes: ['One', 'Two', 'Three'],
      expectedNotes: ['One', 'Two']
    })
    second.updateReaderState(SCOPE_A, { arxivId: ID, bookmarked: true })
    first.updateReaderState(SCOPE_A, { arxivId: ID, read: true })
    expect(paper(second)).toEqual({
      arxivId: ID,
      bookmarked: true,
      read: true,
      projects: ['Edge', 'Grid'],
      notes: ['One', 'Two', 'Three']
    })
  })

  it('keeps rows, schema and conflict checks after reopening', () => {
    seed()
    const schema = () => databases[0]!.prepare('SELECT * FROM sqlite_schema ORDER BY name').all()
    const before = { rows: rows(), schema: schema() }
    second.close()
    second = open()
    expect({ rows: rows(), schema: schema() }).toEqual(before)
    expect(() =>
      second.updateReaderState(SCOPE_A, { arxivId: ID, notes: ['Lost'], expectedNotes: ['One'] })
    ).toThrow(CONFLICT)
    expect(rows()).toEqual(before.rows)
    second.updateReaderState(SCOPE_A, {
      arxivId: ID,
      notes: ['One', 'Two', 'Three'],
      expectedNotes: ['One', 'Two']
    })
    expect(paper(first).notes).toEqual(['One', 'Two', 'Three'])
  })
})

describe('reader settings storage', () => {
  let database: Database.Database
  let repository: ResearchRepository

  beforeEach(() => {
    database = new Database(':memory:')
    repository = new ResearchRepository(database)
  })

  afterEach(() => database.close())

  it('reads disabled defaults without writing a row', () => {
    expect(repository.getReaderSettings()).toEqual(DEFAULT_READER_SETTINGS)
    expect(database.prepare('SELECT * FROM reader_settings').all()).toEqual([])
  })

  it('replaces settings without changing the llm-wiki folder or paper state', () => {
    repository.saveLlmWikiVaultPath('/tmp/existing-choice')
    const state = repository.updateReaderState(SCOPE_A, { arxivId: ID, bookmarked: true })

    expect(repository.saveReaderSettings({ ...CUSTOM, root: `${CUSTOM.root}/` })).toEqual(CUSTOM)
    expect(repository.getReaderSettings()).toEqual(CUSTOM)
    expect(repository.saveReaderSettings(DEFAULT_READER_SETTINGS)).toEqual(DEFAULT_READER_SETTINGS)
    expect(repository.getReaderSettings()).toEqual(DEFAULT_READER_SETTINGS)
    expect(repository.getLlmWikiVaultPath()).toBe('/tmp/existing-choice')
    expect(repository.getReaderState(SCOPE_A)).toEqual(state)
  })

  it('rejects unsafe settings and preserves the previous row', () => {
    repository.saveReaderSettings(CUSTOM)
    expect(() => repository.saveReaderSettings({ ...CUSTOM, dailyDir: '../outside' })).toThrow()
    expect(repository.getReaderSettings()).toEqual(CUSTOM)
  })
})

describe('reader schema migration', () => {
  const schema = (database: Database.Database) =>
    database
      .prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE '%reader_%' ORDER BY name")
      .all()

  it('adds only its own tables to a prior database and keeps the existing data', () => {
    const database = new Database(':memory:')
    try {
      const prior = new ResearchRepository(database)
      database.exec('DROP TABLE reader_paper_state; DROP TABLE reader_settings;')
      prior.saveLlmWikiVaultPath('/tmp/existing-choice')
      prior.saveDiscoverPersonalizationPrompt('Existing prompt', '2026-12-01T00:00:00.000Z')
      const before = schema(database)

      const upgraded = new ResearchRepository(database)
      expect(schema(database)).toEqual(before)
      expect(upgraded.getLlmWikiVaultPath()).toBe('/tmp/existing-choice')
      expect(upgraded.getDiscoverPersonalizationSettings()?.prompt).toBe('Existing prompt')
      expect(upgraded.getReaderSettings()).toEqual(DEFAULT_READER_SETTINGS)
      expect(upgraded.getReaderState(SCOPE_A)).toEqual({ papers: [] })
    } finally {
      database.close()
    }
  })

  it('rolls back both reader tables when the migration fails', () => {
    const database = new Database(':memory:')
    try {
      database.exec('CREATE TABLE discover_source_preference (broken_column INTEGER)')
      expect(() => new ResearchRepository(database)).toThrow(/singleton_id/u)
      expect(
        database.prepare("SELECT name FROM sqlite_schema WHERE name LIKE '%reader_%'").all()
      ).toEqual([])
    } finally {
      database.close()
    }
  })

  it('keeps state and settings after closing and reopening the database file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'therss-reader-state-'))
    const path = join(directory, 'research.sqlite')
    try {
      const first = new ResearchRepository(new Database(path))
      const state = first.updateReaderState(SCOPE_A, {
        arxivId: ID,
        read: true,
        projects: ['Edge'],
        expectedProjects: [],
        notes: ['Persistent note'],
        expectedNotes: []
      })
      first.saveReaderSettings(CUSTOM)
      first.close()

      const reopened = new ResearchRepository(new Database(path))
      try {
        expect(reopened.getReaderState(SCOPE_A)).toEqual(state)
        expect(reopened.getReaderSettings()).toEqual(CUSTOM)
      } finally {
        reopened.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
