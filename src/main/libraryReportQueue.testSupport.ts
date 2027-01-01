import { expect } from 'vitest'
import { readReport } from '../core/integrations/reportReader'
import { dailyFile, makeRoot, put } from '../core/integrations/reportReader.fixtures'
import {
  dateOf,
  serviceOf,
  start,
  writeDay,
  type App,
  type StartOptions
} from './libraryReportIndex.testSupport'

/** An index of seven days, and reads that stop where a test wants it. */
export const D = dateOf(0)
export const DAYS = 7
export const DONE = { state: 'done', done: DAYS, total: DAYS }
export const FAILED = { state: 'failed', done: DAYS - 1, total: DAYS }
export type Change = 'damaged' | 'rewritten' | 'repaired'

export const damage = (root: string) => put(root, dailyFile(D, 'json'), 'no report')
export const change = (root: string, what: Change) =>
  what === 'damaged' ? damage(root) : writeDay(root, D, 'Beta')
export const turns = async () => {
  for (let turn = 0; turn < 30; turn += 1) await new Promise((next) => setImmediate(next))
}
export async function calm(app: App): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await app.index.settled()
    await new Promise((next) => setImmediate(next))
  }
  expect(app.index.progress.state).not.toBe('running')
}
export const readsOf = (app: App, date = D) =>
  app.read.mock.calls.filter(([, query]) => query.date === date).length

/** D is older than the days that every run reads again. */
export async function open(options: StartOptions = {}) {
  const root = options.lab ? '' : await makeRoot()
  if (!options.lab) {
    await writeDay(root, D, 'Alpha')
    for (let index = 1; index < DAYS; index += 1)
      await writeDay(root, dateOf(index), 'Common', '2612.00002')
  }
  const app = await start({ root, ...options, open: false })
  const { library, search } = await serviceOf(app)
  await library.call('open', [false])
  await calm(app)
  app.read.mockClear()
  const titles = async (query: string) =>
    (await search(query)).groups
      .flatMap(({ hits }) => hits)
      .flatMap((hit) => (hit.kind === 'work' ? [hit.entry.title?.text] : []))
  /** The end of every case: the index, the search and a save say what is on the disk. */
  const expectDisk = async (isReadable: boolean) => {
    await calm(app)
    expect(app.index.progress).toEqual(isReadable ? DONE : FAILED)
    expect(await titles('Alpha')).toEqual([])
    expect(await titles('Beta')).toEqual(isReadable ? ['Beta'] : [])
    const [hit] = (await search('Beta')).groups.flatMap(({ hits }) => hits)
    if (hit?.kind === 'work') {
      const { key } = hit.entry.state
      const save = { kind: 'mark', key, origin: hit.origin, mark: 'saved', value: true, by: 'user' }
      await library.call('change', [save])
    }
    expect(app.lab.rows('SELECT fallback_title FROM library_work')).toEqual(
      isReadable ? [{ fallback_title: 'Beta' }] : []
    )
  }
  return { app, root, library, search, titles, expectDisk }
}

export function gate() {
  let resolve = (): void => undefined
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}
/** The next read stops before it opens the folder, or after it has closed it. */
export function stopNext(app: App, where: 'before' | 'after') {
  const [arrived, released] = [gate(), gate()]
  app.read.mockImplementationOnce(async (...args) => {
    const early = where === 'before' ? null : await readReport(...args)
    arrived.resolve()
    await released.promise
    return early ?? readReport(...args)
  })
  return { arrived: arrived.promise, release: () => released.resolve() }
}
