import type Database from 'better-sqlite3'

/**
 * The tables of the library, exactly as M3_CONTRACT.md section 9.2 has them. They have their own
 * version and are no part of `migrateResearchDatabase`. No foreign key leaves them: an older build
 * checks the foreign keys of the whole file when it starts, and one bad reference would stop it.
 */
export const LIBRARY_VERSION = 1

export const LIBRARY_TABLES = [
  'library_meta',
  'library_work',
  'library_item',
  'library_note',
  'library_project',
  'library_project_work',
  'library_reader',
  'library_report_edition',
  'library_report_paper'
] as const

const LIBRARY_SCHEMA = `
  CREATE TABLE library_meta (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    version INTEGER NOT NULL CHECK (version >= 1),
    migrated_at TEXT NOT NULL,
    backup_name TEXT NOT NULL,
    counts_json TEXT NOT NULL
  );

  CREATE TABLE library_work (
    work_key TEXT PRIMARY KEY CHECK (length(work_key) BETWEEN 1 AND 305),
    kind TEXT NOT NULL CHECK (kind IN ('paper', 'repository', 'article', 'model', 'dataset', 'post')),
    arxiv_id TEXT UNIQUE,
    display_item_id TEXT,
    fallback_title TEXT,
    fallback_kind TEXT CHECK (fallback_kind IN ('daily', 'weekly')),
    fallback_date TEXT,
    saved_at TEXT,
    to_read_at TEXT,
    read_at TEXT,
    dismissed_at TEXT,
    added_at TEXT NOT NULL,
    CHECK ((fallback_title IS NULL) = (fallback_kind IS NULL)),
    CHECK ((fallback_title IS NULL) = (fallback_date IS NULL)),
    CHECK (arxiv_id IS NULL OR (kind = 'paper' AND work_key = 'arxiv:' || arxiv_id))
  );
  CREATE INDEX library_work_saved ON library_work(saved_at DESC, work_key DESC)
    WHERE saved_at IS NOT NULL AND dismissed_at IS NULL;
  CREATE INDEX library_work_to_read ON library_work(to_read_at DESC, work_key DESC)
    WHERE to_read_at IS NOT NULL AND dismissed_at IS NULL;
  CREATE INDEX library_work_dismissed ON library_work(dismissed_at DESC, work_key DESC)
    WHERE dismissed_at IS NOT NULL;

  -- One row for each old item. seen_triage is the old value at the last takeover or write.
  CREATE TABLE library_item (
    item_id TEXT PRIMARY KEY,
    work_key TEXT NOT NULL,
    seen_triage TEXT NOT NULL CHECK (seen_triage IN ('new', 'viewed', 'saved', 'dismissed')),
    before_dismiss TEXT CHECK (before_dismiss IN ('new', 'viewed', 'saved')),
    skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
    obtained_at TEXT,
    obtained_hash TEXT,
    CHECK ((obtained_at IS NULL) = (obtained_hash IS NULL)),
    CHECK ((before_dismiss IS NOT NULL) = (seen_triage = 'dismissed'))
  );
  CREATE INDEX library_item_by_work ON library_item(work_key, item_id);

  CREATE TABLE library_note (
    id TEXT PRIMARY KEY,
    work_key TEXT NOT NULL REFERENCES library_work(work_key),
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
    position INTEGER NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT,
    updated_at TEXT
  );
  CREATE INDEX library_note_by_work ON library_note(work_key, position, id);

  CREATE TABLE library_project (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 120),
    created_at TEXT NOT NULL
  );
  CREATE TABLE library_project_work (
    project_id TEXT NOT NULL REFERENCES library_project(id),
    work_key TEXT NOT NULL REFERENCES library_work(work_key),
    added_at TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (project_id, work_key)
  );
  CREATE INDEX library_project_work_by_work ON library_project_work(work_key, project_id);

  -- The old Reader row at the last takeover or write.
  CREATE TABLE library_reader (
    scope TEXT NOT NULL,
    arxiv_id TEXT NOT NULL,
    work_key TEXT NOT NULL REFERENCES library_work(work_key),
    bookmarked INTEGER NOT NULL CHECK (bookmarked IN (0, 1)),
    is_read INTEGER NOT NULL CHECK (is_read IN (0, 1)),
    projects_json TEXT NOT NULL,
    notes_json TEXT NOT NULL,
    skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
    PRIMARY KEY (scope, arxiv_id)
  );
  CREATE INDEX library_reader_by_work ON library_reader(work_key);

  CREATE TABLE library_report_edition (
    source TEXT NOT NULL,
    edition_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('completed', 'partial', 'stale')),
    indexed_at TEXT NOT NULL,
    PRIMARY KEY (source, edition_date)
  );
  CREATE TABLE library_report_paper (
    source TEXT NOT NULL,
    edition_date TEXT NOT NULL,
    arxiv_id TEXT NOT NULL,
    title TEXT NOT NULL,
    reason TEXT,
    priority TEXT NOT NULL,
    score INTEGER,
    PRIMARY KEY (source, edition_date, arxiv_id),
    FOREIGN KEY (source, edition_date)
      REFERENCES library_report_edition(source, edition_date) ON DELETE CASCADE
  );
  CREATE INDEX library_report_paper_by_id ON library_report_paper(arxiv_id, edition_date DESC);
`

export function createLibraryTables(database: Database.Database): void {
  database.exec(LIBRARY_SCHEMA)
}

/** The version of the library in this file, or null before the first migration. */
export function libraryVersion(database: Database.Database): number | null {
  const exists = database
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'library_meta'")
    .get()
  if (!exists) return null
  const version = database.prepare('SELECT version FROM library_meta').pluck().get()
  if (typeof version !== 'number') throw new Error('The library has no version')
  return version
}
