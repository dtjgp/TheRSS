import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reportReaderResultSchema } from '../../shared/reportReader'
import {
  openVerifiedReportTarget,
  openVerifiedReportTargetWith,
  readReport,
  ReportTargetError
} from './reportReader'
import { loadNativeReportIo, type ReportIo } from './reportReaderFiles'
import {
  CURRENT_NOTES,
  cleanupRoots,
  dailyFile,
  dailyJson,
  dailyMarkdown,
  jsonPaper,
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
  type IoEvent
} from './reportReaderIo.fixtures'

// End-to-end handoff behavior uses the production native binding; a missing binding fails here.
afterEach(cleanupRoots)

const A = '2612.00001'
const DATE = '2026-12-21'
const TOKEN = /^[0-9a-f]{64}$/u
const active = () => true

function native(): ReportIo {
  const io = loadNativeReportIo()
  expect(io, 'the therss-fsat native binding must be built for this test').not.toBeNull()
  return io!
}

async function fixture() {
  const root = await makeRoot()
  await put(root, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(A)]))
  await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A))
  const query = { kind: 'daily', date: DATE, format: 'markdown', arxivId: A } as const
  const read = await readReport(root, query)
  expect(read.noteToken).toMatch(TOKEN)
  return { root, query, read }
}

describe('report reader target tokens', () => {
  it('issues opaque edition and note tokens only for verified targets', async () => {
    const { root, read } = await fixture()
    expect(read.editionToken).toMatch(TOKEN)
    expect(read.noteToken).not.toBe(read.editionToken)
    expect(JSON.stringify(read)).not.toContain(root)
    expect(reportReaderResultSchema.safeParse(read).success).toBe(true)
    const noNote = await readReport(root, { kind: 'daily', date: DATE, arxivId: '2612.00009' })
    expect(noNote.editionToken).toMatch(TOKEN)
    expect(noNote.noteToken).toBeUndefined()
    expect((await readReport(root, { kind: 'daily', date: '2026-12-01' })).editionToken).toBe(
      undefined
    )
    await put(root, dailyFile('2026-12-02'), 'no frontmatter')
    expect((await readReport(root, { kind: 'daily', date: '2026-12-02' })).editionToken).toBe(
      undefined
    )
  })

  it('changes the token when the content, identity, or edition changes', async () => {
    const { root, query, read } = await fixture()
    expect((await readReport(root, query)).noteToken).toBe(read.noteToken)
    await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A, '', 'edited'))
    const edited = await readReport(root, query)
    expect(edited.noteToken).toMatch(TOKEN)
    expect(edited.noteToken).not.toBe(read.noteToken)
    await put(root, `${CURRENT_NOTES}/Copy.md`, l1Note(A, '', 'edited'))
    await rename(join(root, CURRENT_NOTES, 'Copy.md'), join(root, CURRENT_NOTES, 'N.md'))
    expect((await readReport(root, query)).noteToken).not.toBe(edited.noteToken)
    expect((await readReport(root, { ...query, format: 'json' })).editionToken).toBeUndefined()
    await put(root, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(A)]))
    const fromJson = await readReport(root, { ...query, format: 'json' })
    expect(fromJson.editionToken).toMatch(TOKEN)
    expect(fromJson.editionToken).not.toBe(read.editionToken)
  })
})

describe('openVerifiedReportTarget', () => {
  it('opens the exact verified note or edition through the trusted callback', async () => {
    const { root, query, read } = await fixture()
    const opened: string[] = []
    await openVerifiedReportTarget(root, query, read.noteToken!, active, (path) => {
      opened.push(path)
    })
    const editionQuery = { kind: query.kind, date: query.date, format: query.format }
    await openVerifiedReportTarget(root, editionQuery, read.editionToken!, active, async (path) => {
      opened.push(path)
    })
    expect(opened).toEqual([join(root, CURRENT_NOTES, 'N.md'), join(root, dailyFile(DATE))])
  })

  it('requires an exact date, a concrete format, a token, and the matching target kind', async () => {
    const { root, query, read } = await fixture()
    const callback = vi.fn()
    const editionQuery = { kind: query.kind, date: query.date, format: query.format }
    const refused: Array<[unknown, string, string]> = [
      [{ ...query, date: undefined }, read.noteToken!, 'invalid'],
      [{ ...query, format: 'auto' }, read.noteToken!, 'invalid'],
      [{ ...query, format: undefined }, read.noteToken!, 'invalid'],
      [{ ...query, extra: 1 }, read.noteToken!, 'invalid'],
      [query, 'not-a-token', 'invalid'],
      [query, read.noteToken!.toUpperCase(), 'invalid'],
      [query, read.editionToken!, 'stale'],
      [editionQuery, read.noteToken!, 'stale'],
      [{ ...query, arxivId: '2612.00009' }, read.noteToken!, 'stale']
    ]
    for (const [candidate, token, reason] of refused) {
      const attempt = openVerifiedReportTarget(root, candidate as never, token, active, callback)
      await expect(attempt).rejects.toBeInstanceOf(ReportTargetError)
      await expect(attempt).rejects.toMatchObject({ reason })
    }
    expect(callback).not.toHaveBeenCalled()
  })

  it('refuses a same-ID note that replaced the verified target', async () => {
    const { root, query, read } = await fixture()
    await put(root, `${CURRENT_NOTES}/Copy.md`, l1Note(A))
    await rename(join(root, CURRENT_NOTES, 'Copy.md'), join(root, CURRENT_NOTES, 'N.md'))
    const callback = vi.fn()
    const attempt = openVerifiedReportTarget(root, query, read.noteToken!, active, callback)
    await expect(attempt).rejects.toMatchObject({ reason: 'stale' })
    expect(callback).not.toHaveBeenCalled()
  })

  it('refuses a target when a second same-ID note appears during the handoff', async () => {
    const { root, query } = await fixture()
    const other = join(root, CURRENT_NOTES, 'Other')
    await mkdir(other)
    const fresh = await readReport(root, query)
    expect(fresh.noteToken).toMatch(TOKEN)
    let otherFd: number | null = null
    let created = false
    const sim = simulateIo({
      inner: native(),
      after: async (event) => {
        if (event.op === 'openAt' && event.name === 'Other') otherFd = event.handle
        if (created || event.op !== 'listAt' || event.handle !== otherFd) return
        created = true
        await writeFile(join(other, 'Dup.md'), l1Note(A))
      }
    })
    const callback = vi.fn()
    await expect(
      openVerifiedReportTargetWith(sim.io, root, query, fresh.noteToken!, sim.isActive, callback)
    ).rejects.toMatchObject({ reason: 'stale' })
    expect(created).toBe(true)
    expect(callback).not.toHaveBeenCalled()
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('closes a substituted target unread before the callback', async () => {
    const { root, query, read } = await fixture()
    const target = join(root, CURRENT_NOTES, 'N.md')
    const counting = simulateIo({ inner: native() })
    const opened = vi.fn()
    await openVerifiedReportTargetWith(counting.io, root, query, read.noteToken!, active, opened)
    expect(opened).toHaveBeenCalledTimes(1)
    const opens = counting.events.filter(({ op, name }) => op === 'openAt' && name === 'N.md')
    let seen = 0
    let substituted: IoEvent | null = null
    const sim = simulateIo({
      inner: native(),
      before: async (event) => {
        // Substitute immediately before the final revalidation opens the target.
        if (event.op !== 'openAt' || event.name !== 'N.md' || ++seen !== opens.length) return
        substituted = event
        await put(root, `${CURRENT_NOTES}/Copy.md`, l1Note(A))
        await rename(join(root, CURRENT_NOTES, 'Copy.md'), target)
      }
    })
    const callback = vi.fn()
    await expect(
      openVerifiedReportTargetWith(sim.io, root, query, read.noteToken!, sim.isActive, callback)
    ).rejects.toMatchObject({ reason: 'stale' })
    expect(substituted).not.toBeNull()
    expect(handleUse(sim, substituted!)).toEqual({ contentReads: 0, closed: true })
    expect(callback).not.toHaveBeenCalled()
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('stops without file operations or a callback for a superseded request', async () => {
    const { root, query, read } = await fixture()
    const callback = vi.fn()
    const idle = simulateIo({ inner: native() })
    idle.cancel()
    await expect(
      openVerifiedReportTargetWith(idle.io, root, query, read.noteToken!, idle.isActive, callback)
    ).rejects.toMatchObject({ reason: 'inactive' })
    expect(idle.events).toEqual([])
    for (const trigger of ['openAt', 'fstat', 'read'] as const) {
      let seen = 0
      const sim = simulateIo({
        inner: native(),
        before: ({ op }, simulation) => {
          if (op === trigger && ++seen === 6) simulation.cancel()
        }
      })
      await expect(
        openVerifiedReportTargetWith(sim.io, root, query, read.noteToken!, sim.isActive, callback)
      ).rejects.toMatchObject({ reason: 'inactive' })
      expect({ trigger, after: operationsAfterCancel(sim) }).toEqual({ trigger, after: [] })
      expect(leakedDescriptors(sim)).toEqual([])
    }
    expect(callback).not.toHaveBeenCalled()
  })

  it('checks that the request is still active immediately before the callback', async () => {
    const { root, query, read } = await fixture()
    let checks = 0
    const counting = () => {
      checks += 1
      return true
    }
    const callback = vi.fn()
    await openVerifiedReportTarget(root, query, read.noteToken!, counting, callback)
    expect(callback).toHaveBeenCalledTimes(1)
    let remaining = checks - 1
    const lastCheckFails = () => remaining-- > 0
    await expect(
      openVerifiedReportTarget(root, query, read.noteToken!, lastCheckFails, callback)
    ).rejects.toMatchObject({ reason: 'inactive' })
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('reports an unavailable binding without opening anything', async () => {
    const callback = vi.fn()
    await expect(
      openVerifiedReportTargetWith(
        null,
        '/tmp',
        { kind: 'daily', date: DATE, format: 'markdown' },
        'a'.repeat(64),
        active,
        callback
      )
    ).rejects.toMatchObject({ reason: 'unavailable' })
    expect(callback).not.toHaveBeenCalled()
  })
})
