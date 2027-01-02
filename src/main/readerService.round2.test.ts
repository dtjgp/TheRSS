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

describe('ReaderService round-2 R3/R4 guarantees', () => {
  it('shares generation across inherited wiki A->B->A during preflight, read, and Obsidian handoff', async () => {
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
    let entered: ReturnType<typeof deferred<void>> | null = null
    const lstatCalls: string[] = []
    const realpathCalls: string[] = []
    const rootFs: VaultRootFs = {
      async lstat(path) {
        lstatCalls.push(path)
        if (gate && entered) {
          const g = gate
          const e = entered
          gate = null
          entered = null
          e.resolve()
          await g.promise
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

    const commitWikiVault = (nextPath: string | null) => {
      repository.saveLlmWikiVaultPath(nextPath)
      service.notifyExternalSourceChanged()
    }

    commitWikiVault(rootA)
    const cfgA = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: null,
      obsidian: true
    })
    expect(cfgA.origin).toBe('wiki-custom')
    const scopeA = cfgA.sourceScope!
    const initialRead = await service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const noteTok = initialRead.result!.noteToken!

    // Inherited wiki A -> B -> A during paused getConfig preflight.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const g1 = deferred<void>()
    const e1 = deferred<void>()
    gate = g1
    entered = e1
    const pausedCfg = service.getConfig()
    await e1.promise
    commitWikiVault(rootB)
    commitWikiVault(rootA)
    g1.resolve()
    const staleCfg = await pausedCfg
    expect(staleCfg.status).toBe('unavailable')
    expect(staleCfg.detail).toContain('configuration changed')
    expect(lstatCalls).toHaveLength(1)
    expect(realpathCalls).toHaveLength(0)

    // Inherited wiki A -> B -> A during paused readReport preflight.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const g2 = deferred<void>()
    const e2 = deferred<void>()
    gate = g2
    entered = e2
    const pausedRead = service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    await e2.promise
    commitWikiVault(rootB)
    commitWikiVault(rootA)
    g2.resolve()
    const staleRead = await pausedRead
    expect(staleRead.result).toBeNull()
    expect(staleRead.detail).toContain('configuration changed')
    expect(lstatCalls).toHaveLength(1)
    expect(realpathCalls).toHaveLength(0)

    // Inherited wiki A -> B -> A during paused openInObsidian preflight.
    lstatCalls.length = 0
    realpathCalls.length = 0
    const g3 = deferred<void>()
    const e3 = deferred<void>()
    gate = g3
    entered = e3
    const pausedOpen = service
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
    await e3.promise
    commitWikiVault(rootB)
    commitWikiVault(rootA)
    g3.resolve()
    const openErr = await pausedOpen
    expect(openErr?.message).toMatch(/changed|turned off/iu)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('rechecks late openExternal success/error without leaking raw paths and notifies commit before preflight', async () => {
    const repository = makeRepository()
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    await put(
      rootA,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    await put(rootA, `${CURRENT_NOTES}/Verified.md`, l1Note('2601.00001'))

    let extGate: ReturnType<typeof deferred<void>> | null = null
    let extStarted: ReturnType<typeof deferred<void>> | null = null
    let extErr: Error | null = null
    const openExternal = vi.fn(async () => {
      if (extGate && extStarted) {
        const g = extGate
        const s = extStarted
        const err = extErr
        extGate = null
        extStarted = null
        extErr = null
        s.resolve()
        await g.promise
        if (err) throw err
        return
      }
      if (extErr) {
        const err = extErr
        extErr = null
        throw err
      }
    })

    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal
    })

    const commitWikiVault = (nextPath: string | null) => {
      repository.saveLlmWikiVaultPath(nextPath)
      service.notifyExternalSourceChanged()
    }

    commitWikiVault(rootA)
    const cfgA = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: null,
      obsidian: true
    })
    const scopeA = cfgA.sourceScope!
    const noteTok = (
      await service.readReport({ kind: 'daily', date: '2026-12-20', arxivId: '2601.00001' })
    ).result!.noteToken!

    // Late openExternal success after inherited wiki A->B->A rejects on post-call recheck.
    const eg4 = deferred<void>()
    const es4 = deferred<void>()
    extGate = eg4
    extStarted = es4
    const lateSuccess = service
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
    await es4.promise
    commitWikiVault(rootB)
    commitWikiVault(rootA)
    eg4.resolve()
    expect((await lateSuccess)?.message).toContain('changed')

    // Late openExternal failure with raw path is sanitized.
    const eg5 = deferred<void>()
    const es5 = deferred<void>()
    extGate = eg5
    extStarted = es5
    extErr = new Error(`Failed obsidian://open?path=${rootA}/secret.md`)
    const lateFail = service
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
    await es5.promise
    commitWikiVault(rootB)
    eg5.resolve()
    const lateFailErr = await lateFail
    expect(lateFailErr?.message).toContain('changed')
    expect(lateFailErr?.message).not.toContain(rootA)

    // Active openExternal failure with raw path is also sanitized.
    commitWikiVault(rootA)
    extErr = new Error(`OS error for ${rootA}/private.md`)
    const activeFailErr = await service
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
    expect(activeFailErr?.message).toBe('Obsidian could not be opened for this item.')

    // Failed DB write does not fire commit notification; successful write notifies before first await.
    const onFailedCommit = vi.fn()
    const failingService = createReaderService({
      repository: {
        getReaderSettings: () => repository.getReaderSettings(),
        getReaderState: (s) => repository.getReaderState(s),
        updateReaderState: (s, c) => repository.updateReaderState(s, c),
        getLlmWikiVaultPath: () => repository.getLlmWikiVaultPath(),
        saveReaderSettings: () => {
          throw new Error('SQLITE_READONLY')
        }
      },
      getEnvPath: () => undefined,
      openExternal: vi.fn(),
      onSourceConfigCommitted: onFailedCommit
    })
    await expect(
      failingService.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: rootA })
    ).rejects.toThrow('SQLITE_READONLY')
    expect(onFailedCommit).not.toHaveBeenCalled()

    const order: string[] = []
    const lstatGate = deferred<void>()
    const lstatEntered = deferred<void>()
    const orderedService = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal: vi.fn(),
      onSourceConfigCommitted: () => order.push('committed'),
      rootFs: {
        async lstat(p) {
          order.push('lstat')
          lstatEntered.resolve()
          await lstatGate.promise
          return lstat(p, { bigint: true })
        },
        realpath
      }
    })
    const saveP = orderedService.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA
    })
    await lstatEntered.promise
    expect(order).toEqual(['committed', 'lstat'])
    lstatGate.resolve()
    await saveP
  })

  describe('state write failures', () => {
    const PUBLIC_FAILURE = 'Changes could not be saved.'
    const CONFLICT = 'Reader state changed. Reload it before you save again.'

    async function setupWrites() {
      const db = new Database(':memory:')
      databases.push(db)
      const repository = new ResearchRepository(db)
      const service = createReaderService({
        repository,
        getEnvPath: () => undefined,
        openExternal: vi.fn()
      })
      const config = await service.saveSettings({
        ...DEFAULT_READER_SETTINGS,
        enabled: true,
        root: await makeRoot()
      })
      const scope = config.sourceScope!
      const write = (change: Record<string, unknown> = { bookmarked: true }) =>
        service.updateState({ expectedScope: scope, change: { arxivId: '2601.00001', ...change } })
      const failure = (attempt: Promise<unknown>): Promise<Error> =>
        attempt.then(
          () => expect.fail('The write must be refused'),
          (error: Error) => error
        )
      return { db, repository, service, scope, write, failure }
    }

    it.each([
      ['SQLite', new Error('SQLITE_IOERR: disk I/O error at /Users/someone/therss.sqlite')],
      ['IPC', new Error("Error invoking remote method 'reader:read-report': token ab12")],
      ['conflict-like', new Error(`${CONFLICT} /Users/someone/therss.sqlite`)],
      ['non-Error', CONFLICT]
    ])('hides an internal %s failure', async (_label, thrown) => {
      const f = await setupWrites()
      vi.spyOn(f.repository, 'updateReaderState').mockImplementation(() => {
        throw thrown
      })
      const error = await f.failure(f.write())
      expect(error.message).toBe(PUBLIC_FAILURE)
      expect(error.cause).toBeUndefined()
      expect(f.repository.getReaderState(f.scope).papers).toEqual([])
    })

    it('hides a real database error and a settings read error during the write', async () => {
      const f = await setupWrites()
      f.db.exec('ALTER TABLE reader_paper_state RENAME TO hidden_state')
      expect((await f.failure(f.write())).message).toBe(PUBLIC_FAILURE)
      f.db.exec('ALTER TABLE hidden_state RENAME TO reader_paper_state')
      f.db.exec('ALTER TABLE reader_settings RENAME TO hidden_settings')
      expect((await f.failure(f.write())).message).toBe(PUBLIC_FAILURE)
      f.db.exec('ALTER TABLE hidden_settings RENAME TO reader_settings')
      expect((await f.write()).state.papers).toHaveLength(1)
    })

    it('keeps the exact conflict notice and the source refusal', async () => {
      const f = await setupWrites()
      await f.write({ expectedNotes: [], notes: ['Saved note'] })
      const conflict = await f.failure(f.write({ expectedNotes: [], notes: ['Stale note'] }))
      expect(conflict.message).toBe(CONFLICT)
      expect(f.repository.getReaderState(f.scope).papers[0]?.notes).toEqual(['Saved note'])
      await f.service.saveSettings({
        ...DEFAULT_READER_SETTINGS,
        enabled: true,
        root: await makeRoot()
      })
      expect((await f.failure(f.write())).message).toBe(
        'The active reader source changed before your edits could be saved.'
      )
    })
  })
})
