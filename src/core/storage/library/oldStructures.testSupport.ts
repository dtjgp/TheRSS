/**
 * The structures of two earlier versions, word for word as their own code made them:
 * `v0.5.0`, and `f2e891e`, which added the two tables of the Reader. Do not change them together
 * with the current structure: they stand for files that exist.
 */
const STRUCTURE_0_5_0: readonly string[] = [
  `CREATE TABLE interest_profile (
      singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
      profile_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
  `CREATE TABLE discover_personalization (
      singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
      prompt TEXT NOT NULL CHECK (
        length(prompt) <= 4000
      ),
      updated_at TEXT NOT NULL
    )`,
  `CREATE TABLE discovery_item (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      item_kind TEXT NOT NULL
        CHECK (item_kind IN ('paper', 'repository', 'article', 'model', 'dataset', 'post')),
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      url TEXT NOT NULL,
      published_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      authors_json TEXT NOT NULL,
      categories_json TEXT NOT NULL,
      topics_json TEXT NOT NULL,
      language TEXT,
      stars INTEGER,
      score REAL NOT NULL,
      excluded INTEGER NOT NULL CHECK (excluded IN (0, 1)),
      reasons_json TEXT NOT NULL,
      in_daily_inbox INTEGER NOT NULL DEFAULT 1 CHECK (in_daily_inbox IN (0, 1)),
      triage_state TEXT NOT NULL DEFAULT 'new'
        CHECK (triage_state IN ('new', 'viewed', 'saved', 'dismissed')),
      triage_updated_at TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    )`,
  `CREATE INDEX discovery_item_inbox
      ON discovery_item(excluded, triage_state, score DESC, published_at DESC)`,
  `CREATE TABLE source_run (
      source TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('idle', 'refreshing', 'healthy', 'partial', 'failed')),
      completed_at TEXT NOT NULL,
      error_message TEXT,
      result_count INTEGER
    )`,
  `CREATE TABLE source_search_event (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('healthy', 'partial', 'failed')),
      completed_at TEXT NOT NULL,
      result_count INTEGER NOT NULL CHECK (result_count >= 0)
    )`,
  `CREATE INDEX source_search_event_by_time
      ON source_search_event(completed_at DESC, id DESC)`,
  `CREATE TABLE model_provider (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      protocol TEXT NOT NULL
        CHECK (protocol IN ('openai-compatible', 'anthropic-compatible')),
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      secret_ciphertext BLOB,
      updated_at TEXT NOT NULL
    )`,
  `CREATE TABLE analysis_artifact (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES discovery_item(id) ON DELETE CASCADE,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      content TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      created_at TEXT NOT NULL
    )`,
  `CREATE INDEX analysis_artifact_by_item
      ON analysis_artifact(item_id, created_at DESC)`,
  `CREATE TABLE llm_wiki_promotion_receipt (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      item_id TEXT NOT NULL REFERENCES discovery_item(id) ON DELETE CASCADE,
      arxiv_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (
        status IN (
          'running', 'completed', 'partial', 'blocked',
          'no-change', 'no-source', 'skipped', 'failed'
        )
      ),
      runner TEXT NOT NULL CHECK (runner = 'codex'),
      version TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      contract_hash TEXT NOT NULL,
      evidence_tier TEXT NOT NULL CHECK (
        evidence_tier IN ('pending', 'full-text-verified', 'partial', 'no-source')
      ),
      summary TEXT NOT NULL,
      created_paths_json TEXT NOT NULL,
      updated_paths_json TEXT NOT NULL,
      pdf_path TEXT,
      sidecar_path TEXT,
      note_path TEXT,
      audit_path TEXT,
      blockers_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT
    )`,
  `CREATE INDEX llm_wiki_promotion_receipt_by_item
      ON llm_wiki_promotion_receipt(item_id, sequence DESC)`,
  `CREATE TABLE discover_session (
      id TEXT PRIMARY KEY,
      intent TEXT NOT NULL,
      runner TEXT NOT NULL CHECK (runner IN ('model-provider', 'codex', 'claude')),
      status TEXT NOT NULL
        CHECK (status IN ('completed', 'partial', 'no_results', 'failed', 'canceled')),
      plan_json TEXT NOT NULL,
      provenance_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  `CREATE TABLE discover_source_run (
      session_id TEXT NOT NULL REFERENCES discover_session(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      status TEXT NOT NULL
        CHECK (
          status IN ('not_searched', 'healthy', 'partial', 'no_results', 'failed', 'canceled')
        ),
      result_count INTEGER NOT NULL CHECK (result_count >= 0),
      error_message TEXT,
      PRIMARY KEY(session_id, source)
    )`,
  `CREATE TABLE discover_result (
      session_id TEXT NOT NULL REFERENCES discover_session(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL,
      source TEXT NOT NULL,
      item_kind TEXT NOT NULL
        CHECK (item_kind IN ('paper', 'repository', 'article', 'model', 'dataset', 'post')),
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      url TEXT NOT NULL,
      published_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      authors_json TEXT NOT NULL,
      categories_json TEXT NOT NULL,
      topics_json TEXT NOT NULL,
      language TEXT,
      stars INTEGER,
      score REAL NOT NULL,
      reasons_json TEXT NOT NULL,
      result_rank INTEGER NOT NULL CHECK (result_rank >= 0),
      PRIMARY KEY(session_id, item_id)
    )`,
  `CREATE INDEX discover_session_latest
      ON discover_session(created_at DESC, id DESC)`,
  `CREATE TABLE discover_source_preference (
      singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
      sources_json TEXT NOT NULL,
      origin TEXT NOT NULL CHECK (origin IN ('latest-session', 'all-sources', 'user')),
      updated_at TEXT NOT NULL
    )`,
  `CREATE TABLE llm_wiki_settings (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    vault_path TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE llm_wiki_inbox_receipt (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    item_id TEXT NOT NULL REFERENCES discovery_item(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    item_kind TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
      status IN (
        'running', 'completed', 'partial', 'blocked',
        'no-change', 'no-source', 'skipped', 'failed'
      )
    ),
    payload_json TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT
  )`,
  `CREATE INDEX llm_wiki_inbox_receipt_by_item
    ON llm_wiki_inbox_receipt(item_id, sequence DESC)`
]

const READER_TABLES: readonly string[] = [
  `CREATE TABLE reader_paper_state (
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 128),
    arxiv_id TEXT NOT NULL CHECK (length(arxiv_id) <= 40),
    bookmarked INTEGER NOT NULL CHECK (bookmarked IN (0, 1)),
    is_read INTEGER NOT NULL CHECK (is_read IN (0, 1)),
    projects_json TEXT NOT NULL,
    notes_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(scope, arxiv_id)
  )`,
  `CREATE TABLE reader_settings (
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
  )`
]

export const OLD_STRUCTURES = {
  'v0.5.0': STRUCTURE_0_5_0,
  f2e891e: [...STRUCTURE_0_5_0, ...READER_TABLES]
} as const
export type OldVersion = keyof typeof OLD_STRUCTURES
