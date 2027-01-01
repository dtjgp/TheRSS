import type Database from 'better-sqlite3'

/**
 * Counts the changes that this connection makes in the old tables, so that the library notices the
 * writes that do not come from it: a refresh, a save or a new item of the old interface. Another
 * connection shows in `data_version` instead. This is the one judgement for all of them.
 *
 * Everything is TEMP: it exists only in this connection, never in the file, and a rollback of the
 * write takes the count back too. Contract: M3_CONTRACT.md, section 9.6.
 */
const COLUMNS = {
  discovery_item: [
    'item_kind',
    'title',
    'summary',
    'authors_json',
    'url',
    'published_at',
    'triage_state',
    'excluded'
  ],
  reader_paper_state: ['bookmarked', 'is_read', 'projects_json', 'notes_json']
} as const

export function countOldChanges(database: Database.Database): void {
  const add = 'BEGIN UPDATE library_old_change SET count = count + 1; END'
  database.exec(`
    CREATE TEMP TABLE IF NOT EXISTS library_old_change (count INTEGER NOT NULL);
    INSERT INTO temp.library_old_change
      SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM temp.library_old_change);`)
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const isOther = columns.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(' OR ')
    database.exec(`
      CREATE TEMP TRIGGER IF NOT EXISTS library_${table}_added AFTER INSERT ON main.${table} ${add};
      CREATE TEMP TRIGGER IF NOT EXISTS library_${table}_removed AFTER DELETE ON main.${table} ${add};
      CREATE TEMP TRIGGER IF NOT EXISTS library_${table}_changed AFTER UPDATE ON main.${table}
        WHEN ${isOther} ${add};`)
  }
}

export const oldChangeCount = (database: Database.Database): number =>
  database.prepare('SELECT count FROM temp.library_old_change').pluck().get() as number
