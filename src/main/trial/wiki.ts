import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { LlmWikiInboxAdapter } from '../../core/integrations/llmWikiInboxAdapter'
import type { LlmWikiInboxAdapterPort } from '../../core/integrations/llmWikiInboxService'
import type { LlmWikiPromotionAdapter } from '../../core/integrations/llmWikiPromotionService'
import {
  LlmWikiVaultAdapter,
  type LlmWikiVaultAdapterOptions
} from '../../core/integrations/llmWikiVaultAdapter'
import { promotionReceipt } from '../../core/integrations/llmWikiVaultSupport'
import { LLM_WIKI_INBOX_RECEIPT_VERSION } from '../../shared/llmWikiInbox'
import type { TrialControl } from './control'
import type { TrialGuard } from './guard'
import type { TrialDelays } from './services'

/** Of the lease script that `scripts/synthetic-wiki-vault.mjs` writes; a test compares the two. */
export const SYNTHETIC_LEASE_SHA256 =
  '3b27bb7b6226558bdbbcd9668e1fbfeb28237ec2de653a98f20e58f694014ddc'

type Lease = LlmWikiVaultAdapterOptions['runRuntime']

/** Stands in for the lease script, which is never started. */
export function createTrialLease(guard: TrialGuard, control: TrialControl): Lease {
  return async (root, args) => {
    const begins = args[0] === 'begin'
    const answer = await control.run('lease', 0, () => ({
      status: begins ? 'acquired' : 'released'
    }))
    if (!begins) return answer
    // The last check before the first file is written. It also holds for the answer of a test.
    try {
      if (guard.check() !== root) return { status: 'rejected', error: 'other_vault' }
    } catch {
      return { status: 'rejected', error: 'trial_folder_changed' }
    }
    return answer
  }
}

export function createTrialPromotionRuntime(
  guard: TrialGuard,
  control: TrialControl,
  delays: TrialDelays
): Omit<LlmWikiVaultAdapterOptions, 'runRuntime'> {
  return {
    trustedRuntimeHash: SYNTHETIC_LEASE_SHA256,
    codexAvailable: async () => {
      const available = await control.run('codex-available', 0, () => true)
      // The adapter makes its folder in the stage directly after this answer.
      guard.check()
      return available
    },
    // The text contains the requested address, so every version has its own file.
    fetchPdf: (url) =>
      control.run('pdf', delays.pdf, () => Buffer.from(`%PDF-1.7\n% Synthetic PDF for ${url}\n`)),
    inspectPdf: (path) =>
      control.run('inspect-pdf', 0, async () => {
        const bytes = await readFile(path)
        return {
          pageCount: 3,
          byteSize: bytes.byteLength,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          text: 'Synthetic full text of the isolated trial. '.repeat(10)
        }
      }),
    runCodex: ({ prompt }) =>
      control.run('codex', 0, () => {
        const arxivId = /canonical arXiv ID (\d{4}\.\d{4,5})/u.exec(prompt)?.[1] ?? 'unknown'
        return {
          level: 'L2' as const,
          routingRationale: '【模拟】固定的归类理由，没有读取论文。',
          domain: 'Model_Compression',
          shortIdentifier: `Trial_${arxivId.replace('.', '_')}`,
          relatedPaths: ['Topics/Edge_AI.md'],
          noteMarkdown: `---\ntype: paper-note\n---\n# 【模拟】arXiv ${arxivId}\n\n## TL;DR\n\n这篇笔记由隔离试用生成，内容是固定的模拟文字，不是对论文的真实总结。\n\n## 方法\n\n模拟的方法说明。没有读取论文，也没有调用模型。它只用来检查写入知识库的流程。\n`
        }
      })
  }
}

/**
 * Checks the trial folders before and after a preparation. After a replacement there is no preview,
 * and the prepared files stay where they are, because the folder at their path may not be ours.
 */
async function prepareChecked<Prepared>(
  guard: TrialGuard,
  prepare: () => Promise<Prepared>
): Promise<Prepared> {
  guard.check()
  const prepared = await prepare()
  guard.check()
  return prepared
}

const REFUSED = '试用目录在预览之后已改变，没有写入。'

/** The real adapter. The trial folders are checked again before every use. */
export function guardPromotionAdapter(
  guard: TrialGuard,
  adapter: LlmWikiPromotionAdapter
): LlmWikiPromotionAdapter {
  return {
    prepare: (item, context) => prepareChecked(guard, () => adapter.prepare(item, context)),
    confirm: async (prepared) => {
      try {
        guard.check()
      } catch (error) {
        const now = new Date().toISOString()
        return promotionReceipt(prepared.preview, {
          id: randomUUID(),
          status: 'blocked',
          summary: REFUSED,
          blockers: [error instanceof Error ? error.message : REFUSED],
          startedAt: now,
          completedAt: now
        })
      }
      return adapter.confirm(prepared)
    },
    dispose: (prepared) => disposeIfUnchanged(guard, () => adapter.dispose(prepared))
  }
}

export function guardInboxAdapter(
  guard: TrialGuard,
  adapter: LlmWikiInboxAdapterPort
): LlmWikiInboxAdapterPort {
  return {
    prepare: (item, context) => prepareChecked(guard, () => adapter.prepare(item, context)),
    confirm: async (prepared) => {
      try {
        guard.check()
      } catch (error) {
        const { preview } = prepared
        const now = new Date().toISOString()
        return {
          version: LLM_WIKI_INBOX_RECEIPT_VERSION,
          id: randomUUID(),
          itemId: preview.itemId,
          source: preview.source,
          kind: preview.kind,
          status: 'blocked',
          sourceHash: preview.sourceHash,
          contractHash: preview.contractHash,
          evidenceTier: 'partial',
          summary: REFUSED,
          createdPaths: [],
          updatedPaths: [],
          notePath: null,
          auditPath: null,
          blockers: [error instanceof Error ? error.message : REFUSED],
          startedAt: now,
          completedAt: now
        }
      }
      return adapter.confirm(prepared)
    },
    dispose: (prepared) =>
      disposeIfUnchanged(guard, async () => {
        await adapter.dispose?.(prepared)
      })
  }
}

/**
 * Leaves the files when a folder was replaced: they may not be ours. It never throws, because a
 * finished write must keep its receipt.
 */
async function disposeIfUnchanged(guard: TrialGuard, dispose: () => Promise<void>): Promise<void> {
  try {
    guard.check()
  } catch {
    return
  }
  await dispose()
}

export function createTrialAdapters(
  guard: TrialGuard,
  control: TrialControl,
  delays: TrialDelays
): {
  readonly promotionAdapter: LlmWikiPromotionAdapter
  readonly inboxAdapter: LlmWikiInboxAdapterPort
} {
  const runRuntime = createTrialLease(guard, control)
  const resolveVaultRoot = () => guard.check()
  return {
    promotionAdapter: guardPromotionAdapter(
      guard,
      new LlmWikiVaultAdapter({
        ...createTrialPromotionRuntime(guard, control, delays),
        runRuntime,
        resolveVaultRoot,
        tempRoot: guard.stage
      })
    ),
    inboxAdapter: guardInboxAdapter(
      guard,
      new LlmWikiInboxAdapter({
        trustedRuntimeHash: SYNTHETIC_LEASE_SHA256,
        resolveVaultRoot,
        runRuntime
      })
    )
  }
}
