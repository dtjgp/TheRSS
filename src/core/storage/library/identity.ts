import { workOriginSchema, type WorkKey } from '../../../shared/library'
import type { OldItemIdentity } from '../oldWriteGuard'
import { itemWorkKey } from './content'

/**
 * The one place that compares the identity of an old item with the library. `fits`: it can be
 * written. `damaged`: the row is of this work, but no write may change it. `other`: the ID stands
 * for another paper. `invalid`: a new item whose ID cannot name a work. Contract: section 9.4.
 */
export type Verdict = 'fits' | 'damaged' | 'other' | 'invalid'

/** What is stored under one ID. The old row and the baseline can exist without each other. */
export interface KnownItem {
  readonly row: OldItemIdentity | null
  /** The work of the baseline, which a later change of the old row does not move. */
  readonly workKey: WorkKey | null
  readonly skipped: boolean
}

/** `found` is what a write brings. Without it the stored row itself is judged. */
export function judgeIdentity(
  id: string,
  found: OldItemIdentity | null,
  { row, workKey, skipped }: KnownItem
): Verdict {
  const key = found && itemWorkKey(id, found)
  if (found && row && (row.source !== found.source || row.external_id !== found.external_id))
    return 'other'
  if (found && workKey !== null && key !== workKey) return 'other'
  if (!row) return found && key === null ? 'invalid' : 'fits'
  if (workKey === null) return 'damaged'
  if (itemWorkKey(id, row) !== workKey) return 'other'
  return skipped ? 'damaged' : 'fits'
}

/**
 * The same question inside a statement, for `library_item l JOIN discovery_item d`. A row that
 * became another paper is no version of the work: nothing of it is shown, counted or written.
 */
export const IS_VERSION =
  'library_is_version(l.work_key, d.id, d.source, d.item_kind, d.external_id)'
export const isVersion = (workKey: WorkKey, id: string, row: OldItemIdentity): boolean =>
  judgeIdentity(id, null, { row, workKey, skipped: false }) !== 'other'

/**
 * A version that a write from its own ID can change: not damaged, and with an ID that the page can
 * send back. The search matches, groups and counts only these, and shows no other one.
 */
export const IS_USABLE =
  'library_is_usable(l.work_key, l.skipped, d.id, d.source, d.item_kind, d.external_id)'
export const isUsable = (
  workKey: WorkKey,
  skipped: boolean,
  id: string,
  row: OldItemIdentity
): boolean =>
  judgeIdentity(id, null, { row, workKey, skipped }) === 'fits' &&
  workOriginSchema.safeParse({ kind: 'item', itemId: id }).success
