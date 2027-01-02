import Database from 'better-sqlite3'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put,
  weeklyFile
} from '../core/integrations/reportReader.fixtures'
import { Lab, work } from '../core/storage/library/lab.testSupport'
import { ResearchRepository } from '../core/storage/researchRepository'
import type { ChangeResult } from '../shared/library'
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../shared/readerState'
import { LibraryService } from './libraryService'
import { createReaderWiring } from './readerWiring'

/** F02: a ticket against each setting of the reports that another process can change. */
const P = '2612.00001'
const DATE = '2026-12-20'
type Kind = 'daily' | 'weekly'
afterAll(cleanupRoots)

async function start(kind: Kind) {
  const [root, second] = [await makeRoot(), await makeRoot()]
  for (const folder of [root, second]) {
    await put(folder, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(P)]))
    await put(
      folder,
      weeklyFile(DATE, 'json'),
      JSON.stringify({
        ...{ schemaVersion: 1, kind: 'weekly', source: 'arxiv', date: DATE },
        ...{ coverageStart: '2026-12-14', coverageEnd: DATE },
        ...{ executedAt: '2026-12-21T08:00:00Z', runStatus: 'completed' },
        ...{ selected: 1, scanned: 50 },
        papers: [
          {
            ...{ arxivId: P, title: 'Weekly pick', priority: 'direct', score: 9 },
            ...{ reason: 'Synthetic', sourceDate: '2026-12-01' }
          }
        ]
      })
    )
  }
  const lab = new Lab()
  lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
  lab.repository.saveLlmWikiVaultPath(second)
  let environment: string | undefined
  const wiring = createReaderWiring({
    repository: lab.repository,
    getEnvPath: () => environment,
    openExternal: () => undefined,
    diagnoseWiki: vi.fn(),
    withTickets: true
  })
  const editions = wiring.editions!
  const service = new LibraryService({
    ...{ database: lab.database, userData: lab.userData, repository: lab.repository, editions },
    recordedIds: async () => null,
    check: () => undefined
  })
  await service.call('open', [false])
  const { ticket } = await wiring.reader.readReport({ kind, date: DATE })
  if (!ticket) throw new Error('Expected a ticket')
  return {
    lab,
    second,
    editions,
    setEnvironment: () => (environment = second),
    elsewhere: (write: (repository: ResearchRepository) => void) => {
      const other = new Database(lab.path)
      write(new ResearchRepository(other))
      other.close()
    },
    save: async () => {
      const origin = { kind: 'report', report: kind, ticket, arxivId: P, date: DATE }
      const change = { kind: 'mark', key: work(P), origin, mark: 'saved', value: true, by: 'user' }
      const { value } = await service.call('change', [change])
      const result = value as ChangeResult
      return result.result === 'refused' ? result.reason : result.result
    }
  }
}
type App = Awaited<ReturnType<typeof start>>

const set = (change: Partial<ReaderSettings>) => (app: App) =>
  app.elsewhere((repository) =>
    repository.saveReaderSettings({ ...repository.getReaderSettings(), ...change })
  )
const SOURCES: [string, (app: App) => unknown][] = [
  ['enabled', set({ enabled: false })],
  ['daily', set({ daily: false })],
  ['weekly', set({ weekly: false })],
  ['root', (app) => set({ root: app.second })(app)],
  ['the inherited root', set({ root: null })],
  ['format', set({ format: 'json' })],
  ['dailyDir', set({ dailyDir: 'Other' })],
  ['weeklyDir', set({ weeklyDir: 'Other' })],
  ['the folder of the environment', (app) => app.setEnvironment()]
]
const OTHERS: typeof SOURCES = [
  ['linkNotes', set({ linkNotes: !DEFAULT_READER_SETTINGS.linkNotes })],
  ['notesDir', set({ notesDir: 'Notes' })],
  ['obsidian', set({ obsidian: !DEFAULT_READER_SETTINGS.obsidian })],
  [
    'a wiki folder that the root hides',
    (app) => app.elsewhere((repository) => repository.saveLlmWikiVaultPath(null))
  ],
  ['nothing, but saved again', set({})]
]
const kinds = ['daily', 'weekly'] as const
const cases = (list: typeof SOURCES) =>
  kinds.flatMap((kind) => list.map(([name, change]) => ({ kind, name, change })))

describe('F02: a ticket after another process changed the settings', () => {
  it.each(cases(SOURCES))('of a $kind report is refused: $name', async ({ kind, change }) => {
    const before = await start(kind)
    change(before)
    expect(await before.save()).toBe('missing')

    // After the last check outside of the transaction.
    const between = await start(kind)
    const find = between.editions.findScope.bind(between.editions)
    vi.spyOn(between.editions, 'findScope').mockImplementation(async () => {
      await find()
      change(between)
    })
    expect(await between.save()).toBe('missing')
    for (const { lab } of [before, between])
      for (const table of ['library_work', 'reader_paper_state'])
        expect(lab.rows(`SELECT * FROM ${table}`)).toEqual([])
  })

  it.each(cases(OTHERS))('of a $kind report is accepted: $name', async ({ kind, change }) => {
    const app = await start(kind)
    change(app)
    expect(await app.save()).toBe('done')
  })

  it('has a case for every setting', () => {
    const named = [...SOURCES, ...OTHERS].map(([name]) => name)
    expect(named).toEqual(expect.arrayContaining(Object.keys(DEFAULT_READER_SETTINGS)))
  })
})
