import { link, mkdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { reportReaderResultSchema, type ReportReaderQuery } from '../../shared/reportReader'
import { openVerifiedReportTarget, readReport, readReportWith } from './reportReader'
import {
  CURRENT_DAILY,
  CURRENT_NOTES,
  arxivLink as abs,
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
  supplementTable as supplement,
  weeklyFile
} from './reportReader.fixtures'
import { leakedDescriptors, operationsAfterCancel, simulateIo } from './reportReaderIo.fixtures'

afterEach(cleanupRoots)

const A = '2612.00001'
const B = '2612.00002'
const C = '2612.00003'
const WEEK = '2026-12-20'
const WEEKLY: ReportReaderQuery = { kind: 'weekly', includeDailyReferences: true }

async function putDaily(root: string, date: string, ...blocks: string[]) {
  await put(root, dailyFile(date), dailyMarkdown(date, blocks))
}
async function putWeek(root: string, body: string, fields: Record<string, string | null> = {}) {
  await put(root, weeklyFile(WEEK), researchLog(body, fields))
}
async function readWeek(root: string, query: Partial<ReportReaderQuery> = {}) {
  const result = await readReport(root, { ...WEEKLY, ...query })
  expect(reportReaderResultSchema.safeParse(result).success).toBe(true)
  expect(JSON.stringify(result)).not.toContain(root)
  return result
}

describe('research-log weekly header', () => {
  it('accepts the exact weekly combination and keeps recorded facts and the literal body', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-16', paperBlock(A, 'Daily title', '- L1: [[Alpha]]'))
    await putWeek(root, 'Read [[Alpha|the alpha paper]] this week.', { selected_in_window: '7' })
    const result = await readWeek(root)
    expect(result).toMatchObject({
      status: 'completed',
      format: 'markdown',
      date: WEEK,
      coverageStart: '2026-12-14',
      coverageEnd: WEEK,
      executedAt: '2026-12-21',
      selected: 7,
      scanned: null,
      papers: [
        {
          arxivId: A,
          title: 'Daily title',
          priority: 'direct',
          score: 8,
          reason: `Synthetic reason for ${A}.`,
          sourceDate: '2026-12-16'
        }
      ]
    })
    expect(result.body).toContain('Read [[Alpha|the alpha paper]] this week.')
    await putWeek(root, 'Read [[Alpha]].', {
      run_status: 'partial',
      executed_at: '2026-12-21T08:00Z'
    })
    expect(await readWeek(root)).toMatchObject({
      status: 'partial',
      executedAt: '2026-12-21T08:00Z',
      selected: null,
      papers: [{ arxivId: A }]
    })
  })

  it('rejects unrelated notes, conflicting metadata and out-of-range values', async () => {
    const root = await makeRoot()
    const bad: Array<Record<string, string | null>> = [
      { type: 'note' },
      { digest_kind: 'daily' },
      { digest_kind: null },
      { source: 'github' },
      { source: null },
      { digest_date: '2026-12-19' },
      { digest_date: null },
      { date: null },
      { date: '2026-12-19' },
      { date: '2026-02-30' },
      { review_window: null },
      { review_window: '2026-12-13--2026-12-19' },
      { review_window: '2026-12-13--2026-12-20' },
      { review_window: '2026-12-15--2026-12-20' },
      { review_window: '2026-12-20--2026-12-14' },
      { review_window: '2026-12-14' },
      { run_status: null },
      { run_status: 'no-source' },
      { run_status: 'done' },
      { selected_in_window: '-1' },
      { selected_in_window: '100001' },
      { selected_in_window: '3', selected: '4' },
      { coverage_start: '2026-12-07', coverage_end: '2026-12-13' },
      { executed_at: 'yesterday' },
      { executed_at: '2026-12-19T08:00:00Z' }
    ]
    for (const fields of bad) {
      await putWeek(root, supplement(`| ${abs(A)} | [[Alpha\\|Alpha]] | why |`), fields)
      const { status, papers, body } = await readWeek(root)
      expect({ fields, status, papers, body }).toEqual({
        fields,
        status: 'invalid',
        papers: [],
        body: ''
      })
    }
    await put(root, weeklyFile(WEEK), researchLog('').replace('---\n#', 'source: arxiv\n---\n#'))
    expect((await readWeek(root)).status).toBe('invalid')
  })

  it('keeps a legitimate empty week but never reports unresolved links as an empty success', async () => {
    const root = await makeRoot()
    await putWeek(root, 'Nothing was selected.', { selected_in_window: '0' })
    expect(await readWeek(root)).toMatchObject({ status: 'no-results', selected: 0, papers: [] })
    await putWeek(root, 'Nothing was selected.')
    expect((await readWeek(root)).status).toBe('no-results')
    await putWeek(root, 'See [[Unknown_Note]].')
    const unresolved = await readWeek(root)
    expect(unresolved).toMatchObject({ status: 'partial', papers: [] })
    expect(unresolved.detail).toMatch(/1 linked/u)
    await putWeek(root, 'No list here.', { selected_in_window: '4' })
    expect(await readWeek(root)).toMatchObject({ status: 'partial', selected: 4, papers: [] })
  })
})

describe('research-log links matched to daily entries', () => {
  it('matches prefixes, aliases, escaped pipes and heading anchors, and resolves the note', async () => {
    const root = await makeRoot()
    await putDaily(
      root,
      '2026-12-14',
      paperBlock(A, 'One', `- Paper note: [[${CURRENT_NOTES}/Alpha|alpha]]`),
      paperBlock(B, 'Two', '| L1 note | [[Beta\\|beta]] |')
    )
    await putDaily(root, WEEK, paperBlock(C, 'Three', '- **笔记**：[c](../../Notes/Deep/Gamma.md)'))
    await put(root, `${CURRENT_NOTES}/Alpha.md`, l1Note(A))
    await putWeek(
      root,
      `- [[Alpha#Method|a]] and again [[${CURRENT_NOTES}/Alpha.md]]\n` +
        `| Pick | Why |\n|---|---|\n| [[${CURRENT_NOTES}/Beta#Result\\|b]] | x |\n\n` +
        `[[${CURRENT_NOTES}/Deep/Gamma]] [[#Local heading]] [[ArXiv_Daily_2026-12-14]] ![[plot.png]]`
    )
    const result = await readWeek(root, { arxivId: A })
    expect(result.status).toBe('completed')
    expect(result.papers.map(({ arxivId, sourceDate }) => [arxivId, sourceDate])).toEqual([
      [A, '2026-12-14'],
      [B, '2026-12-14'],
      [C, WEEK]
    ])
    expect(result.note).toMatchObject({ status: 'available', arxivId: A })
  })

  it('uses only labelled note references of the same Selected papers entry', async () => {
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-15'),
      dailyMarkdown('2026-12-15', [
        paperBlock(A, 'One', '- Compare: [[Baseline]]\n- L1: [[Left]] versus [[Right]]')
      ]) + '\n## Later\n\n### 2. Other\n\n- L1: [[Ledger_Only]]\n'
    )
    await putWeek(root, '[[Baseline]] [[Left]] [[Right]] [[Ledger_Only]]')
    const result = await readWeek(root)
    expect(result).toMatchObject({ status: 'partial', papers: [] })
    expect(result.detail).toMatch(/4 linked/u)
  })

  it('does not match dailies outside the window or guess an ambiguous identity', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-13', paperBlock(A, 'Old', '- L1: [[Old_Note]]'))
    await putDaily(root, '2026-12-21', paperBlock(A, 'New', '- L1: [[New_Note]]'))
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Shared]]'))
    await putDaily(
      root,
      '2026-12-16',
      paperBlock(B, 'Two', `- L1: [[${CURRENT_NOTES}/Shared]]`),
      paperBlock(C, 'Three', '- Note: [[Clear]]')
    )
    await putWeek(
      root,
      `[[Old_Note]] [[New_Note]] [[Shared]] [[${CURRENT_NOTES}/Shared]] [[Clear]]`
    )
    const result = await readWeek(root)
    expect(result.status).toBe('partial')
    expect(result.papers.map(({ arxivId }) => arxivId)).toEqual([C])
    expect(result.detail).toMatch(/4 linked/u)
  })

  it('separates same-named notes by their exact path', async () => {
    const root = await makeRoot()
    await putDaily(
      root,
      '2026-12-15',
      paperBlock(A, 'One', `- L1: [[${CURRENT_NOTES}/X/Same]]`),
      paperBlock(B, 'Two', `- L1: [[${CURRENT_NOTES}/Y/Same]]`)
    )
    await putWeek(root, `[[${CURRENT_NOTES}/Y/Same]]`)
    expect(await readWeek(root)).toMatchObject({ status: 'completed', papers: [{ arxivId: B }] })
    await putWeek(root, '[[Same]]')
    expect(await readWeek(root)).toMatchObject({ status: 'partial', papers: [] })
  })

  it('does not choose a source date or priority when several dailies list the entry', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await putDaily(root, '2026-12-17', paperBlock(A, 'One', '- L1: [[Alpha]]', 'One — 5/10 weak'))
    await putWeek(root, '[[Alpha]]')
    const [paper] = (await readWeek(root)).papers
    expect(paper).toMatchObject({ arxivId: A, title: 'One', priority: 'unclassified', score: null })
    expect(paper).not.toHaveProperty('sourceDate')
  })

  it('refuses links that leave the notes folder and honours the folder mappings', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await putWeek(root, `[[Alpha]] [[Projects/Hub]] [[${CURRENT_NOTES}/../../Alpha]]`)
    const escaped = await readWeek(root)
    expect(escaped).toMatchObject({ status: 'partial', papers: [{ arxivId: A }] })
    expect(escaped.detail).toMatch(/1 linked/u)

    const custom = await makeRoot()
    await put(
      custom,
      dailyFile('2026-12-15', 'md', 'My/Daily'),
      dailyMarkdown('2026-12-15', [paperBlock(B, 'Two', '- L1: [[My/Notes/Beta]]')])
    )
    await putDaily(custom, '2026-12-15', paperBlock(A, 'One', '- L1: [[My/Notes/Beta]]'))
    await putWeek(custom, '[[My/Notes/Beta]]')
    expect(await readWeek(custom, { dailyDir: 'My/Daily', notesDir: 'My/Notes' })).toMatchObject({
      status: 'completed',
      papers: [{ arxivId: B, hasNoteReference: true }]
    })
    await putWeek(custom, `[[${CURRENT_NOTES}/Beta]]`)
    expect(await readWeek(custom, { dailyDir: 'My/Daily', notesDir: 'My/Notes' })).toMatchObject({
      status: 'partial',
      papers: []
    })
  })
})

describe('research-log supplement table', () => {
  it('lists explicit identities without inventing a source date or priority', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(B, 'Daily B'))
    await putWeek(
      root,
      supplement(
        `| ${abs(A)} | [[${CURRENT_NOTES}/Alpha\\|Alpha alias]] | Missed earlier, see [[Topic]] |`,
        `| https://arxiv.org/abs/${B}v2 | [[Beta|Beta alias]] | — |`
      ) + '\nAlso discussed: [[Alpha]].'
    )
    await put(root, `${CURRENT_NOTES}/Alpha.md`, l1Note(A))
    const result = await readWeek(root, { arxivId: A })
    expect(result.status).toBe('completed')
    expect(result.papers).toEqual([
      {
        arxivId: B,
        title: 'Daily B',
        priority: 'direct',
        score: 8,
        reason: `Synthetic reason for ${B}.`,
        sourceDate: '2026-12-15'
      },
      {
        arxivId: A,
        title: 'Alpha alias',
        priority: 'unclassified',
        score: null,
        reason: 'Missed earlier, see Topic',
        hasNoteReference: true
      }
    ])
    expect(result.note?.status).toBe('available')
  })

  it('reports untrusted, ambiguous or conflicting rows as unresolved', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(C, 'Three', '- L1: [[Gamma]]'))
    const rows = [
      `| [${A}](https://evil.example/abs/${A}) | [[N1\\|n]] | r |`,
      `| [${A}](http://arxiv.org/abs/${A}) | [[N1\\|n]] | r |`,
      `| ${abs(A)} ${abs(B)} | [[N1\\|n]] | r |`,
      `| [${B}](https://arxiv.org/abs/${A}) | [[N1\\|n]] | r |`,
      `| ${A} | [[N1\\|n]] | r |`
    ]
    for (const row of rows) {
      await putWeek(root, supplement(row))
      expect(await readWeek(root)).toMatchObject({ status: 'partial', papers: [] })
    }
    await putWeek(root, supplement('| | | |', `| ${abs(B)} | — | — |`))
    expect(await readWeek(root)).toMatchObject({
      status: 'completed',
      papers: [{ arxivId: B, title: B, priority: 'unclassified', reason: null }]
    })
    // The daily says Gamma is C: the row keeps its explicit identity but not the disputed note.
    await putWeek(root, supplement(`| ${abs(A)} | [[Gamma\\|g]] | r |`) + '\n[[Gamma]]')
    const conflict = await readWeek(root)
    expect(conflict.status).toBe('partial')
    expect(conflict.papers.map(({ arxivId }) => arxivId)).toEqual([A])
    await putWeek(root, supplement(`| ${abs(A)} | [[N1\\|a]] [[N2\\|b]] | r |`))
    expect(await readWeek(root)).toMatchObject({ status: 'partial', papers: [{ arxivId: A }] })
  })
})

describe('research-log daily source selection and permissions', () => {
  it('reads no daily by default and no note when note linking is off', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await put(root, `${CURRENT_NOTES}/Alpha.md`, l1Note(A))
    await putWeek(root, `[[Alpha]]\n\n${supplement(`| ${abs(B)} | [[Beta\\|b]] | r |`)}`)
    const names = async (query: ReportReaderQuery) => {
      const simulation = simulateIo()
      const result = await readReportWith(simulation.io, root, query)
      expect(leakedDescriptors(simulation)).toEqual([])
      return { result, opened: simulation.events.map(({ name }) => name) }
    }
    const off = await names({ kind: 'weekly' })
    expect(off.result).toMatchObject({ status: 'partial', papers: [{ arxivId: B }] })
    expect(off.result.detail).toMatch(/Daily references are off/u)
    expect(off.opened).not.toContain('ArXiv_Daily')
    const on = await names({ ...WEEKLY, arxivId: A, linkNotes: false })
    expect(on.result).toMatchObject({ status: 'completed', note: { status: 'disabled' } })
    expect(on.result.papers.map(({ arxivId }) => arxivId)).toEqual([A, B])
    expect(on.opened).toContain('ArXiv_Daily_2026-12-15.md')
    expect(on.opened).not.toContain('Notes')
    await putWeek(root, 'Nothing.')
    expect((await names(WEEKLY)).opened).not.toContain('ArXiv_Daily')
  })

  it('does not bypass a damaged daily JSON in auto mode but accepts explicit Markdown', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await put(root, dailyFile('2026-12-15', 'json'), '{ damaged')
    await putWeek(root, '[[Alpha]]')
    const auto = await readWeek(root)
    expect(auto).toMatchObject({ status: 'partial', papers: [] })
    expect(auto.detail).toMatch(/1 daily edition/u)
    expect(await readWeek(root, { format: 'markdown' })).toMatchObject({
      status: 'completed',
      papers: [{ arxivId: A }]
    })
    // A damaged weekly export still stops automatic reading.
    await put(root, weeklyFile(WEEK, 'json'), '{ damaged')
    expect(await readWeek(root)).toMatchObject({ status: 'invalid', format: 'json-v1' })
  })

  it('uses JSON note paths and yields the same handoff target for auto and Markdown', async () => {
    const root = await makeRoot()
    const notePath = `${CURRENT_NOTES}/Alpha.md`
    await put(root, notePath, l1Note(A))
    await put(
      root,
      dailyFile('2026-12-15', 'json'),
      dailyJson('2026-12-15', [jsonPaper(A, { notePath })])
    )
    await putDaily(root, '2026-12-15', paperBlock(A, 'No note in the digest'))
    await putWeek(root, '[[Alpha]]')
    const result = await readWeek(root, { arxivId: A })
    expect(result).toMatchObject({ status: 'completed', note: { status: 'available' } })
    const opened: string[] = []
    await openVerifiedReportTarget(
      root,
      { ...WEEKLY, date: WEEK, arxivId: A, format: 'markdown' },
      result.noteToken!,
      () => true,
      (path) => void opened.push(path)
    )
    expect(opened).toEqual([join(root, notePath)])
  })

  it('shows a matching research log beside a weekly export', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    const exported = {
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: WEEK,
      coverageStart: '2026-12-14',
      coverageEnd: WEEK,
      runStatus: 'completed',
      selected: 1,
      scanned: null,
      papers: [{ ...jsonPaper(A), sourceDate: '2026-12-15' }]
    }
    await put(root, weeklyFile(WEEK, 'json'), JSON.stringify(exported))
    await putWeek(root, '[[Alpha]]')
    expect((await readWeek(root)).body).toContain('# Synthetic week')
    expect((await readWeek(root, { includeDailyReferences: false })).body).toBe('')
  })

  it('reports unsafe, invalid or missing dailies without following them', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await put(
      root,
      'outside.md',
      dailyMarkdown('2026-12-16', [paperBlock(B, 'B', '- L1: [[Beta]]')])
    )
    await symlink(join(root, 'outside.md'), join(root, dailyFile('2026-12-16')))
    await put(
      root,
      'second.md',
      dailyMarkdown('2026-12-17', [paperBlock(C, 'C', '- L1: [[Gamma]]')])
    )
    await link(join(root, 'second.md'), join(root, dailyFile('2026-12-17')))
    await put(root, dailyFile('2026-12-18'), 'not a digest')
    await put(root, dailyFile('2026-12-19'), Buffer.alloc(1024 * 1024 + 1, 0x20))
    await putWeek(root, '[[Alpha]] [[Beta]] [[Gamma]]')
    const result = await readWeek(root)
    expect(result).toMatchObject({ status: 'partial', papers: [{ arxivId: A }] })
    expect(result.detail).toMatch(/2 linked.*4 daily editions/u)

    // Every link is identified, but an unread daily could still contradict it.
    await putWeek(root, '[[Alpha]]')
    const contradicted = await readWeek(root)
    expect(contradicted).toMatchObject({ status: 'partial', papers: [{ arxivId: A }] })
    expect(contradicted.detail).not.toMatch(/linked/u)

    const linked = await makeRoot()
    await putDaily(linked, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await mkdir(join(linked, 'My'))
    await symlink(join(linked, CURRENT_DAILY), join(linked, 'My/Daily'))
    await putWeek(linked, '[[Alpha]]')
    for (const dailyDir of ['My/Daily', 'My/Absent']) {
      const refused = await readWeek(linked, { dailyDir })
      expect(refused).toMatchObject({ status: 'partial', papers: [] })
      expect(refused.detail).toMatch(/daily folder/u)
    }
  })
})

describe('research-log session protection and limits', () => {
  it('stops after cancellation while dailies are read and releases every handle', async () => {
    const root = await makeRoot()
    for (const day of ['14', '15', '16'])
      await putDaily(root, `2026-12-${day}`, paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await putWeek(root, '[[Alpha]]')
    const simulation = simulateIo({
      after: (event, current) => {
        if (event.op === 'openAt' && event.name === 'ArXiv_Daily_2026-12-15.md') current.cancel()
      }
    })
    const result = await readReportWith(simulation.io, root, WEEKLY, simulation.isActive)
    expect(result).toMatchObject({ status: 'unavailable', papers: [], body: '' })
    expect(operationsAfterCancel(simulation)).toEqual([])
    expect(leakedDescriptors(simulation)).toEqual([])
  })

  it('retries instead of mixing editions when a daily changes during the read', async () => {
    const root = await makeRoot()
    await putDaily(root, '2026-12-15', paperBlock(A, 'One', '- L1: [[Alpha]]'))
    await putWeek(root, '[[Alpha]]')
    let changed = false
    const simulation = simulateIo({
      after: async (event) => {
        if (changed || event.op !== 'read') return
        const daily = simulation.events.find(({ name }) => name === 'ArXiv_Daily_2026-12-15.md')
        if (!daily || daily.handle !== event.handle) return
        changed = true
        await putDaily(root, '2026-12-15', paperBlock(B, 'Two', '- L1: [[Alpha]]'))
      }
    })
    const result = await readReportWith(simulation.io, root, WEEKLY)
    expect(changed).toBe(true)
    expect(result.papers.map(({ arxivId }) => arxivId)).toEqual([B])
    expect(leakedDescriptors(simulation)).toEqual([])
  })

  it('bounds paper and link counts and handles long hostile lines', async () => {
    const root = await makeRoot()
    const rows = Array.from({ length: 201 }, (_, index) => {
      const id = `2612.${String(10_000 + index)}`
      return `| ${abs(id)} | [[N${index}\\|n]] | r |`
    })
    await putWeek(root, supplement(...rows.slice(0, 200)))
    expect((await readWeek(root)).papers).toHaveLength(200)
    await putWeek(root, supplement(...rows))
    expect((await readWeek(root)).status).toBe('invalid')
    await putWeek(root, Array.from({ length: 2_001 }, (_, index) => `[[L${index}]]`).join(' '))
    expect((await readWeek(root)).status).toBe('invalid')

    await putDaily(
      root,
      '2026-12-15',
      paperBlock(A, 'One', `- L1: [[Alpha]]\n- ${' '.repeat(100_000)}L1: ${'[['.repeat(100_000)}`)
    )
    await putWeek(root, `[[Alpha]]\n| ${'[['.repeat(200_000)} |\n\n${'['.repeat(300_000)}`)
    const start = performance.now()
    expect((await readWeek(root)).papers.map(({ arxivId }) => arxivId)).toEqual([A])
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})
