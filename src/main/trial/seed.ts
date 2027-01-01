import type Database from 'better-sqlite3'

/**
 * Writes the first data of a trial once. Only the mark says that it was written, because an empty
 * database file exists before the first start, and an interrupted start leaves no mark.
 */
export function seedOnce(database: Database.Database, write: () => void): void {
  database
    .transaction(() => {
      database.exec(`CREATE TABLE IF NOT EXISTS trial_seed (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        completed_at TEXT NOT NULL
      )`)
      if (database.prepare('SELECT 1 FROM trial_seed').get()) return
      write()
      database
        .prepare('INSERT INTO trial_seed(singleton_id, completed_at) VALUES (1, ?)')
        .run(new Date().toISOString())
    })
    .immediate()
}
