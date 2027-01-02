import { lstat, mkdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { reportReaderResultSchema } from '../../shared/reportReader'
import { readReport, readReportWith, REPORT_READER_LIMITS } from './reportReader'
import { reportIoFromBinding } from './reportReaderFiles'
import {
  CURRENT_DAILY,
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

// Race and end-to-end cases run on the production native binding; a missing binding fails them.
afterEach(cleanupRoots)

const A = '2612.00001'
const OUT = '2612.09999'
const DATE = '2026-12-21'
const OTHER_DATE = '2026-12-25'
const EDITION = `ArXiv_Daily_${DATE}.md`

async function rootWithDaily(): Promise<string> {
  const root = await makeRoot()
  await put(root, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(A)]))
  return root
}

async function outsideTree(): Promise<string> {
  const outside = await makeRoot()
  const content = dailyMarkdown(DATE, [paperBlock(OUT, 'OUTSIDE paper')])
  await put(outside, `fake/${EDITION}`, content)
  await put(outside, `fake/ArXiv_Daily_${OTHER_DATE}.md`, content)
  return outside
}

/**
 * Replace `path` by `replacement` (a symlink, or a real directory moved into place) right before
 * matching operations, and restore it right after them. Records every handle opened meanwhile.
 */
function swapper(
  path: string,
  target: string,
  matches: (event: IoEvent) => boolean,
  options: { times?: number; asDirectory?: boolean } = {}
) {
  let swapped = false
  const opened: IoEvent[] = []
  return {
    opened,
    before: async (event: IoEvent) => {
      if (!matches(event) || opened.length >= (options.times ?? 1e9)) return
      await rename(path, `${path}.real`)
      if (options.asDirectory) await rename(target, path)
      else await symlink(target, path)
      swapped = true
      opened.push(event)
    },
    after: async (event: IoEvent, simulation: SimulatedIo) => {
      if (!swapped) return
      if (event.handle !== null && (event.op === 'openAt' || event.op === 'openRoot')) {
        const { dev, ino } = await simulation.inner.fstat(event.handle)
        identities.set(event, { dev, ino })
      }
      if (options.asDirectory) await rename(path, target)
      else await rm(path)
      await rename(`${path}.real`, path)
      swapped = false
    }
  }
}
const identities = new Map<IoEvent, { dev: bigint; ino: bigint }>()

async function identityOf(path: string) {
  const { dev, ino } = await lstat(path, { bigint: true })
  return { dev, ino }
}

describe('descriptor-bound reads (R1, native binding)', () => {
  it('opens the verified file below a swapped parent folder, never the outside file', async () => {
    const root = await rootWithDaily()
    const outside = await outsideTree()
    const folder = join(root, CURRENT_DAILY)
    const swap = swapper(
      folder,
      join(outside, 'fake'),
      (e) => e.op === 'openAt' && e.name === EDITION,
      {
        times: 1
      }
    )
    const sim = simulateIo(swap)
    const result = await readReportWith(sim.io, root, { kind: 'daily', date: DATE }, sim.isActive)
    expect(swap.opened).toHaveLength(1)
    const handle = identities.get(swap.opened[0]!)
    expect(handle).toEqual(await identityOf(join(folder, EDITION)))
    expect(JSON.stringify(result)).not.toContain('OUTSIDE')
    expect(result).toMatchObject({ status: 'completed', papers: [{ arxivId: A }] })
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('fails closed without outside data when the folder keeps moving on every attempt', async () => {
    const root = await rootWithDaily()
    const outside = await outsideTree()
    const swap = swapper(
      join(root, CURRENT_DAILY),
      join(outside, 'fake'),
      (e) => e.op === 'openAt' && e.name === EDITION
    )
    const sim = simulateIo(swap)
    const result = await readReportWith(sim.io, root, { kind: 'daily', date: DATE }, sim.isActive)
    expect(JSON.stringify(result)).not.toContain('OUTSIDE')
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
    expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('lists the verified folder object even when its path is swapped before listing', async () => {
    const root = await rootWithDaily()
    const outside = await outsideTree()
    const swap = swapper(
      join(root, CURRENT_DAILY),
      join(outside, 'fake'),
      (e) => e.op === 'listAt',
      {
        times: 1
      }
    )
    const sim = simulateIo(swap)
    const result = await readReportWith(sim.io, root, { kind: 'daily' }, sim.isActive)
    expect(swap.opened).toHaveLength(1)
    expect(result.dates).toEqual([DATE])
    expect(JSON.stringify(result)).not.toContain('OUTSIDE')
  })

  it('keeps reading the pinned root when the root path is swapped mid-request', async () => {
    const root = await rootWithDaily()
    const outside = await makeRoot()
    await put(outside, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(OUT, 'OUTSIDE paper')]))
    const swap = swapper(root, outside, (e) => e.op === 'openAt' && e.name === EDITION, {
      times: 1
    })
    const sim = simulateIo(swap)
    const result = await readReportWith(sim.io, root, { kind: 'daily', date: DATE }, sim.isActive)
    expect(JSON.stringify(result)).not.toContain('OUTSIDE')
    expect(result).toMatchObject({ status: 'completed', papers: [{ arxivId: A }] })
  })

  it('refuses a linked ancestor and detects a restored real-directory ancestor swap', async () => {
    const base = await makeRoot()
    const root = join(base, 'vault')
    await put(root, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(A)]))
    const outsideBase = await makeRoot()
    await put(
      join(outsideBase, 'vault'),
      dailyFile(DATE),
      dailyMarkdown(DATE, [paperBlock(OUT, 'OUTSIDE paper')])
    )
    const linked = swapper(base, outsideBase, (e) => e.op === 'openRoot')
    const viaLink = simulateIo(linked)
    const refused = await readReportWith(viaLink.io, root, { kind: 'daily' }, viaLink.isActive)
    expect(refused).toMatchObject({ status: 'unavailable', papers: [] })
    expect(JSON.stringify(refused)).not.toContain('OUTSIDE')
    const moved = swapper(base, outsideBase, (e) => e.op === 'openRoot', {
      times: 1,
      asDirectory: true
    })
    const viaMove = simulateIo(moved)
    const restored = await readReportWith(viaMove.io, root, { kind: 'daily' }, viaMove.isActive)
    expect(moved.opened).toHaveLength(1)
    // The root opened through the swapped ancestor is the outside object; root confirmation
    // rejects it before anything below it is opened, listed, or read, and its handle is closed.
    const swappedRoot = moved.opened[0]!
    expect(identities.get(swappedRoot)).toEqual(await identityOf(join(outsideBase, 'vault')))
    expect(handleUse(viaMove, swappedRoot)).toEqual({ contentReads: 0, closed: true })
    expect(JSON.stringify(restored)).not.toContain('OUTSIDE')
    expect(restored).toMatchObject({ status: 'completed', papers: [{ arxivId: A }] })
    expect(leakedDescriptors(viaMove)).toEqual([])
  })

  it('changes the target token for a same-timestamp replacement or in-place edit', async () => {
    const root = await rootWithDaily()
    const notePath = join(root, CURRENT_NOTES, 'N.md')
    await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A, '', 'alpha'))
    const stamp = new Date('2026-12-20T10:00:00Z')
    await utimes(notePath, stamp, stamp)
    const query = { kind: 'daily', arxivId: A } as const
    const first = await readReport(root, query)
    expect(first.noteToken).toMatch(/^[0-9a-f]{64}$/u)
    await put(root, `${CURRENT_NOTES}/Copy.md`, l1Note(A, '', 'alpha'))
    await utimes(join(root, CURRENT_NOTES, 'Copy.md'), stamp, stamp)
    await rename(join(root, CURRENT_NOTES, 'Copy.md'), notePath)
    const replaced = await readReport(root, query)
    expect(replaced.note?.body).toBe(first.note?.body)
    expect(replaced.noteToken).not.toBe(first.noteToken)
    await writeFile(notePath, l1Note(A, '', 'omega'))
    await utimes(notePath, stamp, stamp)
    const edited = await readReport(root, query)
    expect(edited.noteToken).not.toBe(replaced.noteToken)
  })

  it('enforces the folder entry limit and closes every descriptor', async () => {
    const root = await rootWithDaily()
    await Promise.all(
      Array.from({ length: REPORT_READER_LIMITS.dirEntries }, (_, index) =>
        writeFile(join(root, CURRENT_DAILY, `extra-${index}.txt`), '')
      )
    )
    const sim = simulateIo()
    const result = await readReportWith(sim.io, root, { kind: 'daily' }, sim.isActive)
    expect(result).toMatchObject({ status: 'unavailable', dates: [], papers: [] })
    expect(leakedDescriptors(sim)).toEqual([])
  })
})

describe('complete files and headers (R2)', () => {
  it('reads to EOF through short reads and returns the same projection', async () => {
    const root = await rootWithDaily()
    await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A, '', 'Tail '.repeat(5_000)))
    const expected = await readReport(root, { kind: 'daily', arxivId: A })
    const sim = simulateIo({ chunk: 7 })
    const result = await readReportWith(sim.io, root, { kind: 'daily', arxivId: A }, sim.isActive)
    expect(result.note?.status).toBe('available')
    expect(result.note?.body).toContain('Tail Tail')
    expect(result).toEqual(expected)
    expect(sim.events.filter(({ op }) => op === 'read').length).toBeGreaterThan(100)
    expect(leakedDescriptors(sim)).toEqual([])
  })

  it('treats oversized, unterminated, or undecodable note headers as an incomplete scan', async () => {
    const cases: Array<[string, string | Buffer]> = [
      [
        'oversized',
        `---\ntitle: x\npad: ${'p'.repeat(REPORT_READER_LIMITS.headerBytes)}\narxiv_id: '${A}'\n---\nbody`
      ],
      ['unterminated', `---\narxiv_id: '${A}'\ntitle: never closed\n`],
      [
        'undecodable',
        Buffer.concat([
          Buffer.from(`---\narxiv_id: '${A}'\nx: `),
          Buffer.from([0xff]),
          Buffer.from('\n---\n')
        ])
      ]
    ]
    for (const [name, content] of cases) {
      const root = await rootWithDaily()
      await put(root, `${CURRENT_NOTES}/Real.md`, l1Note(A))
      await put(root, `${CURRENT_NOTES}/${name}.md`, content)
      const result = await readReport(root, { kind: 'daily', arxivId: A })
      expect({ name, status: result.note?.status }).toEqual({ name, status: 'unavailable' })
      expect(result.note?.detail).toMatch(/could not be checked/u)
      expect(result.noteToken).toBeUndefined()
    }
  })

  it('accepts complete headers, headers cut inside a multibyte character, and files without one', async () => {
    const root = await rootWithDaily()
    const multibyte = `---\narxiv_id: '${A}'\n---\n${'é'.repeat(REPORT_READER_LIMITS.headerBytes)}`
    await put(root, `${CURRENT_NOTES}/Real.md`, multibyte)
    await put(root, `${CURRENT_NOTES}/Plain.md`, '# Just text\n\nNo frontmatter here.')
    await put(root, `${CURRENT_NOTES}/Open.md`, '---\ntitle: unrelated and unterminated\n')
    const result = await readReport(root, { kind: 'daily', arxivId: A })
    expect(result.note).toMatchObject({ status: 'available', arxivId: A })
    expect(result.note?.body.length).toBe(REPORT_READER_LIMITS.headerBytes)
  })

  it('does not issue a verified note when the scan is incomplete but one note matches', async () => {
    const root = await rootWithDaily()
    await put(root, `${CURRENT_NOTES}/Real.md`, l1Note(A))
    await put(root, 'elsewhere.md', l1Note(A))
    await symlink(join(root, 'elsewhere.md'), join(root, CURRENT_NOTES, 'Linked.md'))
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('unavailable')
    const explicit = await makeRoot()
    await put(
      explicit,
      dailyFile(DATE),
      dailyMarkdown(DATE, [paperBlock(A, 'T', `- L1: [[${CURRENT_NOTES}/Real]]`)])
    )
    await put(explicit, `${CURRENT_NOTES}/Real.md`, l1Note(A))
    await mkdir(join(explicit, CURRENT_NOTES, 'a/b/c/d/e/f/g'), { recursive: true })
    await put(explicit, `${CURRENT_NOTES}/a/b/c/d/e/f/g/Deep.md`, l1Note(A))
    expect((await readReport(explicit, { kind: 'daily', arxivId: A })).note?.status).toBe(
      'unavailable'
    )
  })

  it('rejects a note that is modified while it is read', async () => {
    const root = await rootWithDaily()
    await put(root, `${CURRENT_NOTES}/N.md`, l1Note(A))
    let writes = 0
    const sim = simulateIo({
      chunk: 64,
      before: async ({ op }) => {
        if (op !== 'read') return
        writes += 1
        await writeFile(join(root, CURRENT_NOTES, 'N.md'), l1Note(A, '', `changed ${writes}`))
      }
    })
    const result = await readReportWith(sim.io, root, { kind: 'daily', arxivId: A }, sim.isActive)
    expect(writes).toBeGreaterThan(0)
    expect(result.note?.status).not.toBe('available')
    expect(JSON.stringify(result)).not.toContain('changed ')
    expect(leakedDescriptors(sim)).toEqual([])
  })
})

describe('superseded requests (R3)', () => {
  it('performs no file operation when the request is already inactive', async () => {
    const root = await rootWithDaily()
    const sim = simulateIo()
    sim.cancel()
    const result = await readReportWith(sim.io, root, { kind: 'daily', arxivId: A }, sim.isActive)
    expect(sim.events).toEqual([])
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
    expect(result.detail).toMatch(/superseded/u)
    expect(result.editionToken).toBeUndefined()
  })

  it('starts no further operation after cancellation in the middle of a note scan', async () => {
    const root = await rootWithDaily()
    for (let index = 0; index < 60; index += 1) {
      const id = `2612.1${String(index).padStart(4, '0')}`
      await put(root, `${CURRENT_NOTES}/Batch/N${index}.md`, l1Note(id))
    }
    let opens = 0
    const sim = simulateIo({
      before: ({ op, name }, simulation) => {
        if (op === 'openAt' && name?.startsWith('N') && ++opens === 20) simulation.cancel()
      }
    })
    const result = await readReportWith(sim.io, root, { kind: 'daily', arxivId: A }, sim.isActive)
    expect(opens).toBe(20)
    expect(operationsAfterCancel(sim)).toEqual([])
    expect(leakedDescriptors(sim)).toEqual([])
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
    expect(result.note?.body ?? '').toBe('')
  })

  it('stops after root opening, listing, or a read when cancelled there', async () => {
    for (const trigger of ['openRoot', 'listAt', 'read'] as const) {
      const root = await rootWithDaily()
      const sim = simulateIo({
        before: ({ op }, simulation) => {
          if (op === trigger) simulation.cancel()
        }
      })
      const result = await readReportWith(sim.io, root, { kind: 'daily' }, sim.isActive)
      expect({ trigger, after: operationsAfterCancel(sim) }).toEqual({ trigger, after: [] })
      expect(leakedDescriptors(sim)).toEqual([])
      expect(result.status).toBe('unavailable')
    }
  })
})

describe('native binding validation', () => {
  const good = {
    interfaceVersion: 1,
    openRoot: () => 3,
    openAt: () => 4,
    listAt: () => [{ name: 'a.md', type: 'file' }]
  }

  it('rejects a missing, incompatible, or incomplete binding', async () => {
    for (const binding of [
      null,
      {},
      { ...good, interfaceVersion: 2 },
      { ...good, openAt: undefined },
      { ...good, listAt: 'x' }
    ]) {
      expect(reportIoFromBinding(binding)).toBeNull()
    }
    const result = await readReportWith(null, '/tmp', { kind: 'daily', arxivId: A })
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
    expect(result.detail).toMatch(/not available in this build/u)
    expect(result.note?.status).toBe('unavailable')
  })

  it('validates every value the binding returns', async () => {
    const io = reportIoFromBinding({
      ...good,
      openRoot: async () => -1,
      listAt: async () => [{ name: '../escape', type: 'file' }]
    })!
    await expect(io.openRoot('/tmp')).rejects.toMatchObject({ reason: 'unsafe' })
    await expect(io.listAt(3, 10)).rejects.toMatchObject({ reason: 'unsafe' })
    await expect(io.openAt(3, 'a/b', 'file')).rejects.toMatchObject({ reason: 'unsafe' })
    const odd = reportIoFromBinding({ ...good, listAt: () => [{ name: 'x', type: 'socket' }] })!
    await expect(odd.listAt(3, 10)).rejects.toMatchObject({ reason: 'unsafe' })
    const many = reportIoFromBinding({
      ...good,
      listAt: () => Array.from({ length: 5 }, (_, index) => ({ name: `f${index}`, type: 'file' }))
    })!
    await expect(many.listAt(3, 3)).rejects.toMatchObject({ reason: 'unsafe' })
    expect(await reportIoFromBinding(good)!.openAt(3, 'a.md', 'file')).toBe(4)
  })
})
