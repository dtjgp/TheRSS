import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  arxivLink,
  cleanupRoots,
  CURRENT_NOTES,
  dailyFile,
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
const DAY = '2026-12-15'
const WEEK = '2026-12-20'
const STALE = 'target changed or could not be verified'
const QUERY = { kind: 'weekly', date: WEEK, arxivId: A } as const
const databases: Database.Database[] = []

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

/** The real service over a synthetic folder; only the external handler is a stand-in. */
async function setup(daily: boolean, format: 'json' | 'markdown' = daily ? 'markdown' : 'json') {
  const db = new Database(':memory:')
  databases.push(db)
  const root = await makeRoot()
  await put(root, `${CURRENT_NOTES}/Alpha.md`, l1Note(A))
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
    daily,
    weekly: true,
    linkNotes: true,
    obsidian: true
  })
  const open = (expectedTarget: string) =>
    service.openInObsidian({
      ...QUERY,
      expectedScope: sourceScope!,
      expectedTarget,
      format
    })
  return { root, service, openExternal, open }
}

const table =
  '| arXiv | 论文 | 分数 | 补录理由 |\n|---|---|---|---|\n' +
  `| ${arxivLink(A)} | [[Alpha]] | 8 | Late |\n`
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
const names = (amount: number) =>
  Array.from({ length: amount }, (_, index) => `[[N${index + 1}]]`).join(' ')

describe('refusals at and past the reference limits', () => {
  for (const [kind, amount] of [
    ['daily', 49],
    ['daily', 50],
    ['daily', 51],
    ['weekly', 1_999],
    ['weekly', 2_000],
    ['weekly', 2_001]
  ] as const)
    it(`${kind}: ${amount} disputed names give no note, token or handoff`, async () => {
      const daily = kind === 'daily'
      const { root, service, open, openExternal } = await setup(daily)
      const write = async (legal: boolean) => {
        if (daily) {
          const line = legal
            ? '- Note: [[Alpha]] · Record: [[raw/papers/records/示例 Paper 2.5 - Final]]'
            : `- Note: [[Alpha]] · Record: [[raw/papers/records/X.pdf]] · L1: ${names(amount - 1)}`
          const digest = dailyMarkdown(DAY, [paperBlock(A, 'One', line)])
          await put(root, dailyFile(DAY), digest)
        }
        const row = `| https://arxiv.org/abs/${A} | ${names(amount)} | 8 |\n`
        const body = daily || legal ? table : table + row
        await put(root, weeklyFile(WEEK), researchLog(body))
      }
      if (!daily) await put(root, weeklyFile(WEEK, 'json'), exported)

      await write(true)
      const before = (await service.readReport(QUERY)).result
      expect(before?.note?.status).toBe('available')
      const token = before!.noteToken!
      await expect(open(token)).resolves.toEqual({ opened: true })
      expect(openExternal).toHaveBeenCalledTimes(1)
      openExternal.mockClear()

      await write(false)
      const after = (await service.readReport(QUERY)).result
      expect(after?.papers.map(({ arxivId }) => arxivId)).toEqual([A])
      expect(after?.note).toMatchObject({ status: 'unavailable', body: '' })
      expect(after?.noteToken).toBeUndefined()
      await expect(open(token)).rejects.toThrow(STALE)
      expect(openExternal).not.toHaveBeenCalled()

      await write(true)
      const restored = (await service.readReport(QUERY)).result
      expect(restored?.note?.status).toBe('available')
      await expect(open(restored!.noteToken!)).resolves.toEqual({ opened: true })
    })
})

describe('a note that only the export or its arXiv ID identifies', () => {
  const blank =
    `| arXiv | 笔记 | 补录理由 |\n|---|---|---|\n| ${arxivLink(A)} | — | r |\n\n` +
    '| arXiv | 论文 | 分数 | 补录理由 |\n|---|---|---|---|\n'
  const B = '2612.00002'
  for (const kind of ['daily', 'one line', 'after 51 lines', 'weekly'] as const)
    for (const notePath of [null, `${CURRENT_NOTES}/Alpha.md`])
      for (const shared of [true, false])
        it(`${kind}, ${notePath ? 'path' : 'lookup'}, ${shared ? 'shared' : 'unrelated'}`, async () => {
          const daily = kind !== 'weekly'
          const { root, service, open, openExternal } = await setup(daily, 'json')
          const papers = [{ ...jsonPaper(A, { notePath }), sourceDate: null }]
          const file = JSON.stringify({ ...JSON.parse(exported), papers })
          await put(root, weeklyFile(WEEK, 'json'), file)
          await put(root, weeklyFile(WEEK), researchLog(blank))
          const token = (await service.readReport(QUERY)).result!.noteToken!
          await expect(open(token)).resolves.toEqual({ opened: true })
          openExternal.mockClear()

          const name = shared ? '[[Alpha]]' : '[[Beta]]'
          const legal = names(51)
            .split(' ')
            .map((note) => `- L1: ${note}\n`)
          const line = {
            daily: `- Note: ${name} · Record: [[raw/papers/records/X.pdf]] · L1: ${names(50)}`,
            'one line': `- L1: ${name} ${names(50)}`,
            'after 51 lines': `${legal.join('')}- L1: ${name} [[N1]]`,
            weekly: ''
          }[kind]
          const row = `| https://arxiv.org/abs/${B} | ${names(2_000)} ${name} | 8 |\n`
          if (daily)
            await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(B, 'Two', line)]))
          else await put(root, weeklyFile(WEEK), researchLog(blank + row))
          const after = (await service.readReport(QUERY)).result
          if (shared) {
            expect(after?.note).toMatchObject({ status: 'unavailable', body: '' })
            expect(after?.noteToken).toBeUndefined()
            await expect(open(token)).rejects.toThrow(STALE)
          } else {
            expect(after?.noteToken).toBe(token)
            await expect(open(token)).resolves.toEqual({ opened: true })
          }
          expect(openExternal).toHaveBeenCalledTimes(shared ? 0 : 1)
        })
})
