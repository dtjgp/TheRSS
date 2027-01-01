import type { LibraryTables } from './library/tables'

/**
 * True for a stored item that the user saved, also while it is dismissed, and for one that has an
 * analysis. The refresh of one source in the unified interface leaves its whole row as it is. Ask
 * it under the lock of the write, after the takeover. Contract: M4_CONTRACT.md, section 3.
 */
export const isKeptItem = (tables: LibraryTables, id: string): boolean =>
  tables
    .sql(
      `SELECT 1 FROM discovery_item d LEFT JOIN library_item l ON l.item_id = d.id
       WHERE d.id = ? AND (
         d.triage_state = 'saved' OR l.before_dismiss = 'saved'
         OR EXISTS (SELECT 1 FROM analysis_artifact a WHERE a.item_id = d.id))`
    )
    .get(id) !== undefined
