import { afterEach, describe, expect, it } from 'vitest'
import { reportReaderResultSchema, type ReportReaderQuery } from '../../shared/reportReader'
import { openVerifiedReportTarget, readReport, readReportWith } from './reportReader'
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
  weeklyFile
} from './reportReader.fixtures'
import { leakedDescriptors, simulateIo } from './reportReaderIo.fixtures'

/** Report shapes found in real use, reproduced with synthetic text only. */

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const DAY = '2026-12-15'
const LATER = '2026-12-17'
const WEEK = '2026-12-20'
const ALPHA = `${CURRENT_NOTES}/Alpha.md`
const BETA = `${CURRENT_NOTES}/Beta.md`
const DAILY: ReportReaderQuery = { kind: 'daily', date: DAY, arxivId: A }
const WEEKLY: ReportReaderQuery = {
  kind: 'weekly',
  date: WEEK,
  arxivId: A,
  includeDailyReferences: true
}
const record = (name: string) => `[[raw/papers/records/${name}]]`
const RECORD = `Record: ${record('Example Paper')}`

/** Alpha is the only note claiming A and Beta the only one claiming B. */
async function vault(): Promise<string> {
  const root = await makeRoot()
  await put(root, ALPHA, l1Note(A))
  await put(root, BETA, l1Note(B))
  return root
}

const digest = (...lines: string[]) =>
  dailyMarkdown(DAY, [paperBlock(A, 'One', lines.join('\n')), paperBlock(B, 'Two')])
const daily = (root: string, ...lines: string[]) => put(root, dailyFile(DAY), digest(...lines))
const exportDaily = (root: string, notePath: string | null = null) =>
  put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A, { notePath }), jsonPaper(B)]))

/** Read, then try the handoff with a stand-in for the external application. */
async function observe(root: string, query: ReportReaderQuery) {
  const result = await readReport(root, query)
  expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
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
  return { result, opened, error }
}

async function expectAlpha(root: string, name: string, query = DAILY) {
  const { result, opened, error } = await observe(root, query)
  expect({ name, note: result.note?.status, opened, error }).toEqual({
    name,
    note: 'available',
    opened: [ALPHA],
    error: null
  })
  expect(result.note!.body).toContain(`# Synthetic L1 ${A}`)
  return result
}

async function expectNoNote(root: string, name: string, query = DAILY) {
  const { result, opened, error } = await observe(root, query)
  expect({
    name,
    available: result.note?.status === 'available',
    body: result.note?.body,
    token: result.noteToken,
    opened,
    error
  }).toEqual({ name, available: false, body: '', token: undefined, opened: [], error: 'stale' })
  return result
}

const LEGAL_RECORDS = [
  'Example Paper',
  '示例论文 第二版',
  'Example 2.5 - A Low-Bit Study v1.0',
  'Plain-Name',
  'Example Paper.md'
]

const REFUSED_LINES: Array<[string, string]> = [
  ['record in another folder', `- Note: [[Alpha]] · Record: [[raw/papers/other/Example]]`],
  ['record outside', `- Note: [[Alpha]] · Record: [[../raw/papers/records/Example]]`],
  ['record traversal', `- Note: [[Alpha]] · Record: ${record('../../../Elsewhere/Example')}`],
  ['record parent', `- Note: [[Alpha]] · Record: ${record('..')}`],
  ['record encoded traversal', `- Note: [[Alpha]] · Record: ${record('%2e%2e%2fExample')}`],
  ['record backslash', `- Note: [[Alpha]] · Record: ${record('..\\Example')}`],
  ['record invisible character', `- Note: [[Alpha]] · Record: ${record('Exam\u202eple')}`],
  ['record without a name', `- Note: [[Alpha]] · Record: ${record('')}`],
  ['record blank name', `- Note: [[Alpha]] · Record: ${record(' ')}`],
  ['a note as record', `- Note: [[Alpha]] · Record: [[Beta]]`],
  ['a note path as record', `- Note: [[Alpha]] · Record: [[${CURRENT_NOTES}/Beta]]`],
  ['Markdown record', '- Note: [[Alpha]] · Record: [r](../../../raw/papers/records/Example.md)'],
  ['record unclosed', '- Note: [[Alpha]] · Record: [[raw/papers/records/Example'],
  ['record half closed', '- Note: [[Alpha]] · Record: [[raw/papers/records/Example]'],
  ['record nested', `- Note: [[Alpha]] · Record: [[raw/papers/records/[[Beta]]]]`],
  ['extra link after record', `- Note: [[Alpha]] · ${RECORD} [[Beta]]`],
  ['two records', `- Note: [[Alpha]] · ${RECORD} · ${RECORD}`],
  ['another label', `- Note: [[Alpha]] · Source: ${record('Example')}`],
  ['another letter case', `- Note: [[Alpha]] · record: ${record('Example')}`],
  ['record with an alias', `- Note: [[Alpha]] · Record: ${record('Example|Beta')}`],
  ['a longer label', `- Note: [[Alpha]] · My Record: ${record('Example')}`],
  ['no separator', `- Note: [[Alpha]] ${RECORD}`],
  ['later designation', `- Note: [[Alpha]] · ${RECORD} · L1: [[Beta]]`],
  ['later missing designation', `- Note: [[Alpha]] · ${RECORD} · L1: [[Absent]]`],
  ['later outside designation', `- Note: [[Alpha]] · ${RECORD} · L1: [[../../Elsewhere/Alpha]]`],
  ['later unclosed designation', `- Note: [[Alpha]] · ${RECORD} · L1: [[Beta`],
  ['two notes', `- Note: [[Alpha]] [[Beta]] · ${RECORD}`],
  ['unclosed note', `- Note: [[Alpha · ${RECORD}`],
  ['unclosed second note', `- Note: [[Alpha]] [[Beta · ${RECORD}`],
  ['record inside a note link', `- Note: [[Alpha|a · ${RECORD} · b]]`],
  ['note outside', `- Note: [[../../Elsewhere/Alpha]] · ${RECORD}`],
  ['note missing', `- Note: [[Absent]] · ${RECORD}`],
  ['no note', `- Note: · ${RECORD}`],
  ['plain text note', `- Note: Alpha · ${RECORD}`],
  ['only a web link', `- Note: [x](https://example.org/x) · ${RECORD}`],
  ['one angle bracket', `- Note: [n](<../../Notes/Alpha.md) · ${RECORD}`]
]

/** Every line would lead to Alpha if another field could stand in for the note or the record. */
const DISGUISED_LINES = [
  `- Note: 待补 · Record: [[Alpha]] · ${RECORD}`,
  `- Note: · Record: [[Alpha]] · ${RECORD}`,
  `- Note: 待补 · Source: [[Alpha]] · ${RECORD}`,
  `- Note: 待补 Record: [[Alpha]] · ${RECORD}`,
  `- Note: 待补 · ${RECORD} · L1: [[Alpha]]`,
  `- Note: [[Alpha]] · Record: [[Alpha]] · ${RECORD}`,
  `- Note: [[Alpha]] · ${RECORD} · Record: [[Alpha]]`,
  `- Note: [[Alpha]] · ${RECORD} · **record**： [[Alpha]]`,
  `- Note: [[Alpha]] · ${RECORD} · Record: pending`,
  `- Note: [[Alpha]] · ${RECORD} · Source: [[Alpha]]`,
  `- Note: [[Alpha]] [[Alpha]] · ${RECORD}`,
  `- Note: 待补 · Status: [[Alpha]] · Record: ${record('X.pdf')}`,
  `- Note: 待补 · Status: [[Alpha]] · Record: ${record('X.pdf|x')}`,
  `- Note: 待补 · Status: [[Alpha]] Record: ${record('X.pdf')}`,
  `- Note: 待补 · Record: ${record('X.pdf')} · Status: [[Alpha]]`,
  '- Note: 待补 · Status: [[Alpha]] · Record: [[raw/other/X.pdf]]',
  '- Note: 待补 · Status: [[Alpha]] · Record: [x](../../../raw/papers/records/X.pdf)',
  '- Note: 待补 · Status: [[Alpha]] · Record: ![x](X.png)',
  '- Note: 待补 · Status: [[Alpha]] · Record: 待补',
  `- Note: [[Alpha]] · Record: ${record('X.pdf')} · Record: ${record('Y.pdf')}`,
  `- Note: [[Alpha]] · Record: ${record('X.pdf')} · Source: ${record('Y.pdf')}`,
  '- Note: [[Alpha]] · Record: [[ArXiv_Daily_2026-12-14]]',
  '- Note: [[Alpha]] · Record: [[X.pdf]]',
  `- Note: [[Alpha]] and ${record('X.pdf')}`,
  `- Note: [[Alpha|摘要 · ${RECORD}`,
  '- Note: 待补 [[Beta|摘要 · Record: [[Alpha]]',
  '- Note: 待补 · Record: [[Alpha]]',
  '- Note: [[Alpha]] · Record: [[Alpha]]'
]

describe('a Note line with a Record field', () => {
  it('lets no other field stand in for the note or the record', async () => {
    const wrong: string[] = []
    for (const line of DISGUISED_LINES) {
      const root = await vault()
      const check = async (route: string, query: ReportReaderQuery) => {
        const { result, opened } = await observe(root, query)
        if (result.note?.body || result.noteToken || opened.length) wrong.push(`${route} ${line}`)
      }
      await daily(root, line)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      await check('daily', DAILY)
      await check('week', WEEKLY)
      await exportDaily(root)
      await check('companion', DAILY)
    }
    expect(wrong).toEqual([])
  })

  it('takes only separators outside links as field boundaries', async () => {
    const wrong: string[] = []
    for (const line of [
      '- Note: [[Alpha|摘要 · Record: X]]',
      `- Note: [[Alpha|摘要 · Record: X]] · ${RECORD}`,
      '- Note: [摘要 · Record: X](../../Notes/Alpha.md)',
      `- Note: [n](../../Notes/Alpha.md "摘要 · Record: X") · ${RECORD}`,
      `- Note: [[Alpha]] · Record: ${record('第一部 · 第二部')}`,
      `- Note: [[Alpha]] · Record: ${record('X.pdf')}`,
      `- Note: [[Alpha]] · ${RECORD} · PDF: [p · Record: X](https://example.org/p)`,
      '| Note | [[Alpha\\|摘要 · Record: X]] |'
    ]) {
      const root = await vault()
      const check = async (route: string, query: ReportReaderQuery) => {
        const { result, opened } = await observe(root, query)
        if (result.note?.status !== 'available' || opened[0] !== ALPHA)
          wrong.push(`${route} ${line}`)
      }
      await daily(root, line)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      await check('daily', DAILY)
      await check('week', WEEKLY)
      await exportDaily(root)
      await check('companion', DAILY)
    }
    expect(wrong).toEqual([])
  })

  it('keeps a record without a link and later web remarks as plain text', async () => {
    for (const line of [
      '- Note: [[Alpha]] · Record: 待补',
      `- Note: [[Alpha]] · ${RECORD} · PDF: [p](https://example.org/p)`
    ]) {
      const root = await vault()
      await daily(root, line)
      await expectAlpha(root, line)
    }
  })

  it('reads the note and treats the record path as text only', async () => {
    for (const name of LEGAL_RECORDS)
      for (const line of [
        `- Note: [[Alpha]] · Record: ${record(name)}`,
        `- Note: [[${CURRENT_NOTES}/Alpha|a]] · Record: ${record(name)}`,
        `- **Note**：[n](<../../Notes/Alpha.md>) · Record：${record(name)}`,
        `- L1: [[Alpha]] · Record: ${record(name)} · Status: read`
      ]) {
        const root = await vault()
        await daily(root, line)
        await expectAlpha(root, line)
        await exportDaily(root)
        for (const format of ['auto', 'json', 'markdown'] as const)
          await expectAlpha(root, `${line}, ${format}`, { ...DAILY, format })
        await exportDaily(root, ALPHA)
        await expectAlpha(root, `${line}, exported path`)
        await put(root, dailyFile(DAY, 'json'), '{')
        await expectAlpha(root, `${line}, Markdown`, { ...DAILY, format: 'markdown' })
        await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
        const week = await expectAlpha(root, `${line}, week`, { ...WEEKLY, format: 'markdown' })
        expect(week).toMatchObject({ status: 'completed', papers: [{ arxivId: A }] })
      }
  })

  it('never opens a record, whether or not it exists', async () => {
    const root = await vault()
    await put(root, 'raw/papers/records/Example Paper.md', l1Note(A))
    await daily(root, `- Note: [[Alpha]] · ${RECORD}`)
    const simulation = simulateIo()
    const result = await readReportWith(simulation.io, root, DAILY)
    expect(result.note?.status).toBe('available')
    const names = simulation.events.map(({ name }) => name)
    expect(names).toContain('Alpha.md')
    for (const name of ['raw', 'papers', 'records', 'Example Paper.md'])
      expect(names).not.toContain(name)
    expect(leakedDescriptors(simulation)).toEqual([])
  })

  it('refuses disguised, broken and additional links in every daily route', async () => {
    const root = await vault()
    await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
    for (const [name, line] of REFUSED_LINES) {
      const jsonRoot = await vault()
      await daily(root, line)
      await daily(jsonRoot, line)
      await exportDaily(jsonRoot)
      await expectNoNote(root, name)
      for (const format of ['auto', 'json', 'markdown'] as const)
        await expectNoNote(jsonRoot, `${name}, ${format}`, { ...DAILY, format })
      const week = await expectNoNote(root, `${name}, week`, WEEKLY)
      expect({ name, status: week.status }).toEqual({ name, status: 'partial' })
    }
  })

  it('keeps conflicts between lines, days and the exported path', async () => {
    const legal = `- Note: [[Alpha]] · ${RECORD}`
    const beta = `- Note: [[Beta]] · ${RECORD}`
    const root = await vault()
    await daily(root, legal, beta)
    await expectNoNote(root, 'two lines')
    await daily(root, beta)
    await expectNoNote(root, 'the note of another paper')
    await exportDaily(root, ALPHA)
    await expectNoNote(root, 'exported path beside another note')

    const days = await vault()
    await daily(days, legal)
    await put(days, dailyFile(LATER), dailyMarkdown(LATER, [paperBlock(A, 'One', beta)]))
    await put(days, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
    expect((await expectNoNote(days, 'two days', WEEKLY)).status).toBe('partial')

    const papers = await vault()
    const both = [paperBlock(A, 'One', legal), paperBlock(B, 'Two', legal)]
    await put(papers, dailyFile(DAY), dailyMarkdown(DAY, both))
    await put(papers, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
    await expectNoNote(papers, 'one note for two papers', { ...DAILY, arxivId: B })
    expect((await expectNoNote(papers, 'one note for two papers', WEEKLY)).papers).toEqual([])
  })

  it('keeps a refused record line as evidence against the note it names', async () => {
    const wrong: string[] = []
    for (const line of [
      '- Note: 待补 · Record: [[Alpha]]',
      '- Note: [[Alpha]] · Record: [[Alpha]]',
      `- Note: [[Alpha]] · ${RECORD} · Record: pending`,
      `- Note: [[Alpha]] · Record: ${record('X.pdf|x')}`
    ])
      for (const companion of [false, true])
        for (const sameDay of [true, false]) {
          const root = await vault()
          const legal = paperBlock(A, 'One', '- Note: [[Alpha]]')
          const refused = paperBlock(B, 'Two', line)
          if (sameDay) await put(root, dailyFile(DAY), dailyMarkdown(DAY, [legal, refused]))
          else {
            await put(root, dailyFile(DAY), dailyMarkdown(DAY, [refused]))
            await put(root, dailyFile(LATER), dailyMarkdown(LATER, [legal]))
          }
          const ids = sameDay ? [A, B] : [B]
          if (companion)
            await put(
              root,
              dailyFile(DAY, 'json'),
              dailyJson(
                DAY,
                ids.map((id) => jsonPaper(id))
              )
            )
          await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
          const { result, opened } = await observe(root, WEEKLY)
          if (result.status !== 'partial' || result.noteToken || opened.length)
            wrong.push(`${line}, companion ${companion}, same day ${sameDay}`)
        }
    expect(wrong).toEqual([])
  })

  it('does not extend the field to weekly text', async () => {
    const root = await vault()
    const block = paperBlock(A, 'One', `- Note: [[Alpha]] · ${RECORD}`)
    const header = `---\ntype: weekly\nsource: arxiv\ndate: ${WEEK}\n---\n# Week\n\n`
    await put(root, weeklyFile(WEEK), header + block)
    await expectNoNote(root, 'plain weekly', WEEKLY)
  })

  it('handles long hostile lines in bounded time', async () => {
    const root = await vault()
    const start = performance.now()
    for (const hostile of [
      ' ·'.repeat(100_000),
      ' '.repeat(200_000),
      ' · Record: [[raw/papers/records/'.repeat(15_000),
      ' · Record: [x](y'.repeat(30_000),
      '[[a · '.repeat(80_000),
      '[a · ]('.repeat(70_000)
    ]) {
      await daily(root, `- Note: [[Alpha]]${hostile}`)
      await readReport(root, DAILY)
    }
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})

describe('ordinary mentions beside a designated note', () => {
  const MENTIONS = [
    '- Baseline: [[Beta]]',
    `- Baseline: [[${CURRENT_NOTES}/Beta|b]]`,
    '- Why: extends [b](../../Notes/Beta.md) and [[Absent]]',
    'Described after [[Beta]].',
    '| Baseline | [[Beta\\|b]] |'
  ]

  it('do not compete with the designation in any order', async () => {
    for (const mention of MENTIONS)
      for (const lines of [
        ['- Note: [[Alpha]]', mention],
        [mention, `- L1: [[${CURRENT_NOTES}/Alpha]]`],
        [mention, `- Note: [[Alpha]] · ${RECORD}`]
      ]) {
        const root = await vault()
        await daily(root, ...lines)
        await expectAlpha(root, lines.join(' / '))
        await exportDaily(root)
        for (const format of ['auto', 'markdown'] as const)
          await expectAlpha(root, `${lines.join(' / ')}, ${format}`, { ...DAILY, format })
        await put(root, dailyFile(DAY, 'json'), '{')
        await expectAlpha(root, lines.join(' / '), { ...DAILY, format: 'markdown' })
      }
  })

  it('never repair, replace or hide a wrong designation', async () => {
    const root = await vault()
    // Both the ID lookup and the mention would find Alpha.
    for (const mention of ['- Baseline: [[Alpha]]', `- Baseline: [[${ALPHA}]]`])
      for (const wrong of [
        '- Note: [[Absent]]',
        `- Note: [[${CURRENT_NOTES}/Absent]]`,
        '- Note: [[../../Elsewhere/Alpha]]',
        '- Note: [[Alpha',
        '- Note: [[Beta]]',
        '- Note: [[Alpha]] [[Beta]]',
        '- Note: [[Alpha]]\n- L1: [[Beta]]'
      ]) {
        await daily(root, wrong, mention)
        await expectNoNote(root, `${wrong} / ${mention}`)
      }
    await daily(root, '- Note: [[Alpha]]', `- See [[${CURRENT_NOTES}/../../Alpha]]`)
    await expectNoNote(root, 'an escaping mention stays a refusal')
  })

  it('keep their former meaning when nothing is designated', async () => {
    const root = await vault()
    await daily(root, '- Compare: [[Alpha]]')
    await expectAlpha(root, 'one mention')
    await daily(root, '- Compare: [[Alpha]] and [[Beta]]')
    expect((await expectNoNote(root, 'two mentions')).note?.status).toBe('ambiguous')
    await daily(root, '- Compare: [[Beta]]')
    expect((await expectNoNote(root, 'another paper')).note?.status).toBe('mismatch')
    await daily(root, '- Compare: [[Absent]]')
    await expectAlpha(root, 'ID lookup')
    await daily(root, '- Note: [[Alpha]]', '- Baseline: [[Beta]]')
    await put(root, `${CURRENT_NOTES}/Copy.md`, l1Note(A))
    expect((await expectNoNote(root, 'two notes claim the ID')).note?.status).toBe('ambiguous')
  })
})

describe('a supplement table whose note column is named 论文', () => {
  const table = (header: string[], ...rows: string[][]) =>
    [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n')
  const HEADER = ['arXiv', '论文', '分数', '补录理由']
  const off: ReportReaderQuery = { ...WEEKLY, includeDailyReferences: false }
  const id = arxivLink(A)
  const week = (root: string, body: string) => put(root, weeklyFile(WEEK), researchLog(body))

  it('identifies the rows by their official link and reads their notes', async () => {
    const root = await vault()
    const rows = [
      [id, '[[Alpha\\|First paper]]', '8/10', 'Missed earlier'],
      [arxivLink(B), `[b](<../../Notes/Beta.md>)`, '7/10', 'Late']
    ]
    for (const header of [HEADER, ['arXiv ID', '**论文**', '分数', '补录理由', '备注']]) {
      await week(root, table(header, ...rows))
      const result = await expectAlpha(root, header.join(), off)
      expect(result).toMatchObject({
        status: 'completed',
        papers: [
          { arxivId: A, title: 'First paper', reason: 'Missed earlier' },
          { arxivId: B, title: 'b', reason: 'Late' }
        ]
      })
    }
  })

  it('refuses wrong identities and unusable notes', async () => {
    const root = await vault()
    const note = '[[Alpha\\|a]]'
    for (const cell of [
      A,
      `[${B}](https://arxiv.org/abs/${A})`,
      `[${A}](https://example.invalid/abs/${A})`,
      `[${A}](<https://arxiv.org/abs/${A})`,
      `${id} ${arxivLink(B)}`
    ]) {
      await week(root, table(HEADER, [cell, note, '8/10', 'r']))
      const result = await expectNoNote(root, cell, off)
      expect({ cell, ...result }).toMatchObject({ cell, status: 'partial', papers: [] })
    }
    for (const cell of [
      '[[Alpha]] [[Beta]]',
      '[[../../Elsewhere/Alpha]]',
      '[[Alpha',
      '[n](<../../Notes/Alpha.md)',
      '[Alpha](https://example.org/a)',
      'Synthetic L1 2612.00001',
      `[[Alpha]] · ${RECORD}`
    ]) {
      await week(root, table(HEADER, [id, cell, '8/10', 'r']))
      const result = await expectNoNote(root, cell, off)
      expect({ cell, status: result.status }).toEqual({ cell, status: 'partial' })
    }
    await week(root, table(HEADER, [id, note, '8', 'r'], [id, '[[Beta\\|b]]', '8', 'r']))
    expect((await expectNoNote(root, 'rows disagree', off)).status).toBe('partial')
    await week(root, table(HEADER, [id, note, '8', 'r'], [arxivLink(B), note, '8', 'r']))
    expect((await expectNoNote(root, 'one note, two papers', off)).status).toBe('partial')
  })

  it('requires the exact reason header', async () => {
    const note = '[[Alpha\\|a]]'
    const wrong: string[] = []
    for (const reason of ['未补录理由', '补录理由说明', '补录理由 2', '非补录理由']) {
      const root = await vault()
      await week(root, table(['arXiv', '论文', '分数', reason], [id, note, '8', 'r']))
      const { result, opened } = await observe(root, off)
      const refused = result.status === 'partial' && result.papers.length === 0
      if (!refused || result.noteToken || opened.length) wrong.push(reason)
    }
    expect(wrong).toEqual([])
    const root = await vault()
    for (const reason of ['**补录理由**', ' 补录理由 ']) {
      await week(root, table(['arXiv', '论文', '分数', reason], [id, note, '8', 'r']))
      await expectAlpha(root, reason, off)
    }
    // A table with the former note column keeps its former header rule.
    await week(root, table(['arXiv', '笔记', '补录理由说明'], [id, note, 'r']))
    await expectAlpha(root, 'note column', off)
  })

  it('never uses the ID lookup for an incomplete row or an empty note cell', async () => {
    const url = `https://arxiv.org/abs/${A}`
    const wrong: string[] = []
    for (const row of [
      `| ${url} |`,
      `| ${url}`,
      `| ${url} | |`,
      `| ${url} | [[Alpha\\|a]] |`,
      `| ${url} | [[Alpha\\|a]] | 8/10 |`,
      `| ${url} | — | 8/10 | r |`,
      `| ${url} | | 8/10 | r |`
    ]) {
      const root = await vault()
      await week(root, `${table(HEADER)}\n${row}`)
      for (const query of [off, WEEKLY]) {
        const { result, opened } = await observe(root, query)
        if (result.status !== 'partial' || result.note?.body || result.noteToken || opened.length)
          wrong.push(row)
      }
    }
    expect(wrong).toEqual([])
    const root = await vault()
    await week(root, table(['arXiv', '笔记', '补录理由'], [url, '—', 'r']))
    await expectAlpha(root, 'the former note column may be empty', off)
  })

  it('keeps a refused row as evidence against its note, in either order', async () => {
    const complete = `| ${id} | [[Alpha\\|a]] | 8/10 | r |`
    const urlB = `https://arxiv.org/abs/${B}`
    const wrong: string[] = []
    for (const refused of [
      `| ${urlB} | [[Alpha]] | 8 |`,
      `| ${urlB} | [[Alpha]] |`,
      `| ${urlB} | [[${CURRENT_NOTES}/Alpha]] | 8 |`,
      `| ${urlB} | 8 | [[Alpha]] |`,
      `| ${B} | [[Alpha]] | 8 | r |`,
      `| ${urlB} | [[Alpha]] [[Beta]] | 8 | r |`,
      `| ${urlB} | [[Alpha]] [[Beta | 8 | r |`
    ])
      for (const rows of [
        [complete, refused],
        [refused, complete]
      ]) {
        const root = await vault()
        await week(root, `${table(HEADER)}\n${rows.join('\n')}`)
        for (const query of [off, WEEKLY]) {
          const { result, opened } = await observe(root, query)
          if (result.status !== 'partial' || result.note?.body || result.noteToken || opened.length)
            wrong.push(rows.join(' / '))
        }
      }
    expect(wrong).toEqual([])
  })

  it('takes nothing positive from a refused row', async () => {
    const complete = `| ${id} | [[Alpha\\|a]] | 8/10 | r |`
    const residual = `| https://arxiv.org/abs/${B} | [[Beta]] | 8 |`
    for (const rows of [
      [complete, residual],
      [residual, complete]
    ]) {
      const root = await vault()
      await week(root, `${table(HEADER)}\n${rows.join('\n')}\n\nRead [[Beta]].`)
      const result = await expectAlpha(root, rows.join(' / '), off)
      expect(result.status).toBe('partial')
      expect(result.papers.map(({ arxivId }) => arxivId)).toEqual([A])
      await expectNoNote(root, 'residual row', { ...off, arxivId: B })
    }
  })

  it('refuses repeated or similar columns and leaves ordinary paper tables alone', async () => {
    const note = '[[Alpha\\|a]]'
    for (const [header, row] of [
      [
        ['arXiv', '论文', '论文', '补录理由'],
        [id, note, '—', 'r']
      ],
      [
        ['arXiv', '论文', '笔记', '补录理由'],
        [id, note, '—', 'r']
      ],
      [
        ['arXiv', '论文', '补录理由', '补录理由'],
        [id, note, 'r', 's']
      ],
      [
        ['arXiv', '论文', 'arXiv ID', '补录理由'],
        [id, note, id, 'r']
      ],
      [
        ['arXiv', '论文链接', '分数', '补录理由'],
        [id, note, '8', 'r']
      ],
      [
        ['arXiv', '论文标题', '分数', '补录理由'],
        [id, note, '8', 'r']
      ],
      [
        ['arXiv', '分数', '论文', '补录理由'],
        [id, '8', note, 'r']
      ],
      [
        ['arXiv', '补录理由', '论文', '分数'],
        [id, 'r', note, '8']
      ],
      [
        ['arXiv', '论文', '分数', '理由'],
        [id, note, '8', 'r']
      ]
    ] as Array<[string[], string[]]>) {
      const root = await vault()
      await week(root, table(header, row))
      const result = await expectNoNote(root, header.join(), off)
      expect({ header, ...result }).toMatchObject({ header, status: 'partial', papers: [] })
    }
  })

  it('still accepts 论文 as an ordinary extra column beside a 笔记 column', async () => {
    const root = await vault()
    const header = ['arXiv', '笔记', '论文', '补录理由']
    await week(root, table(header, [id, '[[Alpha\\|a]]', 'First paper', 'r']))
    await expectAlpha(root, 'extra column', off)
  })

  it('joins daily evidence and leaves unrelated links unresolved', async () => {
    const root = await vault()
    await daily(root, `- Note: [[Alpha]] · ${RECORD}`, '- Baseline: [[Beta]]')
    const added = '2612.00003'
    const supplement = table(HEADER, [arxivLink(added), '[[Gamma\\|g]]', '6/10', 'Late'])
    await week(root, `Read [[Alpha]].\n\n${supplement}`)
    const complete = await expectAlpha(root, 'week', WEEKLY)
    expect(complete.status).toBe('completed')
    expect(complete.papers.map(({ arxivId }) => arxivId)).toEqual([A, added])
    await week(root, `Read [[Alpha]], unlike [[Beta]].\n\n${supplement}`)
    const partial = await expectAlpha(root, 'unrelated link', WEEKLY)
    expect(partial.status).toBe('partial')
    expect(partial.papers.map(({ arxivId }) => arxivId)).toEqual([A, added])
    expect(partial.detail).toMatch(/1 linked note/u)
  })
})
