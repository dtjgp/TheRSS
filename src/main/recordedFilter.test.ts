import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  inspectLlmWikiVault,
  resolveOperationalLlmWikiVaultRoot
} from '../core/integrations/llmWikiDiagnostics'
import { LlmWikiLibrary } from '../core/integrations/llmWikiLibrary'
import { cleanupRoots, makeRoot, put } from '../core/integrations/reportReader.fixtures'
import { Lab, work } from '../core/storage/library/lab.testSupport'
import type { LibraryPage, Reply } from '../shared/library'
import { LibraryService } from './libraryService'
import { createReaderWiring } from './readerWiring'
import { twoWindows, watch } from './twoWindows.testSupport'

/**
 * Review A of the merged result, A3: the scan of a folder can end after the user chose another one.
 * Its papers must not come back as the newest list.
 */
const [ONE, TWO] = ['2612.00001', '2612.00002'] as const
afterAll(cleanupRoots)

/** A folder in which these papers are recorded. */
async function folder(...ids: string[]) {
  const root = await makeRoot()
  await put(root, 'AGENTS.md', 'rules')
  await put(root, '_schema.md', 'schema')
  await put(root, 'raw/paper_records/unused.txt', '')
  await put(root, 'Literature/Paper_Notes/unused.txt', '')
  for (const id of ids) await put(root, `raw/paper_records/${id}.md`, `---\narxiv_id: ${id}\n---\n`)
  return root
}

/** The real scanner and the real wiki settings, as `index.ts` connects them. */
function connect({ repository }: Lab, selected: string) {
  repository.saveLlmWikiVaultPath(selected)
  const location = (customPath: string | null) => ({
    ...{ customPath, envPath: undefined, defaultPath: null }
  })
  const wiki = new LlmWikiLibrary({
    resolveVaultRoot: () =>
      resolveOperationalLlmWikiVaultRoot(location(repository.getLlmWikiVaultPath())),
    openExternal: async () => undefined
  })
  const { editions, wikiSettings } = createReaderWiring({
    ...{ repository, withTickets: true, getEnvPath: () => undefined },
    openExternal: () => undefined,
    diagnoseWiki: (path) => inspectLlmWikiVault(location(path)),
    clearWikiCache: () => wiki.clearCache()
  })
  return { wiki, wikiSettings, editions: editions! }
}

/** The library of two saved papers. */
async function start(selected: string) {
  const lab = new Lab().item(ONE, { triage: 'saved' }).item(TWO, { triage: 'saved' })
  const { wiki, wikiSettings, editions } = connect(lab, selected)
  const { database, repository, userData } = lab
  const library = new LibraryService({
    ...{ database, repository, userData, check: () => undefined },
    ...{ editions, recordedIds: (stillWanted) => wiki.recordedIds(stillWanted) }
  })
  await library.call('open', [false])
  const list = async () => {
    const { value } = (await library.call('list', [filter])) as Reply<LibraryPage>
    if (!value) throw new Error('No list')
    return { papers: value.entries.map(({ state }) => state.key), isReadable: value.wikiReadable }
  }
  return { wiki, wikiSettings, list }
}
const filter = { view: 'saved', type: 'all', wiki: 'recorded', cursor: null } as const
const showing = (...ids: string[]) => ({ papers: ids.map(work), isReadable: true })

describe('the list of the recorded papers', () => {
  it('is not of a folder that was cleared during its scan', async () => {
    const { wikiSettings, list } = await start(await folder(ONE))
    const early = list()
    expect(await wikiSettings.select(null)).toEqual({ status: 'unselected' })
    const none = { papers: [], isReadable: false }
    const next = await list()
    // Whichever reply is the newest, it is of the current selection.
    expect([next, await early, await list()]).toEqual([none, none, none])
  })

  it('is of the folder that was chosen during the scan of another one', async () => {
    const [one, two] = [await folder(ONE), await folder(TWO)]
    const { wikiSettings, list } = await start(one)
    const early = list()
    const [first, next] = await Promise.all([early, wikiSettings.select(two).then(list)])
    expect([first, next, await list()]).toEqual([...[showing(TWO), showing(TWO), showing(TWO)]])
  })

  it('needs one scan while the selection stays', async () => {
    const { wiki, list } = await start(await folder(ONE))
    const scan = vi.spyOn(wiki as unknown as { readScan: () => unknown }, 'readScan')
    const lists = await Promise.all([list(), list()])
    expect([...lists, await list()]).toEqual([...[showing(ONE), showing(ONE), showing(ONE)]])
    expect(scan).toHaveBeenCalledOnce()
  })

  it('is read again only once while the selection goes on changing', async () => {
    const [one, two] = [await folder(ONE), await folder(TWO)]
    const { wiki, wikiSettings, list } = await start(one)
    const { real, spy } = watchScans(wiki)
    spy.mockImplementation(async (...args) => {
      const scan = await real(...args)
      await wikiSettings.select(spy.mock.calls.length % 2 === 1 ? two : one)
      return scan
    })
    expect(await list()).toEqual({ papers: [], isReadable: false })
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockImplementation(real)
    expect(await list()).toEqual(showing(ONE))
  })
})

function watchScans(wiki: LlmWikiLibrary) {
  const scanner = wiki as unknown as { readScan: (...args: unknown[]) => Promise<unknown> }
  return { real: scanner.readScan.bind(wiki), spy: vi.spyOn(scanner, 'readScan') }
}

describe('a window that was left during the scan', () => {
  /** The list of the first window waits for the end of its scan, and the second window is open. */
  async function leave() {
    const app = await twoWindows()
    const [one, two] = [await folder(ONE), await folder(TWO)]
    const { wiki, wikiSettings } = connect(app.lab, one)
    app.steps.recordedIds = (stillWanted) => wiki.recordedIds(stillWanted)
    const { spy, ...scans } = watchScans(wiki)
    let release!: () => void
    const entered = new Promise<void>((arrive) => {
      spy.mockImplementationOnce(async (...args) => {
        const scan = await scans.real(...args)
        arrive()
        await new Promise<void>((done) => (release = done))
        return scan
      })
    })
    const left = Promise.allSettled([app.old.api.library.list(filter)])
    await entered
    app.old.leave()
    const isReadable = async () => {
      const { value } = await next.api.library.list(filter)
      return value !== null && value !== 'expired' && value.wikiReadable
    }
    const next = app.open('next')
    return { app, two, wikiSettings, spy, release, left, isReadable }
  }

  it.each([
    ['the folder stays', false],
    ['another one was chosen', true]
  ])('uses no database and starts no scan when %s', async (_, isChanged) => {
    const { app, two, wikiSettings, spy, release, left, isReadable } = await leave()
    if (isChanged) await wikiSettings.select(two)
    const lookups = vi.spyOn(app.lab.repository, 'getLlmWikiVaultPath')
    const { uses, stop } = watch(app.lab.database)
    release()
    const [end] = await left
    const counts = [lookups.mock.calls.length, uses(), spy.mock.calls.length]
    stop()
    expect([end.status, ...counts]).toEqual(['rejected', 0, 0, 1])
    expect(await isReadable()).toBe(true)
  })

  it('does not end the scan for another window', async () => {
    const { spy, release, left, isReadable } = await leave()
    const shared = isReadable()
    // The list of the new window waits for the same scan.
    await new Promise((done) => setTimeout(done, 0))
    release()
    expect([await shared, (await left)[0].status]).toEqual([true, 'rejected'])
    expect(spy).toHaveBeenCalledOnce()
  })
})
