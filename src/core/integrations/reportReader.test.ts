import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { reportReaderResultSchema } from '../../shared/reportReader'
import { readReport, REPORT_READER_LIMITS } from './reportReader'
import {
  CURRENT_DAILY,
  LEGACY_DAILY,
  cleanupRoots,
  dailyFile,
  dailyJson,
  dailyMarkdown,
  jsonPaper,
  makeRoot,
  paperBlock,
  put
} from './reportReader.fixtures'

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'

function expectNoRoot(result: unknown, root: string) {
  expect(JSON.stringify(result)).not.toContain(root)
  expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
}

describe('readReport root and layout boundaries', () => {
  it('never reads an implicit, relative, missing, or symlinked root', async () => {
    const root = await makeRoot()
    await put(root, 'real/' + dailyFile('2026-12-20'), dailyMarkdown('2026-12-20', [paperBlock(A)]))
    await symlink(join(root, 'real'), join(root, 'linked'))
    for (const candidate of ['', 'relative/vault', join(root, 'absent'), join(root, 'linked')]) {
      const result = await readReport(candidate, { kind: 'daily' })
      expect(result).toMatchObject({ status: 'unavailable', papers: [], date: null, body: '' })
      expectNoRoot(result, root)
    }
  })

  it.each([
    ['Example angle', true],
    ['My_Project-2 angle', true],
    ['课题 angle', true],
    ['推荐理由', true],
    ['A wide angle', false],
    ['angle', false],
    [`${'a'.repeat(61)} angle`, false]
  ])('reads the reason of a paper after "%s": %s', async (label, isReason) => {
    const root = await makeRoot()
    const block = paperBlock(A).replace('- Example angle:', `- ${label}:`)
    await put(root, dailyFile('2026-12-20'), dailyMarkdown('2026-12-20', [block]))
    const { papers } = await readReport(root, { kind: 'daily' })
    expect(papers).toHaveLength(1)
    expect(papers[0]!.reason).toBe(isReason ? `Synthetic reason for ${A}.` : null)
  })

  it('lists multiple dates newest first and reads the latest when date is omitted', async () => {
    const root = await makeRoot()
    for (const date of ['2026-12-18', '2026-12-21', '2026-12-20']) {
      await put(root, dailyFile(date), dailyMarkdown(date, [paperBlock(A)]))
    }
    await put(root, `${CURRENT_DAILY}/notes.md`, 'not a dated digest')
    await put(root, `${CURRENT_DAILY}/ArXiv_Daily_2026-02-30.md`, 'impossible calendar date')
    const latest = await readReport(root, { kind: 'daily' })
    expect(latest).toMatchObject({
      kind: 'daily',
      dates: ['2026-12-21', '2026-12-20', '2026-12-18'],
      date: '2026-12-21',
      status: 'completed',
      format: 'markdown',
      layout: 'current',
      scanned: 42,
      selected: 1,
      papers: [
        {
          arxivId: A,
          title: `Synthetic paper ${A}`,
          priority: 'direct',
          score: 8,
          reason: `Synthetic reason for ${A}.`
        }
      ]
    })
    expect(latest.body).toContain('## Selected papers')
    expect(latest.body).not.toContain('run_status')
    expectNoRoot(latest, root)
    const older = await readReport(root, { kind: 'daily', date: '2026-12-18' })
    expect(older).toMatchObject({ date: '2026-12-18', status: 'completed' })
  })

  it('reports a missing date without falling back to a stale edition', async () => {
    const root = await makeRoot()
    await put(root, dailyFile('2026-12-20'), dailyMarkdown('2026-12-20', [paperBlock(A)]))
    const result = await readReport(root, { kind: 'daily', date: '2026-12-21', arxivId: A })
    expect(result).toMatchObject({
      status: 'missing',
      date: '2026-12-21',
      dates: ['2026-12-20'],
      papers: [],
      selected: null,
      scanned: null,
      body: '',
      note: { status: 'unavailable', arxivId: A, body: '', level: null }
    })
    expect(await readReport(await makeRoot(), { kind: 'daily' })).toMatchObject({
      status: 'missing',
      date: null,
      dates: []
    })
  })

  it('supports the legacy layout and prefers the current layout when both exist', async () => {
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-11-01', 'md', LEGACY_DAILY),
      dailyMarkdown('2026-11-01', [paperBlock(A)])
    )
    expect(await readReport(root, { kind: 'daily' })).toMatchObject({
      layout: 'legacy',
      date: '2026-11-01',
      status: 'completed'
    })
    await put(root, dailyFile('2026-10-01'), dailyMarkdown('2026-10-01', [paperBlock(B)]))
    expect(await readReport(root, { kind: 'daily' })).toMatchObject({
      layout: 'current',
      dates: ['2026-10-01'],
      papers: [{ arxivId: B }]
    })
  })

  it('reads a validated custom folder and does not substitute defaults', async () => {
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-01', 'md', 'Reading/Daily'),
      dailyMarkdown('2026-12-01', [paperBlock(A)])
    )
    await put(root, dailyFile('2026-12-02'), dailyMarkdown('2026-12-02', [paperBlock(B)]))
    expect(await readReport(root, { kind: 'daily', dailyDir: 'Reading/Daily' })).toMatchObject({
      layout: 'custom',
      dates: ['2026-12-01'],
      papers: [{ arxivId: A }]
    })
    expect(await readReport(root, { kind: 'daily', dailyDir: 'Reading/Absent' })).toMatchObject({
      status: 'missing',
      layout: 'custom',
      dates: []
    })
    for (const dailyDir of [
      '../outside',
      '/abs/path',
      '.hidden/x',
      'a\\b',
      'a//b',
      'C:/x',
      '~/x'
    ]) {
      const result = await readReport(root, { kind: 'daily', dailyDir } as never)
      expect(result).toMatchObject({ status: 'invalid', papers: [], date: null })
      expectNoRoot(result, root)
    }
  })

  it.each([undefined, 'Reading/Daily'])(
    'says that a folder is empty only when it was listed (%s)',
    async (dailyDir) => {
      const root = await makeRoot()
      const query = { kind: 'daily' as const, ...(dailyDir ? { dailyDir } : {}) }
      expect(await readReport(root, query)).not.toHaveProperty('emptyFolder')
      const file = dailyFile('2026-12-01', 'md', dailyDir)
      await put(root, file, dailyMarkdown('2026-12-01', [paperBlock(A)]))
      expect(await readReport(root, query)).not.toHaveProperty('emptyFolder')
      await rm(join(root, file))
      const empty = await readReport(root, query)
      expect(empty).toMatchObject({ status: 'missing', dates: [], emptyFolder: true })
      expect(reportReaderResultSchema.safeParse(empty).success).toBe(true)
      expect(reportReaderResultSchema.safeParse({ ...empty, dates: ['2026-12-01'] }).success).toBe(
        false
      )
    }
  )

  it('refuses symlinked folders and files instead of following or substituting them', async () => {
    const root = await makeRoot()
    await put(
      root,
      'elsewhere/' + dailyFile('2026-12-03'),
      dailyMarkdown('2026-12-03', [paperBlock(A)])
    )
    await put(
      root,
      dailyFile('2026-12-01', 'md', LEGACY_DAILY),
      dailyMarkdown('2026-12-01', [paperBlock(B)])
    )
    await mkdir(join(root, 'Literatures/Digests'), { recursive: true })
    await symlink(join(root, 'elsewhere', CURRENT_DAILY), join(root, CURRENT_DAILY))
    const viaDir = await readReport(root, { kind: 'daily' })
    expect(viaDir).toMatchObject({ status: 'unavailable', papers: [], dates: [] })
    expectNoRoot(viaDir, root)

    const second = await makeRoot()
    await put(second, 'outside.md', dailyMarkdown('2026-12-04', [paperBlock(A)]))
    await mkdir(join(second, CURRENT_DAILY), { recursive: true })
    await symlink(join(second, 'outside.md'), join(second, dailyFile('2026-12-04')))
    const viaFile = await readReport(second, { kind: 'daily' })
    expect(viaFile).toMatchObject({ status: 'unavailable', date: '2026-12-04', papers: [] })
    expect(viaFile.dates).toEqual(['2026-12-04'])
  })

  it('refuses oversized and non-UTF-8 reports', async () => {
    const root = await makeRoot()
    const big =
      dailyMarkdown('2026-12-05', [paperBlock(A)]) + 'x'.repeat(REPORT_READER_LIMITS.reportBytes)
    await put(root, dailyFile('2026-12-05'), big)
    await put(
      root,
      dailyFile('2026-12-06'),
      Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0xfe, 0x0a])
    )
    expect(await readReport(root, { kind: 'daily', date: '2026-12-05' })).toMatchObject({
      status: 'unavailable',
      body: ''
    })
    expect(await readReport(root, { kind: 'daily', date: '2026-12-06' })).toMatchObject({
      status: 'invalid',
      body: ''
    })
  })

  it('does not modify any source file while reading', async () => {
    const root = await makeRoot()
    const path = dailyFile('2026-12-07')
    await put(root, path, dailyMarkdown('2026-12-07', [paperBlock(A)]))
    const before = createHash('sha256')
      .update(await readFile(join(root, path)))
      .digest('hex')
    await readReport(root, { kind: 'daily', arxivId: A })
    const after = createHash('sha256')
      .update(await readFile(join(root, path)))
      .digest('hex')
    expect(after).toBe(before)
  })
})

describe('readReport daily formats and statuses', () => {
  it('prefers a valid JSON v1 export and hides a same-date digest whose papers differ', async () => {
    const root = await makeRoot()
    const date = '2026-12-10'
    await put(
      root,
      dailyFile(date, 'json'),
      dailyJson(date, [jsonPaper(A), jsonPaper(B, { priority: 'direct' })])
    )
    await put(root, dailyFile(date), dailyMarkdown(date, [paperBlock('2612.00009')]))
    const result = await readReport(root, { kind: 'daily', date })
    expect(result).toMatchObject({
      status: 'completed',
      format: 'json-v1',
      selected: 2,
      scanned: 9,
      papers: [
        { arxivId: B, priority: 'direct' },
        { arxivId: A, priority: 'adjacent', score: 6 }
      ]
    })
    // R10: the digest lists another paper, so it is not provenance for this export.
    expect(result.body).toBe('')
    expect(result.detail).toMatch(/not shown/u)
    expect(await readReport(root, { kind: 'daily', date, format: 'markdown' })).toMatchObject({
      format: 'markdown',
      papers: [{ arxivId: '2612.00009' }]
    })
  })

  it('fails closed on malformed or mismatched JSON and only uses Markdown when JSON is absent', async () => {
    const root = await makeRoot()
    const cases: Array<[string, string]> = [
      ['2026-12-11', '{ not json'],
      ['2026-12-12', dailyJson('2026-12-12', [jsonPaper(A)], { schemaVersion: 2 })],
      ['2026-12-13', dailyJson('2026-12-01', [jsonPaper(A)])],
      ['2026-12-14', dailyJson('2026-12-14', [jsonPaper(A)], { selected: 2 })],
      ['2026-12-15', dailyJson('2026-12-15', [jsonPaper(A)], { digestPath: 'Elsewhere/x.md' })]
    ]
    for (const [date, json] of cases) {
      await put(root, dailyFile(date, 'json'), json)
      await put(root, dailyFile(date), dailyMarkdown(date, [paperBlock(B)]))
      const result = await readReport(root, { kind: 'daily', date })
      expect(result).toMatchObject({ status: 'invalid', format: 'json-v1', papers: [], body: '' })
      expect(result.detail).toMatch(/choose the Markdown format/u)
    }
    await put(root, dailyFile('2026-12-16'), dailyMarkdown('2026-12-16', [paperBlock(B)]))
    expect(await readReport(root, { kind: 'daily', date: '2026-12-16' })).toMatchObject({
      status: 'completed',
      format: 'markdown'
    })
    expect(
      await readReport(root, { kind: 'daily', date: '2026-12-16', format: 'json' })
    ).toMatchObject({
      status: 'missing',
      format: null
    })
    const jsonDates = await readReport(root, { kind: 'daily', format: 'json' })
    expect(jsonDates.dates).toEqual([
      '2026-12-15',
      '2026-12-14',
      '2026-12-13',
      '2026-12-12',
      '2026-12-11'
    ])
  })

  it('accepts a JSON digestPath that names the same-date digest in the resolved folder', async () => {
    const root = await makeRoot()
    const date = '2026-12-17'
    await put(
      root,
      dailyFile(date, 'json'),
      dailyJson(date, [jsonPaper(A)], { digestPath: dailyFile(date) })
    )
    expect(await readReport(root, { kind: 'daily', date, format: 'json' })).toMatchObject({
      status: 'completed',
      format: 'json-v1',
      body: ''
    })
  })

  it('keeps partial, no-source, and no-results distinct from missing and unavailable', async () => {
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-01'),
      dailyMarkdown('2026-12-01', [paperBlock(A)], { status: 'partial' })
    )
    await put(
      root,
      dailyFile('2026-12-02'),
      dailyMarkdown('2026-12-02', [], { status: 'no-source' })
    )
    await put(root, dailyFile('2026-12-03'), dailyMarkdown('2026-12-03', []))
    await put(
      root,
      dailyFile('2026-12-04', 'json'),
      dailyJson('2026-12-04', [], { runStatus: 'no-source' })
    )
    await put(
      root,
      dailyFile('2026-12-05', 'json'),
      dailyJson('2026-12-05', [], { scannedScope: 'batch', scanned: 3 })
    )
    const statuses = await Promise.all(
      ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map(async (date) => {
        const { status, selected, scanned } = await readReport(root, { kind: 'daily', date })
        return { status, selected, scanned }
      })
    )
    expect(statuses).toEqual([
      { status: 'partial', selected: 1, scanned: 42 },
      { status: 'no-source', selected: 0, scanned: 42 },
      { status: 'no-results', selected: 0, scanned: 42 },
      { status: 'no-source', selected: 0, scanned: 9 },
      { status: 'no-results', selected: 0, scanned: null }
    ])
  })

  it('rejects invalid, duplicate, untrusted, or ambiguous paper identity', async () => {
    const root = await makeRoot()
    const evilHost = paperBlock(A).replace('https://arxiv.org/abs/', 'https://evil.example/abs/')
    const scriptLink = paperBlock(A).replace(`https://arxiv.org/abs/${A}v1`, 'javascript:alert(1)')
    const twoIds = paperBlock(A).replace(' · cs.LG', ` · [x](https://arxiv.org/abs/${B})`)
    const invalid: Array<[string, string]> = [
      ['2026-11-01', dailyMarkdown('2026-11-01', [evilHost])],
      ['2026-11-02', dailyMarkdown('2026-11-02', [scriptLink])],
      ['2026-11-03', dailyMarkdown('2026-11-03', [twoIds])],
      ['2026-11-04', dailyMarkdown('2026-11-04', [paperBlock(A), paperBlock(A)])],
      ['2026-11-05', dailyMarkdown('2026-11-05', [paperBlock(A)], { selected: 2 })],
      ['2026-11-06', dailyMarkdown('2026-11-07', [paperBlock(A)])],
      ['2026-11-08', dailyMarkdown('2026-11-08', [paperBlock(A)], { status: 'done' })],
      ['2026-11-09', dailyMarkdown('2026-11-09', [paperBlock(A)], { status: 'no-source' })],
      ['2026-11-10', 'no frontmatter at all'],
      ['2026-11-11', dailyMarkdown('2026-11-11', [paperBlock(A)], { extra: 'date: 2026-11-11\n' })],
      [
        '2026-11-12',
        dailyMarkdown('2026-11-12', [paperBlock(A)]).replace('type: feed', 'type: note')
      ],
      ['2026-11-13', dailyMarkdown('2026-11-13', [paperBlock(A)], { extra: 'selected: 999\n' })],
      ['2026-11-14', dailyMarkdown('2026-11-14', [paperBlock(A, 'x', '', 'x — 11/10 direct')])],
      [
        '2026-11-15',
        dailyMarkdown('2026-11-15', [paperBlock(A)]).replace('scanned: 42', 'scanned: lots')
      ]
    ]
    for (const [date, content] of invalid) {
      await put(root, dailyFile(date), content)
      const result = await readReport(root, { kind: 'daily', date })
      expect({ date, status: result.status, papers: result.papers }).toEqual({
        date,
        status: 'invalid',
        papers: []
      })
      expect(result.detail.length).toBeGreaterThan(0)
      expectNoRoot(result, root)
    }
  })

  it('keeps hostile text literal and does not derive identity or links from it', async () => {
    const root = await makeRoot()
    const hostileTitle = '<img src=x onerror=alert(1)> [[Secret/Path|Alias]] \u202eevil'
    const block = paperBlock(
      A,
      hostileTitle,
      '- Extra: <script>alert(2)</script> [run](javascript:alert(3))'
    )
    await put(root, dailyFile('2026-12-20'), dailyMarkdown('2026-12-20', [block]))
    const result = await readReport(root, { kind: 'daily' })
    expect(result.status).toBe('completed')
    expect(result.papers[0]!.title).toBe('<img src=x onerror=alert(1)> Alias evil')
    expect(result.body).toContain('<script>alert(2)</script>')
    expect(result.body).toContain('[run](javascript:alert(3))')
    expect(result.papers[0]!.related ?? []).toEqual([])
  })

  it('records explicit related arXiv references and daily source links on a paper', async () => {
    const root = await makeRoot()
    const extra =
      `- Compare: [baseline](https://arxiv.org/abs/${B}) and [[ArXiv_Daily_2026-11-30]]\n` +
      `- Note: [[${'Literatures/Notes'}/Paper_A|A note]]`
    await put(
      root,
      dailyFile('2026-12-20'),
      dailyMarkdown('2026-12-20', [paperBlock(A, 'T', extra)])
    )
    const result = await readReport(root, { kind: 'daily', linkNotes: false })
    expect(result.papers[0]).toMatchObject({
      arxivId: A,
      related: [B],
      sourceDate: '2026-11-30',
      hasNoteReference: true
    })
  })
})
