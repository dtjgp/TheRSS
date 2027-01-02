import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LlmWikiLibrary } from '../core/integrations/llmWikiLibrary'
import { createConfirmedWrites } from './confirmedWrites'
import {
  WindowApplication,
  type ApplicationServices,
  type WindowContext
} from './windowApplication'

const gate = vi.hoisted(() => ({
  reads: 0,
  started: () => {},
  release: Promise.resolve()
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  const readdir = async (...args: Parameters<typeof actual.readdir>) => {
    const entries = await actual.readdir(...args)
    // The first scan has read the old folder and is held back until the write is done.
    if ((gate.reads += 1) === 1) {
      gate.started()
      await gate.release
    }
    return entries
  }
  return { ...actual, readdir }
})

it('shows a written paper although an older scan ends after the write', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'therss-wiki-cache-')))
  try {
    for (const path of ['raw/paper_records', 'raw/papers', 'Literature/Paper_Notes'])
      await mkdir(join(root, path), { recursive: true })
    for (const path of ['AGENTS.md', '_schema.md']) await writeFile(join(root, path), '# Rules\n')
    const started = new Promise<void>((done) => (gate.started = done))
    let release = () => {}
    gate.release = new Promise((done) => (release = done))

    const wiki = new LlmWikiLibrary({ resolveVaultRoot: () => root, openExternal: vi.fn() })
    const promotion = {
      confirm: async () => {
        await writeFile(
          join(root, 'raw/paper_records/Paper.md'),
          '---\ntype: paper-record\narxiv_id: "2612.24109"\n---\n# Paper\n'
        )
        return { status: 'completed' }
      }
    }
    const { api } = new WindowApplication(
      {
        ...{ repository: {}, promotion, wiki },
        library: { withOldWrite: (write: () => unknown) => write() },
        unified: { canWriteWiki: true, confirmedWrites: createConfirmedWrites() }
      } as unknown as ApplicationServices,
      {
        ownerId: 'window',
        isAvailable: () => true,
        stillWanted: () => true,
        language: () => 'zh',
        confirmPromotion: async () => true
      } satisfies WindowContext
    )
    const ID = '2612.24109'
    const statusOf = async () => {
      const { statuses } = await api.getLlmWikiStatuses!({ arxivIds: [ID] })
      return statuses[ID]?.status
    }
    const older = statusOf()
    await started
    await api.confirmLlmWikiPromotion('a0000000-0000-4000-8000-000000000001')
    expect(await statusOf()).toBe('recorded')
    release()
    expect(await older).toBe('not-found')
    expect(await statusOf()).toBe('recorded')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
