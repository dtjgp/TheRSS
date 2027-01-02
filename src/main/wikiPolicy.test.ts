import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  inspectLlmWikiVault,
  resolveOperationalLlmWikiVaultRoot
} from '../core/integrations/llmWikiDiagnostics'
import { LlmWikiLibrary } from '../core/integrations/llmWikiLibrary'
import { cleanupRoots, makeRoot } from '../core/integrations/reportReader.fixtures'
import { Lab } from '../core/storage/library/lab.testSupport'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { getWikiResultSchema } from '../shared/unifiedSettings'
import { createReaderWiring } from './readerWiring'
import type { TestPackage } from './testPackage'
import { wikiPolicy } from './wikiPolicy'

/** P9: the paths that any of these modules asked the file system for. */
const asked = vi.hoisted(() => ({ paths: [] as string[] }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const record =
    <A extends unknown[], R>(call: (...args: A) => R) =>
    (...args: A): R => {
      asked.paths.push(String(args[0]))
      return call(...args)
    }
  const { lstat, realpath, open, readdir, stat, readFile } = real
  return {
    ...real,
    lstat: record(lstat as (...args: unknown[]) => unknown),
    realpath: record(realpath as (...args: unknown[]) => unknown),
    open: record(open as (...args: unknown[]) => unknown),
    readdir: record(readdir as (...args: unknown[]) => unknown),
    stat: record(stat as (...args: unknown[]) => unknown),
    readFile: record(readFile as (...args: unknown[]) => unknown)
  }
})
afterAll(cleanupRoots)

const DEFAULT = join(homedir(), 'Obsidian', 'llm-wiki')
const testPackage: TestPackage = { userData: '/unused' }

/** Every reader of the wiki, connected to the policy as `index.ts` does it. */
function start(policy = wikiPolicy(testPackage), lab = new Lab()) {
  const envPath = (): string | undefined => (policy.readsEnvironment ? '/env/llm-wiki' : undefined)
  const location = (customPath: string | null) => ({
    ...{ customPath, envPath: envPath(), defaultPath: policy.defaultPath }
  })
  const resolveVaultRoot = () =>
    resolveOperationalLlmWikiVaultRoot(location(lab.repository.getLlmWikiVaultPath()))
  const openExternal = async () => undefined
  const wiring = createReaderWiring({
    repository: lab.repository,
    getEnvPath: envPath,
    openExternal,
    diagnoseWiki: (path) => inspectLlmWikiVault(location(path))
  })
  const library = new LlmWikiLibrary({ resolveVaultRoot, openExternal })
  return { lab, wiring, library }
}

/** Calls everything that would read the wiki. The errors are part of the present interfaces. */
async function useAll({ wiring, library }: ReturnType<typeof start>) {
  const results = await Promise.allSettled([
    wiring.wikiSettings.state(),
    wiring.reader.getConfig(),
    wiring.reader.readReport({ kind: 'daily' }),
    library.statusBatch({ arxivIds: ['2612.00001'] }),
    library.recordedIds(),
    library.open('2612.00001')
  ])
  return results.map((result) => (result.status === 'fulfilled' ? result.value : null))
}

describe('the wiki policy of the test package (P9)', () => {
  beforeEach(() => asked.paths.splice(0))

  it('differs from the policy of every other application', () => {
    expect(wikiPolicy(null)).toEqual({
      ...{ defaultPath: DEFAULT, readsEnvironment: true, canWrite: true }
    })
    expect(wikiPolicy(testPackage)).toEqual({
      ...{ defaultPath: null, readsEnvironment: false, canWrite: false }
    })
  })

  it('reads no file before a folder is selected, also with reports that inherit it', async () => {
    const app = start()
    app.lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: null })
    const [state, config] = await useAll(app)
    expect(state).toEqual({ status: 'unselected' })
    expect(config).toMatchObject({ effectiveRoot: null })
    expect(asked.paths).toEqual([])
  })

  it('reads only the selected folder, and nothing again after a new start without it', async () => {
    const app = start()
    const folder = await makeRoot()
    asked.paths.splice(0)
    const selected = await app.wiring.wikiSettings.select(folder)
    expect(selected).toMatchObject({
      status: 'checked',
      diagnostics: {
        resolvedPath: folder,
        origin: 'custom',
        defaultPath: null,
        status: 'incomplete'
      }
    })
    expect(getWikiResultSchema.safeParse(selected).success).toBe(true)
    await useAll(app)
    expect(asked.paths.length).toBeGreaterThan(0)
    const parents = (path: string) => path.startsWith(folder) || folder.startsWith(path)
    expect(asked.paths.filter((path) => !parents(path))).toEqual([])

    expect(await app.wiring.wikiSettings.select(null)).toEqual({ status: 'unselected' })
    asked.paths.splice(0)
    await useAll(app)
    await useAll(start(undefined, app.lab))
    expect(asked.paths).toEqual([])
  })
})

describe('the wiki folder in the unified interface', () => {
  const diagnostics = { defaultPath: '/default' } as never
  function wire(diagnoseWiki: () => Promise<never>) {
    const lab = new Lab()
    const clearWikiCache = vi.fn()
    const wiring = createReaderWiring({
      repository: lab.repository,
      getEnvPath: () => undefined,
      openExternal: () => undefined,
      diagnoseWiki,
      clearWikiCache
    })
    const notify = vi.spyOn(wiring.reader, 'notifyExternalSourceChanged')
    return { lab, clearWikiCache, notify, wiki: wiring.wikiSettings }
  }

  it('says that a folder is stored when only its check failed', async () => {
    const { wiki, notify, clearWikiCache } = wire(async () => Promise.reject(new Error('Disk')))
    const unchecked = { status: 'unchecked', path: '/one' }
    expect(await wiki.select('/one')).toEqual(unchecked)
    expect(notify).toHaveBeenCalledOnce()
    expect(clearWikiCache).toHaveBeenCalledOnce()
    expect(await wiki.state()).toEqual(unchecked)
  })

  it('tells a failed write from an unknown one', async () => {
    const { wiki, lab, notify } = wire(async () => diagnostics)
    const save = vi.spyOn(lab.repository, 'saveLlmWikiVaultPath')
    save.mockImplementationOnce(() => {
      throw new Error('Locked')
    })
    expect(await wiki.select('/one')).toEqual({ status: 'not-saved' })
    expect(await wiki.select('relative')).toEqual({ status: 'not-saved' })
    save.mockImplementation(() => {
      throw new Error('Locked')
    })
    const read = vi.spyOn(lab.repository, 'getLlmWikiVaultPath').mockImplementation(() => {
      throw new Error('Locked')
    })
    expect(await wiki.select('/one')).toEqual({ status: 'unknown' })
    expect(notify).not.toHaveBeenCalled()
    // It was stored, and only the answer of the database was lost.
    read.mockReturnValue('/one')
    expect(await wiki.select('/one')).toEqual({ status: 'checked', diagnostics })
  })
})
