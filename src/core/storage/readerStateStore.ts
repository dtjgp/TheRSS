import type Database from 'better-sqlite3'
import {
  DEFAULT_READER_SETTINGS,
  READER_STATE_MAX_PAPERS,
  readerChangeSchema,
  readerScopeSchema,
  readerSettingsSchema,
  readerStateSchema,
  type ReaderSettings,
  type ReaderState
} from '../../shared/readerState'

/**
 * Reader papers come from local reports and may not exist in discovery_item, so there is no
 * foreign key. The scope keeps the same paper independent between report sources.
 */
export const READER_STATE_TABLES = `
  CREATE TABLE IF NOT EXISTS reader_paper_state (
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 128),
    arxiv_id TEXT NOT NULL CHECK (length(arxiv_id) <= 40),
    bookmarked INTEGER NOT NULL CHECK (bookmarked IN (0, 1)),
    is_read INTEGER NOT NULL CHECK (is_read IN (0, 1)),
    projects_json TEXT NOT NULL,
    notes_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(scope, arxiv_id)
  );

  CREATE TABLE IF NOT EXISTS reader_settings (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    root TEXT,
    daily INTEGER NOT NULL CHECK (daily IN (0, 1)),
    weekly INTEGER NOT NULL CHECK (weekly IN (0, 1)),
    link_notes INTEGER NOT NULL CHECK (link_notes IN (0, 1)),
    obsidian INTEGER NOT NULL CHECK (obsidian IN (0, 1)),
    format TEXT NOT NULL CHECK (format IN ('auto', 'json', 'markdown')),
    daily_dir TEXT,
    weekly_dir TEXT,
    notes_dir TEXT,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    updated_at TEXT NOT NULL
  );`

interface PaperStateRow {
  arxiv_id: string
  bookmarked: number
  is_read: number
  projects_json: string
  notes_json: string
}

interface SettingsRow {
  root: string | null
  daily: number
  weekly: number
  link_notes: number
  obsidian: number
  format: string
  daily_dir: string | null
  weekly_dir: string | null
  notes_dir: string | null
  enabled: number
}

export function readReaderState(database: Database.Database, scope: unknown): ReaderState {
  const rows = database
    .prepare(
      `SELECT arxiv_id, bookmarked, is_read, projects_json, notes_json
       FROM reader_paper_state WHERE scope = ? ORDER BY arxiv_id LIMIT ?`
    )
    .all(readerScopeSchema.parse(scope), READER_STATE_MAX_PAPERS + 1) as PaperStateRow[]
  return readerStateSchema.parse({
    papers: rows.map((row) => ({
      arxivId: row.arxiv_id,
      bookmarked: row.bookmarked === 1,
      read: row.is_read === 1,
      projects: JSON.parse(row.projects_json) as unknown,
      notes: JSON.parse(row.notes_json) as unknown
    }))
  })
}

function isCurrent(expected: readonly string[] | undefined, current: readonly string[] = []) {
  return (
    expected === undefined ||
    (expected.length === current.length &&
      expected.every((value, index) => value === current[index]))
  )
}

/**
 * Changes only the supplied fields of one paper. An invalid change, a stale prior array or a full
 * scope writes nothing. The immediate transaction holds the write lock from the read to the write,
 * so no other connection can change the arrays between the comparison and the replacement.
 */
export function updateReaderState(
  database: Database.Database,
  scopeCandidate: unknown,
  candidate: unknown,
  now = new Date().toISOString()
): ReaderState {
  const scope = readerScopeSchema.parse(scopeCandidate)
  const change = readerChangeSchema.parse(candidate)
  const update = database.transaction(() => {
    const { papers } = readReaderState(database, scope)
    const current = papers.find((paper) => paper.arxivId === change.arxivId)
    if (
      !isCurrent(change.expectedProjects, current?.projects) ||
      !isCurrent(change.expectedNotes, current?.notes)
    )
      throw new Error('Reader state changed. Reload it before you save again.')
    if (!current && papers.length >= READER_STATE_MAX_PAPERS)
      throw new Error(`Reader state is at its limit of ${READER_STATE_MAX_PAPERS} papers`)
    database
      .prepare(
        `INSERT INTO reader_paper_state(
           scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(scope, arxiv_id) DO UPDATE SET
           bookmarked = excluded.bookmarked,
           is_read = excluded.is_read,
           projects_json = excluded.projects_json,
           notes_json = excluded.notes_json,
           updated_at = excluded.updated_at`
      )
      .run(
        scope,
        change.arxivId,
        (change.bookmarked ?? current?.bookmarked) ? 1 : 0,
        (change.read ?? current?.read) ? 1 : 0,
        JSON.stringify(change.projects ?? current?.projects ?? []),
        JSON.stringify(change.notes ?? current?.notes ?? []),
        now
      )
    return readReaderState(database, scope)
  })
  return update.immediate()
}

export function readReaderSettings(database: Database.Database): ReaderSettings {
  const row = database
    .prepare(
      `SELECT root, daily, weekly, link_notes, obsidian, format,
              daily_dir, weekly_dir, notes_dir, enabled
       FROM reader_settings WHERE singleton_id = 1`
    )
    .get() as SettingsRow | undefined
  if (!row) return { ...DEFAULT_READER_SETTINGS }
  return readerSettingsSchema.parse({
    root: row.root,
    daily: row.daily === 1,
    weekly: row.weekly === 1,
    linkNotes: row.link_notes === 1,
    obsidian: row.obsidian === 1,
    format: row.format,
    dailyDir: row.daily_dir,
    weeklyDir: row.weekly_dir,
    notesDir: row.notes_dir,
    enabled: row.enabled === 1
  })
}

export function saveReaderSettings(
  database: Database.Database,
  candidate: unknown,
  now = new Date().toISOString()
): ReaderSettings {
  const settings = readerSettingsSchema.parse(candidate)
  database
    .prepare(
      `INSERT INTO reader_settings(
         singleton_id, root, daily, weekly, link_notes, obsidian, format,
         daily_dir, weekly_dir, notes_dir, enabled, updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(singleton_id) DO UPDATE SET
         root = excluded.root,
         daily = excluded.daily,
         weekly = excluded.weekly,
         link_notes = excluded.link_notes,
         obsidian = excluded.obsidian,
         format = excluded.format,
         daily_dir = excluded.daily_dir,
         weekly_dir = excluded.weekly_dir,
         notes_dir = excluded.notes_dir,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`
    )
    .run(
      settings.root,
      Number(settings.daily),
      Number(settings.weekly),
      Number(settings.linkNotes),
      Number(settings.obsidian),
      settings.format,
      settings.dailyDir,
      settings.weeklyDir,
      settings.notesDir,
      Number(settings.enabled),
      now
    )
  return settings
}
