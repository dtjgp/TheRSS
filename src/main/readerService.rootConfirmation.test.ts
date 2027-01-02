import { lstat, realpath, rename } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  confirmReportRootIdentity,
  openVerifiedReportTarget,
  readReport,
  ReportTargetError
} from '../core/integrations/reportReader'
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
import { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../shared/readerState'
import type { ReaderConfigSnapshot } from '../shared/readerWorkspace'
import { createReaderService } from './readerService'

const DATE = '2026-12-20'
const PAPER = '2601.00001'
const databases: Database.Database[] = []

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

type Origin = 'reader-custom' | 'wiki-custom' | 'env'

/** A is trusted at `path`; `replaceWith` swaps another real folder into that same path. */
async function setup(origin: Origin = 'reader-custom', spell = (root: string) => root) {
  const db = new Database(':memory:')
  databases.push(db)
  const repository = new ResearchRepository(db)
  const path = await makeRoot()
  const [dirB, dirC] = [await makeRoot(), await makeRoot()]
  const parking = await makeRoot()
  for (const [dir, title] of [
    [path, 'Source A'],
    [dirB, 'Source B'],
    [dirC, 'Source C']
  ] as const) {
    await put(
      dir,
      dailyFile(DATE, 'json'),
      dailyJson(DATE, [jsonPaper(PAPER, { title, priority: 'direct', score: 9 })])
    )
    await put(dir, `${CURRENT_NOTES}/Verified.md`, l1Note(PAPER))
  }
  let parked = 0
  const replaceWith = async (replacement: string): Promise<string> => {
    const backup = join(parking, `old-${++parked}`)
    await rename(path, backup)
    await rename(replacement, path)
    return backup
  }

  type Gate = { entered: () => void; release: Promise<void> } | null
  let gate: Gate = null
  /** Hold the next native identity walk of the root, before or after it has looked at the disk. */
  const hold = (when: 'before' | 'after' = 'before') => {
    const [entered, release] = [deferred(), deferred()]
    gate = { entered: entered.resolve, release: release.promise }
    holdWhen = when
    return { entered: entered.promise, release: release.resolve }
  }
  let holdWhen: 'before' | 'after' = 'before'
  let readGate: Gate = null
  let holdReadWhen: 'before' | 'after' = 'after'
  /** Hold the next report read or handoff, by default after it has already used the disk. */
  const holdRead = (when: 'before' | 'after' = 'after') => {
    const [entered, release] = [deferred(), deferred()]
    readGate = { entered: entered.resolve, release: release.promise }
    holdReadWhen = when
    return { entered: entered.promise, release: release.resolve }
  }
  const throughReadGate = async <T>(work: () => Promise<T>): Promise<T> => {
    const [held, when] = [readGate, holdReadWhen]
    readGate = null
    const pause = async () => {
      held?.entered()
      await held?.release
    }
    if (when === 'before') await pause()
    try {
      return await work()
    } finally {
      if (when === 'after') await pause()
    }
  }
  /** Replace the outcome of the real read or handoff with a failure that is not a new folder. */
  let otherFailure = false
  let realpathGate: Gate = null
  /** Hold the next realpath, after the same check has already read the folder identity. */
  const holdRealpath = () => {
    const [entered, release] = [deferred(), deferred()]
    realpathGate = { entered: entered.resolve, release: release.promise }
    return { entered: entered.promise, release: release.resolve }
  }
  let identityOverride: null | (() => string | null) = null
  const fsCalls: string[] = []
  const openExternal = vi.fn()
  const committed = vi.fn()
  const service = createReaderService({
    repository,
    getEnvPath: () => (origin === 'env' ? spell(path) : undefined),
    openExternal,
    onSourceConfigCommitted: committed,
    readReport: (...args) =>
      throughReadGate(async () => {
        const result = await readReport(...args)
        return otherFailure
          ? { ...result, status: 'unavailable', detail: 'Reports could not be read.' }
          : result
      }),
    openVerifiedTarget: (...args) =>
      throughReadGate(() => {
        if (otherFailure) throw new ReportTargetError('stale')
        return openVerifiedReportTarget(...args)
      }),
    rootFs: {
      lstat: (target) => {
        fsCalls.push(target)
        return lstat(target, { bigint: true })
      },
      realpath: async (target) => {
        const held = realpathGate
        realpathGate = null
        held?.entered()
        await held?.release
        return realpath(target)
      }
    },
    confirmRootIdentity: async (root, isActive) => {
      const held = gate
      gate = null
      if (held && holdWhen === 'before') {
        held.entered()
        await held.release
      }
      const identity = identityOverride
        ? identityOverride()
        : await confirmReportRootIdentity(root, isActive)
      if (held && holdWhen === 'after') {
        held.entered()
        await held.release
      }
      return identity
    }
  })
  const settings: ReaderSettings = {
    ...DEFAULT_READER_SETTINGS,
    enabled: true,
    root: origin === 'reader-custom' ? spell(path) : null,
    obsidian: true
  }
  if (origin === 'wiki-custom') repository.saveLlmWikiVaultPath(spell(path))
  const trusted = await service.saveSettings(settings)
  expect(trusted).toMatchObject({ status: 'ready', origin })
  const scopeA = trusted.sourceScope!
  const title = async () =>
    (await service.readReport({ kind: 'daily', date: DATE })).result?.papers[0]?.title ?? null
  const noteToken = (await service.readReport({ kind: 'daily', date: DATE, arxivId: PAPER }))
    .result!.noteToken!
  await service.updateState({
    expectedScope: scopeA,
    change: { arxivId: PAPER, bookmarked: true, expectedNotes: [], notes: ['A only'] }
  })
  committed.mockClear()
  /** Start a read or handoff of A and return the message it finally reports. */
  const startOld = async (kind: 'read' | 'handoff'): Promise<string> => {
    if (kind === 'read') return (await service.readReport({ kind: 'daily', date: DATE })).detail
    return service
      .openInObsidian({
        kind: 'daily',
        date: DATE,
        expectedScope: scopeA,
        expectedTarget: noteToken,
        format: 'json',
        arxivId: PAPER
      })
      .then(
        () => 'opened',
        (error: Error) => error.message
      )
  }

  const expectBlocked = async (snapshot: ReaderConfigSnapshot) => {
    expect(snapshot).toMatchObject({ status: 'unavailable', sourceScope: null })
    expect(snapshot.detail).toMatch(/replaced|re-confirm/iu)
    const read = await service.readReport({ kind: 'daily', date: DATE })
    expect(read).toMatchObject({ sourceScope: null, result: null })
    await expect(service.getState()).rejects.toThrow(/re-confirm/iu)
    await expect(service.getState(scopeA)).rejects.toThrow(/re-confirm/iu)
    await expect(
      service.updateState({ expectedScope: scopeA, change: { arxivId: PAPER, read: true } })
    ).rejects.toThrow(/re-confirm/iu)
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: DATE,
        expectedScope: scopeA,
        expectedTarget: noteToken,
        format: 'json',
        arxivId: PAPER
      })
    ).rejects.toThrow(/re-confirm/iu)
    expect(openExternal).not.toHaveBeenCalled()
  }
  return {
    db,
    repository,
    service,
    settings,
    path,
    dirB,
    dirC,
    scopeA,
    committed,
    fsCalls,
    hold,
    holdRead,
    holdRealpath,
    openExternal,
    startOld,
    failOtherwise: () => {
      otherFailure = true
    },
    replaceWith,
    title,
    expectBlocked,
    overrideIdentity: (next: typeof identityOverride) => {
      identityOverride = next
    }
  }
}

describe('ReaderService folder replacement needs explicit confirmation', () => {
  it.each(['reader-custom', 'wiki-custom', 'env'] as const)(
    'refuses a %s folder first seen as replaced by a format-only save, then trusts only the confirmed one',
    async (origin) => {
      const f = await setup(origin)
      await f.replaceWith(f.dirB)

      const saved = await f.service.saveSettings({ ...f.settings, format: 'markdown' })
      expect(saved.settings.format).toBe('markdown')
      expect(saved.effectiveRoot).toBe(f.path)
      await f.expectBlocked(saved)
      expect(saved.rootConfirmationToken).toMatch(/^[a-f0-9]{64}$/u)

      const again = await f.service.saveSettings(f.settings)
      await f.expectBlocked(again)
      expect(again.rootConfirmationToken).not.toBe(saved.rootConfirmationToken)

      f.committed.mockClear()
      const confirmed = await f.service.confirmRoot(again.rootConfirmationToken)
      expect(confirmed).toMatchObject({ status: 'ready', origin, settings: f.settings })
      expect(confirmed.rootConfirmationAccepted).toBe(true)
      expect(confirmed).not.toHaveProperty('rootConfirmationToken')
      expect(confirmed.sourceScope).not.toBe(f.scopeA)
      expect(f.committed).toHaveBeenCalledTimes(1)
      expect(await f.title()).toBe('Source B')
      expect((await f.service.getState(confirmed.sourceScope!)).state.papers).toEqual([])
      expect(f.repository.getReaderState(f.scopeA).papers[0]?.notes).toEqual(['A only'])
      expect(f.db.serialize().includes(again.rootConfirmationToken!)).toBe(false)
      for (const plain of [await f.service.getConfig(), await f.service.saveSettings(f.settings)]) {
        expect(plain.status).toBe('ready')
        expect(plain).not.toHaveProperty('rootConfirmationAccepted')
      }
    }
  )

  it('keeps the first trust through disable, reconnect, other folders, and inherited Wiki use', async () => {
    const f = await setup()
    const other = await makeRoot()
    await f.service.saveSettings({ ...f.settings, enabled: false })
    await f.replaceWith(f.dirB)
    f.fsCalls.length = 0
    expect((await f.service.getConfig()).status).toBe('disabled')
    expect(f.fsCalls).toEqual([])
    await f.expectBlocked(await f.service.saveSettings(f.settings))
    expect((await f.service.saveSettings({ ...f.settings, root: other })).status).toBe('ready')
    await f.expectBlocked(await f.service.saveSettings(f.settings))
    f.repository.saveLlmWikiVaultPath(f.path)
    f.service.notifyExternalSourceChanged()
    await f.expectBlocked(await f.service.saveSettings({ ...f.settings, root: null }))
  })

  it('keeps one prompt valid across read-only rechecks of the same folder', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const first = await f.service.getConfig()
    await f.expectBlocked(first)
    const second = await f.service.getConfig()
    expect(second.rootConfirmationToken).toBe(first.rootConfirmationToken)
    expect((await f.service.confirmRoot(first.rootConfirmationToken)).status).toBe('ready')
  })

  it('rejects a prompt for B once a third folder is in place, before or during confirmation', async () => {
    const f = await setup()
    const parkedA = await f.replaceWith(f.dirB)
    const promptB = (await f.service.getConfig()).rootConfirmationToken
    const parkedB = await f.replaceWith(f.dirC)
    const promptC = await f.service.confirmRoot(promptB)
    await f.expectBlocked(promptC)
    expect(promptC.rootConfirmationToken).not.toBe(promptB)
    expect(promptC.detail).toMatch(/was not accepted/iu)
    expect(f.committed).not.toHaveBeenCalled()

    // C passes preflight, then B returns to the path before the native walk of the confirmation.
    const held = f.hold()
    const confirming = f.service.confirmRoot(promptC.rootConfirmationToken)
    await held.entered
    const parkedC = await f.replaceWith(parkedB)
    held.release()
    await f.expectBlocked(await confirming)
    expect(f.committed).not.toHaveBeenCalled()

    // The original folder needs no confirmation, and seeing it voids the older prompt.
    const stale = (await f.service.getConfig()).rootConfirmationToken
    await f.replaceWith(parkedA)
    const restored = await f.service.confirmRoot(stale)
    expect(restored).toMatchObject({ status: 'ready', sourceScope: f.scopeA })
    expect(restored).not.toHaveProperty('rootConfirmationAccepted')
    expect(f.committed).not.toHaveBeenCalled()
    await f.replaceWith(parkedC)
    await f.expectBlocked(await f.service.confirmRoot(stale))
  })

  it('voids the B prompt when another window has already observed C', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const promptB = (await f.service.getConfig()).rootConfirmationToken
    const parkedB = await f.replaceWith(f.dirC)
    await f.service.readReport({ kind: 'daily', date: DATE })
    await f.replaceWith(parkedB)
    await f.expectBlocked(await f.service.confirmRoot(promptB))
  })

  it.each([
    'config sees C',
    'read sees C',
    'preflight sees C',
    'config sees A',
    'folder is missing',
    'verification fails',
    'verification throws'
  ] as const)('voids a running B confirmation when %s, even if B is back', async (kind) => {
    const f = await setup()
    const parkedA = await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    const held = f.hold()
    const confirming = f.service.confirmRoot(token)
    await held.entered

    let settleObserver = async () => {}
    if (kind === 'folder is missing') {
      const away = `${parkedA}-away`
      await rename(f.path, away)
      expect((await f.service.getConfig()).status).toBe('unavailable')
      await rename(away, f.path)
    } else if (kind === 'verification fails' || kind === 'verification throws') {
      f.overrideIdentity(() => {
        if (kind === 'verification throws') throw new Error(`native failure at ${f.path}`)
        return null
      })
      const failed = await f.service.getConfig()
      expect(failed).toMatchObject({ status: 'unavailable', sourceScope: null })
      expect(failed.detail).not.toContain(f.path)
      f.overrideIdentity(null)
    } else {
      const parkedB = await f.replaceWith(kind === 'config sees A' ? parkedA : f.dirC)
      if (kind === 'preflight sees C') {
        const observing = f.hold()
        const observer = f.service.getConfig()
        await observing.entered
        settleObserver = async () => {
          observing.release()
          await observer
        }
      } else if (kind === 'read sees C') {
        await f.service.readReport({ kind: 'daily', date: DATE })
      } else {
        const observed = await f.service.getConfig()
        expect(observed.status).toBe(kind === 'config sees A' ? 'ready' : 'unavailable')
      }
      await f.replaceWith(parkedB)
    }

    held.release()
    const refused = await confirming
    expect(f.committed).not.toHaveBeenCalled()
    expect(refused).not.toHaveProperty('rootConfirmationAccepted')
    expect(refused.detail).toMatch(/was not accepted/iu)
    await f.expectBlocked(refused)
    await settleObserver()

    const prompt = (await f.service.getConfig()).rootConfirmationToken
    expect(prompt).not.toBe(token)
    expect(await f.service.confirmRoot(prompt)).toMatchObject({
      status: 'ready',
      rootConfirmationAccepted: true
    })
    expect(f.committed).toHaveBeenCalledTimes(1)
    expect(await f.title()).toBe('Source B')
  })

  it.each(['read', 'handoff'] as const)(
    'voids a running B confirmation when an older %s of A reports another folder',
    async (kind) => {
      const f = await setup()
      const oldHeld = f.holdRead('before')
      const old = f.startOld(kind)
      await oldHeld.entered
      await f.replaceWith(f.dirB)
      const token = (await f.service.getConfig()).rootConfirmationToken
      const held = f.hold()
      const confirming = f.service.confirmRoot(token)
      await held.entered

      const parkedB = await f.replaceWith(f.dirC)
      oldHeld.release()
      expect(await old).toMatch(/replaced with a different folder/iu)
      await f.replaceWith(parkedB)
      held.release()

      const refused = await confirming
      expect(f.committed).not.toHaveBeenCalled()
      expect(refused).not.toHaveProperty('rootConfirmationAccepted')
      expect(refused.detail).toMatch(/was not accepted/iu)
      expect(refused.rootConfirmationToken).not.toBe(token)
      await f.expectBlocked(refused)
      expect(await f.service.confirmRoot(refused.rootConfirmationToken)).toMatchObject({
        status: 'ready',
        rootConfirmationAccepted: true
      })
      expect(f.committed).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['read', 'handoff'] as const)(
    'ignores a late folder change reported by a %s from older settings',
    async (kind) => {
      const f = await setup()
      const checking = f.hold('after')
      const old = f.startOld(kind)
      await checking.entered
      await f.replaceWith(f.dirB)
      // The old request really observes the replacement, but reports it only after a save.
      const oldHeld = f.holdRead()
      checking.release()
      await oldHeld.entered
      const token = (await f.service.saveSettings(f.settings)).rootConfirmationToken
      f.committed.mockClear()
      const held = f.hold()
      const confirming = f.service.confirmRoot(token)
      await held.entered
      oldHeld.release()
      expect(await old).toMatch(/source changed|configuration changed/iu)
      held.release()
      expect(await confirming).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
      expect(f.committed).toHaveBeenCalledTimes(1)
      expect(f.openExternal).not.toHaveBeenCalled()
    }
  )

  it.each(['read', 'handoff'] as const)(
    'keeps a running B confirmation when an older %s fails for another reason',
    async (kind) => {
      const f = await setup()
      const oldHeld = f.holdRead('before')
      const old = f.startOld(kind)
      await oldHeld.entered
      await f.replaceWith(f.dirB)
      const token = (await f.service.getConfig()).rootConfirmationToken
      const held = f.hold()
      const confirming = f.service.confirmRoot(token)
      await held.entered
      f.failOtherwise()
      oldHeld.release()
      expect(await old).toMatch(/could not be read|could not be verified/iu)
      held.release()
      expect(await confirming).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
      expect(f.committed).toHaveBeenCalledTimes(1)
    }
  )

  describe.each(['running confirmation', 'unused prompt'] as const)('with a %s for B', (stage) => {
    it.each(['C', 'A', 'B'] as const)(
      'acts on %s as soon as another check has its identity, before realpath returns',
      async (seen) => {
        const f = await setup()
        const parkedA = await f.replaceWith(f.dirB)
        const token = (await f.service.getConfig()).rootConfirmationToken
        const held = f.hold()
        let confirming = stage === 'running confirmation' ? f.service.confirmRoot(token) : null
        if (confirming) await held.entered

        const parkedB = seen === 'B' ? null : await f.replaceWith(seen === 'C' ? f.dirC : parkedA)
        const slow = f.holdRealpath()
        const observing = f.service.getConfig()
        await slow.entered
        if (parkedB) await f.replaceWith(parkedB)
        confirming ??= f.service.confirmRoot(token)
        held.release()
        const result = await confirming

        if (seen === 'B') {
          expect(result).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
          expect(f.committed).toHaveBeenCalledTimes(1)
        } else {
          expect(f.committed).not.toHaveBeenCalled()
          expect(result).not.toHaveProperty('rootConfirmationAccepted')
          expect(result.detail).toMatch(/was not accepted/iu)
          expect(result.rootConfirmationToken).not.toBe(token)
          await f.expectBlocked(result)
        }
        slow.release()
        expect(await observing).toMatchObject({ status: 'unavailable', sourceScope: null })
      }
    )
  })

  it.each(['reader-custom', 'wiki-custom', 'env'] as const)(
    'voids B before realpath returns when the %s path is not written in normal form',
    async (origin) => {
      const f = await setup(origin, (root) => ` /.${root.replaceAll('/', '//')}/./ `)
      await f.replaceWith(f.dirB)
      const prompt = await f.service.getConfig()
      expect(prompt.effectiveRoot).toBe(f.path)
      const held = f.hold()
      const confirming = f.service.confirmRoot(prompt.rootConfirmationToken)
      await held.entered
      const parkedB = await f.replaceWith(f.dirC)
      const slow = f.holdRealpath()
      const observing = f.service.getConfig()
      await slow.entered
      await f.replaceWith(parkedB)
      held.release()
      const refused = await confirming
      slow.release()
      await observing
      expect(f.committed).not.toHaveBeenCalled()
      expect(refused).toMatchObject({ status: 'unavailable', sourceScope: null })
    }
  )

  it('replaces the B prompt when one check saw C before B returned', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const promptB = (await f.service.getConfig()).rootConfirmationToken
    const parkedB = await f.replaceWith(f.dirC)
    const held = f.hold()
    const checking = f.service.getConfig()
    await held.entered
    await f.replaceWith(parkedB)
    held.release()
    const moved = await checking
    expect(moved.rootConfirmationToken).not.toBe(promptB)
    await f.expectBlocked(await f.service.confirmRoot(promptB))
    expect(f.committed).not.toHaveBeenCalled()
  })

  it('keeps a running B confirmation valid across read-only checks of the same B', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    const held = f.hold()
    const confirming = f.service.confirmRoot(token)
    await held.entered
    await f.expectBlocked(await f.service.getConfig())
    held.release()
    expect(await confirming).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
    expect(f.committed).toHaveBeenCalledTimes(1)
  })

  it('gives the receipt only to the confirmation that moved the trust', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    const held = f.hold('after')
    const slow = f.service.confirmRoot(token)
    await held.entered
    const repeated = (await f.service.getConfig()).rootConfirmationToken
    const winner = await f.service.confirmRoot(repeated)
    expect(winner).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
    held.release()
    const late = await slow
    expect(late).toMatchObject({ status: 'ready', sourceScope: winner.sourceScope })
    expect(late).not.toHaveProperty('rootConfirmationAccepted')
    expect(f.committed).toHaveBeenCalledTimes(1)
  })

  it('accepts a token once under concurrency and never replays it', async () => {
    const f = await setup()
    const parkedA = await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    const held = f.hold('after')
    const first = f.service.confirmRoot(token)
    await held.entered
    const second = await f.service.confirmRoot(token)
    await f.expectBlocked(second)
    held.release()
    expect(await first).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
    expect(f.committed).toHaveBeenCalledTimes(1)

    // The prompt minted beside the running confirmation belongs to an old generation.
    await f.replaceWith(parkedA)
    for (const replay of [token, second.rootConfirmationToken]) {
      await f.expectBlocked(await f.service.confirmRoot(replay))
    }
    expect(f.committed).toHaveBeenCalledTimes(1)
  })

  it('settles overlapping confirmations of one folder on the ready source', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    const results = await Promise.all([f.service.confirmRoot(token), f.service.confirmRoot(token)])
    expect(results[0]).toMatchObject({ status: 'ready', rootConfirmationAccepted: true })
    expect(results[1]).not.toHaveProperty('rootConfirmationAccepted')
    expect(f.committed).toHaveBeenCalledTimes(1)
    expect((await f.service.getConfig()).sourceScope).toBe(results[0].sourceScope)
  })

  it.each(['save', 'disable', 'switch', 'wiki'] as const)(
    'drops a confirmation overtaken by %s and returns the current source',
    async (kind) => {
      const f = await setup(kind === 'wiki' ? 'wiki-custom' : 'reader-custom')
      const other = await makeRoot()
      await f.replaceWith(f.dirB)
      const token = (await f.service.getConfig()).rootConfirmationToken
      const held = f.hold('after')
      const confirming = f.service.confirmRoot(token)
      await held.entered
      if (kind === 'wiki') {
        f.repository.saveLlmWikiVaultPath(other)
        f.service.notifyExternalSourceChanged()
      } else {
        await f.service.saveSettings(
          kind === 'save'
            ? { ...f.settings, format: 'json' }
            : kind === 'disable'
              ? { ...f.settings, enabled: false }
              : { ...f.settings, root: other }
        )
      }
      held.release()
      const result = await confirming
      expect(result).not.toHaveProperty('rootConfirmationAccepted')
      expect(f.committed).toHaveBeenCalledTimes(1)
      if (kind === 'save') await f.expectBlocked(result)
      else if (kind === 'disable') expect(result.status).toBe('disabled')
      else expect(result).toMatchObject({ status: 'ready', effectiveRoot: other })

      if (kind === 'wiki') f.repository.saveLlmWikiVaultPath(f.path)
      await f.expectBlocked(await f.service.saveSettings(f.settings))
    }
  )

  it('grants nothing when verification fails and offers a new prompt on retry', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    f.overrideIdentity(() => null)
    const failed = await f.service.confirmRoot(token)
    expect(failed).toMatchObject({ status: 'unavailable', sourceScope: null })
    expect(failed).not.toHaveProperty('rootConfirmationToken')
    f.overrideIdentity(null)
    const retry = await f.service.confirmRoot(token)
    await f.expectBlocked(retry)
    expect((await f.service.confirmRoot(retry.rootConfirmationToken)).status).toBe('ready')
  })

  it('expires an unused prompt when the source settings change', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken
    f.service.notifyExternalSourceChanged()
    f.committed.mockClear()
    const refused = await f.service.confirmRoot(token)
    await f.expectBlocked(refused)
    expect(refused.rootConfirmationToken).not.toBe(token)
    expect(f.committed).not.toHaveBeenCalled()
  })

  it.each(['checking', 'read'] as const)(
    'discards A when B is confirmed after A was %s',
    async (step) => {
      const f = await setup()
      const held = step === 'read' ? f.holdRead() : f.hold('after')
      const oldRead = f.service.readReport({ kind: 'daily', date: DATE })
      await held.entered
      await f.replaceWith(f.dirB)
      const token = (await f.service.getConfig()).rootConfirmationToken
      expect((await f.service.confirmRoot(token)).status).toBe('ready')
      held.release()
      expect(await oldRead).toMatchObject({ sourceScope: null, result: null })
    }
  )

  it('asks for confirmation when the very first check already sees a replacement', async () => {
    const f = await setup()
    const fresh = await makeRoot()
    f.overrideIdentity(() => '1:1')
    const raced = await f.service.saveSettings({ ...f.settings, root: fresh })
    expect(raced).toMatchObject({ status: 'unavailable', sourceScope: null })
    f.overrideIdentity(null)
    const stable = await f.service.saveSettings({ ...f.settings, root: fresh })
    expect(stable.status).toBe('unavailable')
    expect((await f.service.confirmRoot(stable.rootConfirmationToken)).status).toBe('ready')
  })

  it('offers no prompt while the trusted folder is moving back into place', async () => {
    const f = await setup()
    const trustedId = await confirmReportRootIdentity(f.path)
    const parkedA = await f.replaceWith(f.dirB)
    f.overrideIdentity(() => trustedId)
    const moving = await f.service.getConfig()
    expect(moving).toMatchObject({ status: 'unavailable', sourceScope: null })
    expect(moving).not.toHaveProperty('rootConfirmationToken')
    f.overrideIdentity(null)
    await f.replaceWith(parkedA)
    expect((await f.service.getConfig()).sourceScope).toBe(f.scopeA)
  })

  it('rejects malformed tokens before touching the folder', async () => {
    const f = await setup()
    await f.replaceWith(f.dirB)
    const token = (await f.service.getConfig()).rootConfirmationToken!
    f.fsCalls.length = 0
    for (const bad of [
      undefined,
      null,
      true,
      f.path,
      token.toUpperCase() + 'A',
      [token],
      { token }
    ])
      await expect(f.service.confirmRoot(bad)).rejects.toThrow()
    expect(f.fsCalls).toEqual([])
    expect((await f.service.confirmRoot(token)).status).toBe('ready')
  })
})
