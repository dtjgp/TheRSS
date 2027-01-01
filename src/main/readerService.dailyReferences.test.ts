import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put,
  weeklyFile
} from '../core/integrations/reportReader.fixtures'
import { openVerifiedReportTarget, readReport } from '../core/integrations/reportReader'
import { ResearchRepository } from '../core/storage/researchRepository'
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../shared/readerState'
import type { ReportReaderResult } from '../shared/reportReader'
import { createReaderService } from './readerService'

const DATE = '2026-12-20'
const PAPER = '2601.00001'
const TOKEN = 'a'.repeat(64)
const CHANGED = 'Reader source changed while Obsidian handoff was in progress.'
const TURNED_OFF = 'Obsidian handoff is turned off or reader settings changed.'

const databases: Database.Database[] = []

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function weeklyResult(kind: 'daily' | 'weekly' = 'weekly'): ReportReaderResult {
  return {
    kind,
    dates: [DATE],
    date: DATE,
    status: 'no-results',
    format: 'json-v1',
    scanned: 5,
    selected: 0,
    papers: [],
    body: '',
    detail: 'Synthetic edition.',
    editionToken: TOKEN
  }
}

/** A service over a temporary root. Both adapter entry points record the query main built. */
async function setup(overrides: Partial<ReaderSettings> = {}) {
  const db = new Database(':memory:')
  databases.push(db)
  const repository = new ResearchRepository(db)
  const root = await makeRoot()
  const settings: ReaderSettings = {
    ...DEFAULT_READER_SETTINGS,
    enabled: true,
    obsidian: true,
    root,
    ...overrides
  }
  const read = vi.fn<typeof readReport>(async (_root, query) => weeklyResult(query.kind))
  const open = vi.fn<typeof openVerifiedReportTarget>(
    async (canonicalRoot, _query, _target, _isActive, openTarget) => {
      await openTarget(`${canonicalRoot}/edition.md`)
    }
  )
  const confirm = vi.fn(async (): Promise<string | null> => '1:1')
  const directory = {
    dev: 1n,
    ino: 1n,
    isDirectory: () => true,
    isFile: () => false,
    isSymbolicLink: () => false
  }
  const lstat = vi.fn(async () => directory)
  const openExternal = vi.fn<(url: string) => Promise<void>>(async () => undefined)
  const service = createReaderService({
    repository,
    getEnvPath: () => undefined,
    openExternal,
    rootFs: {
      lstat,
      realpath: async (path) => path
    },
    confirmRootIdentity: confirm,
    readReport: read,
    openVerifiedTarget: open
  })
  const config = await service.saveSettings(settings)
  confirm.mockClear()
  lstat.mockClear()
  return {
    service,
    repository,
    settings,
    config,
    read,
    open,
    confirm,
    directory,
    lstat,
    openExternal
  }
}

type Harness = Awaited<ReturnType<typeof setup>>

function handoff(kind: 'daily' | 'weekly', { config }: Harness, extra: object = {}) {
  return {
    kind,
    date: DATE,
    expectedScope: config.sourceScope,
    expectedTarget: TOKEN,
    format: 'json',
    ...extra
  }
}

/** Settings changes a running weekly request must notice, by the generation path and without it. */
const CHANGES: ReadonlyArray<
  readonly [string, Partial<ReaderSettings>, (h: Harness, next: ReaderSettings) => unknown]
> = [
  ['daily turned off by a save', { daily: false }, (h, next) => h.service.saveSettings(next)],
  [
    'daily turned off in the store only',
    { daily: false },
    (h, next) => h.repository.saveReaderSettings(next)
  ],
  [
    'weekly turned off in the store only',
    { weekly: false },
    (h, next) => h.repository.saveReaderSettings(next)
  ],
  [
    'reader turned off in the store only',
    { enabled: false },
    (h, next) => h.repository.saveReaderSettings(next)
  ]
]

describe('ReaderService daily references for weekly editions', () => {
  it('authorizes daily references in the read and the handoff only when every switch is on', async () => {
    const h = await setup()
    const envelope = await h.service.readReport({ kind: 'weekly', date: DATE, format: 'json' })
    expect(envelope.result?.date).toBe(DATE)
    await expect(h.service.openInObsidian(handoff('weekly', h))).resolves.toEqual({ opened: true })
    await h.service.openInObsidian(handoff('weekly', h, { arxivId: PAPER }))

    const expected = {
      kind: 'weekly',
      date: DATE,
      format: 'json',
      linkNotes: true,
      includeDailyReferences: true
    }
    expect(h.read.mock.calls[0]![1]).toEqual(expected)
    // The same edition must resolve identically before the handoff.
    expect(h.open.mock.calls[0]![1]).toEqual(expected)
    expect(h.open.mock.calls[1]![1]).toEqual({ ...expected, arxivId: PAPER })
  })

  it('leaves the flag out of every daily request and of a weekly request while daily is off', async () => {
    const both = await setup()
    await both.service.readReport({ kind: 'daily', date: DATE })
    await both.service.openInObsidian(handoff('daily', both))
    const weeklyOnly = await setup({ daily: false })
    const envelope = await weeklyOnly.service.readReport({ kind: 'weekly', date: DATE })
    await weeklyOnly.service.openInObsidian(handoff('weekly', weeklyOnly))

    // A weekly edition stays readable without daily reports; it only loses the references.
    expect(envelope.result?.kind).toBe('weekly')
    const queries = [both, weeklyOnly].flatMap(({ read, open }) => [
      read.mock.calls[0]![1],
      open.mock.calls[0]![1]
    ])
    expect(queries).toHaveLength(4)
    for (const query of queries) expect(query).not.toHaveProperty('includeDailyReferences')
  })

  it.each([
    ['default settings', { ...DEFAULT_READER_SETTINGS }],
    ['a disabled reader', { enabled: false }],
    ['disabled weekly reports', { weekly: false }]
  ])('never reaches the adapter with %s', async (_label, overrides) => {
    const h = await setup(overrides)
    const envelope = await h.service.readReport({ kind: 'weekly', date: DATE })
    expect(envelope.result).toBeNull()
    await expect(
      h.service.openInObsidian(handoff('weekly', h, { expectedScope: 'src_none' }))
    ).rejects.toThrow(TURNED_OFF)
    expect(h.read).not.toHaveBeenCalled()
    expect(h.open).not.toHaveBeenCalled()
  })

  it('rejects a renderer request or settings write that carries the flag', async () => {
    const h = await setup({ daily: false })
    for (const includeDailyReferences of [true, false]) {
      const forged = { includeDailyReferences }
      await expect(h.service.readReport({ kind: 'weekly', date: DATE, ...forged })).rejects.toThrow(
        /includeDailyReferences/u
      )
      await expect(h.service.openInObsidian(handoff('weekly', h, forged))).rejects.toThrow(
        /includeDailyReferences/u
      )
      await expect(h.service.saveSettings({ ...h.settings, ...forged })).rejects.toThrow(
        /includeDailyReferences/u
      )
    }
    expect(h.read).not.toHaveBeenCalled()
    expect(h.open).not.toHaveBeenCalled()
    expect(h.openExternal).not.toHaveBeenCalled()
    expect(h.repository.getReaderSettings()).toEqual(h.settings)
  })

  it.each(CHANGES)('discards a late weekly read after %s', async (_label, patch, change) => {
    const h = await setup()
    const entered = deferred()
    const release = deferred()
    let activeAfter: boolean | undefined
    h.read.mockImplementationOnce(async (_root, _query, isActive) => {
      expect(isActive!()).toBe(true)
      entered.resolve()
      await release.promise
      activeAfter = isActive!()
      return weeklyResult()
    })
    const pending = h.service.readReport({ kind: 'weekly', date: DATE })
    await entered.promise
    await change(h, { ...h.settings, ...patch })
    release.resolve()

    const envelope = await pending
    expect(activeAfter).toBe(false)
    expect(envelope).toMatchObject({ sourceScope: null, result: null })
    expect(envelope.detail).toMatch(/stale edition was discarded|turned off before/u)
  })

  it.each(CHANGES)('opens nothing when a weekly handoff sees %s', async (_label, patch, change) => {
    const h = await setup()
    const entered = deferred()
    const release = deferred()
    h.open.mockImplementationOnce(async (root, _query, _target, _isActive, openTarget) => {
      entered.resolve()
      await release.promise
      await openTarget(`${root}/edition.md`)
    })
    const outcome = expect(h.service.openInObsidian(handoff('weekly', h))).rejects.toThrow(CHANGED)
    await entered.promise
    await change(h, { ...h.settings, ...patch })
    release.resolve()
    await outcome
    expect(h.openExternal).not.toHaveBeenCalled()
  })

  it.each(CHANGES)('stops before the adapter when %s during folder checks', async (...row) => {
    const [, patch, change] = row
    const run = async (request: (h: Harness) => Promise<unknown>) => {
      const h = await setup()
      const entered = deferred()
      const release = deferred()
      h.confirm.mockImplementationOnce(async () => {
        entered.resolve()
        await release.promise
        return '1:1'
      })
      const settled = request(h).then(
        (value) => value,
        (error: unknown) => error
      )
      await entered.promise
      await change(h, { ...h.settings, ...patch })
      release.resolve()
      const value = await settled
      expect(h.read).not.toHaveBeenCalled()
      expect(h.open).not.toHaveBeenCalled()
      expect(h.openExternal).not.toHaveBeenCalled()
      return value
    }
    expect(await run((h) => h.service.readReport({ kind: 'weekly', date: DATE }))).toMatchObject({
      sourceScope: null,
      result: null
    })
    expect(await run((h) => h.service.openInObsidian(handoff('weekly', h)))).toEqual(
      new Error(TURNED_OFF)
    )
  })

  it.each<readonly [string, (h: Harness) => Promise<unknown>]>([
    ['read', (h) => h.service.readReport({ kind: 'weekly', date: DATE })],
    ['handoff', (h) => h.service.openInObsidian(handoff('weekly', h))]
  ])('stops checking the folder once daily is turned off during a weekly %s', async (...row) => {
    const h = await setup()
    h.lstat.mockImplementationOnce(async () => {
      h.repository.saveReaderSettings({ ...h.settings, daily: false })
      return h.directory
    })
    await row[1](h).catch(() => undefined)
    expect(h.lstat).toHaveBeenCalledTimes(1)
    expect(h.confirm).not.toHaveBeenCalled()
  })

  it('reports a source change when daily is turned off during the external open', async () => {
    const h = await setup()
    h.openExternal.mockImplementationOnce(async () => {
      h.repository.saveReaderSettings({ ...h.settings, daily: false })
    })
    await expect(h.service.openInObsidian(handoff('weekly', h))).rejects.toThrow(CHANGED)
    expect(h.openExternal).toHaveBeenCalledTimes(1)
  })

  it('discards an unauthorized weekly read when daily is turned on, then authorizes the next', async () => {
    const h = await setup({ daily: false })
    h.read.mockImplementationOnce(async () => {
      h.repository.saveReaderSettings({ ...h.settings, daily: true })
      return weeklyResult()
    })
    expect((await h.service.readReport({ kind: 'weekly', date: DATE })).result).toBeNull()
    expect((await h.service.readReport({ kind: 'weekly', date: DATE })).result).not.toBeNull()
    expect(h.read.mock.calls.map(([, query]) => query.includeDailyReferences)).toEqual([
      undefined,
      true
    ])
  })

  it('keeps a running daily read valid when only weekly reports change', async () => {
    const h = await setup()
    h.read.mockImplementationOnce(async () => {
      h.repository.saveReaderSettings({ ...h.settings, weekly: false })
      return weeklyResult('daily')
    })
    expect((await h.service.readReport({ kind: 'daily', date: DATE })).result?.kind).toBe('daily')
  })

  it('keeps the edition token valid between a real authorized read and its handoff', async () => {
    const db = new Database(':memory:')
    databases.push(db)
    const repository = new ResearchRepository(db)
    const root = await makeRoot()
    await put(root, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(PAPER)]))
    await put(
      root,
      weeklyFile(DATE, 'json'),
      JSON.stringify({
        schemaVersion: 1,
        kind: 'weekly',
        source: 'arxiv',
        date: DATE,
        coverageStart: '2026-12-14',
        coverageEnd: DATE,
        runStatus: 'completed',
        selected: 1,
        scanned: 5,
        papers: [
          {
            arxivId: PAPER,
            title: 'Synthetic paper',
            priority: 'direct',
            score: 8,
            reason: null,
            sourceDate: DATE
          }
        ]
      })
    )
    const read = vi.fn<typeof readReport>(readReport)
    const open = vi.fn<typeof openVerifiedReportTarget>(openVerifiedReportTarget)
    const openExternal = vi.fn()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal,
      readReport: read,
      openVerifiedTarget: open
    })
    await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, obsidian: true, root })
    const envelope = await service.readReport({ kind: 'weekly' })
    expect(envelope.result).toMatchObject({ status: 'completed', date: DATE })
    await service.openInObsidian({
      kind: 'weekly',
      date: DATE,
      expectedScope: envelope.sourceScope,
      expectedTarget: envelope.result!.editionToken,
      format: 'json'
    })
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(read.mock.calls[0]![1].includeDailyReferences).toBe(true)
    expect(open.mock.calls[0]![1].includeDailyReferences).toBe(true)
  })
})
