import { mkdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { reportReaderResultSchema } from '../../shared/reportReader'
import { readReport, REPORT_READER_LIMITS } from './reportReader'
import {
  CURRENT_NOTES,
  LEGACY_DAILY,
  LEGACY_NOTES,
  cleanupRoots,
  dailyFile,
  dailyJson,
  dailyMarkdown,
  jsonPaper,
  l1Note,
  makeRoot,
  paperBlock,
  put,
  weeklyFile
} from './reportReader.fixtures'

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const C = '2612.00003'
const DATE = '2026-12-21'

async function dailyWith(root: string, extra = '', id = A) {
  await put(root, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(id, `Paper ${id}`, extra)]))
}

describe('readReport complete note resolution', () => {
  it('returns the complete verified L1 note literally with explicit metadata', async () => {
    const root = await makeRoot()
    await dailyWith(root)
    await put(root, `${CURRENT_NOTES}/Zhao_2026_Synthetic.md`, l1Note(A))
    await put(root, `${CURRENT_NOTES}/Other.md`, l1Note(B))
    await put(root, `${CURRENT_NOTES}/.hidden/Ignored.md`, l1Note(A))
    const result = await readReport(root, { kind: 'daily', arxivId: `${A}v3` })
    expect(result.note).toMatchObject({
      status: 'available',
      arxivId: A,
      level: 'L1',
      title: `Synthetic L1 ${A}`,
      tags: ['kv-cache', 'quantization'],
      projects: ['PILOT', 'DemoBench'],
      related: ['2601.00002'],
      links: ['Neighbour_Note']
    })
    const body = result.note!.body
    expect(body).toContain(`# Synthetic L1 ${A}`)
    expect(body).toContain('| Bits | Memory |\n|---|---|\n| 4 | 0.5x |')
    expect(body).toContain('$$ M = 2 N H D b / 8 $$')
    expect(body).toContain('- Provenance: synthetic fixture, not a measurement.')
    expect(body).not.toContain('arxiv_id')
    expect(JSON.stringify(result)).not.toContain(root)
    expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
  })

  it('follows an explicit wiki or Markdown note link and verifies the opened identity', async () => {
    const root = await makeRoot()
    await put(root, `${CURRENT_NOTES}/Deep/Named.md`, l1Note(A))
    await dailyWith(root, '- L1: [[Named|full note]]')
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note).toMatchObject({
      status: 'available'
    })
    await dailyWith(root, '- L1: [note](../../Notes/Deep/Named.md)')
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('available')
    await put(root, `${CURRENT_NOTES}/Wrong.md`, l1Note(B))
    await dailyWith(root, `- L1: [[${CURRENT_NOTES}/Wrong#Method]]`)
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note).toEqual({
      status: 'mismatch',
      arxivId: A,
      body: '',
      level: null,
      detail: expect.any(String)
    })
    await dailyWith(root, `- L1: [[${CURRENT_NOTES}/Absent]]`)
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('missing')
    await dailyWith(root, `- L1: [[${CURRENT_NOTES}/Deep/Named]] [[${CURRENT_NOTES}/Wrong]]`)
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('ambiguous')
  })

  it('distinguishes missing, ambiguous, disabled, unrelated, and unidentified notes', async () => {
    const root = await makeRoot()
    await dailyWith(root)
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('missing')
    await put(root, `${CURRENT_NOTES}/One.md`, l1Note(A))
    await put(root, `${CURRENT_NOTES}/Two.md`, l1Note(`${A}v2`))
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('ambiguous')
    expect(
      (await readReport(root, { kind: 'daily', arxivId: A, linkNotes: false })).note
    ).toMatchObject({ status: 'disabled', body: '' })
    expect((await readReport(root, { kind: 'daily', arxivId: C })).note).toMatchObject({
      status: 'unavailable',
      arxivId: C
    })
    await put(root, `${CURRENT_NOTES}/NoId.md`, '---\ntitle: x\n---\nbody')
    await put(root, `${CURRENT_NOTES}/Ref.md`, l1Note(B))
    await dailyWith(root, `- L1: [[${CURRENT_NOTES}/NoId]]`)
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('mismatch')
    expect((await readReport(root, { kind: 'daily' })).note).toBeUndefined()
  })

  it('reports an incomplete note scan as unavailable instead of a verified absence', async () => {
    const root = await makeRoot()
    await dailyWith(root)
    await put(root, 'elsewhere.md', l1Note(A))
    await mkdir(join(root, CURRENT_NOTES), { recursive: true })
    await symlink(join(root, 'elsewhere.md'), join(root, CURRENT_NOTES, 'Linked.md'))
    await put(root, `${CURRENT_NOTES}/Dup.md`, '---\narxiv_id: 1\narxiv_id: 2\n---\n')
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('unavailable')
    await dailyWith(root, `- L1: [[${CURRENT_NOTES}/Linked]]`)
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('unavailable')
  })

  it('refuses oversized notes and an unsafe notes folder', async () => {
    const root = await makeRoot()
    await dailyWith(root)
    await put(
      root,
      `${CURRENT_NOTES}/Big.md`,
      l1Note(A, '', 'x'.repeat(REPORT_READER_LIMITS.noteBytes))
    )
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe('unavailable')
    const second = await makeRoot()
    await dailyWith(second)
    await put(second, 'real/One.md', l1Note(A))
    await mkdir(join(second, 'Literatures'), { recursive: true })
    await symlink(join(second, 'real'), join(second, CURRENT_NOTES))
    expect((await readReport(second, { kind: 'daily', arxivId: A })).note?.status).toBe(
      'unavailable'
    )
  })

  it('reads legacy L1/L2 notes and a custom notes folder independently of digests', async () => {
    const root = await makeRoot()
    await put(
      root,
      dailyFile(DATE, 'md', LEGACY_DAILY),
      dailyMarkdown(DATE, [paperBlock(A), paperBlock(B)])
    )
    await put(
      root,
      `${LEGACY_NOTES}/L1_Deep_Read/Domain/A.md`,
      `---\narxiv_id: ${A}\n---\n# A body`
    )
    await put(
      root,
      `${LEGACY_NOTES}/L2_Structured/Domain/B.md`,
      `---\narxiv_id: "${B}"\n---\n# B body`
    )
    expect((await readReport(root, { kind: 'daily', arxivId: A })).note).toMatchObject({
      status: 'available',
      level: 'L1',
      body: '# A body'
    })
    expect((await readReport(root, { kind: 'daily', arxivId: B })).note).toMatchObject({
      status: 'available',
      level: 'L2'
    })
    await put(root, 'My Notes/C.md', l1Note(A, 'level: l2\n'.replace('level: l2\n', '')))
    const custom = await readReport(root, { kind: 'daily', arxivId: A, notesDir: 'My Notes' })
    expect(custom.note).toMatchObject({ status: 'available', level: 'L1' })
    const absent = await readReport(root, { kind: 'daily', arxivId: A, notesDir: 'Absent' })
    expect(absent.note?.status).toBe('missing')
  })

  it('uses only a JSON notePath inside the notes folder', async () => {
    const root = await makeRoot()
    await put(root, `${CURRENT_NOTES}/J.md`, l1Note(A))
    await put(root, 'Outside/J.md', l1Note(A))
    const write = (notePath: string | null) =>
      put(root, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(A, { notePath })]))
    await write(`${CURRENT_NOTES}/J.md`)
    const linked = await readReport(root, { kind: 'daily', arxivId: A })
    expect(linked.papers[0]!.hasNoteReference).toBe(true)
    expect(linked.note?.status).toBe('available')
    for (const notePath of ['Outside/J.md', '../x.md', '/etc/passwd']) {
      await write(notePath)
      expect((await readReport(root, { kind: 'daily', arxivId: A })).note?.status).toBe(
        'unavailable'
      )
    }
  })
})

describe('readReport weekly editions', () => {
  const weekly = (body: string, frontmatter = '') =>
    `---\ntype: weekly\nsource: arxiv\ndate: '2026-12-20'\ncoverage_start: 2026-12-14\n` +
    `coverage_end: 2026-12-20\nexecuted_at: 2026-12-21T07:30:00+01:00\nrun_status: completed\n` +
    `selected: 20\nscanned: 5000\n${frontmatter}---\n# Weekly\n\n${body}`

  it('separates coverage from execution and resolves cross-date recommendations', async () => {
    const root = await makeRoot()
    for (let day = 1; day <= 12; day += 1) {
      const date = `2026-12-${String(day + 8).padStart(2, '0')}`
      await put(root, dailyFile(date), dailyMarkdown(date, [paperBlock('2612.10000')]))
    }
    const table =
      `## Recommended deep reads\n\n| # | Paper | Relevance | Score | Why | From |\n|---|---|---|---|---|---|\n` +
      `| 1 | [Old pick](https://arxiv.org/abs/${A}) | direct | 9/10 | Older than ten dailies | [[ArXiv_Daily_2026-12-01]] |\n` +
      `| 2 | [${B}](https://arxiv.org/abs/${B}) | adjacent | — | — | 2026-12-15 |\n\n`
    const detail = `## Details\n\n${paperBlock(C, 'Block pick')}\n${paperBlock(A, 'Repeat of A')}`
    await put(root, weeklyFile('2026-12-20'), weekly(table + detail))
    await put(root, `${CURRENT_NOTES}/Old.md`, l1Note(A))
    const result = await readReport(root, { kind: 'weekly', arxivId: A })
    expect(result).toMatchObject({
      kind: 'weekly',
      date: '2026-12-20',
      dates: ['2026-12-20'],
      status: 'completed',
      format: 'markdown',
      coverageStart: '2026-12-14',
      coverageEnd: '2026-12-20',
      executedAt: '2026-12-21T07:30:00+01:00',
      selected: 20,
      scanned: 5000,
      papers: [
        {
          arxivId: A,
          title: 'Old pick',
          priority: 'direct',
          score: 9,
          reason: 'Older than ten dailies',
          sourceDate: '2026-12-01'
        },
        { arxivId: C, title: 'Block pick', priority: 'direct', score: 8 },
        {
          arxivId: B,
          title: B,
          priority: 'adjacent',
          score: null,
          reason: null,
          sourceDate: '2026-12-15'
        }
      ],
      note: { status: 'available', level: 'L1' }
    })
  })

  it('accepts a combined coverage field and rejects unsafe weekly metadata', async () => {
    const root = await makeRoot()
    const plain = (fm: string) => `---\ndate: 2026-12-20\n${fm}---\n# Weekly\n\n${paperBlock(A)}`
    await put(root, weeklyFile('2026-12-20'), plain('coverage: 2026-12-14 – 2026-12-20\n'))
    expect(await readReport(root, { kind: 'weekly' })).toMatchObject({
      status: 'completed',
      coverageStart: '2026-12-14',
      coverageEnd: '2026-12-20',
      selected: null,
      scanned: null
    })
    const bad = [
      'coverage_start: 2026-12-21\ncoverage_end: 2026-12-14\n',
      'coverage_start: 2026-12-14\n',
      'coverage: sometime\n',
      'executed_at: yesterday\n',
      'run_status: maybe\n',
      'source: github\n'
    ]
    for (const fm of bad) {
      await put(root, weeklyFile('2026-12-20'), plain(fm))
      expect((await readReport(root, { kind: 'weekly' })).status).toBe('invalid')
    }
    await put(root, weeklyFile('2026-12-20'), plain('').replace('2026-12-20\n', '2026-12-19\n'))
    expect((await readReport(root, { kind: 'weekly' })).status).toBe('invalid')
    await put(root, weeklyFile('2026-12-20'), plain('run_status: no-source\n'))
    expect((await readReport(root, { kind: 'weekly' })).status).toBe('invalid')
    // R10: an empty week must still identify itself as a weekly report.
    await put(root, weeklyFile('2026-12-20'), `---\ndate: 2026-12-20\n---\n# Empty week\n`)
    expect((await readReport(root, { kind: 'weekly' })).status).toBe('invalid')
    await put(
      root,
      weeklyFile('2026-12-20'),
      `---\ntype: weekly\ndate: 2026-12-20\n---\n# Empty week\n`
    )
    expect(await readReport(root, { kind: 'weekly' })).toMatchObject({ status: 'no-results' })
  })

  it('validates a versioned weekly JSON export fail-closed', async () => {
    const root = await makeRoot()
    const exportV1 = (extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        schemaVersion: 1,
        kind: 'weekly',
        source: 'arxiv',
        date: '2026-12-20',
        coverageStart: '2026-12-14',
        coverageEnd: '2026-12-20',
        executedAt: '2026-12-21T07:30:00Z',
        runStatus: 'partial',
        selected: 20,
        scanned: null,
        papers: [{ ...jsonPaper(A), sourceDate: '2026-12-02', notePath: `${CURRENT_NOTES}/W.md` }],
        ...extra
      })
    await put(root, weeklyFile('2026-12-20', 'json'), exportV1())
    await put(root, `${CURRENT_NOTES}/W.md`, l1Note(A))
    expect(await readReport(root, { kind: 'weekly', arxivId: A })).toMatchObject({
      status: 'partial',
      format: 'json-v1',
      coverageStart: '2026-12-14',
      executedAt: '2026-12-21T07:30:00Z',
      papers: [{ arxivId: A, sourceDate: '2026-12-02', hasNoteReference: true }],
      note: { status: 'available' }
    })
    for (const extra of [
      { schemaVersion: 2 },
      { kind: 'daily' },
      { coverageEnd: '2026-12-01' },
      { extra: 1 }
    ]) {
      await put(root, weeklyFile('2026-12-20', 'json'), exportV1(extra))
      expect(await readReport(root, { kind: 'weekly' })).toMatchObject({
        status: 'invalid',
        format: 'json-v1'
      })
    }
  })
})
