import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readRecord } from '../../core/storage/library/entries'
import { Lab, work } from '../../core/storage/library/lab.testSupport'
import { readList } from '../../core/storage/library/lists'
import { readProjects } from '../../core/storage/library/states'
import type { LibraryPage, WorkRecord } from '../../shared/library'
import { DEFAULT_READER_SETTINGS } from '../../shared/readerState'
import { createReaderService } from '../readerService'
import { seedOnce } from './seed'
import { TrialControl } from './control'
import { createTrialLookup, TRIAL_DELAYS } from './services'
import { TRIAL_LIBRARY } from './libraryFacts'
import { reportScope, trialPaper, writeTrialLibrary } from './syntheticLibrary'

const SCOPE = 'src_trial_folder'

function open(): Lab {
  const lab = new Lab()
  seedOnce(lab.database, () => writeTrialLibrary(lab.repository, lab.database, SCOPE))
  return lab
}
function list(lab: Lab, view: 'saved' | 'queued' | 'analyzed' | 'dismissed') {
  const { library } = lab
  const read = (cursor: string | null) =>
    library.read(() =>
      readList(library.tables, { view, type: 'all', wiki: 'all', cursor }, null, library.generation)
    ).value as LibraryPage
  const pages = [read(null)]
  for (let next = pages[0]?.next; next; next = pages.at(-1)?.next) pages.push(read(next))
  return { entries: pages.flatMap(({ entries }) => entries), total: pages.at(-1)?.total }
}
const record = (lab: Lab, id: string) =>
  lab.library.read(() => readRecord(lab.library.tables, work(id))).value as WorkRecord

describe('the library of a trial', () => {
  it('has exactly 150 saved works of every kind, 60 of them with one time', () => {
    const lab = open()
    const { entries, total } = list(lab, 'saved')
    expect(total).toBe(TRIAL_LIBRARY.saved)
    expect(new Set(entries.map(({ state }) => state.key)).size).toBe(TRIAL_LIBRARY.saved)
    const count = (kind: string) => entries.filter(({ itemKind }) => itemKind === kind).length
    expect(['paper', 'repository', 'article', 'model'].map(count)).toEqual([90, 25, 20, 15])
    expect(
      lab.rows('SELECT count(*) AS n FROM library_work WHERE saved_at = ?', TRIAL_LIBRARY.sameTime)
    ).toEqual([{ n: 60 }])
    expect(entries.filter(({ title }) => title === null).map(({ arxivId }) => arxivId)).toEqual([
      TRIAL_LIBRARY.untitled
    ])
    expect(entries.every(({ title }) => title === null || title.text.startsWith('【模拟】'))).toBe(
      true
    )
    expect(list(lab, 'queued').total).toBe(0)
    expect(list(lab, 'analyzed').total).toBe(1)
    expect(list(lab, 'dismissed').total).toBe(2)
    expect(lab.library.status).toEqual({ phase: 'ready', outside: 0, skipped: 0 })
  })

  it('merges two versions, two report folders and a dismissal', () => {
    const lab = open()
    const both = record(lab, TRIAL_LIBRARY.versions)
    expect(both.versions.map(({ externalId, saved }) => [externalId, saved])).toEqual([
      [`${TRIAL_LIBRARY.versions}v2`, false],
      [`${TRIAL_LIBRARY.versions}v1`, true]
    ])
    expect(new Set(both.versions.map(({ summary }) => summary)).size).toBe(2)
    expect(both.analyses).toMatchObject([
      { artifact: { itemId: `arxiv:${TRIAL_LIBRARY.versions}v1` }, freshness: 'current' }
    ])
    expect(both.notes).toHaveLength(1)
    expect(record(lab, TRIAL_LIBRARY.notes).notes).toHaveLength(23)
    expect(lab.marks(TRIAL_LIBRARY.dismissedAndSaved)).toBe('saved')
    for (const id of TRIAL_LIBRARY.otherFolder) expect(lab.marks(id)).toContain('saved')
    expect(readProjects(lab.library.tables)).toMatchObject([
      { name: TRIAL_LIBRARY.project, count: 4 }
    ])
  })

  it('is written once, and only together with its mark', () => {
    const lab = new Lab()
    expect(() =>
      seedOnce(lab.database, () => {
        writeTrialLibrary(lab.repository, lab.database, SCOPE)
        throw new Error('interrupted')
      })
    ).toThrow('interrupted')
    expect(lab.rows('SELECT id FROM discovery_item')).toEqual([])
    for (let count = 0; count < 2; count += 1)
      seedOnce(lab.database, () => writeTrialLibrary(lab.repository, lab.database, SCOPE))
    expect(list(lab, 'saved').total).toBe(150)
  })

  it('uses the scope that the reader gives this folder', async () => {
    const vault = await realpath(await mkdtemp(join(tmpdir(), 'therss-trial-scope-')))
    try {
      const lab = new Lab()
      lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: vault })
      const reader = createReaderService({
        repository: lab.repository,
        getEnvPath: () => undefined,
        openExternal: () => undefined
      })
      expect(reportScope(vault)).toBe((await reader.getConfig()).sourceScope)
    } finally {
      await rm(vault, { recursive: true, force: true })
    }
  })

  it('looks a paper up without success once, and then with it', async () => {
    const control = new TrialControl('id')
    const lookup = createTrialLookup(control, { ...TRIAL_DELAYS, source: 0 })
    expect(await lookup(TRIAL_LIBRARY.untitled)).toEqual({ status: 'failed' })
    expect(await lookup(TRIAL_LIBRARY.untitled)).toEqual({
      status: 'found',
      item: trialPaper(TRIAL_LIBRARY.untitled)
    })
    control.answer('paper-info', { value: { status: 'limited' } })
    expect(await lookup(TRIAL_LIBRARY.untitled)).toEqual({ status: 'limited' })
    expect(control.calls()).toEqual({ 'paper-info': 3 })
  })
})
