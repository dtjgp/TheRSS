import { link, lstat, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reportReaderResultSchema } from '../../shared/reportReader'
import {
  confirmReportRootIdentity,
  confirmReportRootIdentityWith,
  isReportRootChanged,
  openVerifiedReportTargetWith,
  readReport,
  readReportWith
} from './reportReader'
import {
  CURRENT_NOTES,
  cleanupRoots,
  dailyFile,
  dailyMarkdown,
  l1Note,
  makeRoot,
  paperBlock,
  put
} from './reportReader.fixtures'
import {
  handleUse,
  leakedDescriptors,
  operationsAfterCancel,
  simulateIo,
  type IoEvent,
  type SimulatedIo
} from './reportReaderIo.fixtures'

// Root pinning, hard links and the final pre-handoff recheck, on the production native binding.
afterEach(cleanupRoots)

const A = '2612.00001'
const OUT = '2612.09999'
const DATE = '2026-12-21'
const TOKEN = /^[0-9a-f]{64}$/u
const NOTE_QUERY = { kind: 'daily', date: DATE, format: 'markdown', arxivId: A } as const
const EDITION_QUERY = { kind: 'daily', date: DATE, format: 'markdown' } as const

/** A root two levels below a disposable base, plus a same-shaped outside tree beside it. */
async function nested() {
  const base = await makeRoot()
  const root = join(base, 'parent', 'vault')
  await put(root, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(A)]))
  await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A))
  const alt = join(base, 'alt', 'vault')
  await put(alt, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(OUT, 'OUTSIDE paper')]))
  await put(alt, `${CURRENT_NOTES}/N.md`, l1Note(A, '', 'OUTSIDE note'))
  /** Replace the real ancestor `parent` by `alt` for good. */
  const replaceAncestor = async () => {
    await rename(join(base, 'parent'), join(base, 'parent.old'))
    await rename(join(base, 'alt'), join(base, 'parent'))
  }
  return { base, root, alt, replaceAncestor }
}

async function identityOf(path: string): Promise<string> {
  const { dev, ino } = await lstat(path, { bigint: true })
  return `${dev}:${ino}`
}

const childOps = (sim: SimulatedIo) =>
  sim.events.filter(({ op }) => op === 'openAt' || op === 'listAt' || op === 'read')

describe('confirmReportRootIdentity', () => {
  it('returns the exact decimal dev:ino of a real root and closes every handle', async () => {
    const { root } = await nested()
    expect(await confirmReportRootIdentity(root)).toBe(await identityOf(root))
    const sim = simulateIo()
    expect(await confirmReportRootIdentityWith(sim.io, root, sim.isActive)).toBe(
      await identityOf(root)
    )
    // Two independent walks from `/`, and nothing below the root.
    expect(sim.events.filter(({ op }) => op === 'openRoot')).toHaveLength(2)
    expect(childOps(sim)).toEqual([])
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('returns null for a missing, linked or relative root, no binding, or a cancelled request', async () => {
    const { base, root } = await nested()
    await symlink(root, join(base, 'linked'))
    expect(await confirmReportRootIdentity(join(base, 'missing'))).toBeNull()
    expect(await confirmReportRootIdentity(join(base, 'linked'))).toBeNull()
    expect(await confirmReportRootIdentity('relative/vault')).toBeNull()
    expect(await confirmReportRootIdentityWith(null, root)).toBeNull()
    const idle = simulateIo()
    idle.cancel()
    expect(await confirmReportRootIdentityWith(idle.io, root, idle.isActive)).toBeNull()
    expect(idle.events).toEqual([])
    const late = simulateIo({
      before: ({ op }, simulation) => {
        if (op === 'fstat') simulation.cancel()
      }
    })
    expect(await confirmReportRootIdentityWith(late.io, root, late.isActive)).toBeNull()
    expect(operationsAfterCancel(late)).toEqual([])
    expect(leakedDescriptors(late)).toEqual([])
  })

  it('returns null when the two walks reach different objects', async () => {
    const { root, replaceAncestor } = await nested()
    let swapped = false
    const sim = simulateIo({
      after: async ({ op }) => {
        if (op !== 'openRoot' || swapped) return
        swapped = true
        await replaceAncestor()
      }
    })
    expect(await confirmReportRootIdentityWith(sim.io, root, sim.isActive)).toBeNull()
    expect(leakedDescriptors(sim)).toEqual([])
  })
})

describe('root identity pinned across retries (R1)', () => {
  it('stops instead of retrying into a root that replaced the confirmed one', async () => {
    const { root, alt, replaceAncestor } = await nested()
    const outsideIdentity = await identityOf(alt)
    let swapped = false
    const opened: IoEvent[] = []
    const sim = simulateIo({
      before: async ({ op }) => {
        if (op !== 'listAt' || swapped) return
        swapped = true
        await replaceAncestor()
      },
      after: async (event, simulation) => {
        if (event.op !== 'openRoot' || event.handle === null) return
        const { dev, ino } = await simulation.inner.fstat(event.handle)
        if (`${dev}:${ino}` === outsideIdentity) opened.push(event)
      }
    })
    const result = await readReportWith(sim.io, root, NOTE_QUERY, sim.isActive)
    expect(swapped).toBe(true)
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '', dates: [] })
    expect(isReportRootChanged(result)).toBe(true)
    expect(result.editionToken).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('OUTSIDE')
    expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
    // The replacement root is reached (by the confirmation walk and the next attempt) but nothing
    // below it is opened, listed or read, and every handle to it is closed.
    expect(opened.length).toBeGreaterThan(0)
    for (const event of opened)
      expect(handleUse(sim, event)).toEqual({ contentReads: 0, closed: true })
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('refuses a handoff after the confirmed root was replaced, without opening its children', async () => {
    const { root, replaceAncestor } = await nested()
    const confirmed = (await confirmReportRootIdentity(root))!
    const read = await readReport(root, NOTE_QUERY, () => true, confirmed)
    expect(read.noteToken).toMatch(TOKEN)
    await replaceAncestor()
    expect(await identityOf(root)).not.toBe(confirmed)
    const callback = vi.fn()
    const sim = simulateIo()
    await expect(
      openVerifiedReportTargetWith(
        sim.io,
        root,
        NOTE_QUERY,
        read.noteToken!,
        sim.isActive,
        callback,
        confirmed
      )
    ).rejects.toMatchObject({ reason: 'rootChanged' })
    expect(callback).not.toHaveBeenCalled()
    expect(childOps(sim)).toEqual([])
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('rejects an unexpected root before reading anything below it', async () => {
    const { root } = await nested()
    const confirmed = await confirmReportRootIdentity(root)
    expect(confirmed).toMatch(/^\d+:\d+$/u)
    for (const expected of ['1:1', '', 'not-an-identity', `${confirmed} `]) {
      const sim = simulateIo()
      const result = await readReportWith(sim.io, root, NOTE_QUERY, sim.isActive, expected)
      expect(isReportRootChanged(result)).toBe(true)
      expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
      expect(childOps(sim)).toEqual([])
      expect(leakedDescriptors(sim)).toEqual([])
      const callback = vi.fn()
      const handoff = simulateIo()
      await expect(
        openVerifiedReportTargetWith(
          handoff.io,
          root,
          EDITION_QUERY,
          'a'.repeat(64),
          handoff.isActive,
          callback,
          expected
        )
      ).rejects.toMatchObject({ reason: 'rootChanged' })
      expect(childOps(handoff)).toEqual([])
      expect(callback).not.toHaveBeenCalled()
    }
  })

  it('still retries an ordinary change below the expected root and hands off', async () => {
    const { root } = await nested()
    const confirmed = (await confirmReportRootIdentity(root))!
    // Edit the note once, right after the first attempt has read from a handle to it.
    let edits = 0
    const noteHandles = new Set<number | null>()
    const sim = simulateIo({
      after: async ({ op, name, handle }) => {
        if (op === 'openAt' && name === 'N.md') noteHandles.add(handle)
        if (op !== 'read' || !noteHandles.has(handle) || edits > 0) return
        edits += 1
        await writeFile(join(root, `${CURRENT_NOTES}/N.md`), l1Note(A, '', 'edited once'))
      }
    })
    const result = await readReportWith(sim.io, root, NOTE_QUERY, sim.isActive, confirmed)
    expect(edits).toBe(1)
    expect(sim.events.filter(({ op }) => op === 'openRoot').length).toBeGreaterThan(3)
    expect(result).toMatchObject({ status: 'completed', note: { status: 'available' } })
    expect(isReportRootChanged(result)).toBe(false)
    expect(await readReport(root, NOTE_QUERY, () => true, confirmed)).toEqual(result)
    const opened: string[] = []
    await openVerifiedReportTargetWith(
      simulateIo().io,
      root,
      NOTE_QUERY,
      result.noteToken!,
      () => true,
      (path) => {
        opened.push(path)
      },
      confirmed
    )
    expect(opened).toEqual([join(root, CURRENT_NOTES, 'N.md')])
  })
})

describe('hard links (R1)', () => {
  const readsOf = (sim: SimulatedIo, name: string) => {
    const handles = new Set(
      sim.events.filter((e) => e.op === 'openAt' && e.name === name).map(({ handle }) => handle)
    )
    return sim.events.filter(({ op, handle }) => op === 'read' && handles.has(handle))
  }

  it('refuses a hard-linked edition without reading it', async () => {
    const { base, root } = await nested()
    await link(join(root, dailyFile(DATE)), join(base, 'second-name.md'))
    const sim = simulateIo()
    const result = await readReportWith(sim.io, root, EDITION_QUERY, sim.isActive)
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
    expect(result.editionToken).toBeUndefined()
    expect(readsOf(sim, `ArXiv_Daily_${DATE}.md`)).toEqual([])
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('treats a hard-linked note header as an incomplete scan, without reading it', async () => {
    const { base, root } = await nested()
    await put(root, `${CURRENT_NOTES}/Other.md`, l1Note('2612.00002'))
    await link(join(root, CURRENT_NOTES, 'Other.md'), join(base, 'other-name.md'))
    const sim = simulateIo()
    const result = await readReportWith(sim.io, root, NOTE_QUERY, sim.isActive)
    expect(result.status).toBe('completed')
    expect(result.note).toMatchObject({ status: 'unavailable', body: '' })
    expect(result.note?.detail).toMatch(/could not be checked/u)
    expect(result.noteToken).toBeUndefined()
    expect(readsOf(sim, 'Other.md')).toEqual([])
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('refuses a handoff once the verified note gains a second name', async () => {
    const { base, root } = await nested()
    const read = await readReport(root, NOTE_QUERY)
    expect(read.noteToken).toMatch(TOKEN)
    await link(join(root, CURRENT_NOTES, 'N.md'), join(base, 'n-second-name.md'))
    const callback = vi.fn()
    const sim = simulateIo()
    await expect(
      openVerifiedReportTargetWith(
        sim.io,
        root,
        NOTE_QUERY,
        read.noteToken!,
        sim.isActive,
        callback
      )
    ).rejects.toMatchObject({ reason: 'stale' })
    expect(callback).not.toHaveBeenCalled()
    expect(readsOf(sim, 'N.md')).toEqual([])
    expect(leakedDescriptors(sim)).toEqual([])
    await rm(join(base, 'n-second-name.md'))
    const healthy = await readReport(root, NOTE_QUERY)
    expect(healthy.note?.status).toBe('available')
  })
})

/** Events of a successful handoff, to place faults relative to its final operations. */
async function handoffTrace(root: string, token: string) {
  const sim = simulateIo()
  const callback = vi.fn()
  await openVerifiedReportTargetWith(sim.io, root, NOTE_QUERY, token, sim.isActive, callback)
  expect(callback).toHaveBeenCalledTimes(1)
  return sim.events
}

describe('final name-chain recheck before the handoff (R1)', () => {
  type Trigger = 'after-last-parent-open' | 'before-last-read' | 'after-last-read'
  type Replacement = 'directory' | 'file'

  async function retarget(trigger: Trigger, replacement: Replacement) {
    const { root } = await nested()
    const read = await readReport(root, NOTE_QUERY)
    const events = await handoffTrace(root, read.noteToken!)
    const isParent = (e: IoEvent) => e.op === 'openAt' && e.name === 'Notes'
    const parentOpens = events.filter(isParent).length
    const reads = events.filter(({ op }) => op === 'read').length
    const notes = join(root, CURRENT_NOTES)
    let parents = 0
    let readCount = 0
    let moved = false
    const move = async () => {
      if (moved) return
      moved = true
      await rename(notes, `${notes}.moved`)
      if (replacement === 'directory') await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A))
      else await writeFile(notes, 'plain file')
    }
    const sim = simulateIo({
      before: async (event) => {
        if (event.op === 'read' && ++readCount === reads && trigger === 'before-last-read')
          await move()
      },
      after: async (event) => {
        if (isParent(event) && ++parents === parentOpens && trigger === 'after-last-parent-open')
          await move()
        if (event.op === 'read' && readCount === reads && trigger === 'after-last-read')
          await move()
      }
    })
    const callback = vi.fn()
    await expect(
      openVerifiedReportTargetWith(
        sim.io,
        root,
        NOTE_QUERY,
        read.noteToken!,
        sim.isActive,
        callback
      )
    ).rejects.toMatchObject({ reason: 'stale' })
    expect({ trigger, replacement, moved }).toEqual({ trigger, replacement, moved: true })
    expect(callback).not.toHaveBeenCalled()
    expect(leakedDescriptors(sim)).toEqual([])
  }

  for (const trigger of [
    'after-last-parent-open',
    'before-last-read',
    'after-last-read'
  ] as const) {
    for (const replacement of ['directory', 'file'] as const) {
      it(`never passes a retargeted path when the parent moves ${trigger} (${replacement})`, () =>
        retarget(trigger, replacement))
    }
  }

  it('starts no further step after cancellation in the final checks and releases handles', async () => {
    const { root } = await nested()
    const read = await readReport(root, NOTE_QUERY)
    // `before` hooks see every operation except `close`, so count the same events.
    const total = (await handoffTrace(root, read.noteToken!)).filter(
      ({ op }) => op !== 'close'
    ).length
    for (let index = total - 16; index < total; index += 1) {
      let seen = 0
      let triggered = false
      const sim = simulateIo({
        before: (_event, simulation) => {
          if (seen++ !== index) return
          triggered = true
          simulation.cancel()
        }
      })
      const callback = vi.fn()
      await expect(
        openVerifiedReportTargetWith(
          sim.io,
          root,
          NOTE_QUERY,
          read.noteToken!,
          sim.isActive,
          callback
        )
      ).rejects.toMatchObject({ reason: 'inactive' })
      expect({ index, triggered }).toEqual({ index, triggered: true })
      expect({ index, after: operationsAfterCancel(sim) }).toEqual({ index, after: [] })
      expect(leakedDescriptors(sim)).toEqual([])
      expect(callback).not.toHaveBeenCalled()
    }
  })
})

describe('late same-ID notes in checked folders (R2)', () => {
  it('does not issue a unique note when a duplicate appears while files are rechecked', async () => {
    const { root } = await nested()
    await put(root, `${CURRENT_NOTES}/Z.md`, l1Note('2612.00003'))
    let roots = 0
    let created = false
    const sim = simulateIo({
      before: async (event) => {
        if (event.op === 'openRoot') roots += 1
        // The third walk is the first attempt's final verification; its per-file recheck starts
        // after every directory was already compared.
        if (roots !== 3 || created || event.op !== 'openAt' || event.name !== 'Z.md') return
        created = true
        await writeFile(join(root, CURRENT_NOTES, 'Dup.md'), l1Note(A))
      }
    })
    const result = await readReportWith(sim.io, root, NOTE_QUERY, sim.isActive)
    expect(created).toBe(true)
    expect(result.note?.status).toBe('ambiguous')
    expect(result.noteToken).toBeUndefined()
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('refuses the handoff when a duplicate appears during the final revalidation', async () => {
    const { root } = await nested()
    await mkdir(join(root, CURRENT_NOTES, 'Sub'))
    const read = await readReport(root, NOTE_QUERY)
    const reads = (await handoffTrace(root, read.noteToken!)).filter(
      ({ op }) => op === 'read'
    ).length
    for (const folder of ['', '/Sub']) {
      let seen = 0
      let created = false
      const sim = simulateIo({
        before: async ({ op }) => {
          if (op !== 'read' || ++seen !== reads) return
          created = true
          await writeFile(join(root, `${CURRENT_NOTES}${folder}`, 'Dup.md'), l1Note(A))
        }
      })
      const callback = vi.fn()
      await expect(
        openVerifiedReportTargetWith(
          sim.io,
          root,
          NOTE_QUERY,
          read.noteToken!,
          sim.isActive,
          callback
        )
      ).rejects.toMatchObject({ reason: 'stale' })
      expect({ folder, created }).toEqual({ folder, created: true })
      expect(callback).not.toHaveBeenCalled()
      expect(leakedDescriptors(sim)).toEqual([])
      await rm(join(root, `${CURRENT_NOTES}${folder}`, 'Dup.md'))
    }
    const healthy = await readReport(root, NOTE_QUERY)
    expect(healthy.note?.status).toBe('available')
    expect(healthy.noteToken).toMatch(TOKEN)
  })
})
