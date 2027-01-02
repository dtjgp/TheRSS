import { afterEach, describe, expect, it } from 'vitest'
import type { ReportReaderQuery } from '../../shared/reportReader'
import { openVerifiedReportTarget, readReport } from './reportReader'
import {
  CURRENT_NOTES,
  arxivLink,
  cleanupRoots,
  dailyFile,
  dailyJson,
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
 * Text past a reader limit is refused as an edition, but what it says against a note still counts.
 * Most cases also run at or below the limit, where the outcome must be the same.
 */

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const C = '2612.00003'
const WEEK = '2026-12-20'
const DAY = '2026-12-15'
const LATER = '2026-12-17'
const ALPHA = `${CURRENT_NOTES}/Alpha.md`
const OUTSIDE = '[[../../Elsewhere/Alpha]]'
const WEEKLY: ReportReaderQuery = {
  kind: 'weekly',
  date: WEEK,
  arxivId: A,
  includeDailyReferences: true
}
const OFF: ReportReaderQuery = { ...WEEKLY, includeDailyReferences: false }

async function vault(): Promise<string> {
  const root = await makeRoot()
  await put(root, ALPHA, l1Note(A))
  return root
}

const names = (amount: number, prefix = 'N') =>
  Array.from({ length: amount }, (_, index) => `[[${prefix}${index}]]`)
const abs = (id: string) => `https://arxiv.org/abs/${id}`
const ids = (amount: number) =>
  Array.from({ length: amount }, (_, index) => `2612.${10_000 + index}`)
/** A record line that is refused as a whole and names one more note last. */
const refusedLine = (amount: number, last = '[[Alpha]]') =>
  `- Note: ${[...names(amount - 1), last].join(' ')} · Record: [[raw/papers/records/X.pdf]]`
const ownLines = (amount: number, last = '[[Alpha]]') =>
  [...names(amount - 1), last].map((name) => `- L1: ${name}`).join('\n')

const exported = (...papers: Array<Record<string, unknown>>) =>
  JSON.stringify({
    schemaVersion: 1,
    kind: 'weekly',
    source: 'arxiv',
    date: WEEK,
    coverageStart: '2026-12-14',
    coverageEnd: WEEK,
    runStatus: 'completed',
    selected: papers.length,
    scanned: null,
    papers: papers.map((paper) => ({ ...paper, sourceDate: null }))
  })

/** A supplement table; a row with fewer than four cells ends early and is refused. */
const wide = (...rows: string[]) =>
  `| arXiv | 论文 | 分数 | 补录理由 |\n|---|---|---|---|\n${rows.join('\n')}\n`
const broken = (id: string, notes: readonly string[]) => `| ${abs(id)} | ${notes.join(' ')} | 8 |`
const clean = (id: string, note: string) => `| ${arxivLink(id)} | ${note} | 8 | Late |`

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

const REFUSED = { available: false, body: false, token: false, opened: [], error: 'stale' }
const OPENED = { available: true, body: true, token: true, opened: [ALPHA], error: null }

describe('a daily entry past its note limit stays evidence against notes', () => {
  const daily = (root: string, date: string, ...blocks: string[]) =>
    put(root, dailyFile(date), dailyMarkdown(date, blocks))
  const LINES: Array<[string, (amount: number, last?: string) => string]> = [
    ['refused record line', refusedLine],
    ['one note per line', ownLines]
  ]

  it('refuses the note of the paper itself', async () => {
    for (const [name, lines] of LINES)
      for (const amount of [49, 50, 51, 400]) {
        const root = await vault()
        await daily(root, LATER, paperBlock(A, 'One', '- L1: [[Alpha]]'))
        await daily(root, DAY, paperBlock(A, 'One', lines(amount)))
        for (const body of ['Read [[Alpha]].', supplementTable(`| ${arxivLink(A)} | — | r |`)]) {
          await put(root, weeklyFile(WEEK), researchLog(body))
          const actual = await outcome(root, WEEKLY)
          expect({ name, amount, body, actual }).toEqual({ name, amount, body, actual: REFUSED })
        }
      }
  })

  it('refuses a note that the entry of another paper names, and only that note', async () => {
    for (const [name, lines] of LINES)
      for (const amount of [50, 51, 400])
        for (const [last, expected] of [
          ['[[Alpha]]', REFUSED],
          [`[[${CURRENT_NOTES}/Alpha]]`, REFUSED],
          ['[[Other]]', OPENED]
        ] as const) {
          const root = await vault()
          await daily(root, LATER, paperBlock(A, 'One', '- L1: [[Alpha]]'))
          await daily(root, DAY, paperBlock(B, 'Two', lines(amount, last)))
          for (const body of ['Read [[Alpha]].', wide(clean(A, '[[Alpha]]'))]) {
            await put(root, weeklyFile(WEEK), researchLog(body))
            const actual = await outcome(root, WEEKLY)
            const input = { name, amount, last, body }
            expect({ ...input, actual }).toEqual({ ...input, actual: expected })
          }
        }
  })

  it('keeps the refusal beside a daily export and through a weekly export', async () => {
    for (const amount of [50, 51])
      for (const papers of [[jsonPaper(A)], [jsonPaper(A, { notePath: ALPHA }), jsonPaper(B)]]) {
        const root = await vault()
        await daily(root, LATER, paperBlock(A, 'One', '- L1: [[Alpha]]'))
        await daily(root, DAY, paperBlock(A, 'One', refusedLine(amount)))
        await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, papers))
        await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
        for (const format of ['auto', 'markdown'] as const)
          expect(await outcome(root, { ...WEEKLY, format })).toEqual(REFUSED)
        await put(root, weeklyFile(WEEK, 'json'), exported(jsonPaper(A)))
        expect(await outcome(root, WEEKLY)).toEqual(REFUSED)
      }
  })

  it('keeps the refusals of the other entries of the same digest', async () => {
    const root = await vault()
    await daily(root, LATER, paperBlock(A, 'One', '- L1: [[Alpha]]'))
    const other = paperBlock(C, 'Three', refusedLine(51, '[[Other]]'))
    await daily(root, DAY, paperBlock(A, 'One', `- L1: ${OUTSIDE}`), other)
    await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
    expect(await outcome(root, WEEKLY)).toEqual(REFUSED)
  })

  it('never identifies a note from it, reads it only when enabled, and recovers', async () => {
    const root = await vault()
    const legal = paperBlock(A, 'One', '- L1: [[Alpha]]')
    await daily(root, DAY, legal, paperBlock(C, 'Three', refusedLine(51, '[[Other]]')))
    await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
    expect(await readReport(root, WEEKLY)).toMatchObject({ status: 'partial', papers: [] })
    await daily(root, DAY, legal, paperBlock(C, 'Three', refusedLine(51)))
    await put(root, weeklyFile(WEEK), researchLog(wide(clean(A, '[[Alpha]]'))))
    expect(await outcome(root, WEEKLY)).toEqual(REFUSED)
    expect(await outcome(root, OFF)).toEqual(OPENED)
    await daily(root, DAY, legal)
    expect(await outcome(root, WEEKLY)).toEqual(OPENED)
  })
})

describe('a weekly digest past its limits keeps its refusals beside an export', () => {
  const week = (root: string, body: string) => put(root, weeklyFile(WEEK), researchLog(body))
  async function withExport(...papers: Array<Record<string, unknown>>) {
    const root = await vault()
    await put(root, weeklyFile(WEEK, 'json'), exported(...papers))
    return root
  }

  it('refuses a paper whose incomplete rows name too many notes, together or at once', async () => {
    for (const sizes of [[1_999], [2_000], [2_001], [900, 900, 200], [900, 900, 201], [4_000, 5]])
      for (const notePath of [null, ALPHA]) {
        const root = await withExport(jsonPaper(A, { notePath }))
        const rows = sizes.map((size, index) => broken(A, names(size, `R${index}_`)))
        const legal = clean(A, '[[Alpha]]')
        for (const listed of [rows, [legal, ...rows], [...rows, legal]]) {
          await week(root, wide(...listed))
          const actual = await outcome(root, OFF)
          expect({ sizes, notePath, actual }).toEqual({ sizes, notePath, actual: REFUSED })
        }
      }
  })

  it('counts every paper an incomplete row may mean', async () => {
    for (const others of [19, 20, 40]) {
      const root = await withExport(jsonPaper(A))
      const papers = [...ids(others), A].map(abs).join(' ')
      await week(root, wide(`| ${papers} | ${names(100).join(' ')} | 8 |`))
      expect({ others, actual: await outcome(root, OFF) }).toEqual({ others, actual: REFUSED })
    }
  })

  it('refuses a note that incomplete rows of another paper name, and only that note', async () => {
    for (const size of [1_000, 2_000, 4_000])
      for (const [last, expected] of [
        ['[[Alpha]]', REFUSED],
        ['[[Other]]', OPENED]
      ] as const) {
        const root = await withExport(jsonPaper(A), jsonPaper(B))
        const rows = [broken(B, names(size)), broken(C, [last])]
        const legal = clean(A, '[[Alpha]]')
        for (const listed of [
          [legal, ...rows],
          [...rows, legal]
        ]) {
          await week(root, wide(...listed))
          const actual = await outcome(root, OFF)
          expect({ size, last, actual }).toEqual({ size, last, actual: expected })
        }
      }
  })

  it('keeps the designations of a digest with too many links or papers', async () => {
    const links = names(2_001).join(' ')
    const rows = ids(201).map((id, index) => clean(id, `[[P${index}]]`))
    for (const [note, expected] of [
      ['[[Alpha]]', OPENED],
      [OUTSIDE, REFUSED],
      ['[[Gamma]]', REFUSED]
    ] as const) {
      const root = await withExport(jsonPaper(A))
      const own = clean(A, note)
      for (const body of [`${wide(own)}\n${links}`, wide(own, ...rows), wide(...rows, own)]) {
        await week(root, body)
        expect({ note, actual: await outcome(root, OFF) }).toEqual({ note, actual: expected })
      }
    }
  })

  it('still asks the daily editions, when they are enabled', async () => {
    const root = await withExport(jsonPaper(A))
    const block = paperBlock(A, 'One', `- L1: ${OUTSIDE}`)
    await put(root, dailyFile(DAY), dailyMarkdown(DAY, [block]))
    await week(root, `${wide(clean(A, '[[Alpha]]'))}\n${names(2_001).join(' ')}`)
    expect(await outcome(root, WEEKLY)).toEqual(REFUSED)
    expect(await outcome(root, OFF)).toEqual(OPENED)
  })

  it('stays invalid when it is read itself, and recovers with a legal digest', async () => {
    const root = await withExport(jsonPaper(A))
    await week(root, wide(broken(A, names(2_001))))
    const direct = await readReport(root, { ...OFF, format: 'markdown' })
    expect(direct).toMatchObject({ status: 'invalid', papers: [], body: '' })
    expect(direct.noteToken).toBeUndefined()
    expect(await outcome(root, OFF)).toEqual(REFUSED)
    await week(root, wide(clean(A, '[[Alpha]]')))
    expect(await outcome(root, OFF)).toEqual(OPENED)
  })

  it('keeps the refusals of an ordinary weekly digest too', async () => {
    const digest = (rows: readonly string[]) =>
      `---\ntype: weekly\nsource: arxiv\ndate: ${WEEK}\n---\n# Week\n\n` +
      `| Paper | 笔记 |\n|---|---|\n${rows.join('\n')}\n`
    const row = (id: string, note: string) => `| ${arxivLink(id)} | ${note} |`
    const repeated = (amount: number) => Array.from({ length: amount }, () => B)
    for (const [note, expected] of [
      ['[[Alpha]]', OPENED],
      ['[[../../Elsewhere/Alpha\\|a]]', REFUSED]
    ] as const)
      for (const others of [ids(199), ids(200), repeated(1_999), repeated(2_000)]) {
        const root = await withExport(jsonPaper(A))
        const rows = others.map((id) => row(id, '—'))
        const own = row(A, note)
        for (const listed of [
          [own, ...rows],
          [...rows, own]
        ]) {
          await put(root, weeklyFile(WEEK), digest(listed))
          const input = { note, others: others.length }
          const actual = await outcome(root, OFF)
          expect({ ...input, actual }).toEqual({ ...input, actual: expected })
        }
      }
  })

  it('stays quick and refuses for the largest hostile digests', async () => {
    const many = ids(120).map(abs).join(' ')
    const dense = `| ${abs(A)} ${many} | ${names(400).join(' ')} | 8 |`
    const shared = Array.from({ length: 11_000 }, () => clean(B, '[[Alpha]]'))
    const own = broken(A, ['[[Alpha]]'])
    const bodies = [
      wide(...Array.from({ length: 120 }, () => dense)),
      wide(broken(A, names(90_000))),
      wide(own, ...shared),
      `${wide(own)}\n${'|\n'.repeat(400_000)}`
    ]
    for (const [index, body] of bodies.entries()) {
      expect(Buffer.byteLength(body)).toBeLessThan(1_040_000)
      const root = await withExport(jsonPaper(A))
      await week(root, body)
      const start = performance.now()
      expect({ index, actual: await outcome(root, OFF) }).toEqual({ index, actual: REFUSED })
      expect(performance.now() - start).toBeLessThan(5_000)
    }
  })
})
