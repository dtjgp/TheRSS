import { lstat, realpath, rename } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanupRoots,
  CURRENT_NOTES,
  dailyFile,
  dailyJson,
  jsonPaper,
  l1Note,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import {
  confirmReportRootIdentity,
  openVerifiedReportTarget,
  readReport
} from '../core/integrations/reportReader'
import { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createReaderService } from './readerService'

const databases: Database.Database[] = []

function makeRepository(): ResearchRepository {
  const db = new Database(':memory:')
  databases.push(db)
  return new ResearchRepository(db)
}

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

async function seedSource(root: string, title: string) {
  await put(
    root,
    dailyFile('2026-12-20', 'json'),
    dailyJson('2026-12-20', [jsonPaper('2601.00001', { title, priority: 'direct', score: 9 })])
  )
  await put(root, `${CURRENT_NOTES}/Verified.md`, l1Note('2601.00001'))
}

async function swapRootDirs(target: string, replacement: string, backup: string) {
  await rename(target, backup)
  await rename(replacement, target)
}

async function buildSwapFixture() {
  const repository = makeRepository()
  const rootA = await makeRoot()
  const rootB = await makeRoot()
  const backup = join(await makeRoot(), 'bak')
  await seedSource(rootA, 'Source A')
  await seedSource(rootB, 'Source B')
  let swapped = false
  const service = createReaderService({
    repository,
    getEnvPath: () => undefined,
    openExternal: vi.fn(),
    rootFs: {
      lstat: (p) => lstat(p, { bigint: true }),
      async realpath(p) {
        const r = await realpath(p)
        if (!swapped && r === rootA) {
          await swapRootDirs(rootA, rootB, backup)
          swapped = true
        }
        return r
      }
    }
  })
  return { service, rootA, didSwap: () => swapped }
}

async function buildRuntimeSwapFixture() {
  const repository = makeRepository()
  const pathA = await makeRoot()
  const dirA2 = await makeRoot()
  const dirB = await makeRoot()
  const backupA1 = join(await makeRoot(), 'bak-a1')
  const backupA2 = join(await makeRoot(), 'bak-a2')
  await seedSource(pathA, 'Root A1')
  await seedSource(dirA2, 'Root A2')
  await seedSource(dirB, 'Root B')
  const openExternal = vi.fn()
  const service = createReaderService({ repository, getEnvPath: () => undefined, openExternal })
  return { repository, pathA, dirA2, dirB, backupA1, backupA2, openExternal, service }
}

describe('ReaderService R1 root identity pinning and isolation', () => {
  it('detects preflight swap between path validation and native confirmation', async () => {
    const f = await buildSwapFixture()
    const snap = await f.service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: f.rootA
    })
    expect(f.didSwap()).toBe(true)
    expect(snap.status).toBe('unavailable')
    expect(snap.sourceScope).toBeNull()
    expect((await f.service.getConfig()).status).toBe('unavailable')
  })

  it('blocks runtime same-path swap until re-confirmed, isolates state, and recovers original root', async () => {
    const f = await buildRuntimeSwapFixture()
    const cfgA1 = await f.service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: f.pathA,
      obsidian: true
    })
    const scopeA1 = cfgA1.sourceScope!
    const readA1 = await f.service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const tokA1 = readA1.result!.noteToken!
    expect(tokA1).toMatch(/^[a-f0-9]{64}$/u)
    await f.service.updateState({
      expectedScope: scopeA1,
      change: { arxivId: '2601.00001', bookmarked: true, expectedNotes: [], notes: ['A1 note'] }
    })
    await swapRootDirs(f.pathA, f.dirA2, f.backupA1)
    expect((await f.service.getConfig()).status).toBe('unavailable')
    expect((await f.service.readReport({ kind: 'daily', date: '2026-12-20' })).result).toBeNull()
    await expect(
      f.service.updateState({
        expectedScope: scopeA1,
        change: { arxivId: '2601.00001', read: true }
      })
    ).rejects.toThrow(/re-confirm|replaced/iu)
    await expect(
      f.service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scopeA1,
        expectedTarget: tokA1,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow(/re-confirm|replaced/iu)
    expect(f.openExternal).not.toHaveBeenCalled()
    const resaved = await f.service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: f.pathA,
      obsidian: true
    })
    expect(resaved).toMatchObject({ status: 'unavailable', sourceScope: null })
    expect((await f.service.readReport({ kind: 'daily', date: '2026-12-20' })).result).toBeNull()
    const cfgA2 = await f.service.confirmRoot(resaved.rootConfirmationToken)
    expect(cfgA2.status).toBe('ready')
    expect(cfgA2.sourceScope).not.toBe(scopeA1)
    expect((await f.service.getState(cfgA2.sourceScope!)).state.papers).toEqual([])
    await swapRootDirs(f.pathA, f.backupA1, f.backupA2)
    const restarted = createReaderService({
      repository: f.repository,
      getEnvPath: () => undefined,
      openExternal: vi.fn()
    })
    const cfgRestart = await restarted.getConfig()
    expect(cfgRestart.sourceScope).toBe(scopeA1)
    expect((await restarted.getState(scopeA1)).state.papers[0]?.notes).toEqual(['A1 note'])
    await restarted.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: f.dirB })
    const cfgBackA1 = await restarted.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: f.pathA
    })
    expect(cfgBackA1.sourceScope).toBe(scopeA1)
  })

  it('forwards expectedRootIdentity to real readReport and openVerifiedReportTarget and maps rootChanged', async () => {
    const repository = makeRepository()
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    await seedSource(rootA, 'Root A')
    await seedSource(rootB, 'Root B')
    const expectedId = (await confirmReportRootIdentity(rootA))!
    expect(expectedId).toMatch(/^\d+:\d+$/u)
    const openExternal = vi.fn()
    const seenReadIds: Array<string | undefined> = []
    const seenOpenIds: Array<string | undefined> = []
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal,
      readReport: (_r, q, a, id) => {
        seenReadIds.push(id)
        return readReport(rootB, q, a, id)
      },
      openVerifiedTarget: (_r, q, t, a, o, id) => {
        seenOpenIds.push(id)
        return openVerifiedReportTarget(rootB, q, t, a, o, id)
      }
    })
    const cfg = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      obsidian: true
    })
    expect(JSON.stringify(cfg)).not.toContain(expectedId)
    const env = await service.readReport({ kind: 'daily', date: '2026-12-20' })
    expect(seenReadIds).toEqual([expectedId])
    expect(env.sourceScope).toBeNull()
    expect(env.result).toBeNull()
    expect(env.detail).toMatch(/Re-confirm/u)
    expect(JSON.stringify(env)).not.toContain(expectedId)
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: cfg.sourceScope!,
        expectedTarget: 'a'.repeat(64),
        format: 'json'
      })
    ).rejects.toThrow(/Re-confirm/u)
    expect(seenOpenIds).toEqual([expectedId])
    expect(openExternal).not.toHaveBeenCalled()
  })
})
