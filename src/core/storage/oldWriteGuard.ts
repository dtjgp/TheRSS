import type {
  DiscoveryItemKind,
  DiscoverySource,
  RankedDiscoveryItem
} from '../../shared/discovery'

/** The rows of `discovery_item` or `reader_paper_state` that one write of the old interface has. */
export type OldRows =
  | {
      readonly table: 'discovery_item'
      /** A refresh leaves the rows that it must not write. Any other write is refused as a whole. */
      readonly isBatch?: true
      /**
       * The refresh of the unified interface. It also leaves the rows that are saved or have an
       * analysis, and the library stores this time for the versions that it writes.
       */
      readonly obtainedAt?: string | undefined
      /** The source and the number are missing in a write that has no content. */
      readonly items: readonly {
        readonly id: string
        readonly found?: OldItemIdentity
      }[]
    }
  | { readonly table: 'reader_paper_state'; readonly scope: string; readonly arxivId: string }

export interface OldItemIdentity {
  readonly source: DiscoverySource
  readonly item_kind: DiscoveryItemKind
  readonly external_id: string
}

/** The rows of the batch of one source. */
export const rankedRows = (
  items: readonly RankedDiscoveryItem[],
  obtainedAt?: string
): OldRows => ({
  table: 'discovery_item',
  isBatch: true,
  obtainedAt,
  items: items.map(({ item: { id, source, kind, externalId } }) => ({
    id,
    found: { source, item_kind: kind, external_id: externalId }
  }))
})

/**
 * The positions in `items` that a batch leaves as they are. `damaged`: the stored row is of the same
 * paper, so a list can still name it. `other`: the ID stands for another paper. `invalid`: a new
 * item has an ID that no work can have. `kept`: nothing is wrong with the row, but it is saved or
 * has an analysis, and this batch does not change such a row.
 */
export type LeftRows = ReadonlyMap<number, 'damaged' | 'other' | 'invalid' | 'kept'>

/**
 * Every write of the old tables goes through this. A start with a library sets one that takes over
 * the old rows, checks `rows` and writes under one lock. `rows` is asked under that lock. The
 * default only writes.
 */
export type OldWriteGuard = <T>(rows: () => OldRows, write: (left: LeftRows) => T) => T
export const withoutLibrary: OldWriteGuard = (_rows, write) => write(new Map())
