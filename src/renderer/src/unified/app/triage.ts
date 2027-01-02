import type { DashboardItem, TheRSSApi } from '../../../../shared/api'
import type { DiscoveryItemKind } from '../../../../shared/discovery'
import type { WorkKey } from '../../../../shared/library'
import { Published, type Observable } from './observable'

export interface ItemTarget {
  readonly itemId: string
  readonly itemKind: DiscoveryItemKind
  readonly title: string
  /** With its version, when that is known. */
  readonly externalId: string | null
  readonly sessionId: string | null
  /** The work in the library, when its identifier is known. */
  readonly workKey?: WorkKey | null
}

/** What an operation must use: the saved record, the stored item, or one search. */
export type ItemSource =
  | { readonly kind: 'saved'; readonly item: DashboardItem }
  | { readonly kind: 'local' }
  | { readonly kind: 'session'; readonly sessionId: string }

export interface TriageSnapshot {
  readonly busy: ReadonlySet<string>
  /** Grows when the stored content may be new; read the detail and the analysis marks again. */
  readonly changes: ReadonlyMap<string, number>
}

export interface Triage extends Observable<TriageSnapshot> {
  /**
   * A write of the library uses this item. Call the returned function at its end, and tell there
   * whether the stored content may be new.
   */
  readonly hold: (itemId: string) => (isChanged: boolean) => void
  /**
   * Ends when `withSource` has sent the request that depends on the saved record of this work. A
   * mark must not come between the two. Null when nothing is checked. An item whose work is unknown
   * can belong to every work.
   */
  readonly checking: (key: WorkKey) => Promise<unknown> | null
  /**
   * Locks the item, checks the saved record and then calls `send`, which sends its one request
   * before it returns. Rejects when the record is unknown or the item is in use. `verify` looks at
   * the chosen source once more right before that; when it rejects, nothing is sent.
   */
  readonly withSource: <T>(
    target: ItemTarget,
    send: (source: ItemSource) => Promise<T>,
    verify?: (source: ItemSource) => Promise<void>
  ) => Promise<T>
}

export interface TriageDeps {
  readonly api: Pick<TheRSSApi, 'getLocalResearch'>
  /** Called after every operation that may have written an item, also when it failed. */
  readonly onWritten: () => void
}

/**
 * One lock for each local item. A call with a session replaces the stored item, so every such
 * operation first asks the database whether the item is saved. Marks are in the library.
 */
class DefaultTriage implements Triage {
  private changes: ReadonlyMap<string, number> = new Map()
  /** How many operations use an item. */
  private readonly uses = new Map<string, number>()
  private readonly checks = new Set<{ readonly key: WorkKey | null; readonly end: Promise<void> }>()
  private readonly published = new Published<TriageSnapshot>({
    busy: new Set(),
    changes: this.changes
  })
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot

  constructor(private readonly deps: TriageDeps) {}

  readonly hold = (itemId: string): ((isChanged: boolean) => void) => {
    this.use(itemId, 1)
    return (isChanged) => {
      if (isChanged) this.contentChanged(itemId)
      this.use(itemId, -1)
    }
  }

  readonly checking = (key: WorkKey): Promise<unknown> | null => {
    const running = [...this.checks].filter((check) => check.key === key || check.key === null)
    return running.length > 0 ? Promise.all(running.map(({ end }) => end)) : null
  }

  readonly withSource = async <T>(
    target: ItemTarget,
    send: (source: ItemSource) => Promise<T>,
    verify?: (source: ItemSource) => Promise<void>
  ): Promise<T> => {
    const { itemId, sessionId, workKey = null } = target
    if (this.uses.has(itemId)) throw new Error('The item is in use')
    this.use(itemId, 1)
    let endCheck = (): void => undefined
    const check = { key: workKey, end: new Promise<void>((resolve) => (endCheck = resolve)) }
    this.checks.add(check)
    let running: Promise<T>
    let usesSession: boolean
    try {
      const item = await this.readSaved(itemId)
      usesSession = item === null && sessionId !== null
      const source: ItemSource = item
        ? { kind: 'saved', item }
        : sessionId !== null
          ? { kind: 'session', sessionId }
          : { kind: 'local' }
      await verify?.(source)
      running = send(source)
    } finally {
      // The main process handles calls in their order, so the next operation comes after this one.
      this.use(itemId, -1)
      this.checks.delete(check)
      endCheck()
    }
    try {
      return await running
    } finally {
      if (usesSession) this.contentChanged(itemId)
      this.deps.onWritten()
    }
  }

  /** The saved record is the only proof; what a list says can be old. Null means not saved. */
  private async readSaved(itemId: string): Promise<DashboardItem | null> {
    const record = await this.deps.api.getLocalResearch({ kind: 'saved', itemId })
    return record?.kind === 'saved' ? record.item : null
  }

  private use(itemId: string, change: 1 | -1): void {
    const count = (this.uses.get(itemId) ?? 0) + change
    if (count > 0) this.uses.set(itemId, count)
    else this.uses.delete(itemId)
    if (this.getSnapshot().busy.has(itemId) !== count > 0) this.publish()
  }

  private contentChanged(itemId: string): void {
    this.changes = new Map(this.changes).set(itemId, (this.changes.get(itemId) ?? 0) + 1)
    this.publish()
  }

  private publish(): void {
    this.published.publish({ busy: new Set(this.uses.keys()), changes: this.changes })
  }
}

export function createTriage(deps: TriageDeps): Triage {
  return new DefaultTriage(deps)
}
