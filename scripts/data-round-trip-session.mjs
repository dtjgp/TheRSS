/**
 * One start of TheRSS on a synthetic folder, with the code of one commit and without a window. Only
 * `check-data-round-trip.mjs` starts it, as its own process: `root` is the source of that commit.
 * It opens the database, the library and the preferences as the application does, does what it is
 * asked, and answers what a page could read. Everything goes through standard input and output.
 */
import { join } from 'node:path'
import process from 'node:process'
import { text } from 'node:stream/consumers'

const {
  root,
  folder,
  time,
  fixture,
  withLibrary = true,
  actions = [],
  last
} = JSON.parse(await text(process.stdin))
const load = (path) => import(join(root, 'src', path))

async function makeFixture() {
  const { writeOldDatabase } = await load('core/storage/library/oldDatabases.testSupport.ts')
  writeOldDatabase(fixture, folder)
  return {}
}

async function start() {
  const { openResearch } = await load('main/defaultStart.ts')
  const { createUiPreferences } = await load('main/uiPreferences.ts')
  const { DiscoveryService } = await load('core/discovery/discoveryService.ts')
  const { Library } = await load('core/storage/library/library.ts')
  const { readNotes, readProjects, readState } = await load('core/storage/library/states.ts')
  const refused = (...words) => {
    throw new Error(`The start was refused: ${words.join(' ')}`)
  }
  const output = { write: refused, showError: refused, exit: refused }
  const opened = openResearch({ userData: folder }, () => true, output)
  const { database, repository } = opened
  const preferences = createUiPreferences(folder, () => {})
  // The interfaces before the library wrote the old tables without it.
  const library = withLibrary
    ? Library.open(database, { userData: folder, check: () => {}, clock: () => Date.parse(time) })
    : null
  if (library) repository.guardOldWrites(library.oldWrite)

  const run = {
    change({ change }) {
      const { value } = library.change(change, () => ({ report: null, openScope: null }))
      if (value.result !== 'done') throw new Error(`Refused: ${JSON.stringify([change, value])}`)
    },
    triage({ id, state }) {
      repository.setTriageState(id, state, time)
    },
    reader({ scope, arxivId, bookmarked, add = [], remove = [] }) {
      const papers = repository.getReaderState(scope).papers
      const expectedNotes = papers.find((paper) => paper.arxivId === arxivId)?.notes ?? []
      const notes = [...expectedNotes.filter((note) => !remove.includes(note)), ...add]
      repository.updateReaderState(scope, { arxivId, bookmarked, notes, expectedNotes }, time)
    },
    async refresh({ items }) {
      const discovery = new DiscoveryService(repository, { fetchArxivRecent: async () => items })
      const options = { now: new Date(time), stillWanted: () => true, leavesKept: true }
      await discovery.refreshSourceContent('arxiv', options)
    },
    async preferences({ change }) {
      const { status } = await preferences.save(change)
      if (status !== 'saved') throw new Error('The preferences were not saved')
    }
  }
  for (const action of actions) await run[action.do](action)

  const seen = library?.read(() => {
    const { tables } = library
    const keys = database
      .prepare('SELECT work_key FROM library_work UNION SELECT work_key FROM library_item')
      .pluck()
      .all()
    return {
      works: Object.fromEntries(
        keys.map((key) => [key, { ...readState(tables, key), notes: readNotes(tables, key) }])
      ),
      projects: readProjects(tables),
      inbox: repository.listDashboardItems(),
      source: repository.getSourceContentSnapshot('arxiv', new Date(time))
    }
  })
  // Only for the proof that the check finds a fault.
  if (last) database.exec(last)
  database.close()
  return { seen: seen?.value ?? null, preferences: preferences.current() }
}

process.stdout.write(JSON.stringify(await (fixture ? makeFixture() : start())))
