import type Database from 'better-sqlite3'
import { absorbOldRows, type Takeover } from './absorb'
import { createBackup } from './backup'
import { expectedCounts, storedCounts, tableCounts } from './counts'
import { readAllItems, readAllReaders, requireValidRows } from './oldRows'
import { LibraryFailure } from './problems'
import { LIBRARY_TABLES, LIBRARY_VERSION, createLibraryTables } from './schema'
import type { LibraryTables } from './tables'

/** The points after which a test can stop the migration. */
export type MigrationStep =
  'locked' | 'checked' | 'backed-up' | 'created' | 'absorbed' | 'verified' | 'committed'

export interface MigrationPlace {
  /** The folder that gets `backups/`. */
  readonly userData: string
  /** Throws when the folder or the database is not the one that the start check accepted. */
  readonly check: () => void
  readonly onStep?: (step: MigrationStep) => void
}

/**
 * The first takeover, inside the write transaction of the caller. It writes no old table, and an
 * error at any point leaves the old data as it was. The caller checked the identity. Contract: M3_CONTRACT.md, section 9.3.
 */
export function migrateLibrary(
  database: Database.Database,
  tables: LibraryTables,
  place: MigrationPlace,
  now: string
): Takeover {
  place.onStep?.('locked')
  const items = readAllItems(database)
  const readers = readAllReaders(database)
  requireValidRows(items, readers)
  place.onStep?.('checked')

  let backup: string
  try {
    backup = createBackup(database, place.userData, place.check)
  } catch {
    throw new LibraryFailure('backup')
  }
  place.onStep?.('backed-up')

  const analyzed = new Set(
    database.prepare('SELECT DISTINCT item_id FROM analysis_artifact').pluck().all() as string[]
  )
  const expected = expectedCounts(items, readers, analyzed)
  const before = tableCounts(database)
  createLibraryTables(database)
  place.onStep?.('created')
  const taken = absorbOldRows(tables, true, now)
  place.onStep?.('absorbed')

  const stored = storedCounts(database)
  const after = tableCounts(database)
  const isComplete =
    JSON.stringify(stored) === JSON.stringify(expected) &&
    [...before].every(([name, count]) => after.get(name) === count) &&
    LIBRARY_TABLES.every(
      (table) => (database.pragma(`foreign_key_check(${table})`) as unknown[]).length === 0
    )
  if (!isComplete) throw new LibraryFailure('counts')
  database
    .prepare(
      `INSERT INTO library_meta(singleton_id, version, migrated_at, backup_name, counts_json)
       VALUES (1, ?, ?, ?, ?)`
    )
    .run(LIBRARY_VERSION, now, backup, JSON.stringify(stored))
  place.onStep?.('verified')
  return taken
}
