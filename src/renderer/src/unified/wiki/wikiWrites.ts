import type { TheRSSApi } from '../../../../shared/api'
import {
  LLM_WIKI_INBOX_RECEIPT_VERSION,
  type LlmWikiInboxPreview,
  type LlmWikiInboxReceipt
} from '../../../../shared/llmWikiInbox'
import {
  LLM_WIKI_PROMOTION_RECEIPT_VERSION,
  type LlmWikiPromotionPreview,
  type LlmWikiPromotionReceipt
} from '../../../../shared/llmWikiPromotion'
import { Published, type Observable } from '../app/observable'
import type { BaseServices } from '../app/services'
import type { ItemSource, ItemTarget } from '../app/triage'
import { wikiCopy } from '../copy/wiki'
import { itemExternalId } from '../paper/subject'

/** A paper becomes a page of the wiki; everything else goes to its Inbox. */
export type WikiWriteKind = 'promotion' | 'inbox'
export type WikiPreview = LlmWikiPromotionPreview | LlmWikiInboxPreview
export type WikiReceipt = LlmWikiPromotionReceipt | LlmWikiInboxReceipt

export type WikiStep =
  /** The last result of this item is read. */
  | { readonly name: 'reading' }
  | { readonly name: 'start' }
  | { readonly name: 'preparing' }
  /**
   * `busy` and `unknown`: nothing was sent, because the local record is in use or not confirmed.
   * `changed`: it is not the item or version that was opened, so the user must open it again.
   */
  | { readonly name: 'not-prepared'; readonly reason: 'busy' | 'unknown' | 'failed' | 'changed' }
  | { readonly name: 'preview'; readonly preview: WikiPreview; readonly expired: boolean }
  /** The system asks the user, or the files are written. The page cannot tell which. */
  | { readonly name: 'writing' }
  | { readonly name: 'written'; readonly receipt: WikiReceipt }
  /** Files may have been written or not. It must never look like a success or a plain failure. */
  | { readonly name: 'no-answer'; readonly preview: WikiPreview }

export interface WikiWriteState {
  readonly step: WikiStep
  /** Of the record that is really used, as soon as it is known. */
  readonly title: string
  /** The last final result, unless the user canceled it. */
  readonly last: WikiReceipt | null
  /** The last write has no final receipt, or the reply is not about this item. */
  readonly lastUnknown: boolean
  readonly lastFailed: boolean
  /** An older preparation of the same item still runs, or the result it left is read. */
  readonly ending: boolean
  readonly recheck: 'idle' | 'running' | 'unchanged'
}

/** One dialog. A late reply can only reach the dialog that asked for it. */
export interface WikiWrite extends Observable<WikiWriteState> {
  readonly kind: WikiWriteKind
  readonly target: ItemTarget
  /** Without its version; null for a capture. */
  readonly arxivId: string | null
  readonly start: () => void
  /** Makes a preview, also again after a failure or an expired preview. Writes nothing. */
  readonly prepare: () => void
  /** Asks the main process to write; it first shows the question of the system. */
  readonly confirm: () => void
  /** Reads an unknown result again. It never writes again. */
  readonly recheck: () => void
  readonly canClose: () => boolean
  /** Cancels a preview that was not confirmed. */
  readonly close: () => void
}

export interface WikiWrites {
  readonly begin: (kind: WikiWriteKind, target: ItemTarget) => WikiWrite
  /** A confirmed write has no answer yet. */
  readonly isWriting: () => boolean
}

interface WikiCalls {
  readonly latest: (itemId: string) => Promise<WikiReceipt | null>
  readonly preview: (itemId: string, ...session: [sessionId?: string]) => Promise<WikiPreview>
  readonly confirm: (previewId: string) => Promise<WikiReceipt>
  readonly cancel: (previewId: string) => Promise<WikiReceipt>
}

const callsOf = (api: TheRSSApi, kind: WikiWriteKind): WikiCalls =>
  kind === 'promotion'
    ? {
        latest: api.getLatestLlmWikiPromotion,
        preview: api.previewLlmWikiPromotion,
        confirm: api.confirmLlmWikiPromotion,
        cancel: api.cancelLlmWikiPromotion
      }
    : {
        latest: api.getLatestLlmWikiInboxCapture!,
        preview: api.previewLlmWikiInboxCapture!,
        confirm: api.confirmLlmWikiInboxCapture!,
        cancel: api.cancelLlmWikiInboxCapture!
      }

/** False when this application has no Inbox capture; its menu entry is then not shown. */
export const canCapture = (api: TheRSSApi): boolean =>
  Boolean(
    api.previewLlmWikiInboxCapture &&
    api.confirmLlmWikiInboxCapture &&
    api.cancelLlmWikiInboxCapture &&
    api.getLatestLlmWikiInboxCapture
  )

/** Runs the work of one item in its order, so that no item is prepared twice at the same time. */
class ItemQueue {
  private readonly running = new Map<string, Promise<void>>()

  /** Null when nothing runs. */
  readonly idle = (itemId: string): Promise<void> | null => this.running.get(itemId) ?? null

  /** `work` never rejects. */
  add(itemId: string, work: () => Promise<void>): void {
    const mine = (this.running.get(itemId) ?? Promise.resolve()).then(work).finally(() => {
      if (this.running.get(itemId) === mine) this.running.delete(itemId)
    })
    this.running.set(itemId, mine)
  }
}

const isExpired = ({ expiresAt }: WikiPreview): boolean => Date.now() >= Date.parse(expiresAt)

const withoutVersion = (externalId: string): string => externalId.replace(/v\d+$/u, '')

const isPromotion = (preview: WikiPreview): preview is LlmWikiPromotionPreview =>
  'arxivId' in preview

const RECEIPT_VERSIONS = {
  promotion: LLM_WIKI_PROMOTION_RECEIPT_VERSION,
  inbox: LLM_WIKI_INBOX_RECEIPT_VERSION
} satisfies Record<WikiWriteKind, WikiReceipt['version']>

/** The one test of a final result: its kind and item are right, and the write has ended. */
const isFinal = (
  receipt: WikiReceipt | null | undefined,
  kind: WikiWriteKind,
  { itemId }: ItemTarget
): receipt is WikiReceipt =>
  !!receipt &&
  receipt.version === RECEIPT_VERSIONS[kind] &&
  receipt.itemId === itemId &&
  receipt.status !== 'running'

/** A success names its audit file, which every preview gets anew, and no file that was not shown. */
const hasPathsOf = (receipt: WikiReceipt, { intendedPaths }: WikiPreview): boolean => {
  const { auditPath, notePath, createdPaths, updatedPaths } = receipt
  return [auditPath, notePath, ...createdPaths, ...updatedPaths].every(
    (path) => path !== null && intendedPaths.includes(path)
  )
}

/** The main process copies these values from the confirmed preview. */
const isOfPreview = (receipt: WikiReceipt, preview: WikiPreview): boolean =>
  receipt.sourceHash === preview.sourceHash &&
  receipt.contractHash === preview.contractHash &&
  (receipt.status !== 'completed' || hasPathsOf(receipt, preview)) &&
  (isPromotion(preview)
    ? 'arxivId' in receipt && receipt.arxivId === preview.arxivId
    : 'source' in receipt && receipt.source === preview.source && receipt.kind === preview.kind)

/** This is not the item or the version that the user opened. */
class ChangedItemError extends Error {}

class DefaultWikiWrite implements WikiWrite {
  private readonly published: Published<WikiWriteState>
  readonly subscribe: WikiWrite['subscribe']
  readonly getSnapshot: WikiWrite['getSnapshot']
  readonly arxivId: string | null
  private readonly calls: WikiCalls
  private closed = false
  private expiry: ReturnType<typeof setTimeout> | undefined
  private confirmedAt = 0
  /**
   * The newest receipt before the preparation, also a canceled one that is not shown. Null when
   * there was none, undefined when that is not known. A receipt found later must be another one.
   */
  private receiptBefore: string | null | undefined

  constructor(
    private readonly base: BaseServices,
    private readonly queue: ItemQueue,
    readonly kind: WikiWriteKind,
    readonly target: ItemTarget
  ) {
    this.calls = callsOf(base.api, kind)
    const { title, externalId } = target
    this.arxivId = kind === 'promotion' && externalId ? withoutVersion(externalId) : null
    this.published = new Published<WikiWriteState>({
      step: { name: 'reading' },
      title,
      last: null,
      lastUnknown: false,
      lastFailed: false,
      ending: false,
      recheck: 'idle'
    })
    this.subscribe = this.published.subscribe
    this.getSnapshot = this.published.getSnapshot
  }

  readonly start = (): void => void this.open()

  readonly prepare = (): void => {
    const { step, ending, recheck } = this.getSnapshot()
    const canPrepare =
      (step.name === 'start' && !ending && recheck !== 'running') ||
      (step.name === 'not-prepared' && step.reason !== 'changed') ||
      (step.name === 'preview' && step.expired)
    if (this.closed || !canPrepare) return
    if (step.name === 'preview') {
      this.discard(step.preview)
      this.receiptBefore = undefined
    }
    this.queuePreparation()
  }

  readonly confirm = (): void => {
    const { step } = this.getSnapshot()
    if (this.closed || step.name !== 'preview' || step.expired || !step.preview.previewId) return
    const { preview } = step
    // The timer does not run while the computer sleeps.
    if (isExpired(preview)) return this.change({ step: { ...step, expired: true } })
    clearTimeout(this.expiry)
    this.confirmedAt = Date.now()
    this.change({ step: { name: 'writing' } })
    void this.write(preview, step.preview.previewId)
  }

  readonly recheck = (): void => {
    const { step, lastUnknown, lastFailed, recheck } = this.getSnapshot()
    if (this.closed || recheck === 'running') return
    if (step.name === 'no-answer') void this.findReceipt(step.preview)
    else if (step.name === 'start' && (lastUnknown || lastFailed)) void this.readLastAgain()
  }

  readonly canClose = (): boolean => this.getSnapshot().step.name !== 'writing'

  readonly close = (): void => {
    if (this.closed) return
    const { step, last, lastUnknown } = this.getSnapshot()
    this.closed = true
    clearTimeout(this.expiry)
    const isReady = step.name === 'preview' && step.preview.previewId !== null
    if (isReady) this.discard(step.preview)
    const isEarly = step.name === 'reading' || step.name === 'preparing'
    // Beside an earlier result, this message could be taken for its correction.
    if (isReady || isEarly || (step.name === 'start' && !last && !lastUnknown))
      this.base.notify({ text: () => wikiCopy.canceled })
  }

  private async open(): Promise<void> {
    const { itemId } = this.target
    // Canceling an old preparation also leaves a receipt, so the last result is read after it.
    for (let old = this.queue.idle(itemId); old; old = this.queue.idle(itemId)) {
      this.change({ step: { name: this.kind === 'inbox' ? 'preparing' : 'start' }, ending: true })
      await old
      if (this.closed) return
    }
    const result = await this.readLast()
    if (this.closed) return
    this.change({ ...result, step: { name: 'start' }, ending: false })
    if (result.lastUnknown && this.arxivId) this.base.wikiStatus.request([this.arxivId])
    // A capture only reads local data, so it needs no question before its preview.
    const { last, lastUnknown, lastFailed } = result
    if (this.kind === 'inbox' && !last && !lastUnknown && !lastFailed) this.queuePreparation()
  }

  private async readLast(): Promise<Pick<WikiWriteState, 'last' | 'lastUnknown' | 'lastFailed'>> {
    const none = { last: null, lastUnknown: false, lastFailed: false }
    this.receiptBefore = undefined
    try {
      const receipt = await this.calls.latest(this.target.itemId)
      this.receiptBefore = receipt?.id ?? null
      if (!receipt) return none
      if (!isFinal(receipt, this.kind, this.target)) return { ...none, lastUnknown: true }
      return receipt.status === 'skipped' ? none : { ...none, last: receipt }
    } catch {
      return { ...none, lastFailed: true }
    }
  }

  private async readLastAgain(): Promise<void> {
    this.beginRecheck()
    const result = await this.readLast()
    const isOpen = result.lastUnknown || result.lastFailed
    this.change({ ...result, recheck: isOpen ? 'unchanged' : 'idle' })
  }

  /** The reply of a confirmation can be lost although its receipt was saved. */
  private async findReceipt(preview: WikiPreview): Promise<void> {
    this.beginRecheck()
    const receipt = await this.calls.latest(this.target.itemId).catch(() => null)
    const isFound =
      isFinal(receipt, this.kind, this.target) &&
      this.receiptBefore !== undefined &&
      receipt.id !== this.receiptBefore &&
      isOfPreview(receipt, preview) &&
      Date.parse(receipt.completedAt ?? '') >= this.confirmedAt
    this.change(
      isFound ? { step: { name: 'written', receipt }, recheck: 'idle' } : { recheck: 'unchanged' }
    )
  }

  private beginRecheck(): void {
    this.change({ recheck: 'running' })
    if (this.arxivId) this.base.wikiStatus.refresh([this.arxivId])
  }

  private queuePreparation(): void {
    this.change({ step: { name: 'preparing' }, recheck: 'idle' })
    this.waitForOld()
    this.queue.add(this.target.itemId, async () => {
      if (!this.closed) await this.preparePreview()
    })
  }

  private async preparePreview(): Promise<void> {
    const { triage, localPapers } = this.base
    const { itemId } = this.target
    // Not read before, or the canceling of an expired preview has left a new receipt.
    if (this.receiptBefore === undefined) await this.readLast()
    if (this.closed) return
    const isBusy = triage.getSnapshot().busy.has(itemId)
    let isSent = false
    try {
      const preview = await triage.withSource(this.target, (source) => {
        if (this.closed) throw new Error('The dialog was closed before the request')
        this.useRecord(source)
        isSent = true
        return source.kind === 'session'
          ? this.calls.preview(itemId, source.sessionId)
          : this.calls.preview(itemId)
      })
      const isSame = this.isOpened(preview)
      if (this.closed || !isSame) await this.cancelPreview(preview)
      if (!isSame) throw new ChangedItemError()
      this.showPreview(preview)
    } catch (error) {
      if (this.closed) return
      const isChanged = error instanceof ChangedItemError
      // The next menu must look the paper up again.
      if (isChanged) localPapers.invalidate()
      // The raw error may contain a path. A reason that the user can act on is in the preview.
      const reason = isChanged ? 'changed' : isSent ? 'failed' : isBusy ? 'busy' : 'unknown'
      this.change({ step: { name: 'not-prepared', reason } })
    }
  }

  /** The saved record replaces what the list showed, unless it is another version. */
  private useRecord(source: ItemSource): void {
    if (source.kind !== 'saved') return
    const { externalId } = this.target
    if (externalId !== null && itemExternalId(source.item) !== externalId)
      throw new ChangedItemError()
    this.change({ title: source.item.title })
  }

  /** The identifier of an item contains the version of its paper. */
  private isOpened(preview: WikiPreview): boolean {
    const { itemId, itemKind } = this.target
    if (preview.itemId !== itemId) return false
    if (this.kind === 'inbox') return !isPromotion(preview) && preview.kind === itemKind
    return isPromotion(preview) && (this.arxivId === null || preview.arxivId === this.arxivId)
  }

  private showPreview(preview: WikiPreview): void {
    if (this.closed) return
    this.change({ step: { name: 'preview', preview, expired: false }, title: preview.title })
    if (preview.previewId === null) return
    this.expiry = setTimeout(
      () => this.change({ step: { name: 'preview', preview, expired: true } }),
      Math.max(0, Date.parse(preview.expiresAt) - Date.now())
    )
  }

  private async write(preview: WikiPreview, previewId: string): Promise<void> {
    const receipt = await this.calls.confirm(previewId).catch(() => null)
    const isKnown = isFinal(receipt, this.kind, this.target) && isOfPreview(receipt, preview)
    this.change({ step: isKnown ? { name: 'written', receipt } : { name: 'no-answer', preview } })
    if (isPromotion(preview)) this.base.wikiStatus.refresh([preview.arxivId])
  }

  /** Nobody can confirm this preview any more. An error means that it is already gone. */
  private discard(preview: WikiPreview): void {
    this.queue.add(this.target.itemId, () => this.cancelPreview(preview))
  }

  private async cancelPreview({ previewId }: WikiPreview): Promise<void> {
    if (previewId) await this.calls.cancel(previewId).catch(() => undefined)
  }

  private waitForOld(): void {
    const old = this.queue.idle(this.target.itemId)
    if (!old) return
    this.change({ ending: true })
    void old.then(() => this.change({ ending: false }))
  }

  private change(next: Partial<WikiWriteState>): void {
    this.published.publish({ ...this.getSnapshot(), ...next })
  }
}

export function createWikiWrites(base: BaseServices): WikiWrites {
  const queue = new ItemQueue()
  /** Only the last one can write: the dialog stays open until the write has its answer. */
  let last: WikiWrite | null = null
  return {
    begin: (kind, target) => (last = new DefaultWikiWrite(base, queue, kind, target)),
    isWriting: () => last?.getSnapshot().step.name === 'writing'
  }
}
