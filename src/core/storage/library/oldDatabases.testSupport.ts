import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { OLD_STRUCTURES, type OldVersion } from './oldStructures.testSupport'

/**
 * A synthetic database of an earlier version, as it is after that application ended without closing
 * it: the last changes are only in the `-wal` file. Everything in it is invented.
 */
export type Row = Record<string, unknown>

const at = (day: number): string => `2026-11-${String(day).padStart(2, '0')}T08:00:00.000Z`
const HASH = 'a'.repeat(64)

function insert(database: Database.Database, table: string, row: Row): void {
  const names = Object.keys(row)
  database
    .prepare(`INSERT INTO ${table}(${names.join()}) VALUES (${names.map((name) => `@${name}`)})`)
    .run(row)
}

const item = (id: string, source: string, kind: string, external: string, triage: string) => ({
  ...{ id, source, item_kind: kind, external_id: external, title: `Title of ${id}` },
  ...{ summary: `Summary of ${id}`, url: `https://example.test/${id}`, published_at: at(1) },
  ...{ updated_at: at(1), authors_json: '["A. Author"]', categories_json: '["cs.LG"]' },
  ...{ topics_json: '[]', language: null, stars: null, score: 5, excluded: 0 },
  ...{ reasons_json: '["match"]', in_daily_inbox: 1, triage_state: triage },
  ...{ triage_updated_at: at(5), first_seen_at: at(1), last_seen_at: at(2) }
})

const analysis = (id: string, itemId: string) => ({
  ...{ id, item_id: itemId, provider_id: 'default', provider_name: 'Service', model: 'model-a' },
  ...{ prompt_version: 'v1', source_hash: HASH, content: `## Method\nThe analysis ${id}.` },
  ...{ input_tokens: 10, output_tokens: 20, created_at: at(6) }
})

const promotion = (id: string, isRunning: boolean) => ({
  ...{ id, item_id: 'first', arxiv_id: '2611.00001', status: isRunning ? 'running' : 'partial' },
  ...{ runner: 'codex', version: 'llm-wiki-promotion-v1', source_hash: HASH, contract_hash: HASH },
  ...{ prompt_version: 'llm-wiki-promotion-v1', evidence_tier: isRunning ? 'pending' : 'partial' },
  ...{ summary: `Summary of ${id}`, created_paths_json: '[]', updated_paths_json: '[]' },
  ...{ pdf_path: null, sidecar_path: null, note_path: null, audit_path: null },
  ...{ blockers_json: isRunning ? '[]' : '["A blocker"]', started_at: at(7) },
  completed_at: isRunning ? null : at(7)
})

const capture = (id: string, isRunning: boolean) => {
  const status = isRunning ? 'running' : 'partial'
  const completedAt = isRunning ? null : at(8)
  const payload = {
    ...{ version: 'llm-wiki-inbox-receipt-v1', id, itemId: 'code', source: 'github' },
    ...{ kind: 'repository', status, sourceHash: HASH, contractHash: HASH },
    ...{ evidenceTier: isRunning ? 'pending' : 'partial', summary: `Summary of ${id}` },
    ...{ createdPaths: [], updatedPaths: [], notePath: null, auditPath: null },
    ...{ blockers: isRunning ? [] : ['A blocker'], startedAt: at(8), completedAt }
  }
  return {
    ...{ id, item_id: 'code', source: 'github', item_kind: 'repository', status },
    ...{ payload_json: JSON.stringify(payload), started_at: at(8), completed_at: completedAt }
  }
}

const paper = (scope: string, id: string, values: Partial<Record<string, string | number>>) => ({
  ...{ scope, arxiv_id: id, bookmarked: 0, is_read: 0, projects_json: '[]', notes_json: '[]' },
  ...{ updated_at: at(9), ...values }
})

function fillFile(database: Database.Database, version: OldVersion): void {
  insert(database, 'discovery_item', item('first', 'arxiv', 'paper', '2611.00001v1', 'saved'))
  insert(database, 'discovery_item', item('second', 'arxiv', 'paper', '2611.00001v2', 'dismissed'))
  insert(database, 'discovery_item', item('code', 'github', 'repository', 'code', 'saved'))
  insert(database, 'discovery_item', item('post', 'hacker-news', 'post', 'post', 'viewed'))
  insert(database, 'discovery_item', item('plain', 'arxiv', 'paper', '2611.00005v1', 'new'))
  insert(database, 'analysis_artifact', analysis('one', 'first'))
  insert(database, 'llm_wiki_promotion_receipt', promotion('ended', false))
  insert(database, 'llm_wiki_inbox_receipt', capture('stored', false))
  insert(database, 'model_provider', {
    ...{ id: 'default', name: 'Service', protocol: 'openai-compatible', model: 'model-a' },
    ...{ base_url: 'https://service.example/v1', secret_ciphertext: Buffer.from([0, 1, 254, 255]) },
    updated_at: at(3)
  })
  insert(database, 'discover_personalization', {
    ...{ singleton_id: 1, prompt: 'Pruning', updated_at: at(3) }
  })
  insert(database, 'discover_source_preference', {
    ...{ singleton_id: 1, sources_json: '["arxiv"]', origin: 'user', updated_at: at(3) }
  })
  insert(database, 'discover_session', {
    ...{ id: 'session', intent: 'Pruning', runner: 'codex', status: 'completed' },
    ...{ plan_json: '{}', provenance_json: '{}', created_at: at(4) }
  })
  insert(database, 'discover_source_run', {
    ...{ session_id: 'session', source: 'arxiv', status: 'healthy', result_count: 1 },
    error_message: null
  })
  if (version === 'v0.5.0') return
  insert(
    database,
    'reader_paper_state',
    paper('scope-a', '2611.00001', {
      ...{ bookmarked: 1, projects_json: '["Edge"]', notes_json: '["Same","Same","Only A"]' }
    })
  )
  insert(
    database,
    'reader_paper_state',
    paper('scope-b', '2611.00001', {
      ...{ is_read: 1, projects_json: '["Audio","Edge"]', notes_json: '["Same","Only B"]' }
    })
  )
  insert(database, 'reader_settings', {
    ...{ singleton_id: 1, root: '/reports', daily: 1, weekly: 1, link_notes: 0, obsidian: 0 },
    ...{ format: 'auto', daily_dir: null, weekly_dir: null, notes_dir: null, enabled: 1 },
    updated_at: at(3)
  })
}

function fillLog(database: Database.Database, version: OldVersion): void {
  insert(database, 'discovery_item', item('late', 'arxiv', 'paper', '2611.00006v1', 'dismissed'))
  insert(database, 'analysis_artifact', analysis('two', 'post'))
  insert(database, 'llm_wiki_promotion_receipt', promotion('running', true))
  insert(database, 'llm_wiki_inbox_receipt', capture('capturing', true))
  if (version === 'v0.5.0') return
  insert(
    database,
    'reader_paper_state',
    paper('scope-b', '2611.00007', { bookmarked: 1, notes_json: '["Same"]' })
  )
}

/** Writes `therss.sqlite` and its `-wal` into the folder. */
export function writeOldDatabase(version: OldVersion, folder: string): string {
  const work = mkdtempSync(join(tmpdir(), 'therss-old-'))
  const path = join(folder, 'therss.sqlite')
  mkdirSync(folder, { recursive: true })
  try {
    const source = join(work, 'therss.sqlite')
    const database = new Database(source)
    try {
      database.pragma('journal_mode = WAL')
      database.pragma('wal_autocheckpoint = 0')
      for (const statement of OLD_STRUCTURES[version]) database.exec(statement)
      fillFile(database, version)
      database.pragma('wal_checkpoint(TRUNCATE)')
      fillLog(database, version)
      for (const suffix of ['', '-wal']) copyFileSync(source + suffix, path + suffix)
    } finally {
      database.close()
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  return path
}

/** Every row of every table that the application of that version had. */
export function readTables(database: Database.Database, names?: readonly string[]) {
  const tables =
    names ??
    (database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[])
  return Object.fromEntries(
    tables.map((name) => [name, database.prepare(`SELECT * FROM ${name} ORDER BY 1, 2`).all()])
  ) as Record<string, Row[]>
}
