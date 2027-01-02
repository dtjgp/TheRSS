import { vi } from 'vitest'
import type { DashboardItem, TheRSSApi } from '../../../../shared/api'
import type { DiscoverResultItem } from '../../../../shared/discover'
import {
  LLM_WIKI_INBOX_PREVIEW_VERSION,
  LLM_WIKI_INBOX_RECEIPT_VERSION,
  type LlmWikiInboxPreview,
  type LlmWikiInboxReceipt
} from '../../../../shared/llmWikiInbox'
import type { LlmWikiLibraryStatus } from '../../../../shared/llmWikiLibrary'
import {
  LLM_WIKI_PROMOTION_PREVIEW_VERSION,
  LLM_WIKI_PROMOTION_PROMPT_VERSION,
  LLM_WIKI_PROMOTION_RECEIPT_VERSION,
  type LlmWikiPromotionPreview,
  type LlmWikiPromotionReceipt
} from '../../../../shared/llmWikiPromotion'
import { fakeApi } from '../app/services.testSupport'
import type { ItemTarget } from '../app/triage'
import { FakeMethod, FakeReader } from '../today/fakeReader.testSupport'

export const PAPER_TARGET: ItemTarget = {
  itemId: 'arxiv:2601.00001v2',
  itemKind: 'paper',
  title: 'Sparse Memory Routing',
  externalId: '2601.00001v2',
  sessionId: 'session-1'
}
export const REPOSITORY_TARGET: ItemTarget = {
  itemId: 'github:example/routing',
  itemKind: 'repository',
  title: 'example/routing',
  externalId: null,
  sessionId: 'session-1'
}

export const previewId = (number: number): string =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`

const inHalfAnHour = () => new Date(Date.now() + 30 * 60_000).toISOString()

export function promotionPreview(
  extra: Partial<LlmWikiPromotionPreview> = {}
): LlmWikiPromotionPreview {
  return {
    version: LLM_WIKI_PROMOTION_PREVIEW_VERSION,
    previewId: previewId(1),
    itemId: PAPER_TARGET.itemId,
    arxivId: '2601.00001',
    title: PAPER_TARGET.title,
    ready: true,
    vaultLabel: 'llm-wiki',
    level: 'L2',
    routingRationale: 'Fits the structured level.',
    intendedPaths: [
      'raw/papers/one.pdf',
      'raw/paper_records/one.md',
      'Literature/Paper_Notes/one.md',
      'index.md',
      'log.md',
      'Automation_Conversations/one.md'
    ],
    pdf: { pageCount: 3, byteSize: 2_621_440, sha256: 'd'.repeat(64) },
    evidenceBoundary:
      'The note is based on a locally verified full-text PDF. Author-reported results are not reproduced results.',
    blockers: [],
    sourceHash: 'a'.repeat(64),
    contractHash: 'b'.repeat(64),
    expiresAt: inHalfAnHour(),
    ...extra
  }
}

export const blockedPromotion = (blocker: string): LlmWikiPromotionPreview =>
  promotionPreview({
    previewId: null,
    ready: false,
    level: null,
    pdf: null,
    intendedPaths: [],
    blockers: [blocker]
  })

export function inboxPreview(extra: Partial<LlmWikiInboxPreview> = {}): LlmWikiInboxPreview {
  return {
    version: LLM_WIKI_INBOX_PREVIEW_VERSION,
    previewId: previewId(2),
    itemId: REPOSITORY_TARGET.itemId,
    source: 'github',
    kind: 'repository',
    title: REPOSITORY_TARGET.title,
    url: 'https://github.com/example/routing',
    ready: true,
    vaultLabel: 'llm-wiki',
    destination: 'Inbox',
    intendedPaths: ['Inbox/one.md', 'log.md', 'Automation_Conversations/one.md'],
    evidenceBoundary: 'Another boundary of the service.',
    blockers: [],
    sourceHash: 'a'.repeat(64),
    contractHash: 'b'.repeat(64),
    expiresAt: inHalfAnHour(),
    ...extra
  }
}

export function promotionReceipt(
  extra: Partial<LlmWikiPromotionReceipt> = {}
): LlmWikiPromotionReceipt {
  return {
    version: LLM_WIKI_PROMOTION_RECEIPT_VERSION,
    id: 'receipt-1',
    itemId: PAPER_TARGET.itemId,
    arxivId: '2601.00001',
    status: 'completed',
    runner: 'codex',
    promptVersion: LLM_WIKI_PROMOTION_PROMPT_VERSION,
    sourceHash: 'a'.repeat(64),
    contractHash: 'b'.repeat(64),
    evidenceTier: 'full-text-verified',
    summary: 'Summary of the service.',
    createdPaths: ['raw/papers/one.pdf', 'raw/paper_records/one.md'],
    updatedPaths: ['index.md', 'log.md'],
    pdfPath: 'raw/papers/one.pdf',
    sidecarPath: 'raw/paper_records/one.md',
    notePath: 'Literature/Paper_Notes/one.md',
    auditPath: 'Automation_Conversations/one.md',
    blockers: [],
    startedAt: '2026-12-27T10:00:00.000Z',
    completedAt: '2026-12-27T10:00:05.000Z',
    ...extra
  }
}

export const skippedPromotion = (): LlmWikiPromotionReceipt =>
  promotionReceipt({
    status: 'skipped',
    evidenceTier: 'partial',
    createdPaths: [],
    updatedPaths: [],
    pdfPath: null,
    sidecarPath: null,
    notePath: null,
    auditPath: null
  })

export function inboxReceipt(extra: Partial<LlmWikiInboxReceipt> = {}): LlmWikiInboxReceipt {
  return {
    version: LLM_WIKI_INBOX_RECEIPT_VERSION,
    id: 'receipt-2',
    itemId: REPOSITORY_TARGET.itemId,
    source: 'github',
    kind: 'repository',
    status: 'completed',
    sourceHash: 'a'.repeat(64),
    contractHash: 'b'.repeat(64),
    evidenceTier: 'metadata-only',
    summary: 'Summary of the service.',
    createdPaths: ['Inbox/one.md', 'Automation_Conversations/one.md'],
    updatedPaths: ['log.md'],
    notePath: 'Inbox/one.md',
    auditPath: 'Automation_Conversations/one.md',
    blockers: [],
    startedAt: '2026-12-27T10:00:00.000Z',
    completedAt: '2026-12-27T10:00:05.000Z',
    ...extra
  }
}

export const skippedInbox = (extra: Partial<LlmWikiInboxReceipt> = {}): LlmWikiInboxReceipt =>
  inboxReceipt({
    status: 'skipped',
    evidenceTier: 'partial',
    createdPaths: [],
    updatedPaths: [],
    notePath: null,
    auditPath: null,
    ...extra
  })

export const wikiStatus = (extra: Partial<LlmWikiLibraryStatus> = {}): LlmWikiLibraryStatus => ({
  arxivId: '2601.00001',
  status: 'recorded',
  checkedAt: '2026-12-27T10:00:00.000Z',
  recordPath: 'raw/paper_records/one.md',
  notePath: 'Literature/Paper_Notes/one.md',
  level: 'L2',
  readStatus: 'unread',
  reason: null,
  ...extra
})

export const paperItem: DiscoverResultItem = {
  id: PAPER_TARGET.itemId,
  source: 'arxiv',
  kind: 'paper',
  externalId: '2601.00001v2',
  title: PAPER_TARGET.title,
  summary: 'Text',
  url: 'https://arxiv.org/abs/2601.00001v2',
  publishedAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  authors: [],
  categories: [],
  topics: [],
  language: null,
  stars: null,
  metrics: {},
  score: 1,
  reasons: [],
  saved: false
} as unknown as DiscoverResultItem

export const repositoryItem: DiscoverResultItem = {
  ...paperItem,
  id: REPOSITORY_TARGET.itemId,
  source: 'github',
  kind: 'repository',
  externalId: 'example/routing',
  title: REPOSITORY_TARGET.title,
  url: 'https://github.com/example/routing'
}

/** The wiki interfaces of a synthetic main process. Every reply can be held back. */
export class FakeWiki {
  readonly latest = new FakeMethod<string, LlmWikiPromotionReceipt | null>(() => null)
  readonly preview = new FakeMethod<readonly unknown[], LlmWikiPromotionPreview>(() =>
    promotionPreview()
  )
  readonly confirm = new FakeMethod<string, LlmWikiPromotionReceipt>(() => promotionReceipt())
  readonly cancel = new FakeMethod<string, LlmWikiPromotionReceipt>(() => skippedPromotion())
  readonly latestCapture = new FakeMethod<string, LlmWikiInboxReceipt | null>(() => null)
  readonly previewCapture = new FakeMethod<readonly unknown[], LlmWikiInboxPreview>(() =>
    inboxPreview()
  )
  readonly confirmCapture = new FakeMethod<string, LlmWikiInboxReceipt>(() => inboxReceipt())
  readonly cancelCapture = new FakeMethod<string, LlmWikiInboxReceipt>(() => skippedInbox())
  /** The saved record, which decides whether an operation uses its search. */
  saved: DashboardItem | null = null
  readonly status = vi.fn<NonNullable<TheRSSApi['getLlmWikiStatuses']>>(({ arxivIds }) =>
    Promise.resolve({
      checkedAt: '2026-12-27T10:00:00.000Z',
      statuses: Object.fromEntries(arxivIds.map((id) => [id, wikiStatus({ arxivId: id })]))
    })
  )

  api(answers: Partial<TheRSSApi> = {}, reader = new FakeReader()): TheRSSApi {
    return fakeApi(reader, {
      getLocalResearch: () =>
        Promise.resolve(this.saved && { kind: 'saved' as const, item: this.saved }),
      getLatestLlmWikiPromotion: this.latest.invoke,
      previewLlmWikiPromotion: (...args) => this.preview.invoke(args),
      confirmLlmWikiPromotion: this.confirm.invoke,
      cancelLlmWikiPromotion: this.cancel.invoke,
      getLatestLlmWikiInboxCapture: this.latestCapture.invoke,
      previewLlmWikiInboxCapture: (...args) => this.previewCapture.invoke(args),
      confirmLlmWikiInboxCapture: this.confirmCapture.invoke,
      cancelLlmWikiInboxCapture: this.cancelCapture.invoke,
      getLlmWikiStatuses: this.status,
      ...answers
    })
  }
}
