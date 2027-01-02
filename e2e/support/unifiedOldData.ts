import { execFileSync } from 'node:child_process'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { execPath } from 'node:process'
import { expect } from '@playwright/test'
import Database from 'better-sqlite3'
import type { TriageState } from '../../src/shared/api'
import type { DiscoveryItem } from '../../src/shared/discovery'
import { readDatabase } from './unifiedLibrary'

/**
 * Data as an earlier version leaves it. Only the process of the test writes it, and only to the old
 * tables. Nothing takes a change to the library, so the next start of the application must find it.
 */
export function writeAsOldVersion(
  profile: string,
  write: (database: Database.Database) => void
): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    write(database)
  } finally {
    database.close()
  }
}

/** A new profile whose database has only the old tables, without a backup of a migration. */
export async function createOldDatabase(
  profile: string,
  write: (database: Database.Database) => void = () => undefined
): Promise<void> {
  await mkdir(profile, { recursive: true, mode: 0o700 })
  const program = join(import.meta.dirname, 'oldDatabase.ts')
  execFileSync(execPath, ['--import', 'tsx', program, join(profile, 'therss.sqlite')])
  writeAsOldVersion(profile, write)
  const tables = readDatabase(profile, (database) =>
    database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all()
  ) as string[]
  expect(tables).toEqual(expect.arrayContaining(['discovery_item', 'reader_paper_state']))
  expect(tables.filter((name) => name.startsWith('library_'))).toEqual([])
  expect(await readdir(profile)).not.toContain('backups')
}

/** The items of a refresh in the old list “Today”. Version 0.5.0 inserts a new item like this. */
export function addOldItems(database: Database.Database, items: readonly DiscoveryItem[]): void {
  const insert = database.prepare(`
    INSERT INTO discovery_item(
      id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
      authors_json, categories_json, topics_json, language, stars, score,
      excluded, reasons_json, in_daily_inbox, triage_state, triage_updated_at,
      first_seen_at, last_seen_at
    ) VALUES (
      @id, @source, @kind, @externalId, @title, @summary, @url, @publishedAt, @updatedAt,
      @authors, @categories, @topics, @language, @stars, 5, 0, '[]', 1, 'new', @seenAt, @seenAt,
      @seenAt
    )`)
  const seenAt = new Date().toISOString()
  for (const item of items)
    insert.run({
      ...item,
      metrics: null,
      authors: JSON.stringify(item.authors),
      categories: JSON.stringify(item.categories),
      topics: JSON.stringify(item.topics),
      seenAt
    })
}

/** The statement of version 0.5.0 for “saved”, “dismissed” and the other states of an item. */
export function setOldTriage(database: Database.Database, id: string, state: TriageState): void {
  const { changes } = database
    .prepare('UPDATE discovery_item SET triage_state = ?, triage_updated_at = ? WHERE id = ?')
    .run(state, new Date().toISOString(), id)
  expect(changes, id).toBe(1)
}
