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
const LATER = '2026-12-17'
const ALPHA = `${CURRENT_NOTES}/Alpha.md`
const WEEKLY: ReportReaderQuery = {
  kind: 'weekly',
  date: WEEK,
  arxivId: A,
  includeDailyReferences: true
}
const OUTSIDE = '[[../../Elsewhere/Alpha]]'

/** A vault whose only note claiming A is `Alpha`: any wrong fallback would find exactly it. */
async function vault(): Promise<string> {
  const root = await makeRoot()
  await put(root, ALPHA, l1Note(A))
  return root
}

const daily = (root: string, date: string, ...lines: string[]) =>
  put(root, dailyFile(date), dailyMarkdown(date, [paperBlock(A, 'One', lines.join('\n'))]))

const exported = (ids: string[], notePath: string | null = null) =>
  JSON.stringify({
    schemaVersion: 1,
    kind: 'weekly',
    source: 'arxiv',
    date: WEEK,
    coverageStart: '2026-12-14',
    coverageEnd: WEEK,
    runStatus: 'completed',
    selected: ids.length,
    scanned: null,
    papers: ids.map((id) => ({ ...jsonPaper(id), sourceDate: null, notePath }))
  })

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

/** No note body, token or handoff; the week says it is partial. */
async function expectRefused(root: string, name: string, query = WEEKLY, listed = true) {
  const { result, opened, error } = await observe(root, query)
  expect({
    name,
    status: result.status,
    listed: result.papers.some(({ arxivId }) => arxivId === A),
    available: result.note?.status === 'available',
    noteBody: result.note?.body,
    token: result.noteToken,
    opened,
    error
  }).toEqual({
    name,
    status: 'partial',
    listed,
    available: false,
    noteBody: '',
    token: undefined,
    opened: [],
    error: 'stale'
  })
  expect(result.detail).toMatch(/could not be matched|cannot be used/u)
}

async function expectAlpha(root: string, name: string, query = WEEKLY) {
  const { result, opened, error } = await observe(root, query)
  expect({
    name,
    status: result.status,
    note: result.note?.status,
    opened,
    error
  }).toEqual({ name, status: 'completed', note: 'available', opened: [ALPHA], error: null })
}

const DISPUTED: Array<[string, (root: string) => Promise<void>]> = [
  ['two lines, one outside', (root) => daily(root, DAY, '- L1: [[Alpha]]', `- L1: ${OUTSIDE}`)],
  ['outside line first', (root) => daily(root, DAY, `- L1: ${OUTSIDE}`, '- L1: [[Alpha]]')],
  ['two lines, one absent', (root) => daily(root, DAY, '- L1: [[Alpha]]', '- Note: [[Gamma]]')],
  ['unclosed second line', (root) => daily(root, DAY, '- L1: [[Alpha]]', '- 笔记：[[Gamma')],
  ['unclosed on the same line', (root) => daily(root, DAY, '- L1: [[Alpha]] [[Gamma')],
  [
    'two days, one absent',
    async (root) => {
      await daily(root, DAY, '- L1: [[Alpha]]')
      await daily(root, LATER, '- L1: [[Gamma]]')
    }
  ],
  [
    'two days, one outside',
    async (root) => {
      await daily(root, DAY, `- L1: ${OUTSIDE}`)
      await daily(root, LATER, '- L1: [[Alpha]]')
    }
  ],
  [
    'two folders with one name',
    async (root) => {
      await daily(root, DAY, `- L1: [[${CURRENT_NOTES}/Alpha]]`)
      await daily(root, LATER, `- L1: [[${CURRENT_NOTES}/Other/Alpha]]`)
    }
  ],
  [
    'JSON path beside another digest note',
    async (root) => {
      await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A, { notePath: ALPHA })]))
      await daily(root, DAY, '- L1: [[Gamma]]')
    }
  ],
  [
    'JSON path beside a digest with other papers',
    async (root) => {
      const papers = [jsonPaper(A, { notePath: ALPHA }), jsonPaper(B)]
      await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, papers))
      await daily(root, DAY, `- L1: ${OUTSIDE}`)
    }
  ]
]

describe('every daily designation of a paper must agree (R3)', () => {
  it('refuses the note linked by the weekly body when any designation differs', async () => {
    for (const [name, prepare] of DISPUTED) {
      const root = await vault()
      await prepare(root)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      // A line that is broken as a whole identifies no paper, so the link stays unlisted.
      await expectRefused(root, name, WEEKLY, name !== 'unclosed on the same line')
    }
  })

  it('refuses it for a supplement row that names or omits the note', async () => {
    for (const [name, prepare] of DISPUTED) {
      const root = await vault()
      await prepare(root)
      for (const cell of ['[[Alpha\\|a]]', '—']) {
        const table = supplementTable(`| ${arxivLink(A)} | ${cell} | r |`)
        await put(root, weeklyFile(WEEK), researchLog(table))
        await expectRefused(root, `${name}, ${cell}`)
        await put(root, weeklyFile(WEEK), researchLog(`${table}\nRead [[Alpha]].`))
        await expectRefused(root, `${name}, ${cell}, body link`)
      }
    }
  })

  it('keeps the refusal through a weekly export with matching or other papers', async () => {
    for (const [name, prepare] of DISPUTED) {
      const root = await vault()
      await prepare(root)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      for (const ids of [[A], [A, B]])
        for (const notePath of [null, ALPHA]) {
          await put(root, weeklyFile(WEEK, 'json'), exported(ids, notePath))
          await expectRefused(root, `${name}, ${ids.length} exported, ${notePath}`)
        }
    }
  })

  it('keeps daily designations of papers the weekly digest cannot list', async () => {
    const lines = [`- L1: ${OUTSIDE}`, '- L1: [[Alpha]] [[Gamma', '- L1: [[Alpha]] [[Gamma]]']
    for (const line of lines) {
      const root = await vault()
      await daily(root, DAY, line)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      await put(root, weeklyFile(WEEK, 'json'), exported([A]))
      await expectRefused(root, line)
    }
    const root = await vault()
    await daily(root, DAY, '- L1: [[Gamma]]')
    await put(root, weeklyFile(WEEK), researchLog('Read [[Topic]].'))
    await put(root, weeklyFile(WEEK, 'json'), exported([A]))
    const { result, opened } = await observe(root, WEEKLY)
    expect(result.note).toMatchObject({ status: 'missing', body: '' })
    expect(result.noteToken).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('keeps designations of daily records that are readable but not usable', async () => {
    const twice = dailyMarkdown(DAY, [
      paperBlock(A, 'One', '- L1: [[Alpha]]'),
      paperBlock(A, 'Again', '- L1: [[Gamma]]')
    ])
    const other = dailyMarkdown(DAY, [paperBlock(A, 'One', '- L1: [[Gamma]]')])
    const swapped = dailyMarkdown(DAY, [paperBlock(B, 'Two', '- L1: [[Alpha]]')])
    const legal = dailyJson(DAY, [jsonPaper(A)])
    const cases: Array<[string, string, string | null, boolean]> = [
      ['one paper listed twice', twice, null, true],
      ['listed twice beside a valid export', twice, legal, true],
      ['digest beside a damaged export', other, '{', true],
      ['digest with a missing paper', other, dailyJson(DAY, [jsonPaper(B)]), true],
      ['one note for two papers', swapped, legal, false]
    ]
    for (const [name, markdown, json, listed] of cases) {
      const root = await vault()
      await daily(root, LATER, '- L1: [[Alpha]]')
      await put(root, dailyFile(DAY), markdown)
      if (json) await put(root, dailyFile(DAY, 'json'), json)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      for (const format of ['auto', 'markdown'] as const)
        await expectRefused(root, `${name}, ${format}`, { ...WEEKLY, format }, listed)
    }
  })

  it('keeps a refusal of a daily digest its export does not match', async () => {
    const root = await vault()
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A), jsonPaper(B)]))
    await daily(root, DAY, '- L1: [[Alpha]]', `- L1: ${OUTSIDE}`)
    await expectRefused(root, 'daily', { kind: 'daily', date: DAY, arxivId: A })
  })

  it('keeps one legal designation written once, repeatedly or on several days', async () => {
    const root = await vault()
    const log = async (body: string) => put(root, weeklyFile(WEEK), researchLog(body))
    await log('Read [[Alpha]].')
    await daily(root, DAY, '- L1: [[Alpha]]')
    await expectAlpha(root, 'one line')
    await daily(root, DAY, '- L1: [[Alpha]]', `- Note: [[${CURRENT_NOTES}/Alpha|a]]`)
    await expectAlpha(root, 'name and path')
    await daily(root, LATER, '- L1: [[Alpha#Method]]')
    await expectAlpha(root, 'two days')
    await daily(root, LATER, '- Compare: [[Gamma]]')
    await expectAlpha(root, 'a mention is not a designation')
    await put(root, weeklyFile(WEEK, 'json'), exported([A]))
    await expectAlpha(root, 'matching export')
  })
})

describe('a daily read keeps every designation of a repeated companion entry (R3)', () => {
  const READ: ReportReaderQuery = { kind: 'daily', date: DAY, arxivId: A }
  const repeated = (...lines: string[]) =>
    dailyMarkdown(
      DAY,
      lines.map((line, index) => paperBlock(A, `Entry ${index}`, line))
    )

  it('refuses differing notes in either order and keeps the exported papers', async () => {
    const pairs = [
      ['- L1: [[Alpha]]', '- L1: [[Gamma]]'],
      ['- L1: [[Alpha]]', `- L1: ${OUTSIDE}`],
      ['- L1: [[Alpha]]', '- L1: [[Gamma'],
      [`- L1: [[${CURRENT_NOTES}/Alpha]]`, `- L1: [[${CURRENT_NOTES}/Other/Alpha]]`]
    ]
    const exports = [
      [jsonPaper(A)],
      [jsonPaper(A), jsonPaper(B)],
      [jsonPaper(A, { notePath: ALPHA })]
    ]
    for (const gamma of [false, true])
      for (const papers of exports)
        for (const [one, two] of pairs)
          for (const lines of [
            [one!, two!],
            [two!, one!]
          ]) {
            const root = await vault()
            if (gamma) await put(root, `${CURRENT_NOTES}/Gamma.md`, l1Note('2612.00009'))
            await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, papers))
            await put(root, dailyFile(DAY), repeated(...lines))
            for (const format of ['auto', 'json'] as const) {
              const { result, opened, error } = await observe(root, { ...READ, format })
              const name = `${lines.join(' / ')}, ${papers.length} exported, ${format}`
              expect({
                name,
                format: result.format,
                papers: result.papers.map(({ arxivId }) => arxivId),
                body: result.body,
                available: result.note?.status === 'available',
                noteBody: result.note?.body,
                token: result.noteToken,
                opened,
                error
              }).toEqual({
                name,
                format: 'json-v1',
                papers: papers.map(({ arxivId }) => arxivId),
                body: '',
                available: false,
                noteBody: '',
                token: undefined,
                opened: [],
                error: 'stale'
              })
              expect(result.detail).toContain('is not shown')
            }
          }
  })

  /** Digests of the right day and source that fail another check while repeating A. */
  const damaged = (one: string, two: string): Array<[string, string]> => {
    const blocks = [paperBlock(A, 'One', one), paperBlock(A, 'Two', two)]
    const digest = dailyMarkdown(DAY, blocks)
    return [
      ['selected still 1', dailyMarkdown(DAY, blocks, { selected: 1 })],
      ['selected missing', digest.replace('selected: 2\n', '')],
      ['selected unreadable', digest.replace('selected: 2\n', 'selected: two\n')],
      ['no run status', digest.replace('run_status: completed\n', '')],
      ['another entry without identity', digest.replace('## Ledger', '### No link\n\n## Ledger')],
      ['a second section', digest.replace(blocks[1]!, `## Selected papers\n\n${blocks[1]}`)]
    ]
  }

  it('refuses repeated entries that disagree in a digest failing another check', async () => {
    for (const other of ['- L1: [[Gamma]]', `- L1: ${OUTSIDE}`])
      for (const lines of [
        ['- L1: [[Alpha]]', other],
        [other, '- L1: [[Alpha]]']
      ])
        for (const [name, markdown] of damaged(lines[0]!, lines[1]!)) {
          const root = await vault()
          await put(root, dailyFile(DAY), markdown)
          for (const papers of [
            [jsonPaper(A)],
            [jsonPaper(A, { notePath: ALPHA }), jsonPaper(B)]
          ]) {
            await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, papers))
            for (const format of ['auto', 'json'] as const) {
              const query = { ...READ, format }
              await expectRefused(root, `${name}, ${lines.join(' / ')}, ${format}`, query)
              const { result } = await observe(root, query)
              expect(result.papers.map(({ arxivId }) => arxivId)).toEqual(
                papers.map(({ arxivId }) => arxivId)
              )
              expect(result).toMatchObject({ format: 'json-v1', body: '' })
              expect(result.detail).toContain('is not shown')
            }
          }
          const { result } = await observe(root, { ...READ, format: 'markdown' })
          expect(result).toMatchObject({ status: 'invalid', papers: [], body: '' })
          expect(result.noteToken).toBeUndefined()
          // The same dispute reaches the week, whatever another day says.
          await daily(root, LATER, '- L1: [[Alpha]]')
          await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
          await expectRefused(root, `${name}, ${lines.join(' / ')}, week`)
        }
  })

  it('takes nothing else from a digest that fails its checks', async () => {
    const one = paperBlock(A, 'One', '- L1: [[Alpha]]')
    const two = paperBlock(A, 'Two', '- L1: [[Gamma]]')
    const conflict = dailyMarkdown(DAY, [one, two], { selected: 1 })
    const cases: Array<[string, string]> = [
      ['no repeated paper', dailyMarkdown(DAY, [two], { selected: 2 })],
      [
        'one entry with two notes',
        dailyMarkdown(DAY, [paperBlock(A, 'One', '- L1: [[Alpha]]\n- L1: [[Gamma]]')], {
          selected: 2
        })
      ],
      ['another paper repeated', conflict.replaceAll(A, B)],
      ['repeated entries agree', dailyMarkdown(DAY, [one, one], { selected: 1 })],
      ['one entry names no note', dailyMarkdown(DAY, [one, paperBlock(A, 'Two')], { selected: 1 })],
      ['another date', conflict.replace(`date: '${DAY}'`, `date: '${LATER}'`)],
      ['another source', conflict.replace('source: arxiv', 'source: other')],
      ['no frontmatter', conflict.replace(/^---\n/u, '')]
    ]
    for (const [name, markdown] of cases) {
      const root = await vault()
      await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
      await put(root, dailyFile(DAY), markdown)
      for (const format of ['auto', 'json'] as const)
        await expectAlpha(root, name, { ...READ, format })
    }
    // An unusable digest never identifies a note: Beta has no arXiv ID and is not offered.
    const root = await makeRoot()
    await put(root, `${CURRENT_NOTES}/Beta.md`, '# Beta\n')
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
    await put(root, dailyFile(DAY), conflict.replace('[[Gamma]]', '[[Beta]]'))
    await expectRefused(root, 'no positive use', READ)
    // An empty export must not be paired with the disputed digest.
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, []))
    const { result } = await observe(root, { kind: 'daily', date: DAY })
    expect(result).toMatchObject({ status: 'no-results', papers: [], body: '' })
  })

  it('still rejects the repeated digest itself when Markdown is requested', async () => {
    const root = await vault()
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
    await put(root, dailyFile(DAY), repeated('- L1: [[Alpha]]', '- L1: [[Alpha]]'))
    const { result, opened } = await observe(root, { ...READ, format: 'markdown' })
    expect(result).toMatchObject({ status: 'invalid', papers: [], body: '' })
    expect(result.noteToken).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('keeps the one note that single or repeated entries agree on', async () => {
    const root = await vault()
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
    for (const lines of [
      ['- L1: [[Alpha]]'],
      ['- L1: [[Alpha]]', `- Note: [[${CURRENT_NOTES}/Alpha|a]]`],
      ['- L1: [[Alpha]]', '- Compare: [[Gamma]]'],
      ['- Plain', '- L1: [[Alpha]]']
    ]) {
      await put(root, dailyFile(DAY), repeated(...lines))
      for (const format of ['auto', 'json'] as const)
        await expectAlpha(root, `${lines.join(' / ')}, ${format}`, { ...READ, format })
    }
  })
})

describe('supplement columns and links must be unambiguous (R5)', () => {
  const table = (header: string[], row: string[]) =>
    [header, header.map(() => '---'), row].map((cells) => `| ${cells.join(' | ')} |`).join('\n')
  const off: ReportReaderQuery = { ...WEEKLY, includeDailyReferences: false }
  const id = arxivLink(A)

  it('refuses repeated identity, note and reason columns', async () => {
    const outside = '[[../../Elsewhere/Alpha\\|a]]'
    const cases: Array<[string[], string[]]> = [
      [
        ['arXiv', '笔记', 'Paper note', '补录理由'],
        [id, '—', outside, 'r']
      ],
      [
        ['arXiv', '笔记', 'Paper note', '补录理由'],
        [id, '[[Alpha\\|a]]', '—', 'r']
      ],
      [
        ['arXiv', 'Note', '笔记', '补录理由'],
        [id, '[[Alpha\\|a]]', '[[Gamma\\|g]]', 'r']
      ],
      [
        ['arXiv', '笔记', '笔记', '补录理由'],
        [id, '—', '—', 'r']
      ],
      [
        ['arXiv', '笔记', '补录理由', '**L1 note**'],
        [id, '—', 'r', outside]
      ],
      [
        ['arXiv', '笔记', '补录理由', '笔记链接'],
        [id, '—', 'r', outside]
      ],
      [
        ['arXiv', '笔记', '补录理由', 'Ｎｏｔｅ'],
        [id, '—', 'r', outside]
      ],
      [
        ['arXiv', '笔记', 'Notes', '补录理由'],
        [id, '—', outside, 'r']
      ],
      [
        ['arXiv', '笔记', 'arXiv', '补录理由'],
        [id, '—', arxivLink(B), 'r']
      ],
      [
        ['arXiv', '笔记', 'arXiv ID', '补录理由'],
        [id, '[[Alpha\\|a]]', id, 'r']
      ],
      [
        ['arXiv', '笔记', 'Paper ID', '补录理由'],
        [id, '—', B, 'r']
      ],
      [
        ['arXiv', '笔记', '补录理由', '补录理由'],
        [id, '—', 'r', 's']
      ]
    ]
    for (const [header, row] of cases) {
      const root = await vault()
      const name = `${header.join(', ')}: ${row.join(', ')}`
      await put(root, weeklyFile(WEEK), researchLog(table(header, row)))
      for (const query of [off, WEEKLY]) await expectRefused(root, name, query, false)
      // Neither a clean row elsewhere nor an export may wash the ambiguity out.
      const clean = supplementTable(`| ${id} | — | r |`)
      await put(root, weeklyFile(WEEK), researchLog(`${table(header, row)}\n\n${clean}`))
      await expectRefused(root, `${name}, clean row`, off)
      await put(root, weeklyFile(WEEK), researchLog(table(header, row)))
      await put(root, weeklyFile(WEEK, 'json'), exported([A]))
      await expectRefused(root, `${name}, export`, off)
    }
  })

  it('refuses a legal link followed or preceded by a broken one', async () => {
    const root = await vault()
    for (const cell of [
      '[[Alpha]] [[Gamma',
      '[[Gamma [[Alpha]]',
      '[[Gamma] [[Alpha]]',
      '[[Alpha]] Gamma]]',
      '[[Alpha]] [g](../../Elsewhere/Gamma.md',
      '[[Alpha]] [g](Gamma note.md)',
      '[[Alpha]] [g][ref]',
      '[[Alpha]] [[]]'
    ]) {
      await put(root, weeklyFile(WEEK), researchLog(supplementTable(`| ${id} | ${cell} | r |`)))
      await expectRefused(root, cell, off)
      await put(root, weeklyFile(WEEK), researchLog('Read [[Alpha]].'))
      await daily(root, DAY, `- L1: ${cell}`)
      const { result, opened } = await observe(root, { ...WEEKLY, kind: 'daily', date: DAY })
      expect({ cell, note: result.note?.status, token: result.noteToken, opened }).toMatchObject({
        cell,
        note: expect.not.stringMatching(/^available$/u),
        token: undefined,
        opened: []
      })
    }
  })

  const NOTE = '../../Notes/Alpha.md'

  it('refuses a destination with only one angle bracket, alone or beside a legal link', async () => {
    const root = await vault()
    for (const broken of [
      `[n](<${NOTE})`,
      `[n](${NOTE}>)`,
      `[n](<${NOTE} "t")`,
      `[n](${NOTE}> "t")`,
      `[n](<<${NOTE}>)`,
      '[n](<../../Elsewhere/Gamma.md)',
      '[n](<../ArXiv_Daily/ArXiv_Daily_2026-12-15.md)',
      '[n](<https://example.org/n)',
      '[n](https://example.org/n>)'
    ])
      for (const cell of [broken, `[[Alpha]] ${broken}`, `${broken} [[Alpha\\|a]]`])
        for (const [header, row] of [
          [
            ['arXiv', '笔记', '补录理由'],
            [id, cell, 'r']
          ],
          [
            ['arXiv', '笔记', '作者', '补录理由'],
            [id, cell, 'X', 'r']
          ]
        ] as Array<[string[], string[]]>) {
          await put(root, weeklyFile(WEEK), researchLog(table(header, row)))
          await expectRefused(root, `${cell}, ${header.length} columns`, off)
        }
  })

  it('refuses one-sided brackets on a daily note line and in the weekly body', async () => {
    for (const target of [`<${NOTE}`, `${NOTE}>`]) {
      const root = await vault()
      await daily(root, DAY, `- L1: [n](${target})`)
      const { result, opened } = await observe(root, { kind: 'daily', date: DAY, arxivId: A })
      expect(result.note).toMatchObject({ status: 'unavailable', body: '' })
      expect(result.noteToken).toBeUndefined()
      expect(opened).toEqual([])
      await daily(root, DAY, '- L1: [[Alpha]]')
      await put(root, weeklyFile(WEEK), researchLog(`Read [n](${target}).`))
      await expectRefused(root, `body ${target}`, WEEKLY, false)
    }
  })

  it('keeps plain and paired destinations beside ordinary extra columns', async () => {
    const root = await vault()
    for (const cell of [`[n](${NOTE})`, `[n](<${NOTE}>)`, `[n](${NOTE} "t")`, `[n](<${NOTE}> "t")`])
      for (const extra of ['X', 'see [x](<https://example.org/x)', 'a < b']) {
        const header = ['arXiv', '笔记', '备注', '补录理由']
        await put(root, weeklyFile(WEEK), researchLog(table(header, [id, cell, extra, 'r'])))
        await expectAlpha(root, `${cell}, ${extra}`, off)
      }
  })

  it('reads every note column of an ordinary weekly table', async () => {
    const root = await vault()
    const body = table(['Paper', '笔记', 'Paper note'], [id, '—', '[[../../Elsewhere/Alpha\\|a]]'])
    await put(
      root,
      weeklyFile(WEEK),
      `---\ntype: weekly\nsource: arxiv\ndate: ${WEEK}\n---\n# Week\n\n${body}\n`
    )
    const { result, opened } = await observe(root, off)
    expect(result.note).toMatchObject({ status: 'unavailable', body: '' })
    expect(result.noteToken).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('keeps a single note column beside ordinary extra columns', async () => {
    const root = await vault()
    for (const [header, row] of [
      [
        ['arXiv', '笔记', '补录理由'],
        [id, '[[Alpha\\|a]]', 'r']
      ],
      [
        ['arXiv', '笔记', '补录理由'],
        [id, '—', 'r']
      ],
      [
        ['arXiv', 'Paper note', '作者', '补录理由', '备注'],
        [id, '[[Alpha|a]]', 'X', 'r', 'see [[Topic]]']
      ],
      [
        ['arXiv ID', 'L1 笔记', '日期', '补录理由'],
        [id, '[[Alpha]]', '2026-12-01', `cf. ${arxivLink(B)}`]
      ]
    ] as Array<[string[], string[]]>) {
      await put(root, weeklyFile(WEEK), researchLog(table(header, row)))
      await expectAlpha(root, header.join(', '), off)
    }
  })
})
