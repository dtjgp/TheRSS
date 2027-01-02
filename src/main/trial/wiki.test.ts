import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SYNTHETIC_LEASE_SCRIPT_SHA256 } from '../../../scripts/synthetic-wiki-vault.mjs'
import { LlmWikiInboxService } from '../../core/integrations/llmWikiInboxService'
import { LlmWikiPromotionService } from '../../core/integrations/llmWikiPromotionService'
import { LlmWikiInboxStore } from '../../core/storage/llmWikiInboxStore'
import { ResearchRepository } from '../../core/storage/researchRepository'
import type { DiscoveryItem } from '../../shared/discovery'
import { TrialControl } from './control'
import { verifyTrial } from './guard'
import { trialResults } from './syntheticResults'
import { createTrialFolder, type TrialFolder } from './trialFolder.testSupport'
import {
  SYNTHETIC_LEASE_SHA256,
  createTrialAdapters,
  createTrialLease,
  guardInboxAdapter
} from './wiki'

vi.mock('../macSystem', async (original) =>
  (await import('../macSystem.testSupport')).macSystemOr(original)
)

const delays = { plan: 0, source: 0, analysis: 0, pdf: 0 }
let trial: TrialFolder
let other: TrialFolder
beforeEach(async () => {
  ;[trial, other] = await Promise.all([createTrialFolder(), createTrialFolder()])
})
afterEach(async () => {
  vi.useRealTimers()
  for (const { base } of [trial, other]) await rm(base, { recursive: true, force: true })
})

async function tree(root: string): Promise<Record<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const files: Record<string, string> = {}
  for (const entry of entries.filter((candidate) => candidate.isFile())) {
    const path = join(entry.parentPath, entry.name)
    files[path.slice(root.length + 1)] = createHash('sha256')
      .update(await readFile(path))
      .digest('hex')
  }
  return files
}

/** All paths, also those of empty folders. */
const listing = async (root: string): Promise<string[]> =>
  (await readdir(root, { recursive: true })).sort()

const item = (candidate: DiscoveryItem) => ({ ...candidate })

function setup() {
  const guard = verifyTrial(trial.launch)!
  const control = new TrialControl(guard.id)
  const database = new Database(':memory:')
  const repository = new ResearchRepository(database)
  const records = new Map(
    [...trialResults('arxiv'), ...trialResults('github')].map((entry) => [entry.id, item(entry)])
  )
  vi.spyOn(repository, 'getDiscoveryRecord').mockImplementation(
    (id) => (records.get(id) ?? null) as never
  )
  // Receipts refer to a stored item.
  const saved = new Map<string, unknown>()
  vi.spyOn(repository, 'saveLlmWikiPromotionReceipt').mockImplementation((receipt) => {
    saved.set(receipt.itemId, receipt)
  })
  const store = new LlmWikiInboxStore(database)
  vi.spyOn(store, 'saveReceipt').mockImplementation((receipt) => {
    saved.set(receipt.itemId, receipt)
  })
  const { promotionAdapter, inboxAdapter } = createTrialAdapters(guard, control, delays)
  const promotion = new LlmWikiPromotionService(repository, promotionAdapter)
  const inbox = new LlmWikiInboxService(
    {
      readRecordForUse: (id) => repository.readRecordForUse(id),
      saveReceipt: (receipt) => store.saveReceipt(receipt),
      getLatestReceipt: () => null
    },
    inboxAdapter
  )
  return {
    control,
    saved,
    promotion: { service: promotion, id: 'arxiv:2601.00001v2' },
    inbox: { service: inbox, id: 'github:trial-example/edge-routing' }
  }
}

const kinds = ['promotion', 'inbox'] as const

/** Replaces a folder of the trial and returns the paths that must not change. */
async function replace(
  name: 'vault' | 'stage',
  how: 'folder' | 'link' | 'other'
): Promise<{ original: string; replacement: string }> {
  const original = join(trial.base, `original-${name}`)
  await rename(trial[name], original)
  const replacement = how === 'folder' ? trial[name] : join(other.directory, name)
  if (how === 'folder') {
    await mkdir(trial[name])
    if (name === 'vault') await writeFile(join(trial.vault, '.therss-trial'), trial.id)
  } else if (how === 'link') await symlink(replacement, trial[name])
  else await rename(replacement, trial[name])
  const actual = how === 'other' ? trial[name] : replacement
  await writeFile(join(actual, 'sentinel.txt'), 'must stay')
  return { original, replacement: actual }
}

describe('vault writes of a trial', () => {
  it('uses the checksum of the synthetic lease script', () => {
    expect(SYNTHETIC_LEASE_SHA256).toBe(SYNTHETIC_LEASE_SCRIPT_SHA256)
  })

  it.each(kinds)('%s: writes only the previewed paths, and nothing when canceled', async (kind) => {
    const f = setup()
    const { service, id } = f[kind]
    const before = await tree(trial.vault)
    const canceled = await service.preview(id)
    expect(canceled.blockers).toEqual([])
    expect((await service.cancel(canceled.previewId!)).status).toBe('skipped')
    expect(await tree(trial.vault)).toEqual(before)
    expect(await tree(trial.stage)).toEqual({})

    const preview = await service.preview(id)
    const receipt = await service.confirm(preview.previewId!)
    expect(receipt.status).toBe('completed')
    const after = await tree(trial.vault)
    const changed = Object.keys({ ...before, ...after }).filter(
      (path) => before[path] !== after[path]
    )
    expect(changed.sort()).toEqual([...receipt.createdPaths, ...receipt.updatedPaths].sort())
    expect(preview.intendedPaths).toEqual(expect.arrayContaining(changed))
    expect(await tree(trial.stage)).toEqual({})
  })

  it('counts the simulated lookups and promotes two papers', async () => {
    const f = setup()
    // The real adapter names its audit record after the second of the preview.
    vi.useFakeTimers({ toFake: ['Date'] })
    for (const id of ['arxiv:2601.00001v2', 'arxiv:2601.00201v1']) {
      vi.advanceTimersByTime(1_000)
      const preview = await f.promotion.service.preview(id)
      expect(preview.blockers).toEqual([])
      expect((await f.promotion.service.confirm(preview.previewId!)).status).toBe('completed')
    }
    expect(f.control.calls()).toEqual({
      'codex-available': 2,
      pdf: 2,
      'inspect-pdf': 2,
      codex: 2,
      lease: 4
    })
  })

  describe.each(kinds)('%s', (kind) => {
    it.each(['folder', 'link', 'other'] as const)(
      'refuses when the vault was replaced after the preview (%s)',
      async (how) => {
        const { service, id } = setup()[kind]
        const preview = await service.preview(id)
        const { original, replacement } = await replace('vault', how)
        const before = [await tree(original), await tree(replacement)]
        expect(await service.confirm(preview.previewId!)).toMatchObject({
          status: 'blocked',
          createdPaths: [],
          updatedPaths: []
        })
        expect([await tree(original), await tree(replacement)]).toEqual(before)
        await expect(service.preview(id)).rejects.toThrow('已被替换')
      }
    )

    it('refuses when the marker was removed after the preview', async () => {
      const { service, id } = setup()[kind]
      const preview = await service.preview(id)
      await rm(join(trial.vault, '.therss-trial'))
      const before = await tree(trial.vault)
      expect((await service.confirm(preview.previewId!)).status).toBe('blocked')
      expect(await tree(trial.vault)).toEqual(before)
    })

    it.each(['folder', 'link', 'other'] as const)(
      'refuses when the vault is replaced while the lease begins (%s)',
      async (how) => {
        const f = setup()
        const { service, id } = f[kind]
        const preview = await service.preview(id)
        f.control.pause('lease')
        const running = service.confirm(preview.previewId!)
        await expect.poll(() => f.control.waiting('lease')).toBe(1)
        const { original, replacement } = await replace('vault', how)
        const before = [await tree(original), await tree(replacement)]
        f.control.release('lease')
        expect(await running).toMatchObject({ status: 'blocked', createdPaths: [] })
        expect([await tree(original), await tree(replacement)]).toEqual(before)
      }
    )

    it.each(['folder', 'link', 'other'] as const)(
      'refuses in the same way when a test has already granted the lease (%s)',
      async (how) => {
        const f = setup()
        const { service, id } = f[kind]
        const preview = await service.preview(id)
        f.control.answer('lease', { value: { status: 'acquired' } })
        f.control.pause('lease')
        const running = service.confirm(preview.previewId!)
        await expect.poll(() => f.control.waiting('lease')).toBe(1)
        const { original, replacement } = await replace('vault', how)
        const before = [await tree(original), await tree(replacement)]
        f.control.release('lease')
        expect(await running).toMatchObject({
          status: 'blocked',
          createdPaths: [],
          updatedPaths: []
        })
        expect([await tree(original), await tree(replacement)]).toEqual(before)
      }
    )
  })

  it('refuses a granted lease for another vault, and passes on a refused one', async () => {
    const guard = verifyTrial(trial.launch)!
    const control = new TrialControl('id')
    const lease = createTrialLease(guard, control)
    control.answer('lease', { value: { status: 'acquired' } })
    expect(await lease(other.vault, ['begin'], '')).toMatchObject({ status: 'rejected' })
    const busy = { status: 'rejected', error: 'busy' }
    control.answer('lease', { value: busy })
    expect(await lease(trial.vault, ['begin'], '')).toEqual(busy)
  })

  it('refuses a lease for another vault', async () => {
    const guard = verifyTrial(trial.launch)!
    const { createTrialLease } = await import('./wiki')
    const lease = createTrialLease(guard, new TrialControl('id'))
    expect(await lease(other.vault, ['begin'], '')).toMatchObject({ status: 'rejected' })
    expect(await lease(trial.vault, ['begin'], '')).toEqual({ status: 'acquired' })
    expect(await lease(trial.vault, ['finish'], '')).toEqual({ status: 'released' })
  })
})

describe('staged files of a trial', () => {
  it.each([
    ['folder', 'not answered'],
    ['link', 'not answered'],
    ['folder', 'answered by a test'],
    ['link', 'answered by a test']
  ] as const)(
    'writes nothing when the stage is replaced while Codex is looked up (%s, %s)',
    async (how, answered) => {
      const f = setup()
      const { service, id } = f.promotion
      if (answered === 'answered by a test') f.control.answer('codex-available', { value: true })
      f.control.pause('codex-available')
      const refused = expect(service.preview(id)).rejects.toThrow('已被替换')
      await expect.poll(() => f.control.waiting('codex-available')).toBe(1)
      const { original, replacement } = await replace('stage', how)
      const before = [await listing(original), await listing(replacement)]
      f.control.release('codex-available')
      await refused
      expect([await listing(original), await listing(replacement)]).toEqual(before)
      expect(f.control.calls().pdf).toBeUndefined()
    }
  )

  it.each(['folder', 'link'] as const)(
    'gives no preview when the stage is replaced at the end of the preparation (%s)',
    async (how) => {
      const f = setup()
      const { service, id } = f.promotion
      let kept: { paths: string[]; before: unknown[] } | undefined
      const run = f.control.run.bind(f.control)
      vi.spyOn(f.control, 'run').mockImplementation(async (name, ...rest) => {
        const result = await run(name, ...rest)
        if (name === 'codex') {
          const paths = Object.values(await replace('stage', how))
          kept = { paths, before: await Promise.all(paths.map(listing)) }
        }
        return result
      })
      await expect(service.preview(id)).rejects.toThrow('已被替换')
      expect(await Promise.all(kept!.paths.map(listing))).toEqual(kept!.before)
    }
  )

  it('gives no Inbox preview when the vault is replaced during the preparation', async () => {
    const guard = verifyTrial(trial.launch)!
    const prepare = vi.fn(async () => {
      await replace('vault', 'folder')
      return {} as never
    })
    const adapter = guardInboxAdapter(guard, { prepare, confirm: vi.fn() })
    await expect(adapter.prepare({} as never, {} as never)).rejects.toThrow('已被替换')
    expect(prepare).toHaveBeenCalledOnce()
  })

  it.each(['folder', 'link'] as const)(
    'refuses the write when the stage was replaced before (%s)',
    async (how) => {
      const { service, id } = setup().promotion
      const preview = await service.preview(id)
      const vault = await tree(trial.vault)
      const { original, replacement } = await replace('stage', how)
      const before = [await tree(original), await tree(replacement)]
      expect((await service.confirm(preview.previewId!)).status).toBe('blocked')
      expect(await tree(trial.vault)).toEqual(vault)
      expect([await tree(original), await tree(replacement)]).toEqual(before)
    }
  )

  it.each(['folder', 'link'] as const)(
    'keeps the files when it is canceled or expires after a replacement (%s)',
    async (how) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { service, id } = setup().promotion
      const canceled = await service.preview(id)
      const expiring = await service.preview('arxiv:2601.00201v1')
      const { original, replacement } = await replace('stage', how)
      const before = [await tree(original), await tree(replacement)]
      expect((await service.cancel(canceled.previewId!)).status).toBe('skipped')
      await vi.advanceTimersByTimeAsync(31 * 60_000)
      await expect(service.cancel(expiring.previewId!)).rejects.toThrow('expired')
      expect([await tree(original), await tree(replacement)]).toEqual(before)
    }
  )

  it.each(['folder', 'link'] as const)(
    'keeps the finished receipt when the stage is replaced after the write (%s)',
    async (how) => {
      const f = setup()
      const { service, id } = f.promotion
      const preview = await service.preview(id)
      let kept: { paths: string[]; before: unknown[] } | undefined
      // The lease ends after the last file was written and before the staged files are removed.
      const run = f.control.run.bind(f.control)
      vi.spyOn(f.control, 'run').mockImplementation(async (name, ...rest) => {
        const result = await run(name, ...rest)
        if (name === 'lease' && f.control.calls().lease === 2) {
          const { original, replacement } = await replace('stage', how)
          const paths = [original, replacement]
          kept = { paths, before: await Promise.all(paths.map(tree)) }
        }
        return result
      })
      const receipt = await service.confirm(preview.previewId!)
      expect(receipt.status).toBe('completed')
      expect(f.saved.get(id)).toEqual(receipt)
      expect(await Promise.all(kept!.paths.map(tree))).toEqual(kept!.before)
    }
  )
})
