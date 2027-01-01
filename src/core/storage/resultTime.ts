import type Database from 'better-sqlite3'
import type { DiscoverySource } from '../../shared/discovery'

/** The sources that a session asked. A retry has the results of the others from `previousId`. */
export interface AskedSources {
  readonly sources: readonly DiscoverySource[]
  readonly previousId?: string
}

/** When each source of a session was asked. It is stored beside the provenance of the plan. */
export function obtainedTimes(
  database: Database.Database,
  { sources, previousId }: AskedSources,
  createdAt: string
): Readonly<Record<string, string>> {
  const earlier = previousId
    ? (database
        .prepare(
          `SELECT j.key, j.value FROM discover_session s, json_each(
             CASE WHEN json_valid(s.provenance_json) THEN s.provenance_json ELSE '{}' END,
             '$.obtainedAt') j
           WHERE s.id = ?`
        )
        .all(previousId) as { key: string; value: string }[])
    : []
  return Object.fromEntries([
    ...earlier.map(({ key, value }) => [key, value]),
    ...sources.map((source) => [source, createdAt])
  ]) as Record<string, string>
}

/**
 * When the source gave the result `r` of the session `s`, or null when the session does not say it.
 * The time of the session is no answer: a retry copies the results of the sources that it does not
 * ask, and a session of an earlier version does not name them.
 */
export const RESULT_OBTAINED_AT = `CASE WHEN json_valid(s.provenance_json)
  THEN json_extract(s.provenance_json, '$.obtainedAt."' || r.source || '"') END`
