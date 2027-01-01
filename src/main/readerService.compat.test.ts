import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  arxivLink,
  cleanupRoots,
  CURRENT_NOTES,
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
} from '../core/integrations/reportReader.fixtures'
import { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createReaderService } from './readerService'

const A = '2612.00001'
const B = '2612.00002'
const DAY = '2026-12-15'
const WEEK = '2026-12-20'
const STALE = 'target changed or could not be verified'
const NOTE_LINE = '- Note: [[Alpha]] · Record: [[raw/papers/records/示例 Paper 2.5 - Final]]'
const databases: Database.Database[] = []

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

/** The real service over a synthetic folder; only the external handler is a stand-in. */
async function setup(dailyEnabled = true) {
  const db = new Database(':memory:')
  databases.push(db)
  const root = await makeRoot()
  await put(root, `${CURRENT_NOTES}/Alpha.md`, l1Note(A))
  await put(root, `${CURRENT_NOTES}/Beta.md`, l1Note(B))
  const openExternal = vi.fn()
  const service = createReaderService({
    repository: new ResearchRepository(db),
    getEnvPath: () => undefined,
    openExternal
  })
  const { sourceScope } = await service.saveSettings({
    ...DEFAULT_READER_SETTINGS,
    enabled: true,
    root,
    daily: dailyEnabled,
    weekly: true,
    linkNotes: true,
    obsidian: true
  })
  const open = (kind: 'daily' | 'weekly', format: 'json' | 'markdown', expectedTarget: string) =>
    service.openInObsidian({
      kind,
      date: kind === 'daily' ? DAY : WEEK,
      expectedScope: sourceScope!,
      expectedTarget,
      format,
      arxivId: A
    })
  const digest = (...lines: string[]) =>
    put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(A, 'One', lines.join('\n'))]))
  return { root, service, openExternal, open, digest }
}

describe('ReaderService handoff for real report shapes', () => {
  it('revalidates an issued daily token against every later companion digest', async () => {
    const { root, service, openExternal, open, digest } = await setup()
    const query = { kind: 'daily', date: DAY, arxivId: A } as const
    await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
    await digest(NOTE_LINE, '- Baseline: [[Beta]]')
    const legal = (await service.readReport(query)).result
    expect(legal).toMatchObject({ format: 'json-v1', note: { status: 'available', arxivId: A } })
    const token = legal!.noteToken!
    await expect(open('daily', 'json', token)).resolves.toEqual({ opened: true })
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(expect.stringContaining('Alpha.md'))

    for (const lines of [
      [`${NOTE_LINE} · L1: [[Beta]]`],
      [`${NOTE_LINE} [[Beta]]`],
      ['- Note: 待补 · Record: [[Alpha]] · Record: [[raw/papers/records/X]]'],
      [`${NOTE_LINE} · Record: [[Alpha]]`],
      ['- Note: 待补 · Status: [[Alpha]] · Record: [[raw/papers/records/X.pdf]]'],
      ['- Note: 待补 · Status: [[Alpha]] · Record: [[raw/papers/records/X.pdf|x]]'],
      [NOTE_LINE, '- L1: [[Beta]]'],
      [NOTE_LINE.replace('raw/papers/records/', '../raw/papers/records/')],
      [NOTE_LINE.replace('[[Alpha]]', '[[Absent]]'), '- Baseline: [[Alpha]]']
    ]) {
      openExternal.mockClear()
      await digest(...lines)
      await expect(open('daily', 'json', token)).rejects.toThrow(STALE)
      const { result } = await service.readReport(query)
      expect(result?.note?.status).not.toBe('available')
      expect(result?.note?.body).toBe('')
      expect(result?.noteToken).toBeUndefined()
      expect(openExternal).not.toHaveBeenCalled()

      // A mention does not void the token; the designation is again the only one.
      await digest('- Note: [[Alpha|摘要 · Record: X]]')
      await expect(open('daily', 'json', token)).resolves.toEqual({ opened: true })
      openExternal.mockClear()
      await digest('- Why: unlike [[Beta]].', NOTE_LINE)
      await expect(open('daily', 'json', token)).resolves.toEqual({ opened: true })
      expect(openExternal).toHaveBeenCalledTimes(1)
    }

    openExternal.mockClear()
    await put(root, `${CURRENT_NOTES}/Alpha.md`, l1Note(A, '', 'Changed later.\n'))
    await expect(open('daily', 'json', token)).rejects.toThrow(STALE)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('voids a weekly token for a wrong reason header or an incomplete row', async () => {
    const header = '| arXiv | 论文 | 分数 | 补录理由 |'
    const row = `| ${arxivLink(A)} | [[Alpha\\|a]] | 8/10 | Late |`
    const table = (head: string, line: string) =>
      researchLog(`${head}\n|---|---|---|---|\n${line}\n`)
    const exported = JSON.stringify({
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: WEEK,
      coverageStart: '2026-12-14',
      coverageEnd: WEEK,
      runStatus: 'completed',
      selected: 1,
      scanned: null,
      papers: [{ ...jsonPaper(A), sourceDate: null }]
    })
    const query = { kind: 'weekly', date: WEEK, arxivId: A } as const
    const wrong: string[] = []
    for (const format of ['markdown', 'json'] as const)
      for (const [head, line] of [
        [header.replace('补录理由', '未补录理由'), row],
        [header, `| https://arxiv.org/abs/${A} |`],
        [header, `| https://arxiv.org/abs/${A} | [[Alpha\\|a]] | 8/10 |`],
        [header, `${row}\n| https://arxiv.org/abs/${B} | [[Alpha]] | 8 |`],
        [header, `| https://arxiv.org/abs/${B} | [[Alpha]] | 8 |\n${row}`]
      ] as const) {
        const { root, service, openExternal, open } = await setup(false)
        if (format === 'json') await put(root, weeklyFile(WEEK, 'json'), exported)
        await put(root, weeklyFile(WEEK), table(header, row))
        const legal = (await service.readReport(query)).result
        expect(legal).toMatchObject({ status: 'completed', note: { status: 'available' } })
        const token = legal!.noteToken!
        await expect(open('weekly', format, token)).resolves.toEqual({ opened: true })

        openExternal.mockClear()
        await put(root, weeklyFile(WEEK), table(head, line))
        const stale = await open('weekly', format, token).then(
          () => false,
          (error: Error) => error.message.includes(STALE)
        )
        const { result } = await service.readReport(query)
        if (!stale || result?.note?.body || result?.noteToken || openExternal.mock.calls.length)
          wrong.push(`${format}: ${head} ${line}`)
      }
    expect(wrong).toEqual([])
  })

  it('opens a weekly note through its daily line or a 论文 supplement column', async () => {
    const { root, service, openExternal, open, digest } = await setup()
    const query = { kind: 'weekly', date: WEEK, arxivId: A } as const
    const supplement = (note: string) =>
      '| arXiv | 论文 | 分数 | 补录理由 |\n|---|---|---|---|\n' +
      `| ${arxivLink(A)} | ${note} | 8/10 | Late |\n`
    await digest(NOTE_LINE)
    for (const body of ['Read [[Alpha]].', supplement('[[Alpha\\|a]]')]) {
      openExternal.mockClear()
      await digest(NOTE_LINE)
      await put(root, weeklyFile(WEEK), researchLog(body))
      const legal = (await service.readReport(query)).result
      expect(legal).toMatchObject({ status: 'completed', note: { status: 'available' } })
      const token = legal!.noteToken!
      await expect(open('weekly', 'markdown', token)).resolves.toEqual({ opened: true })
      expect(openExternal).toHaveBeenCalledTimes(1)
      expect(openExternal).toHaveBeenCalledWith(expect.stringContaining('Alpha.md'))

      openExternal.mockClear()
      await digest(`${NOTE_LINE} · L1: [[Beta]]`)
      await expect(open('weekly', 'markdown', token)).rejects.toThrow(STALE)
      const { result } = await service.readReport(query)
      expect(result).toMatchObject({ status: 'partial' })
      expect(result?.noteToken).toBeUndefined()
      expect(openExternal).not.toHaveBeenCalled()
    }
  })
})
