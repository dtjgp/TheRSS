import { afterEach, describe, expect, it } from 'vitest'
import { readReport } from './reportReader'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  dailyMarkdown,
  jsonPaper,
  makeRoot,
  paperBlock,
  put,
  weeklyFile
} from './reportReader.fixtures'
import { frontmatterFields, linksIn, plainText, wikiNames } from './reportReaderMarkdown'

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const C = '2612.00003'
const DATE = '2026-12-10'
const WEEK = '2026-12-20'

function elapsed(action: () => unknown): number {
  const start = performance.now()
  action()
  return performance.now() - start
}

describe('bounded Markdown link handling (R7)', () => {
  it('keeps ordinary mixed links readable and literal', () => {
    const text =
      'See [[Notes/Deep/Target#Method|the note]], [[Plain]], [label](https://example.org/a b) ' +
      'and ![figure](img.png) plus [[Escaped\\|alias]] and `[[code]]`.'
    expect(plainText(text, 1_000)).toBe(
      'See the note, Plain, label and !figure plus alias and `code`.'
    )
    expect(linksIn('[[A/B#h|x]] [y](../Notes/N.md "title") ![i](p.png) [z](<a.md>)')).toEqual([
      { target: 'A/B', wiki: true },
      { target: '../Notes/N.md', wiki: false },
      { target: 'a.md', wiki: false }
    ])
    expect(wikiNames('[[Folder/Name.md|alias]] [[Other#Head]] [[Name]]')).toEqual(['Name', 'Other'])
    // A Markdown label may contain `[`; the first `](` closes it, as in the previous regex.
    expect(plainText('[[a]](b) [unclosed [x](y) [[open', 100)).toBe('a(b) unclosed [x [[open')
  })

  it('handles long unclosed brackets and whitespace runs in linear time', () => {
    const size = 400_000
    const hostile = [
      '['.repeat(size),
      '[['.repeat(size / 2),
      '[a]('.repeat(size / 4),
      '[x]' + '('.repeat(size),
      '![['.repeat(size / 3),
      `${'['.repeat(size / 2)}${']'.repeat(size / 2)}`
    ]
    for (const text of hostile) {
      expect(elapsed(() => plainText(text, 2_000))).toBeLessThan(1_500)
      expect(elapsed(() => linksIn(text))).toBeLessThan(1_500)
    }
    const spaces = `key: value${' \t'.repeat(size / 2)}x`
    expect(elapsed(() => frontmatterFields(spaces))).toBeLessThan(1_500)
    expect(frontmatterFields('key: value  # comment\nother: "a # b"').get('key')).toBe('value')
  })

  it('reads an edition with a very long unclosed-bracket line without stalling', async () => {
    const root = await makeRoot()
    const hostile = `- Extra: ${'[['.repeat(200_000)} ${'['.repeat(200_000)}`
    const heading = `word${' '.repeat(100_000)}x — 8/10 direct`
    const blocks = [paperBlock(A, 'T', hostile), paperBlock(B, 'T', '', heading)]
    await put(root, dailyFile(DATE), dailyMarkdown(DATE, blocks))
    const start = performance.now()
    const result = await readReport(root, { kind: 'daily', date: DATE })
    expect(performance.now() - start).toBeLessThan(5_000)
    expect(result.status).toBe('completed')
    expect(result.papers.map(({ arxivId }) => arxivId).sort()).toEqual([A, B])
    expect(result.papers.find(({ arxivId }) => arxivId === B)!.title.length).toBeLessThanOrEqual(
      1_000
    )
  })
})

describe('original JSON and companion provenance (R10)', () => {
  it('parses the unmodified JSON bytes and rejects raw control characters', async () => {
    const root = await makeRoot()
    const raw = dailyJson(DATE, [jsonPaper(A, { title: 'Bad\u0001Title' })])
    expect(raw).toContain('\\u0001')
    await put(root, dailyFile(DATE, 'json'), raw.replace('\\u0001', '\u0001'))
    expect(await readReport(root, { kind: 'daily', date: DATE })).toMatchObject({
      status: 'invalid',
      format: 'json-v1',
      papers: []
    })
    // Valid positive sample: CRLF whitespace and an escaped control character, with the inner date
    // matching the file date.
    const valid = dailyJson('2026-12-11', [jsonPaper(A, { title: 'Bad\u0001Title' })])
    await put(root, dailyFile('2026-12-11', 'json'), valid.replaceAll(',', ',\r\n'))
    expect(await readReport(root, { kind: 'daily', date: '2026-12-11' })).toMatchObject({
      status: 'completed',
      papers: [{ arxivId: A, title: 'Bad Title' }]
    })
  })

  it('uses a companion digest only when its source, date, role, and papers match', async () => {
    const root = await makeRoot()
    await put(root, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(A), jsonPaper(B)]))
    await put(root, dailyFile(DATE), dailyMarkdown(DATE, [paperBlock(A), paperBlock(B)]))
    const matched = await readReport(root, { kind: 'daily', date: DATE })
    expect(matched).toMatchObject({ status: 'completed', format: 'json-v1' })
    expect(matched.body).toContain(`Synthetic daily ${DATE}`)
    expect(matched.detail).toMatch(/same-date Markdown digest/u)
    const mismatches = [
      dailyMarkdown(DATE, [paperBlock(A), paperBlock(C)]),
      dailyMarkdown(DATE, [paperBlock(A)]),
      dailyMarkdown(DATE, [paperBlock(A), paperBlock(B)]).replace('type: feed', 'type: weekly'),
      dailyMarkdown(DATE, [paperBlock(A), paperBlock(B)]).replace('source: arxiv', 'source: x'),
      dailyMarkdown('2026-12-09', [paperBlock(A), paperBlock(B)]),
      `# Synthetic daily ${DATE}\n\nNo frontmatter.`
    ]
    for (const companion of mismatches) {
      await put(root, dailyFile(DATE), companion)
      const result = await readReport(root, { kind: 'daily', date: DATE })
      expect(result).toMatchObject({ status: 'completed', format: 'json-v1', body: '' })
      expect(result.papers.map(({ arxivId }) => arxivId).sort()).toEqual([A, B])
      expect(result.detail).toMatch(/not shown/u)
    }
  })

  it('keeps a weekly companion only when it is a matching weekly report', async () => {
    const root = await makeRoot()
    const exportV1 = JSON.stringify({
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: WEEK,
      coverageStart: '2026-12-14',
      coverageEnd: WEEK,
      runStatus: 'completed',
      selected: 1,
      scanned: null,
      papers: [{ ...jsonPaper(A), sourceDate: '2026-12-02' }]
    })
    await put(root, weeklyFile(WEEK, 'json'), exportV1)
    const weeklyMd = (fm: string) =>
      `---\ntype: weekly\nsource: arxiv\ndate: '${WEEK}'\n${fm}---\n# Week body\n\n${paperBlock(A)}`
    await put(
      root,
      weeklyFile(WEEK),
      weeklyMd('coverage_start: 2026-12-14\ncoverage_end: 2026-12-20\n')
    )
    expect((await readReport(root, { kind: 'weekly' })).body).toContain('# Week body')
    for (const fm of ['coverage_start: 2026-12-07\ncoverage_end: 2026-12-13\n']) {
      await put(root, weeklyFile(WEEK), weeklyMd(fm))
      expect((await readReport(root, { kind: 'weekly' })).body).toBe('')
    }
    await put(root, weeklyFile(WEEK), dailyMarkdown(WEEK, [paperBlock(A)]))
    expect((await readReport(root, { kind: 'weekly' })).body).toBe('')
  })
})

describe('weekly Markdown role and semantics (R10)', () => {
  it('rejects unrelated data in the weekly folder and keeps documented empty reports', async () => {
    const root = await makeRoot()
    const cases: Array<[string, string]> = [
      ['unrelated', `---\ndate: ${WEEK}\n---\n# Meeting notes\n\n${paperBlock(A)}`],
      ['no-date', `---\ntype: weekly\nsource: arxiv\n---\n# Week\n\n${paperBlock(A)}`],
      ['daily-role', dailyMarkdown(WEEK, [paperBlock(A)])],
      ['bare-empty', `---\ndate: ${WEEK}\n---\n# Empty week\n`]
    ]
    for (const [name, content] of cases) {
      await put(root, weeklyFile(WEEK), content)
      const result = await readReport(root, { kind: 'weekly' })
      expect({ name, status: result.status, papers: result.papers }).toEqual({
        name,
        status: 'invalid',
        papers: []
      })
    }
    const empty = `---\ntype: weekly\nsource: arxiv\ndate: '${WEEK}'\nrun_status: completed\nselected: 0\n---\n# Empty week\n`
    await put(root, weeklyFile(WEEK), empty)
    expect(await readReport(root, { kind: 'weekly' })).toMatchObject({
      status: 'no-results',
      selected: 0,
      papers: []
    })
    const covered = `---\ndate: ${WEEK}\ncoverage: 2026-12-14 – 2026-12-20\n---\n# Week\n\n${paperBlock(A)}`
    await put(root, weeklyFile(WEEK), covered)
    expect((await readReport(root, { kind: 'weekly' })).status).toBe('completed')
  })

  it('does not cite a daily edition newer than the weekly report', async () => {
    const root = await makeRoot()
    const table =
      `| Paper | From |\n|---|---|\n| [P](https://arxiv.org/abs/${A}) | [[ArXiv_Daily_2026-12-30]] |\n` +
      `| [Q](https://arxiv.org/abs/${B}) | 2026-12-15 |\n`
    await put(root, weeklyFile(WEEK), `---\ntype: weekly\ndate: ${WEEK}\n---\n# Week\n\n${table}\n`)
    const result = await readReport(root, { kind: 'weekly' })
    expect(result.status).toBe('completed')
    expect(result.papers.find(({ arxivId }) => arxivId === A)!.sourceDate).toBeUndefined()
    expect(result.papers.find(({ arxivId }) => arxivId === B)!.sourceDate).toBe('2026-12-15')
    const future = JSON.stringify({
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: WEEK,
      coverageStart: '2026-12-14',
      coverageEnd: WEEK,
      runStatus: 'completed',
      selected: 1,
      scanned: null,
      papers: [{ ...jsonPaper(A), sourceDate: '2026-12-30' }]
    })
    await put(root, weeklyFile(WEEK, 'json'), future)
    expect((await readReport(root, { kind: 'weekly' })).status).toBe('invalid')
  })
})
