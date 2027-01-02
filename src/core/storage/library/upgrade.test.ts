import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ResearchRepository } from '../researchRepository'
import { Library } from './library'
import { readTables, writeOldDatabase } from './oldDatabases.testSupport'
import type { OldVersion } from './oldStructures.testSupport'

/** The first start with a database of an earlier version. M5_CONTRACT.md, section 8 (SW5b, SW6). */
let folder: string
const opened: Database.Database[] = []
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'therss-upgrade-'))))
afterEach(() => {
  for (const database of opened.splice(0)) database.close()
  rmSync(folder, { recursive: true, force: true })
})

const open = (path = join(folder, 'therss.sqlite')) => {
  const database = new Database(path)
  opened.push(database)
  return database
}
const openLibrary = (database: Database.Database) =>
  Library.open(database, { userData: folder, check: () => {} })
const all = (database: Database.Database, text: string) => database.prepare(text).raw().all()
const backups = () => join(folder, 'backups')

const EXPECTED = {
  // Two saved, one dismissed and one only with an analysis. The second version is of the first work.
  'v0.5.0': {
    ...{ works: 4, saved: 2, dismissed: 1, read: 0, projects: 0, memberships: 0, notes: 0 },
    ...{ items: 6, readers: 0, analyzed: 2 }
  },
  // One more work. Of the first work "Same" counts twice, as in the source that has it most often.
  f2e891e: {
    ...{ works: 5, saved: 3, dismissed: 1, read: 1, projects: 2, memberships: 2, notes: 5 },
    ...{ items: 6, readers: 3, analyzed: 2 }
  }
} as const
const VERSIONS: readonly OldVersion[] = ['v0.5.0', 'f2e891e']

describe.each(VERSIONS)('SW5b: a database of %s', (version) => {
  it('has its last changes only in the log', () => {
    const path = writeOldDatabase(version, folder)
    const alone = join(folder, 'alone.sqlite')
    copyFileSync(path, alone)
    const ids = "SELECT id FROM discovery_item WHERE id = 'late'"
    expect(all(open(alone), ids)).toEqual([])
    expect(all(open(), ids)).toEqual([['late']])
  })

  it('keeps every old row, and the library has the numbers of the rules', () => {
    writeOldDatabase(version, folder)
    const database = open()
    const before = readTables(database)
    expect(Object.keys(before)).toHaveLength(version === 'v0.5.0' ? 15 : 17)
    new ResearchRepository(database)
    expect(readTables(database, Object.keys(before))).toEqual(before)
    if (version === 'v0.5.0')
      expect(readTables(database, ['reader_paper_state', 'reader_settings'])).toEqual({
        ...{ reader_paper_state: [], reader_settings: [] }
      })
    openLibrary(database)
    expect(readTables(database, Object.keys(before))).toEqual(before)

    const [[counts, backup]] = all(
      database,
      'SELECT counts_json, backup_name FROM library_meta'
    ) as [[string, string]]
    expect(JSON.parse(counts)).toEqual(EXPECTED[version])
    expect(all(database, 'SELECT count(*) FROM library_work')).toEqual([[EXPECTED[version].works]])
    const notes = all(database, 'SELECT work_key, body FROM library_note ORDER BY 1, 2')
    expect(notes).toEqual(
      version === 'v0.5.0'
        ? []
        : [
            ['arxiv:2611.00001', 'Only A'],
            ['arxiv:2611.00001', 'Only B'],
            ['arxiv:2611.00001', 'Same'],
            ['arxiv:2611.00001', 'Same'],
            ['arxiv:2611.00007', 'Same']
          ]
    )
    expect(readTables(open(join(backups(), backup)), Object.keys(before))).toEqual(before)

    // What was running stays so here. Only the end of the start closes it.
    for (const table of ['llm_wiki_promotion_receipt', 'llm_wiki_inbox_receipt'])
      expect(before[table]!.map(({ status }) => status)).toEqual(['partial', 'running'])
  })

  it('is not migrated a second time', () => {
    writeOldDatabase(version, folder)
    const first = open()
    new ResearchRepository(first)
    openLibrary(first)
    const tables = readTables(first)
    first.close()
    const second = open()
    new ResearchRepository(second)
    openLibrary(second)
    expect(readTables(second)).toEqual(tables)
    expect(readdirSync(backups())).toHaveLength(1)
  })

  it('can be migrated beside the backup of the installer of that version', () => {
    writeOldDatabase(version, folder)
    mkdirSync(backups())
    chmodSync(backups(), 0o755)
    const earlier = join(backups(), 'therss-2026-12-01T00-00-00-000Z.sqlite')
    writeFileSync(earlier, 'Earlier')
    chmodSync(earlier, 0o644)
    const before = lstatSync(earlier)
    const database = open()
    new ResearchRepository(database)
    openLibrary(database)
    expect(lstatSync(backups()).mode & 0o777).toBe(0o700)
    expect(readFileSync(earlier, 'utf8')).toBe('Earlier')
    const { mode, ino, mtimeMs } = lstatSync(earlier)
    expect([mode, ino, mtimeMs]).toEqual([before.mode, before.ino, before.mtimeMs])
    expect(readdirSync(backups())).toHaveLength(2)
  })
})

describe('SW6: a start that fails before the library', () => {
  it('takes the whole base migration back, also the parts that were done', () => {
    writeOldDatabase('v0.5.0', folder)
    const database = open()
    // As in an even older file, which gets new tables and loses the ones of the withdrawn accounts.
    database.exec(`
      DROP TABLE source_run;
      CREATE TABLE source_run (
        source TEXT PRIMARY KEY CHECK (source IN ('arxiv', 'github')), status TEXT NOT NULL,
        completed_at TEXT NOT NULL, error_message TEXT, result_count INTEGER
      );
      INSERT INTO source_run VALUES ('arxiv', 'healthy', '2026-11-01', NULL, 3);
      CREATE TABLE google_sync_account (id TEXT, name TEXT);
      INSERT INTO google_sync_account VALUES ('withdrawn', 'Name');
      CREATE INDEX reader_settings ON model_provider(name);
    `)
    const structure = () => all(database, 'SELECT type, name, sql FROM sqlite_master ORDER BY 1, 2')
    const before = [structure(), readTables(database)]
    expect(() => new ResearchRepository(database)).toThrow('reader_settings')
    expect([structure(), readTables(database)]).toEqual(before)
    expect(database.pragma('foreign_keys', { simple: true })).toBe(1)

    database.exec('DROP INDEX reader_settings')
    new ResearchRepository(database)
    openLibrary(database)
    expect(all(database, 'SELECT count(*) FROM library_work')).toEqual([[4]])
    expect(all(database, "SELECT 1 FROM sqlite_master WHERE name LIKE 'google_%'")).toEqual([])
  })

  it.each(VERSIONS)('keeps the old rows of %s when only the check afterwards fails', (version) => {
    writeOldDatabase(version, folder)
    const database = open()
    database.pragma('foreign_keys = OFF')
    database.exec("UPDATE analysis_artifact SET item_id = 'nowhere' WHERE id = 'one'")
    const before = readTables(database)
    expect(database.pragma('integrity_check', { simple: true })).toBe('ok')
    expect(() => new ResearchRepository(database)).toThrow('foreign-key violation')
    database.close()

    // This check comes after the commit, so the new tables stay. The old rows are the same.
    const again = open()
    expect(readTables(again, Object.keys(before))).toEqual(before)
    const added = ['reader_paper_state', 'reader_settings']
    expect(Object.keys(readTables(again))).toEqual(expect.arrayContaining(added))
    expect(all(again, "SELECT 1 FROM sqlite_master WHERE name LIKE 'library_%'")).toEqual([])
  })

  it('does not change a file that is no database', () => {
    const path = join(folder, 'therss.sqlite')
    writeFileSync(path, 'This is not a database. '.repeat(100))
    expect(() => new ResearchRepository(open())).toThrow('not a database')
    expect(readFileSync(path, 'utf8')).toBe('This is not a database. '.repeat(100))
    expect(readdirSync(folder)).toEqual(['therss.sqlite'])
  })
})
