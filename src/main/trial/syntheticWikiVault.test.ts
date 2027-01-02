import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SYNTHETIC_LEASE_SCRIPT_SHA256,
  writeSyntheticWikiVault
} from '../../../scripts/synthetic-wiki-vault.mjs'
import { writeSyntheticReports } from '../../../scripts/synthetic-reader-reports.mjs'
import { LlmWikiInboxAdapter } from '../../core/integrations/llmWikiInboxAdapter'
import { hashPromotionSource } from '../../core/integrations/llmWikiPromotionService'
import { LlmWikiVaultAdapter } from '../../core/integrations/llmWikiVaultAdapter'
import { inspectLlmWikiVault } from '../../core/integrations/llmWikiDiagnostics'
import type { DiscoveryItem } from '../../shared/discovery'

const roots: string[] = []
const context = {
  previewId: '11111111-1111-4111-8111-111111111111',
  expiresAt: '2099-01-01T00:00:00.000Z'
}
const paper: DiscoveryItem = {
  id: 'arxiv:2601.00001v2',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2601.00001v2',
  title: 'Synthetic paper',
  summary: 'Synthetic summary.',
  url: 'https://arxiv.org/abs/2601.00001v2',
  publishedAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  authors: ['Ada Example'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
}
const repository: DiscoveryItem = {
  ...paper,
  id: 'github:example/synthetic',
  source: 'github',
  kind: 'repository',
  externalId: 'example/synthetic',
  url: 'https://github.com/example/synthetic'
}

async function folder(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'therss-synthetic-wiki-')))
  roots.push(root)
  return root
}

async function files(root: string): Promise<Record<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const result: Record<string, string> = {}
  for (const entry of entries.filter((candidate) => candidate.isFile())) {
    const path = join(entry.parentPath, entry.name)
    result[path.slice(root.length + 1)] = createHash('sha256')
      .update(await readFile(path))
      .digest('hex')
  }
  return result
}

function changed(before: Record<string, string>, after: Record<string, string>): string[] {
  return Object.keys({ ...before, ...after })
    .filter((path) => before[path] !== after[path])
    .sort()
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('synthetic wiki vault', () => {
  it('has the lease script whose checksum it exports, and is a ready vault', async () => {
    const root = await folder()
    await writeSyntheticReports(root, { longEdition: true, runStates: true })
    await writeSyntheticWikiVault(root)
    const script = await readFile(join(root, 'System/Scripts/automation_runtime.py'))
    expect(createHash('sha256').update(script).digest('hex')).toBe(SYNTHETIC_LEASE_SCRIPT_SHA256)
    const diagnostics = await inspectLlmWikiVault({
      customPath: root,
      envPath: undefined,
      defaultPath: join(root, 'missing')
    })
    expect(diagnostics?.status).toBe('ready')
  })

  it('refuses an existing file and keeps it', async () => {
    const root = await folder()
    await writeFile(join(root, '_schema.md'), 'mine')
    await expect(writeSyntheticWikiVault(root)).rejects.toThrow('_schema.md')
    expect(await readFile(join(root, '_schema.md'), 'utf8')).toBe('mine')
  })

  it('lets the real promotion adapter prepare, cancel without a trace, and write once', async () => {
    const root = await folder()
    const stage = await folder()
    await writeSyntheticWikiVault(root)
    const pdf = Buffer.from('%PDF-1.7\nsynthetic')
    const runRuntime = vi.fn(async (_root: string, args: readonly string[]) => ({
      status: args[0] === 'begin' ? 'acquired' : 'released'
    }))
    const adapter = new LlmWikiVaultAdapter({
      vaultRoot: root,
      tempRoot: stage,
      trustedRuntimeHash: SYNTHETIC_LEASE_SCRIPT_SHA256,
      codexAvailable: async () => true,
      fetchPdf: async () => pdf,
      inspectPdf: async () => ({
        pageCount: 1,
        byteSize: pdf.byteLength,
        sha256: createHash('sha256').update(pdf).digest('hex'),
        text: 'Synthetic text. '.repeat(20)
      }),
      runCodex: async () => ({
        level: 'L2',
        routingRationale: 'Synthetic.',
        domain: 'Model_Compression',
        shortIdentifier: 'Synthetic',
        relatedPaths: ['Topics/Edge_AI.md'],
        noteMarkdown: `---\ntype: paper-note\n---\n# Synthetic note\n\n## TL;DR\n${'Synthetic text. '.repeat(10)}\n`
      }),
      runRuntime
    })
    const before = await files(root)
    const cancelled = await adapter.prepare(paper, context)
    expect(cancelled.preview.blockers).toEqual([])
    expect(await readdir(stage)).toHaveLength(1)
    await adapter.dispose(cancelled)
    expect(await readdir(stage)).toEqual([])
    expect(await files(root)).toEqual(before)
    expect(runRuntime).not.toHaveBeenCalled()

    const prepared = await adapter.prepare(paper, context)
    const receipt = await adapter.confirm(prepared)
    await adapter.dispose(prepared)
    expect(receipt.status).toBe('completed')
    const written = [...receipt.createdPaths, ...receipt.updatedPaths].sort()
    expect(changed(before, await files(root))).toEqual(written)
    expect(prepared.preview.intendedPaths).toEqual(expect.arrayContaining(written))
  })

  it('lets the real Inbox adapter prepare without a trace and write once', async () => {
    const root = await folder()
    await writeSyntheticWikiVault(root)
    const adapter = new LlmWikiInboxAdapter({
      vaultRoot: root,
      trustedRuntimeHash: SYNTHETIC_LEASE_SCRIPT_SHA256,
      runRuntime: async (_root, args) => ({ status: args[0] === 'begin' ? 'acquired' : 'released' })
    })
    const before = await files(root)
    const prepared = await adapter.prepare(repository, {
      ...context,
      sourceHash: hashPromotionSource(repository)
    })
    expect(prepared.preview.blockers).toEqual([])
    expect(await files(root)).toEqual(before)
    const receipt = await adapter.confirm(prepared)
    expect(receipt.status).toBe('completed')
    expect(changed(before, await files(root))).toEqual(
      [...receipt.createdPaths, ...receipt.updatedPaths].sort()
    )
  })

  it('refuses a folder that is already a vault', async () => {
    const root = await folder()
    await mkdir(join(root, 'Inbox'))
    await writeSyntheticWikiVault(root)
    await expect(writeSyntheticWikiVault(root)).rejects.toThrow('AGENTS.md')
  })
})
