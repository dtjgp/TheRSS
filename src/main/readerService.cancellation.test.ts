import { lstat, realpath } from 'node:fs/promises'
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
import type { VaultRootFs } from '../core/integrations/llmWikiVaultPaths'
import { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createReaderService } from './readerService'

const databases: Database.Database[] = []

function makeRepository(): ResearchRepository {
  const db = new Database(':memory:')
  databases.push(db)
  return new ResearchRepository(db)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

describe('ReaderService R3 cancellation during root validation', () => {
  it('stops further lstat/realpath operations and external handoff when reader is disabled or switched mid-root-validation', async () => {
    const repository = makeRepository()
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    await put(
      rootA,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    await put(rootA, `${CURRENT_NOTES}/Verified.md`, l1Note('2601.00001'))

    let gate: ReturnType<typeof deferred<void>> | null = null
    let enteredFirstLstat: ReturnType<typeof deferred<void>> | null = null
    const lstatCalls: string[] = []
    const realpathCalls: string[] = []

    const rootFs: VaultRootFs = {
      async lstat(path) {
        lstatCalls.push(path)
        if (gate && enteredFirstLstat) {
          const activeGate = gate
          const activeEntered = enteredFirstLstat
          gate = null
          enteredFirstLstat = null
          activeEntered.resolve()
          await activeGate.promise
        }
        return lstat(path, { bigint: true })
      },
      async realpath(path) {
        realpathCalls.push(path)
        return realpath(path)
      }
    }

    const openExternal = vi.fn()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal,
      rootFs
    })

    const cfgA = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      obsidian: true
    })
    const scopeA = cfgA.sourceScope!
    const initialRead = await service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const noteTok = initialRead.result!.noteToken!

    // Case 1: Pause readReport on its very first lstat, then disable Paper Reader.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const gate1 = deferred<void>()
    const entered1 = deferred<void>()
    gate = gate1
    enteredFirstLstat = entered1
    const readPromise = service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    await entered1.promise
    expect(lstatCalls).toHaveLength(1)

    await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: false, root: null })
    gate1.resolve()
    const staleRead = await readPromise
    expect(staleRead.result).toBeNull()
    expect(staleRead.readerEnabled).toBe(false)
    // Superseded request MUST NOT start any further ancestor lstat or realpath calls!
    expect(lstatCalls).toHaveLength(1)
    expect(realpathCalls).toHaveLength(0)

    // Case 2: Re-enable rootA, pause openInObsidian on its very first lstat, then switch source to rootB.
    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      obsidian: true
    })
    lstatCalls.length = 0
    realpathCalls.length = 0
    const gate2 = deferred<void>()
    const entered2 = deferred<void>()
    gate = gate2
    enteredFirstLstat = entered2
    const openPromise = service
      .openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scopeA,
        expectedTarget: noteTok,
        format: 'json',
        arxivId: '2601.00001'
      })
      .then(
        () => null,
        (err: unknown) => (err instanceof Error ? err : new Error(String(err)))
      )
    await entered2.promise
    expect(lstatCalls).toHaveLength(1)

    // Record counts after switching to rootB so we isolate rootA's superseded call.
    const lstatBeforeSwitch = lstatCalls.length
    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootB,
      obsidian: true
    })
    const lstatAfterSwitch = lstatCalls.length
    const realpathAfterSwitch = realpathCalls.length

    gate2.resolve()
    const openErr = await openPromise
    expect(openErr).toBeInstanceOf(Error)
    expect(openErr?.message).toMatch(/turned off|changed|superseded/iu)
    expect(openExternal).not.toHaveBeenCalled()
    expect(lstatBeforeSwitch).toBe(1)
    expect(lstatCalls.length).toBe(lstatAfterSwitch)
    expect(realpathCalls.length).toBe(realpathAfterSwitch)
  })

  it('guards getConfig and saveSettings by configGeneration across A->B->A and same-path updates, and returns clear disabled-module detail with zero metadata ops', async () => {
    const repository = makeRepository()
    const rootA = await makeRoot()
    const rootB = await makeRoot()

    let gate: ReturnType<typeof deferred<void>> | null = null
    let enteredFirstLstat: ReturnType<typeof deferred<void>> | null = null
    const lstatCalls: string[] = []
    const realpathCalls: string[] = []

    const rootFs: VaultRootFs = {
      async lstat(path) {
        lstatCalls.push(path)
        if (gate && enteredFirstLstat) {
          const activeGate = gate
          const activeEntered = enteredFirstLstat
          gate = null
          enteredFirstLstat = null
          activeEntered.resolve()
          await activeGate.promise
        }
        return lstat(path, { bigint: true })
      },
      async realpath(path) {
        realpathCalls.push(path)
        return realpath(path)
      }
    }

    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal: vi.fn(),
      rootFs
    })

    // Configure rootA with weekly disabled from the start.
    const cfgA = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      daily: true,
      weekly: false
    })
    expect(cfgA.status).toBe('ready')

    // Case 1: Weekly is already disabled with a configured root -> zero lstat/realpath calls and clear module-off detail.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const weeklyOff = await service.readReport({ kind: 'weekly' })
    expect(weeklyOff.readerEnabled).toBe(true)
    expect(weeklyOff.moduleEnabled).toBe(false)
    expect(weeklyOff.result).toBeNull()
    expect(weeklyOff.detail).toBe('Weekly reports are turned off in Reader settings.')
    expect(weeklyOff.detail).not.toMatch(/configuration changed/iu)
    expect(lstatCalls).toHaveLength(0)
    expect(realpathCalls).toHaveLength(0)

    // Case 2: getConfig paused on first lstat while settings change A -> B -> A (same path, newer generation).
    const getGate = deferred<void>()
    const getEntered = deferred<void>()
    gate = getGate
    enteredFirstLstat = getEntered
    const staleConfigPromise = service.getConfig()
    await getEntered.promise
    expect(lstatCalls).toHaveLength(1)

    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootB,
      daily: true,
      weekly: false
    })
    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      daily: true,
      weekly: true
    })
    const lstatAfterABA = lstatCalls.length
    const realpathAfterABA = realpathCalls.length

    getGate.resolve()
    const staleConfig = await staleConfigPromise
    expect(staleConfig.status).toBe('unavailable')
    expect(staleConfig.detail).toContain('configuration changed')
    expect(lstatCalls.length).toBe(lstatAfterABA)
    expect(realpathCalls.length).toBe(realpathAfterABA)

    // Case 3: saveSettings paused on first lstat while a newer same-path saveSettings supersedes it.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const saveGate = deferred<void>()
    const saveEntered = deferred<void>()
    gate = saveGate
    enteredFirstLstat = saveEntered
    const staleSavePromise = service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      daily: true,
      weekly: true,
      obsidian: false
    })
    await saveEntered.promise
    expect(lstatCalls).toHaveLength(1)

    const newerSave = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      daily: true,
      weekly: false,
      obsidian: true
    })
    expect(newerSave.status).toBe('ready')
    const lstatAfterNewerSave = lstatCalls.length
    const realpathAfterNewerSave = realpathCalls.length

    saveGate.resolve()
    const staleSave = await staleSavePromise
    expect(staleSave.status).toBe('unavailable')
    expect(staleSave.detail).toContain('configuration changed')
    expect(lstatCalls.length).toBe(lstatAfterNewerSave)
    expect(realpathCalls.length).toBe(realpathAfterNewerSave)

    // Case 4: readReport starts with daily=true, paused on first lstat, then daily is turned off mid-flight.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const midOffGate = deferred<void>()
    const midOffEntered = deferred<void>()
    gate = midOffGate
    enteredFirstLstat = midOffEntered
    const midReadPromise = service.readReport({ kind: 'daily' })
    await midOffEntered.promise
    expect(lstatCalls).toHaveLength(1)

    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA,
      daily: false,
      weekly: false
    })
    const lstatAfterMidOff = lstatCalls.length
    const realpathAfterMidOff = realpathCalls.length

    midOffGate.resolve()
    const midRead = await midReadPromise
    expect(midRead.result).toBeNull()
    expect(midRead.moduleEnabled).toBe(false)
    expect(midRead.detail).toContain('configuration changed')
    expect(lstatCalls.length).toBe(lstatAfterMidOff)
    expect(realpathCalls.length).toBe(realpathAfterMidOff)
  })
})
