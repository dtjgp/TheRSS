import { afterEach, describe, expect, it } from 'vitest'
import type { ReportReaderQuery } from '../../shared/reportReader'
import { openVerifiedReportTarget, readReport } from './reportReader'
import {
  CURRENT_NOTES,
  arxivLink,
  cleanupRoots,
  dailyFile,
  dailyMarkdown,
  jsonPaper,
  l1Note,
  makeRoot,
  paperBlock,
  put,
  researchLog,
  supplementTable,
  weeklyFile
} from './reportReader.fixtures'

/**
 * The week gives A no note, so A's note is found only at the end, by its exported path or its arXiv
 * ID. Whatever refused text of another paper names that note must be asked then, at any size.
 */

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const WEEK = '2026-12-20'
const DAY = '2026-12-15'
const ALPHA = `${CURRENT_NOTES}/Alpha.md`
const ON: ReportReaderQuery = {
  kind: 'weekly',
  date: WEEK,
  arxivId: A,
  includeDailyReferences: true
}
const OFF: ReportReaderQuery = { ...ON, includeDailyReferences: false }
const REFUSED = { available: false, body: false, token: false, opened: [], error: 'stale' }
const OPENED = { available: true, body: true, token: true, opened: [ALPHA], error: null }

const names = (amount: number) => Array.from({ length: amount }, (_, index) => `[[N${index}]]`)
/** `amount` distinct names, one of them `shared`, at either end. */
const sharing = (amount: number, shared: string, first: boolean) =>
  first ? [shared, ...names(amount - 1)] : [...names(amount - 1), shared]
const blank = supplementTable(`| ${arxivLink(A)} | — | r |`)
/** A second supplement table whose only row ends early. */
const refusedTable = (id: string, notes: readonly string[]) =>
  '| arXiv | 论文 | 分数 | 补录理由 |\n|---|---|---|---|\n' +
  `| https://arxiv.org/abs/${id} | ${notes.join(' ')} | 8 |\n`
const recordLine = (notes: readonly string[]) =>
  `- Note: ${notes.join(' ')} · Record: [[raw/papers/records/X.pdf]]`
const ownLines = (notes: readonly string[]) => notes.map((note) => `- L1: ${note}`).join('\n')

const exported = (notePath: string | null) =>
  JSON.stringify({
    schemaVersion: 1,
    kind: 'weekly',
    source: 'arxiv',
    date: WEEK,
    coverageStart: '2026-12-14',
    coverageEnd: WEEK,
    runStatus: 'completed',
    selected: 1,
    scanned: null,
    papers: [{ ...jsonPaper(A, { notePath }), sourceDate: null }]
  })

/** Alpha is A's only note; `notePath` undefined leaves the week without an export. */
async function vault(notePath?: string | null): Promise<string> {
  const root = await makeRoot()
  await put(root, ALPHA, l1Note(A))
  await put(root, `${CURRENT_NOTES}/Beta.md`, l1Note(B))
  await put(root, `${CURRENT_NOTES}/Other/Gamma.md`, l1Note('2612.00009'))
  if (notePath !== undefined) await put(root, weeklyFile(WEEK, 'json'), exported(notePath))
  await put(root, weeklyFile(WEEK), researchLog(blank))
  return root
}
const daily = (root: string, id: string, lines: string) =>
  put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(id, 'Entry', lines)]))
const week = (root: string, body: string) => put(root, weeklyFile(WEEK), researchLog(body))

async function outcome(root: string, query: ReportReaderQuery) {
  const result = await readReport(root, query)
  const opened: string[] = []
  const error = await openVerifiedReportTarget(
    root,
    { ...query, format: result.format === 'json-v1' ? 'json' : 'markdown' },
    result.noteToken ?? 'a'.repeat(64),
    () => true,
    (path) => void opened.push(path.slice(root.length + 1))
  ).then(
    () => null,
    (reason: { reason?: string }) => reason.reason
  )
  return {
    available: result.note?.status === 'available',
    body: Boolean(result.note?.body),
    token: Boolean(result.noteToken),
    opened,
    error
  }
}

const SHARED = [
  ['[[Alpha]]', REFUSED],
  [`[[${CURRENT_NOTES}/Alpha]]`, REFUSED],
  [`[[${CURRENT_NOTES}/Other/Alpha]]`, OPENED],
  ['[[Beta]]', OPENED]
] as const

describe('a note found last is checked against every refusal', () => {
  for (const notePath of [undefined, null, ALPHA])
    it(`asks refused daily entries of another paper, ${notePath === undefined ? 'no export' : notePath ? 'exported path' : 'export'}`, async () => {
      for (const [shared, expected] of SHARED) {
        const root = await vault(notePath)
        for (const lines of [recordLine, ownLines])
          for (const amount of [2, 50, 51, 300])
            for (const first of [true, false]) {
              await daily(root, B, lines(sharing(amount, shared, first)))
              const input = { notePath, shared, lines: lines.name, amount, first }
              const actual = await outcome(root, ON)
              expect({ ...input, actual }).toEqual({ ...input, actual: expected })
            }
        // Daily references are off: nothing is read from the daily folder.
        expect(await outcome(root, OFF)).toEqual(OPENED)
      }
    })

  for (const notePath of [undefined, null, ALPHA])
    it(`asks refused supplement rows of another paper, ${notePath === undefined ? 'no export' : notePath ? 'exported path' : 'export'}`, async () => {
      for (const [shared, expected] of SHARED) {
        const root = await vault(notePath)
        // Past the limit the digest itself is invalid; only an export can still list the paper.
        for (const amount of notePath === undefined ? [2, 1_999] : [2, 1_999, 2_000, 2_001, 5_000])
          for (const first of [true, false]) {
            const row = refusedTable(B, sharing(amount, shared, first))
            for (const body of [`${blank}\n${row}`, `${row}\n${blank}`]) {
              await week(root, body)
              const input = { notePath, shared, amount, first }
              const actual = await outcome(root, OFF)
              expect({ ...input, actual }).toEqual({ ...input, actual: expected })
            }
          }
      }
    })

  it('refuses for the same paper too, and recovers with legal text', async () => {
    for (const notePath of [null, ALPHA]) {
      const root = await vault(notePath)
      expect(await outcome(root, ON)).toEqual(OPENED)
      for (const amount of [50, 51]) {
        await daily(root, A, recordLine(sharing(amount, '[[Alpha]]', true)))
        expect(await outcome(root, ON)).toEqual(REFUSED)
      }
      await daily(root, A, '- L1: [[Alpha]]')
      expect(await outcome(root, ON)).toEqual(OPENED)
      for (const amount of [2_000, 2_001]) {
        await week(root, `${blank}\n${refusedTable(A, sharing(amount, '[[Alpha]]', true))}`)
        expect(await outcome(root, ON)).toEqual(REFUSED)
      }
      await week(root, blank)
      expect(await outcome(root, ON)).toEqual(OPENED)
    }
  })

  it('never identifies a note from a refusal', async () => {
    const root = await vault()
    for (const amount of [50, 51]) {
      await daily(root, A, recordLine(sharing(amount, '[[Alpha]]', true)))
      await week(root, 'Read [[Alpha]].')
      expect((await readReport(root, ON)).papers).toEqual([])
    }
    await week(root, `Read [[Alpha]].\n\n${refusedTable(A, ['[[Alpha]]', '[[N]]'])}`)
    expect((await readReport(root, OFF)).papers).toEqual([])
  })
})

describe('a labelled line without one usable note still disputes every note it names', () => {
  const oneLine = (notes: readonly string[]) => `- L1: ${notes.join(' ')}`
  const rowLine = (notes: readonly string[]) => `| Paper note | ${notes.join(' ')} |`
  const EXPORTS = [
    ['no export', undefined],
    ['export', null],
    ['exported path', ALPHA]
  ] as const

  it.each(EXPORTS)('asks one line with several notes, %s', async (_, notePath) => {
    for (const [shared, expected] of SHARED) {
      const root = await vault(notePath)
      for (const lines of [oneLine, rowLine])
        for (const amount of [2, 50, 51, 52, 300])
          for (const first of [true, false]) {
            await daily(root, B, lines(sharing(amount, shared, first)))
            const input = { shared, lines: lines.name, amount, first }
            const actual = await outcome(root, ON)
            expect({ ...input, actual }).toEqual({ ...input, actual: expected })
          }
      expect(await outcome(root, OFF)).toEqual(OPENED)
    }
  })

  it.each(EXPORTS)('asks it before or after legal lines at the limit, %s', async (_, notePath) => {
    for (const [shared, expected] of SHARED) {
      const root = await vault(notePath)
      for (const amount of [1, 49, 50, 51])
        for (const line of [`- L1: ${shared} [[N0]]`, `- L1: [[N0]] ${shared}`])
          for (const lines of [
            [ownLines(names(amount)), line],
            [line, ownLines(names(amount))]
          ]) {
            await daily(root, B, lines.join('\n'))
            const input = { shared, amount, line }
            const actual = await outcome(root, ON)
            expect({ ...input, actual }).toEqual({ ...input, actual: expected })
          }
    }
  })

  it('asks a line that mixes usable notes with unusable links', async () => {
    const outside = '[[../../Elsewhere/Topic]]'
    for (const [shared, expected] of SHARED) {
      const root = await vault(null)
      for (const value of [
        `${shared} ${outside}`,
        `${outside} ${shared}`,
        `${shared} [t](../../Elsewhere/Topic.md)`,
        `${shared} [t](<../../Notes/Topic.md)`,
        `${shared} [[Gamma`,
        `${shared} [[N0]] · Record: [[raw/papers/records/X]]`,
        `${shared} · Record: [[raw/papers/records/X]] · [[N0]]`
      ])
        for (const extra of ['', `\n${ownLines(names(51))}`]) {
          await daily(root, B, `- L1: ${value}${extra}`)
          const input = { value, extra: extra.length }
          const actual = await outcome(root, ON)
          expect({ ...input, actual }).toEqual({ ...input, actual: expected })
        }
    }
  })

  it('leaves mentions, repeated names and other papers alone', async () => {
    const root = await vault(null)
    for (const lines of [
      '- Compare: [[Alpha]] [[N0]]',
      `${ownLines(names(51))}\n- Compare: [[Alpha]] [[N0]]`,
      '- L1: [[Beta]] [[Beta]]',
      '- L1: [[Beta]] [web](https://example.org/Alpha)'
    ]) {
      await daily(root, B, lines)
      expect({ lines, actual: await outcome(root, ON) }).toEqual({ lines, actual: OPENED })
    }
    for (const lines of [
      '- L1: [[Alpha]] [[Alpha]]',
      `- L1: [[Alpha]] [[${CURRENT_NOTES}/Alpha|a]]`,
      '- L1: [[Alpha]]\n- Note: [[Alpha#Method]]'
    ]) {
      await daily(root, A, lines)
      expect({ lines, actual: await outcome(root, ON) }).toEqual({ lines, actual: OPENED })
    }
  })

  it('never identifies a note from such a line, and recovers with legal text', async () => {
    const root = await vault(null)
    await daily(root, A, '- L1: [[Alpha]] [[N0]]')
    expect(await outcome(root, ON)).toEqual(REFUSED)
    await week(root, 'Read [[Alpha]].')
    const direct = await readReport(root, { ...ON, format: 'markdown' })
    expect(direct).toMatchObject({ status: 'partial', papers: [] })
    await week(root, blank)
    await daily(root, B, '- L1: [[Alpha]] [[N0]]')
    expect(await outcome(root, ON)).toEqual(REFUSED)
    await daily(root, B, '- L1: [[Beta]]')
    expect(await outcome(root, ON)).toEqual(OPENED)
  })
})

describe('wide supplement tables', () => {
  it('reads short rows without visiting every header column', async () => {
    const root = await vault(null)
    const columns = 8_000
    const wide =
      `| ${'arXiv | '.repeat(columns)}笔记 | 补录理由 |\n|${'---|'.repeat(columns + 2)}\n` +
      '| x |\n'.repeat(10_000)
    for (const before of ['', refusedTable(A, names(2_001))]) {
      await week(root, `${blank}\n${before}\n${wide}`)
      const start = performance.now()
      const result = await readReport(root, OFF)
      expect(performance.now() - start).toBeLessThan(1_500)
      expect(result.note?.status).toBe(before ? 'unavailable' : 'available')
    }
  }, 60_000)

  it('still reads each identity and note column that a row reaches', async () => {
    const root = await vault(null)
    const header = '| arXiv | arXiv | 笔记 | 笔记 | 补录理由 |\n|---|---|---|---|---|\n'
    const id = (paper: string) => `https://arxiv.org/abs/${paper}`
    for (const [row, expected] of [
      [`| ${id(B)} | ${id(A)} |`, REFUSED],
      [`| x | ${id(B)} | — | [[Alpha]] | r |`, REFUSED],
      [`| x | ${id(B)} | [[Alpha]] |`, REFUSED],
      [`| x | ${id(B)} | — | — | [[Alpha]] |`, OPENED],
      ['| x | y | — | [[Alpha]] | r |', OPENED]
    ] as const) {
      await week(root, `${blank}\n${header}${row}\n`)
      expect({ row, actual: await outcome(root, OFF) }).toEqual({ row, actual: expected })
    }
  })
})
