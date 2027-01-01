import type Database from 'better-sqlite3'
import { itemWorkKey } from './content'
import { parseList, type OldItem, type OldReader } from './oldRows'

/** What the migration must produce. It also becomes the diagnosis that `library_meta` keeps. */
export interface LibraryCounts {
  readonly works: number
  readonly saved: number
  readonly dismissed: number
  readonly read: number
  readonly projects: number
  readonly memberships: number
  readonly notes: number
  readonly items: number
  readonly readers: number
  readonly analyzed: number
}

/**
 * Counts from the old rows alone, on purpose without the code of the takeover: the migration
 * compares both. The rows were checked before.
 */
export function expectedCounts(
  items: readonly OldItem[],
  readers: readonly OldReader[],
  analyzedItems: ReadonlySet<string>
): LibraryCounts {
  const saved = new Set<string>()
  const dismissed = new Set<string>()
  const read = new Set<string>()
  const works = new Set<string>()
  const projects = new Set<string>()
  const memberships = new Set<string>()
  const copies = new Map<string, number>()
  for (const item of items) {
    const key = String(itemWorkKey(item.id, item))
    if (item.triage_state === 'saved') saved.add(key)
    if (item.triage_state === 'dismissed') dismissed.add(key)
    if (analyzedItems.has(item.id)) works.add(key)
  }
  for (const reader of readers) {
    const key = `arxiv:${reader.arxiv_id}`
    works.add(key)
    if (reader.bookmarked === 1) saved.add(key)
    if (reader.is_read === 1) read.add(key)
    for (const name of parseList('projects', reader.projects_json)) {
      projects.add(name)
      memberships.add(JSON.stringify([key, name]))
    }
    const own = new Map<string, number>()
    for (const text of parseList('notes', reader.notes_json)) {
      const id = JSON.stringify([key, text])
      own.set(id, (own.get(id) ?? 0) + 1)
    }
    for (const [id, count] of own) copies.set(id, Math.max(copies.get(id) ?? 0, count))
  }
  for (const key of saved) {
    works.add(key)
    dismissed.delete(key)
  }
  for (const key of dismissed) works.add(key)
  return {
    works: works.size,
    saved: saved.size,
    dismissed: dismissed.size,
    read: read.size,
    projects: projects.size,
    memberships: memberships.size,
    notes: [...copies.values()].reduce((sum, count) => sum + count, 0),
    items: items.length,
    readers: readers.length,
    analyzed: items.filter(({ id }) => analyzedItems.has(id)).length
  }
}

export function storedCounts(database: Database.Database): LibraryCounts {
  const count = (from: string): number =>
    database.prepare(`SELECT count(*) FROM ${from}`).pluck().get() as number
  return {
    works: count('library_work'),
    saved: count('library_work WHERE saved_at IS NOT NULL'),
    dismissed: count('library_work WHERE dismissed_at IS NOT NULL'),
    read: count('library_work WHERE read_at IS NOT NULL'),
    projects: count('library_project'),
    memberships: count('library_project_work'),
    notes: count('library_note'),
    items: count('library_item'),
    readers: count('library_reader'),
    analyzed: count(
      `library_item l JOIN library_work w ON w.work_key = l.work_key
       WHERE l.item_id IN (SELECT item_id FROM analysis_artifact)`
    )
  }
}

/** The rows of every table, for the comparison with the backup and with the state before. */
export function tableCounts(database: Database.Database): Map<string, number> {
  const names = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .pluck()
    .all() as string[]
  return new Map(
    names.map((name) => [
      name,
      database
        .prepare(`SELECT count(*) FROM "${name.replaceAll('"', '""')}"`)
        .pluck()
        .get() as number
    ])
  )
}
