import { afterEach, describe, expect, it } from 'vitest'
import { reportReaderResultSchema, type ReportReaderQuery } from '../../shared/reportReader'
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

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const WEEK = '2026-12-20'
const DAY = '2026-12-15'
const DECOY = `${CURRENT_NOTES}/Decoy.md`
const WEEKLY: ReportReaderQuery = { kind: 'weekly', date: WEEK, includeDailyReferences: true }

/** A vault whose notes folder holds one legitimate note claiming A, which nothing references. */
async function decoyRoot(): Promise<string> {
  const root = await makeRoot()
  await put(root, DECOY, l1Note(A))
  return root
}

async function read(root: string, query: ReportReaderQuery) {
  const result = await readReport(root, query)
  expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
  return result
}

/** Try the handoff the UI would make: with the issued token, or any token when none was issued. */
async function handoff(root: string, query: ReportReaderQuery, format: string | null, token = '') {
  const opened: string[] = []
  const target = token || 'a'.repeat(64)
  const concrete = { ...query, format: format === 'json-v1' ? 'json' : 'markdown' } as const
  const error = await openVerifiedReportTarget(
    root,
    concrete,
    target,
    () => true,
    (path) => void opened.push(path.slice(root.length + 1))
  ).then(
    () => null,
    (reason: { reason?: string }) => reason.reason
  )
  return { opened, error }
}

async function expectNoNote(root: string, query: ReportReaderQuery, name: string) {
  const result = await read(root, { ...query, arxivId: A })
  const { note } = result
  const sent = await handoff(root, { ...query, arxivId: A }, result.format, result.noteToken)
  expect({
    name,
    listed: result.papers.some(({ arxivId }) => arxivId === A),
    available: note?.status === 'available',
    body: note?.body,
    token: result.noteToken,
    ...sent
  }).toEqual({
    name,
    listed: true,
    available: false,
    body: '',
    token: undefined,
    opened: [],
    error: 'stale'
  })
  return result
}

async function expectNote(root: string, query: ReportReaderQuery, path = DECOY) {
  const result = await read(root, { ...query, arxivId: A })
  expect(result.note).toMatchObject({ status: 'available', arxivId: A })
  const sent = await handoff(root, { ...query, arxivId: A }, result.format, result.noteToken)
  expect(sent).toEqual({ opened: [path], error: null })
}

const INVALID_CELLS: Array<[string, string]> = [
  ['outside', '[[../../Elsewhere/Alpha\\|alpha]]'],
  ['escaping the notes folder', `[[${CURRENT_NOTES}/../../Alpha\\|alpha]]`],
  ['other folder', '[[Projects/Alpha\\|alpha]]'],
  ['external', '[alpha](https://example.invalid/Alpha.md)'],
  ['two names', '[[Alpha\\|a]] [[Decoy\\|b]]'],
  ['valid beside outside', '[[Decoy\\|a]] [[../../Elsewhere/Alpha\\|b]]'],
  ['missing name', '[[Absent\\|alpha]]'],
  ['missing path', `[[${CURRENT_NOTES}/Absent\\|alpha]]`],
  ['unclosed link', '[[Decoy'],
  ['plain text', 'Decoy']
]

describe('a named note never falls back to another note with the same ID (R3)', () => {
  it('refuses invalid, outside, multiple and missing supplement notes', async () => {
    const root = await decoyRoot()
    for (const [name, cell] of INVALID_CELLS) {
      await put(
        root,
        weeklyFile(WEEK),
        researchLog(supplementTable(`| ${arxivLink(A)} | ${cell} | r |`))
      )
      for (const includeDailyReferences of [true, false])
        await expectNoNote(root, { ...WEEKLY, includeDailyReferences }, name)
    }
  })

  it('refuses a note whose identity the daily or another row disputes', async () => {
    const root = await decoyRoot()
    await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(B, 'Two', '- L1: [[Shared]]')]))
    const row = (id: string, cell: string) => `| ${arxivLink(id)} | ${cell} | r |`
    const cases: Array<[string, string[]]> = [
      ['daily disputes', [row(A, '[[Shared\\|s]]')]],
      ['rows dispute', [row(A, '[[Decoy\\|d]]'), row(B, '[[Decoy\\|d]]')]],
      ['repeated row outside', [row(A, '—'), row(A, '[[../../x\\|s]]')]],
      ['repeated row, two notes', [row(A, '[[Decoy\\|d]]'), row(A, '[[Absent\\|s]]')]]
    ]
    for (const [name, rows] of cases) {
      await put(root, weeklyFile(WEEK), researchLog(supplementTable(...rows)))
      await expectNoNote(root, WEEKLY, name)
    }
  })

  it('keeps an invalid daily reference when the supplement itself names no note', async () => {
    const root = await decoyRoot()
    await put(
      root,
      dailyFile(DAY),
      dailyMarkdown(DAY, [paperBlock(A, 'One', '- L1: [[../../Elsewhere/Alpha]]')])
    )
    await put(root, weeklyFile(WEEK), researchLog(supplementTable(`| ${arxivLink(A)} | — | r |`)))
    await expectNoNote(root, WEEKLY, 'daily outside')
  })

  it('does not replace a missing body-linked note', async () => {
    const root = await decoyRoot()
    await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(A, 'One', '- L1: [[Absent]]')]))
    await put(root, weeklyFile(WEEK), researchLog('[[Absent]]'))
    await expectNoNote(root, WEEKLY, 'body link')
  })

  it('refuses invalid labelled notes in ordinary daily and weekly digests', async () => {
    const root = await decoyRoot()
    const weekly = (body: string) =>
      `---\ntype: weekly\nsource: arxiv\ndate: ${WEEK}\n---\n# Week\n\n${body}\n`
    const lines: Array<[string, string]> = [
      ['outside', '- L1: [[../../Elsewhere/Alpha]]'],
      ['other folder', '- Note: [[Projects/Alpha]]'],
      ['relative outside', '- 笔记：[n](../../../../Alpha.md)'],
      ['file scheme', '- L1: [n](file:///tmp/Alpha.md)'],
      ['undecodable', '- L1: [n](../../Notes/%E0%A4%A.md)'],
      ['missing name', '- L1: [[Absent]]'],
      ['one missing name', '- L1: [[Decoy]] [[Absent]]'],
      ['table label', '| L1 note | [[../../Elsewhere/Alpha\\|a]] |'],
      ['unclosed', '- L1: [[Decoy'],
      ['unlabelled escape', `- See [[${CURRENT_NOTES}/../../Alpha]]`]
    ]
    for (const [name, line] of lines) {
      const block = paperBlock(A, 'One', line)
      await put(root, dailyFile(DAY), dailyMarkdown(DAY, [block]))
      await expectNoNote(root, { kind: 'daily', date: DAY }, name)
      await put(root, weeklyFile(WEEK), weekly(block))
      await expectNoNote(root, { kind: 'weekly', date: WEEK }, name)
      // The same paper listed earlier without a note must not hide the invalid reference.
      const table = `| Paper | Why |\n|---|---|\n| ${arxivLink(A)} | r |\n\n`
      await put(root, weeklyFile(WEEK), weekly(table + block))
      await expectNoNote(root, { kind: 'weekly', date: WEEK }, `${name}, repeated`)
    }
    const column = `| Paper | 笔记 |\n|---|---|\n| ${arxivLink(A)} | [[Absent|a]] |\n`
    await put(root, weeklyFile(WEEK), weekly(column))
    await expectNoNote(root, { kind: 'weekly', date: WEEK }, 'note column')
  })

  it('applies the companion digest reference and an empty JSON path in automatic mode', async () => {
    const root = await decoyRoot()
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
    for (const line of ['- L1: [[../../Elsewhere/Alpha]]', '- L1: [[Absent]]']) {
      await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(A, 'One', line)]))
      await expectNoNote(root, { kind: 'daily', date: DAY }, line)
    }
    const exported = (notePath: string) =>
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
        papers: [{ ...jsonPaper(A), sourceDate: null, notePath }]
      })
    for (const notePath of ['', '../Alpha.md', 'Projects/Alpha.md', `${CURRENT_NOTES}/Absent.md`]) {
      await put(root, weeklyFile(WEEK, 'json'), exported(notePath))
      await expectNoNote(root, WEEKLY, `notePath ${notePath}`)
    }
  })

  it('keeps explicit valid references and the ID lookup when no note is named', async () => {
    const root = await decoyRoot()
    for (const cell of ['[[Decoy\\|d]]', `[[${CURRENT_NOTES}/Decoy#Method\\|d]]`, '—', '']) {
      await put(
        root,
        weeklyFile(WEEK),
        researchLog(supplementTable(`| ${arxivLink(A)} | ${cell} | r |`))
      )
      await expectNote(root, WEEKLY)
    }
    const lines = [
      '',
      '- L1: [[Decoy]]',
      '- L1: pending',
      '- Compare: [[Absent_Baseline]] and [[Projects/Hub]]',
      '- Note: builds on [prior work](https://example.org/x)',
      '- Note: [[Decoy]] from [[ArXiv_Daily_2026-12-14]]'
    ]
    for (const line of lines) {
      await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(A, 'One', line)]))
      await expectNote(root, { kind: 'daily', date: DAY })
    }
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A, { notePath: DECOY })]))
    await expectNote(root, { kind: 'daily', date: DAY })
  })
})

describe('supplement identity and recorded times (R5)', () => {
  const week = async (body: string, fields: Record<string, string | null> = {}) => {
    const root = await makeRoot()
    await put(root, weeklyFile(WEEK), researchLog(body, fields))
    // Without daily reading, only the table itself decides the status. Enabling it changes no identity.
    const result = await read(root, { kind: 'weekly' })
    expect((await read(root, WEEKLY)).papers).toEqual(result.papers)
    return result
  }

  it('accepts only one official link that fills the whole first cell', async () => {
    const url = `https://arxiv.org/abs/${A}`
    const forged = [
      `[${url}](https://example.invalid/x)`,
      `[${A}](https://example.invalid/?u=${url})`,
      `[${A}](${url}) [mirror](https://example.invalid/x)`,
      `[${A}](${url}) extra`,
      `see ${url}`,
      `${url} ${url}`,
      `![${A}](${url})`,
      `[[${url}]]`,
      `[${url.replace(A, B)}](${url})`,
      `[${A}9](${url})`,
      `[1${A}](${url})`,
      `[${A}](${url}?x=1)`,
      `[${A}](https://arxiv.org/pdf/${A})`,
      `[${A}](https://arxiv.org.example.invalid/abs/${A})`,
      `\`${url}\``
    ]
    for (const cell of forged) {
      const result = await week(supplementTable(`| ${cell} | [[N\\|n]] | r |`))
      expect({ cell, status: result.status, papers: result.papers }).toEqual({
        cell,
        status: 'partial',
        papers: []
      })
      expect(result.detail).toMatch(/1 linked note or supplement row/u)
    }
    for (const cell of [
      `[${A}](${url})`,
      `[${A}v2](${url}v2)`,
      `[Paper title 4.5](${url} "arXiv")`,
      `[${A}](<${url}>)`,
      url,
      `<${url}v1>`
    ]) {
      const result = await week(supplementTable(`| ${cell} | [[N\\|n]] | r |`))
      expect({ cell, status: result.status, ids: result.papers.map((p) => p.arxivId) }).toEqual({
        cell,
        status: 'completed',
        ids: [A]
      })
    }
  })

  it('requires the arXiv and note columns in their places', async () => {
    const row = `| ${arxivLink(A)} | [[N\\|n]] | r |`
    const table = (header: string) => `${header}\n|---|---|---|\n${row}\n`
    for (const header of [
      '| arXiv | 作者 | 补录理由 |',
      '| arXiv | 补录理由 | 笔记 |',
      '| 笔记 | arXiv | 补录理由 |',
      '| arXiv | | 补录理由 |',
      '| arXiv | 非笔记 | 补录理由 |'
    ]) {
      const result = await week(table(header))
      expect({ header, status: result.status, papers: result.papers }).toEqual({
        header,
        status: 'partial',
        papers: []
      })
    }
    for (const header of ['| arXiv | 笔记 | 补录理由 |', '| **arXiv** | Paper note | 补录理由 |'])
      expect((await week(table(header))).papers).toMatchObject([{ arxivId: A, title: 'n' }])
  })

  it('rejects impossible execution times and keeps a valid window across the year end', async () => {
    for (const executed_at of ['2026-12-21T25:61:99+29:90', '2026-12-21T08:00:00+14:30'])
      expect((await week('Nothing.', { executed_at })).status).toBe('invalid')
    const root = await makeRoot()
    await put(
      root,
      weeklyFile('2027-01-03'),
      researchLog(supplementTable(`| ${arxivLink(A)} | [[N\\|n]] | r |`), {
        digest_date: '2027-01-03',
        date: '2027-01-04',
        review_window: '2026-12-28--2027-01-03',
        executed_at: '2027-01-04T07:30:00+01:00'
      })
    )
    await put(root, dailyFile('2026-12-31'), dailyMarkdown('2026-12-31', [paperBlock(A)]))
    expect(await read(root, { ...WEEKLY, date: '2027-01-03' })).toMatchObject({
      status: 'completed',
      coverageStart: '2026-12-28',
      executedAt: '2027-01-04T07:30:00+01:00',
      papers: [{ arxivId: A, sourceDate: '2026-12-31' }]
    })
  })
})

describe('an attached digest keeps its evidence gap (R6)', () => {
  const exported = (ids: string[], runStatus = 'completed') =>
    JSON.stringify({
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: WEEK,
      coverageStart: '2026-12-14',
      coverageEnd: WEEK,
      runStatus,
      selected: ids.length,
      scanned: null,
      papers: ids.map((id) => ({ ...jsonPaper(id), sourceDate: null }))
    })
  const known = supplementTable(`| ${arxivLink(A)} | [[N\\|n]] | r |`)

  it('reports a partial week with its reason for empty and non-empty exports', async () => {
    const root = await makeRoot()
    const cases: Array<[string[], string]> = [
      [[], 'See [[Unknown_Note]].'],
      [[A], `${known}\nSee [[Unknown_Note]].`]
    ]
    for (const [ids, body] of cases) {
      await put(root, weeklyFile(WEEK, 'json'), exported(ids))
      await put(root, weeklyFile(WEEK), researchLog(body))
      for (const includeDailyReferences of [false, true]) {
        const result = await read(root, { ...WEEKLY, includeDailyReferences })
        expect(result).toMatchObject({ status: 'partial', format: 'json-v1' })
        expect(result.papers.map(({ arxivId }) => arxivId)).toEqual(ids)
        expect(result.body).toContain('[[Unknown_Note]]')
        expect(result.detail).toMatch(/1 linked note or supplement row could not be matched/u)
        if (!includeDailyReferences) expect(result.detail).toMatch(/Daily references are off/u)
      }
    }
  })

  it('explains a hidden incomplete digest and a digest that records a partial run', async () => {
    const root = await makeRoot()
    await put(root, weeklyFile(WEEK, 'json'), exported([A, B]))
    await put(root, weeklyFile(WEEK), researchLog(`${known}\nSee [[Unknown_Note]].`))
    const hidden = await read(root, { kind: 'weekly' })
    expect(hidden).toMatchObject({ status: 'completed', body: '' })
    expect(hidden.detail).toMatch(/not shown.*1 linked note/u)

    await put(root, weeklyFile(WEEK, 'json'), exported([A]))
    await put(root, weeklyFile(WEEK), researchLog(known, { run_status: 'partial' }))
    const partial = await read(root, { kind: 'weekly' })
    expect(partial.status).toBe('partial')
    expect(partial.detail).toMatch(/digest records a partial run/u)

    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
    await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(A)], { status: 'partial' }))
    expect((await read(root, { kind: 'daily' })).status).toBe('partial')
  })

  it('keeps a complete export with a complete digest unchanged', async () => {
    const root = await makeRoot()
    for (const [ids, body, status] of [
      [[], 'Nothing was selected.', 'no-results'],
      [[A], known, 'completed']
    ] as const) {
      await put(root, weeklyFile(WEEK, 'json'), exported([...ids]))
      await put(root, weeklyFile(WEEK), researchLog(body))
      const result = await read(root, { kind: 'weekly' })
      expect(result.status).toBe(status)
      expect(result.body).toContain('# Synthetic week')
      expect(result.detail).not.toMatch(/matched|partial/u)
    }
  })
})

describe('the linked daily date comes from a single match', () => {
  it('omits the date when another daily in the window lists the same paper', async () => {
    const root = await makeRoot()
    const daily = (date: string, extra: string) =>
      put(root, dailyFile(date), dailyMarkdown(date, [paperBlock(A, 'One', extra)]))
    await daily(DAY, '- L1: [[Alpha]]')
    await put(root, weeklyFile(WEEK), researchLog('[[Alpha]]'))
    expect((await read(root, WEEKLY)).papers).toMatchObject([{ arxivId: A, sourceDate: DAY }])
    await daily('2026-12-17', '')
    const [paper] = (await read(root, WEEKLY)).papers
    expect(paper).toMatchObject({ arxivId: A, title: 'One' })
    expect(paper).not.toHaveProperty('sourceDate')
  })
})
