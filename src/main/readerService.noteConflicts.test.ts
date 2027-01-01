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
  supplementTable,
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
const databases: Database.Database[] = []

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

/** The real service over a real folder; only the external handler is a stand-in. */
async function setup() {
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
    daily: true,
    weekly: true,
    linkNotes: true,
    obsidian: true
  })
  const open = (
    kind: 'daily' | 'weekly',
    date: string,
    format: 'json' | 'markdown',
    expectedTarget: string
  ) =>
    service.openInObsidian({
      kind,
      date,
      expectedScope: sourceScope!,
      expectedTarget,
      format,
      arxivId: A
    })
  return { root, service, openExternal, open }
}

const digest = (...lines: string[]) =>
  dailyMarkdown(
    DAY,
    lines.map((line, index) => paperBlock(A, `Entry ${index}`, line))
  )

describe('ReaderService refuses notes that a report names inconsistently', () => {
  it('voids an issued daily note token when only the companion digest becomes conflicting', async () => {
    for (const format of ['auto', 'json'] as const)
      for (const papers of [[jsonPaper(A)], [jsonPaper(A), jsonPaper(B)]])
        for (const lines of [
          ['- L1: [[Alpha]]', '- L1: [[Gamma]]'],
          ['- L1: [[Gamma]]', '- L1: [[Alpha]]']
        ]) {
          const { root, service, openExternal, open } = await setup()
          const query = { kind: 'daily', date: DAY, format, arxivId: A } as const
          await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, papers))
          await put(root, dailyFile(DAY), digest('- L1: [[Alpha]]'))
          const legal = (await service.readReport(query)).result
          expect(legal?.note?.status).toBe('available')
          const token = legal!.noteToken!
          expect(token).toMatch(/^[0-9a-f]{64}$/u)
          await expect(open('daily', DAY, 'json', token)).resolves.toEqual({ opened: true })
          expect(openExternal).toHaveBeenCalledTimes(1)
          expect(openExternal).toHaveBeenCalledWith(expect.stringContaining('Alpha.md'))

          openExternal.mockClear()
          await put(root, dailyFile(DAY), digest(...lines))
          await expect(open('daily', DAY, 'json', token)).rejects.toThrow(STALE)
          const disputed = (await service.readReport(query)).result
          expect(disputed?.papers.map(({ arxivId }) => arxivId)).toEqual(
            papers.map(({ arxivId }) => arxivId)
          )
          expect(disputed?.body).toBe('')
          expect(disputed?.editionToken).toBe(legal!.editionToken)
          expect(disputed?.note?.status).not.toBe('available')
          expect(disputed?.note?.body).toBe('')
          expect(disputed?.noteToken).toBeUndefined()
          await expect(open('daily', DAY, 'json', token)).rejects.toThrow(STALE)
          expect(openExternal).not.toHaveBeenCalled()

          // Repeated entries that agree on one note remain a legal single designation.
          await put(root, dailyFile(DAY), digest('- L1: [[Alpha]]', '- L1: [[Alpha]]'))
          const agreed = (await service.readReport(query)).result
          expect(agreed?.note?.status).toBe('available')
          await expect(open('daily', DAY, 'json', agreed!.noteToken!)).resolves.toEqual({
            opened: true
          })
          expect(openExternal).toHaveBeenCalledTimes(1)
        }
  })

  it('keeps an issued token void when the conflicting digest also has a stale count', async () => {
    for (const format of ['auto', 'json'] as const)
      for (const lines of [
        ['- L1: [[Alpha]]', '- L1: [[Gamma]]'],
        ['- L1: [[Gamma]]', '- L1: [[Alpha]]']
      ]) {
        const { root, service, openExternal, open } = await setup()
        const query = { kind: 'daily', date: DAY, format, arxivId: A } as const
        await put(root, dailyFile(DAY, 'json'), dailyJson(DAY, [jsonPaper(A)]))
        await put(root, dailyFile(DAY), digest('- L1: [[Alpha]]'))
        const token = (await service.readReport(query)).result!.noteToken!
        await expect(open('daily', DAY, 'json', token)).resolves.toEqual({ opened: true })
        openExternal.mockClear()
        // First a complete conflicting digest, then the same entries still counted as one.
        for (const selected of [2, 1]) {
          await put(
            root,
            dailyFile(DAY),
            digest(...lines).replace('selected: 2', `selected: ${selected}`)
          )
          await expect(open('daily', DAY, 'json', token)).rejects.toThrow(STALE)
          const { result } = await service.readReport(query)
          expect(result?.papers.map(({ arxivId }) => arxivId)).toEqual([A])
          expect(result).toMatchObject({ format: 'json-v1', body: '', note: { body: '' } })
          expect(result?.note?.status).not.toBe('available')
          expect(result?.noteToken).toBeUndefined()
        }
        const markdown = (await service.readReport({ ...query, format: 'markdown' })).result
        expect(markdown).toMatchObject({ status: 'invalid', papers: [], body: '' })
        expect(openExternal).not.toHaveBeenCalled()

        await put(root, dailyFile(DAY), digest('- L1: [[Alpha]]'))
        await expect(open('daily', DAY, 'json', token)).resolves.toEqual({ opened: true })
        expect(openExternal).toHaveBeenCalledTimes(1)
      }
  })

  it('refuses a weekly note whose destination loses one angle bracket', async () => {
    const { root, service, openExternal, open } = await setup()
    const query = { kind: 'weekly', date: WEEK, arxivId: A } as const
    // Daily references are on by default, so the week needs a readable daily folder.
    await put(root, dailyFile(DAY), dailyMarkdown(DAY, [paperBlock(B, 'Other')]))
    const week = (target: string) =>
      put(
        root,
        weeklyFile(WEEK),
        researchLog(supplementTable(`| ${arxivLink(A)} | [n](${target}) | r |`))
      )
    const note = '../../Notes/Alpha.md'
    for (const target of [note, `<${note}>`]) {
      await week(target)
      const legal = (await service.readReport(query)).result
      expect(legal).toMatchObject({ status: 'completed', note: { status: 'available' } })
      const token = legal!.noteToken!
      openExternal.mockClear()
      await expect(open('weekly', WEEK, 'markdown', token)).resolves.toEqual({ opened: true })
      expect(openExternal).toHaveBeenCalledTimes(1)
      openExternal.mockClear()
      for (const broken of [`<${note}`, `${note}>`]) {
        await week(broken)
        const { result } = await service.readReport(query)
        expect(result).toMatchObject({ status: 'partial', note: { body: '' } })
        expect(result?.note?.status).not.toBe('available')
        expect(result?.noteToken).toBeUndefined()
        await expect(open('weekly', WEEK, 'markdown', token)).rejects.toThrow(STALE)
      }
      expect(openExternal).not.toHaveBeenCalled()
    }
  })
})
