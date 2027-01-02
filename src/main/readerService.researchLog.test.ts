import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, expect, it, vi } from 'vitest'
import {
  CURRENT_NOTES,
  cleanupRoots,
  dailyFile,
  dailyMarkdown,
  jsonPaper,
  l1Note,
  makeRoot,
  paperBlock,
  put,
  weeklyFile
} from '../core/integrations/reportReader.fixtures'
import { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createReaderService } from './readerService'

const date = '2026-12-20'
const day = '2026-12-16'
const arxivId = '2612.00001'
const note = `${CURRENT_NOTES}/Alpha.md`
const weekly = `---
type: research-log
digest_kind: weekly
source: arxiv
digest_date: 2026-12-20
date: 2026-12-21
review_window: 2026-12-14--2026-12-20
run_status: completed
---
# Synthetic weekly

[[Alpha|Weekly highlight]]
`
const request = { kind: 'weekly', date, arxivId } as const
const databases: Database.Database[] = []

afterEach(async () => {
  for (const db of databases.splice(0)) db.close()
  await cleanupRoots()
})

async function setup() {
  const root = await makeRoot()
  const db = new Database(':memory:')
  databases.push(db)
  await put(root, weeklyFile(date), weekly)
  await put(
    root,
    dailyFile(day),
    dailyMarkdown(day, [paperBlock(arxivId, 'Test', '- L1: [[Alpha]]')])
  )
  await put(root, note, l1Note(arxivId, '', 'Last paragraph.'))
  const openExternal = vi.fn<(url: string) => Promise<void>>(async () => undefined)
  const service = createReaderService({
    repository: new ResearchRepository(db),
    getEnvPath: () => undefined,
    openExternal
  })
  const settings = { ...DEFAULT_READER_SETTINGS, enabled: true, root, obsidian: true }
  await service.saveSettings(settings)
  const { result, sourceScope } = await service.readReport(request)
  expect(result).toMatchObject({
    status: 'completed',
    coverageStart: '2026-12-14',
    coverageEnd: date,
    papers: [{ arxivId, sourceDate: day }],
    note: { status: 'available', arxivId, body: expect.stringContaining('Last paragraph.') }
  })
  expect(result?.noteToken).toMatch(/^[a-f0-9]{64}$/u)
  const target = {
    ...request,
    expectedScope: sourceScope!,
    expectedTarget: result!.noteToken!,
    format: 'markdown' as const
  }
  return { service, settings, target, root, openExternal }
}

it('opens only the exact note verified through the weekly and daily editions', async () => {
  const { service, root, target, openExternal } = await setup()
  await expect(service.openInObsidian(target)).resolves.toEqual({ opened: true })
  expect(openExternal).toHaveBeenCalledTimes(1)
  const url = new URL(openExternal.mock.calls[0]![0])
  expect(url.protocol).toBe('obsidian:')
  expect(url.hostname).toBe('open')
  expect(url.searchParams.get('path')).toBe(join(root, note))
})

it('revokes the daily link without disabling the weekly text', async () => {
  const { service, settings, target, openExternal } = await setup()
  await service.saveSettings({ ...settings, daily: false })
  const { result } = await service.readReport(request)
  expect(result).toMatchObject({
    status: 'partial',
    papers: [],
    body: expect.stringContaining('Weekly highlight')
  })
  expect(result?.noteToken).toBeUndefined()
  await expect(service.openInObsidian(target)).rejects.toThrow()
  await expect(service.readReport({ ...request, includeDailyReferences: true })).rejects.toThrow()
  await service.saveSettings(settings)
  expect((await service.readReport(request)).result?.note?.status).toBe('available')
  expect(openExternal).not.toHaveBeenCalled()
})

it('keeps paper attribution while note access is off and blocks disabled modules', async () => {
  const { service, settings, target, openExternal } = await setup()
  await service.saveSettings({ ...settings, linkNotes: false })
  expect((await service.readReport(request)).result).toMatchObject({
    papers: [{ arxivId, sourceDate: day }],
    note: { status: 'disabled', body: '' }
  })
  await expect(service.openInObsidian(target)).rejects.toThrow(/turned off/u)
  for (const change of [{ weekly: false }, { enabled: false }]) {
    await service.saveSettings({ ...settings, ...change })
    expect(await service.readReport(request)).toMatchObject({ moduleEnabled: false, result: null })
    await expect(service.openInObsidian(target)).rejects.toThrow(/turned off/u)
  }
  expect(openExternal).not.toHaveBeenCalled()
})

it.each(['note', 'weekly', 'daily'])(
  'rejects a stale handoff after a change to the %s',
  async (part) => {
    const { service, root, target, openExternal } = await setup()
    if (part === 'note') await put(root, note, l1Note('2612.00002'))
    if (part === 'weekly') await put(root, weeklyFile(date), weekly + 'Edited.\n')
    if (part === 'daily') {
      await put(
        root,
        dailyFile(day),
        dailyMarkdown(day, [paperBlock('2612.00002', 'Other', '- L1: [[Alpha]]')])
      )
    }
    await expect(service.openInObsidian(target)).rejects.toThrow(
      /target changed or could not be verified/u
    )
    expect(openExternal).not.toHaveBeenCalled()
  }
)

it.each([
  ['out of folder', '[[../../Elsewhere/Alpha]]', false],
  ['two notes', '[[One]] [[Two]]', false],
  ['missing named note', '[[Gamma]]', false],
  ['conflicting references', '[[Alpha]] [[Gamma]]', false],
  ['no reference', '—', true],
  ['correct reference', '[[Alpha]]', true]
] as const)('checks the supplement through the reader service for %s', async (_, cell, valid) => {
  const { service, root, target, openExternal } = await setup()
  await put(
    root,
    dailyFile(day),
    dailyMarkdown(day, [paperBlock('2612.00002', 'Other', '- L1: [[Gamma]]')])
  )
  const table = [
    '## 补录',
    '',
    '| arXiv | 笔记 | 补录理由 |',
    '|---|---|---|',
    '| [' + arxivId + '](https://arxiv.org/abs/' + arxivId + ') | ' + cell + ' | Synthetic |',
    ''
  ].join('\n')
  await put(root, weeklyFile(date), weekly.split('[[Alpha')[0] + table)
  const { result } = await service.readReport(request)
  expect(result?.papers.map((paper) => paper.arxivId)).toEqual([arxivId])
  const opened = await service
    .openInObsidian({ ...target, expectedTarget: result?.noteToken ?? target.expectedTarget })
    .then(
      ({ opened }) => opened,
      () => false
    )
  expect({
    exposed: result?.note?.body.includes('Last paragraph.') ?? false,
    issuedToken: Boolean(result?.noteToken),
    opened,
    externalCalls: openExternal.mock.calls.length
  }).toEqual({ exposed: valid, issuedToken: valid, opened: valid, externalCalls: Number(valid) })
  if (!valid) expect(result?.note?.body ?? '').toBe('')
})

it.each([
  ['two lines', '- L1: [[Alpha]]\n- L1: [[../../Elsewhere/Alpha]]', false],
  ['two notes', '- L1: [[Alpha]]\n- L1: [[Gamma]]', false],
  ['two lines with matching JSON', '- L1: [[Alpha]]\n- L1: [[../../Elsewhere/Alpha]]', true],
  ['two notes with matching JSON', '- L1: [[Alpha]]\n- L1: [[Gamma]]', true]
] as const)(
  'rejects conflicting daily evidence through the main service for %s',
  async (_, source, json) => {
    const { service, root, target, openExternal } = await setup()
    const format = json ? 'json' : 'markdown'
    if (json) {
      await put(
        root,
        weeklyFile(date, 'json'),
        JSON.stringify({
          schemaVersion: 1,
          kind: 'weekly',
          source: 'arxiv',
          date,
          coverageStart: '2026-12-14',
          coverageEnd: date,
          runStatus: 'completed',
          selected: 1,
          scanned: null,
          papers: [jsonPaper(arxivId, { sourceDate: null })]
        })
      )
    }
    const valid = (await service.readReport(request)).result!
    expect(valid.noteToken).toBeTruthy()
    expect(valid.note?.status).toBe('available')
    await put(root, dailyFile(day), dailyMarkdown(day, [paperBlock(arxivId, 'Test', source)]))
    const { result } = await service.readReport(request)
    const opened = await service
      .openInObsidian({ ...target, format, expectedTarget: valid.noteToken! })
      .then(
        () => true,
        () => false
      )
    expect({
      format: result?.format,
      status: result?.status,
      text: result?.note?.body ?? '',
      token: result?.noteToken,
      opened,
      calls: openExternal.mock.calls.length
    }).toEqual({
      format: json ? 'json-v1' : 'markdown',
      status: 'partial',
      text: '',
      token: undefined,
      opened: false,
      calls: 0
    })
  }
)

it.each([
  ['duplicate note header', '笔记 | Paper note', '— | [[../../Elsewhere/Alpha]]'],
  ['unclosed second link', '笔记', '[[Alpha]] [[Gamma']
])('blocks %s even with daily files disabled', async (_, header, cell) => {
  const { service, root, settings, target, openExternal } = await setup()
  await service.saveSettings({ ...settings, daily: false })
  const table = [
    '## 补录',
    '',
    '| arXiv | ' + header + ' | 补录理由 |',
    '|' + '---|'.repeat(header!.split('|').length + 2),
    '| [' + arxivId + '](https://arxiv.org/abs/' + arxivId + ') | ' + cell + ' | Synthetic |',
    ''
  ].join('\n')
  await put(root, weeklyFile(date), weekly.split('[[Alpha')[0] + table)
  const { result } = await service.readReport(request)
  const opened = await service
    .openInObsidian({ ...target, expectedTarget: result?.noteToken ?? target.expectedTarget })
    .then(
      () => true,
      () => false
    )
  expect({
    status: result?.status,
    text: result?.note?.body ?? '',
    token: result?.noteToken,
    opened,
    calls: openExternal.mock.calls.length
  }).toEqual({ status: 'partial', text: '', token: undefined, opened: false, calls: 0 })
})
