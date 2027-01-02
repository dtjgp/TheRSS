/**
 * RM7: two versions of TheRSS open the same synthetic data in turn, old, new, old, new. Each one uses
 * its own code for the start, the storage and the preferences, taken from its commit with
 * `git archive` into a temporary folder. Run it by hand; it is no part of `npm run check`.
 *
 *   node scripts/check-data-round-trip.mjs [--old <commit>] [--new <commit>]
 *
 * The old one is the product code of 0.6.0, and the new one is HEAD. Changes that are not committed
 * are not checked.
 *
 * 2a48e63 (0.6.0) and f2e891e, which names the old rows, are commits of the local history before the
 * merge. The public repository does not have them, so the default works only in a folder with that
 * history. Elsewhere, give --old a commit that you have. Without that commit nothing is checked.
 *
 * Both use the installed dependencies of this folder. It opens no window, writes
 * nothing in the repository, and removes its temporary folder at the end. Any difference that
 * section 16 of M5_CONTRACT.md does not expect ends it with 1.
 */
import { Buffer } from 'node:buffer'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import Database from 'better-sqlite3'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SESSION = join(ROOT, 'scripts', 'data-round-trip-session.mjs')
const VERSION_0_6_0 = '2a48e63'
const RECEIPTS = ['llm_wiki_promotion_receipt', 'llm_wiki_inbox_receipt']

const { values: asked } = parseArgs({
  options: {
    old: { type: 'string', default: VERSION_0_6_0 },
    new: { type: 'string', default: 'HEAD' }
  }
})
const say = (line) => process.stdout.write(`${line}\n`)
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

const work = realpathSync(mkdtempSync(join(tmpdir(), 'therss-round-trip-')))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))

// ---------- The two versions

function takeOut(name, revision) {
  const commit = git('rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`)
  const root = join(work, name)
  mkdirSync(root)
  const archive = join(work, `${name}.tar`)
  git('archive', `--output=${archive}`, commit, 'src', 'package.json', 'tsconfig.json')
  execFileSync('tar', ['-xf', archive, '-C', root])
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'))
  const lock = JSON.parse(git('show', `${commit}:package-lock.json`))
  const sqlite = lock.packages['node_modules/better-sqlite3'].version
  return { name, commit, root, sqlite, title: git('log', '-1', '--format=%h %s', commit) }
}

/** One start and end of this version, in its own process. */
function open(side, folder, more = {}) {
  const input = JSON.stringify({ root: side.root, folder, time: at(20), ...more })
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', SESSION], {
    ...{ cwd: ROOT, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    // No variable of TheRSS and no real home folder.
    env: { PATH: process.env.PATH, HOME: work, TMPDIR: work }
  })
  if (status !== 0) throw new Error(`The ${side.name} version did not end well:\n${stderr}`)
  return JSON.parse(stdout)
}

// ---------- What the folder has

const at = (day) => `2026-12-${String(day).padStart(2, '0')}T08:00:00.000Z`
const plain = (value) => (Buffer.isBuffer(value) ? `blob:${value.toString('hex')}` : value)

/** The structure, every row, and the files that belong to the data. */
function look(folder) {
  const database = new Database(join(folder, 'therss.sqlite'), { readonly: true })
  try {
    const all = (sql, ...values) => database.prepare(sql).all(...values)
    const names = all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY 1"
    ).map(({ name }) => name)
    const hasLibrary = names.includes('library_meta')
    const preferences = join(folder, 'unified-ui.json')
    const backups = join(folder, 'backups')
    return {
      structure: {
        objects: all('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY 1, 2'),
        columns: names.map((name) => [name, database.pragma(`table_xinfo(${name})`)]),
        indexes: names.map((name) => [
          name,
          database
            .pragma(`index_list(${name})`)
            .map((index) => [index, database.pragma(`index_xinfo(${index.name})`)])
        ]),
        userVersion: database.pragma('user_version', { simple: true }),
        libraryVersion: hasLibrary ? all('SELECT version FROM library_meta') : null
      },
      preferenceVersion: existsSync(preferences)
        ? JSON.parse(readFileSync(preferences, 'utf8')).version
        : null,
      integrity: [
        database.pragma('integrity_check', { simple: true }),
        ...database.pragma('foreign_key_check')
      ],
      backups: existsSync(backups) ? readdirSync(backups).sort() : [],
      tables: Object.fromEntries(
        names.map((name) => [
          name,
          all(`SELECT * FROM ${name}`).map((row) =>
            Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)]))
          )
        ])
      )
    }
  } finally {
    database.close()
  }
}

/** The rows that only one side has, per table. */
function differences(before, after, names = Object.keys(before)) {
  const found = []
  for (const table of names) {
    const left = (before[table] ?? []).map((row) => JSON.stringify(row))
    for (const row of after[table] ?? []) {
      const index = left.indexOf(JSON.stringify(row))
      if (index < 0) found.push({ table, side: 'after', row })
      else left.splice(index, 1)
    }
    found.push(...left.map((row) => ({ table, side: 'before', row: JSON.parse(row) })))
  }
  return found
}
const allTables = (one, other) => [...new Set([...Object.keys(one), ...Object.keys(other)])].sort()
const show = (list) =>
  list
    .slice(0, 6)
    .map(({ table, side, row }) => `${table}, only ${side}: ${JSON.stringify(row).slice(0, 400)}`)
    .join('\n      ')

const withoutNumber = (row) =>
  Object.fromEntries(Object.entries(row).filter(([name]) => name !== 'sequence'))

/**
 * How a start ended the receipts that were running: a promotion gets one more row, and a capture
 * changes its own. `rest` is every other difference. The time, the number and the ID of a receipt
 * are left out, so that the two versions can be compared.
 */
function endsOfReceipts(before, after) {
  const running = RECEIPTS.flatMap((table) =>
    before.tables[table].filter(({ status }) => status === 'running')
  )
  const ids = running.flatMap(({ id }) => [id, `interrupted:${id}`])
  const isEnd = ({ table, row }) => RECEIPTS.includes(table) && ids.includes(row.id)
  const changed = differences(before.tables, after.tables)
  const ends = changed
    .filter((entry) => entry.side === 'after' && isEnd(entry))
    .map(({ table, row }) => {
      const id = running.find((one) => row.id.endsWith(one.id)).id
      const words = JSON.stringify([table, withoutNumber(row)]).replaceAll(
        row.completed_at,
        'the end'
      )
      return JSON.parse(words.replaceAll(id, 'the receipt'))
    })
  return { ends, rest: changed.filter((entry) => !isEnd(entry)) }
}

/** New random IDs are different in two runs. Each one becomes its number in the order of the text. */
function withoutNewIds(tables, known) {
  const isNew = (id) => !known.includes(id)
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gu
  return Object.fromEntries(
    Object.entries(tables).map(([table, rows]) => [
      table,
      rows.map((row) =>
        JSON.parse(JSON.stringify(row).replace(uuid, (id) => (isNew(id) ? 'new ID' : id)))
      )
    ])
  )
}

// ---------- The synthetic work

const FIRST = 'arxiv:2611.00001'
const PLAIN = 'arxiv:2611.00005'
const LATE = 'arxiv:2611.00006'
const READ_ONLY = 'arxiv:2611.00007'
const OTHER = 'arxiv:2611.00009'
const CODE = 'item:code'
const POST = 'item:post'
const [NOTE_DELETED, NOTE_KEPT, NOTE_OLD, NOTE_FIRST, PROJECT] = [1, 2, 3, 4, 5].map(
  (number) => `00000000-0000-4000-8000-00000000000${number}`
)
const origin = { kind: 'work' }
const change = (values) => ({ do: 'change', change: values })
const mark = (key, name, value) =>
  change({ kind: 'mark', key, origin, mark: name, value, by: 'user' })
const addNote = (key, noteId, words) =>
  change({ kind: 'add-note', key, origin, noteId, text: words })

const NEW_WRITES = [
  mark(CODE, 'saved', false),
  mark(POST, 'saved', true),
  mark(LATE, 'dismissed', false),
  mark(FIRST, 'queued', true),
  addNote(FIRST, NOTE_DELETED, 'Written by the new version, deleted by the old one'),
  addNote(FIRST, NOTE_KEPT, 'Written by the new version'),
  change({
    ...{ kind: 'create-project', projectId: PROJECT, name: 'Of the new version' },
    first: { key: FIRST, origin }
  }),
  { do: 'preferences', change: { theme: 'dark', zoom: 1.1 } }
]
const OLD_WRITES = [
  mark(CODE, 'saved', true),
  mark(POST, 'saved', false),
  mark(LATE, 'dismissed', true),
  change({
    ...{ kind: 'delete-note', key: FIRST, noteId: NOTE_DELETED },
    expected: 'Written by the new version, deleted by the old one'
  }),
  addNote(POST, NOTE_OLD, 'Written by the old version'),
  change({ kind: 'delete-project', projectId: PROJECT })
]
/** Without the library, as the interfaces before it: the next start has to bring this back. */
const BEFORE_LIBRARY = [
  {
    ...{ do: 'reader', scope: 'scope-c', arxivId: '2611.00005', bookmarked: true },
    add: ['Removed in the old table']
  }
]
const WITHOUT_LIBRARY = [
  { do: 'triage', id: 'code', state: 'viewed' },
  { do: 'triage', id: 'post', state: 'dismissed' },
  {
    ...{ do: 'reader', scope: 'scope-c', arxivId: '2611.00005', bookmarked: false },
    ...{ remove: ['Removed in the old table'], add: ['Brought back'] }
  },
  {
    ...{ do: 'reader', scope: 'scope-c', arxivId: '2611.00009', bookmarked: true },
    add: ['Brought back with its paper']
  }
]
/** What the library must have then. A removal in the old tables does not remove anything there. */
const EXPECTED_AT_END = {
  [CODE]: { marks: 'saved', notes: [] },
  [POST]: { marks: 'dismissed', notes: ['Written by the old version'] },
  [LATE]: { marks: 'dismissed', notes: [] },
  [PLAIN]: { marks: 'saved', notes: ['Removed in the old table', 'Brought back'] },
  [OTHER]: { marks: 'saved', notes: ['Brought back with its paper'] }
}

const found = (id, externalId) => ({
  ...{ id, externalId, source: 'arxiv', kind: 'paper', title: `Refreshed ${id}` },
  ...{ summary: `Refreshed summary of ${id}`, url: `https://example.test/new/${id}` },
  ...{ publishedAt: at(21), updatedAt: at(21), authors: ['N. New'], categories: ['cs.LG'] },
  ...{ topics: [], language: null, stars: null, metrics: {} }
})
const REFRESH = {
  do: 'refresh',
  items: [
    // Saved and with an analysis, so it stays.
    found('first', '2611.00001v1'),
    // Only its old bookmark is saved and not the record, so it is a plain one (M4_CONTRACT.md, 3).
    found('plain', '2611.00005v1'),
    found('late', '2611.00006v1'),
    found('fresh', '2611.00010v1')
  ]
}
const WRITTEN = ['late', 'plain', 'fresh']
/** The rows that this refresh may write. Everything else stays as it is. */
const REFRESHED = {
  discovery_item: ({ id }) => WRITTEN.includes(id),
  library_item: ({ item_id: id }) => WRITTEN.includes(id),
  source_run: ({ source }) => source === 'arxiv'
}

// ---------- The three databases

const DATABASES = [
  {
    name: '0.5.0, not migrated',
    prepare: (folder, old) => void open(old, folder, { fixture: 'v0.5.0' })
  },
  {
    name: 'already migrated',
    prepare(folder, old) {
      open(old, folder, { fixture: 'f2e891e' })
      open(old, folder, { actions: [addNote(READ_ONLY, NOTE_FIRST, 'Written before')] })
    }
  },
  {
    name: 'restored old backup',
    prepare(folder, old) {
      open(old, folder, { fixture: 'f2e891e' })
      const actions = [mark(CODE, 'saved', false), { do: 'preferences', change: { zoom: 0.9 } }]
      open(old, folder, { actions })
      const [backup] = readdirSync(join(folder, 'backups'))
      const path = join(folder, 'therss.sqlite')
      for (const end of ['-wal', '-shm']) rmSync(path + end, { force: true })
      copyFileSync(join(folder, 'backups', backup), path)
    }
  }
]

const isEnded = ({ tables }, id) =>
  RECEIPTS.some((table) =>
    tables[table].some(
      (row) => row.id === `interrupted:${id}` || (row.id === id && row.status !== 'running')
    )
  )

function insert(database, table, row) {
  const names = Object.keys(row)
  const places = names.map(() => '?').join()
  database
    .prepare(`INSERT INTO ${table}(${names.join()}) VALUES (${places})`)
    .run(...Object.values(row))
}

/** The running receipts of the fixture as two more ones, and how the old version ends such ones. */
function readReceipts(old) {
  const folder = mkdtempSync(join(work, 'receipts-'))
  open(old, folder, { fixture: 'f2e891e' })
  const before = look(folder)
  const running = RECEIPTS.flatMap((table) =>
    before.tables[table]
      .filter(({ status }) => status === 'running')
      .map((row) => {
        const id = `${row.id}-again`
        const next = { ...withoutNumber(row), id }
        if (row.payload_json)
          next.payload_json = JSON.stringify({ ...JSON.parse(row.payload_json), id })
        return [table, next]
      })
  )
  open(old, folder)
  const { ends } = endsOfReceipts(before, look(folder))
  if (running.length !== 2 || ends.length !== 2) throw new Error('The fixture has other receipts')
  return { running, ends }
}

/** `last` runs at the end of one start, and the named check has to find it. */
const FAULTS = [
  {
    name: 'a column is missing',
    at: 'new opens',
    last: 'ALTER TABLE discovery_item DROP COLUMN language',
    finds: 'the structure after the new version opened it'
  },
  {
    name: 'one row is different',
    at: 'new opens',
    last: "UPDATE discovery_item SET score = score + 1 WHERE id = 'code'",
    finds: 'the rows after the new version opened it'
  },
  {
    name: 'a note is brought back a second time',
    at: 'new opens again',
    last: `INSERT INTO library_note(id, work_key, body, position)
           SELECT 'copy', work_key, body, position + 1 FROM library_note WHERE body = 'Brought back'`,
    finds: 'the rows after the second opening of the new version'
  }
]

class Failed extends Error {}

/** Returns the expected differences. Throws `Failed` with the name of the first check that fails. */
function roundTrip({ name, prepare }, sides, fault = null) {
  const folder = mkdtempSync(join(work, 'data-'))
  const expected = []
  let checks = 0
  const check = (title, problem) => {
    checks += 1
    if (problem) throw new Failed(title, { cause: problem })
  }
  const equal = (title, one, other) =>
    check(
      title,
      isDeepStrictEqual(one, other)
        ? ''
        : `${JSON.stringify(one).slice(0, 1_500)}\n      is not\n      ${JSON.stringify(other).slice(0, 1_500)}`
    )
  const same = (title, one, other, names = allTables(one.tables, other.tables)) =>
    check(title, show(differences(one.tables, other.tables, names)))
  let structure = null
  const sameStructure = (title, state) => {
    equal(title, state.structure, structure)
    equal(`the integrity ${title}`, state.integrity, ['ok'])
  }
  const faultAt = (place) => (fault?.at === place ? { last: fault.last } : {})

  /** Only the receipts that were running are ended, and as the old version ends them. */
  const receipts = (title, side, before, after) => {
    const { ends, rest } = endsOfReceipts(before, after)
    check(title, show(rest))
    equal(`the ends of the receipts: ${title}`, ends, receiptEnds)
    expected.push(`${side}: ends ${ends.length} receipts that were running`)
  }

  // 1. The old version, which also makes the library when there is none.
  prepare(folder, sides.old)
  const start = look(folder)
  const hasRunning = RECEIPTS.some((table) =>
    start.tables[table].some(
      ({ id }) => ['running', 'capturing'].includes(id) && !isEnded(start, id)
    )
  )
  open(sides.old, folder)
  const opened = look(folder)
  if (hasRunning) receipts('the rows after the old version opened it', 'old', start, opened)
  else same('the rows after the old version opened it', start, opened, Object.keys(start.tables))
  const added = Object.keys(opened.tables).filter((table) => !(table in start.tables))
  if (added.length > 0) expected.push(`old: adds ${added.length} tables and makes one backup`)
  equal(
    'the number of backups',
    opened.backups.length - start.backups.length,
    start.structure.libraryVersion ? 0 : 1
  )
  structure = opened.structure
  sameStructure('after the old version opened it', opened)
  open(sides.old, folder, { withLibrary: false, actions: BEFORE_LIBRARY })
  const saved = open(sides.old, folder, {
    actions: [{ do: 'preferences', change: { theme: 'light', language: 'en' } }]
  })
  const settled = look(folder)
  const oldAgain = open(sides.old, folder)
  same('the rows after the second opening of the old version', settled, look(folder))

  // 2. The new version. First it only opens and ends, with receipts that an end left running.
  const database = new Database(join(folder, 'therss.sqlite'))
  for (const [table, row] of runningReceipts) insert(database, table, row)
  database.close()
  const handed = look(folder)
  const seenByNew = open(sides.new, folder, faultAt('new opens'))
  const taken = look(folder)
  sameStructure('the structure after the new version opened it', taken)
  receipts('the rows after the new version opened it', 'new', handed, taken)
  equal('what the new version reads', seenByNew.seen, oldAgain.seen)
  equal('the preferences in the new version', seenByNew.preferences, saved.preferences)
  open(sides.new, folder)
  same('the rows when nothing was running', taken, look(folder))

  open(sides.new, folder, { time: at(21), actions: NEW_WRITES })
  const written = look(folder)
  const atNew = open(sides.new, folder, { time: at(22), actions: [REFRESH] })
  const refreshed = look(folder)
  const byRefresh = differences(written.tables, refreshed.tables)
  check(
    'the rows after the refresh of one source',
    show(byRefresh.filter(({ table, row }) => !REFRESHED[table]?.(row)))
  )
  equal(
    'the scores of section 15',
    byRefresh
      .filter(({ table, side }) => table === 'discovery_item' && side === 'after')
      .map(({ row }) => [row.id, row.score, row.reasons_json, row.in_daily_inbox])
      .sort(),
    [
      ['fresh', 14, '["Published 1 day ago"]', 0],
      ['late', 14, '["Published 1 day ago"]', 1],
      ['plain', 14, '["Published 1 day ago"]', 1]
    ]
  )
  expected.push('new: a refresh of arXiv writes two plain records again and adds one (section 15)')
  sameStructure('the structure after the new version wrote', refreshed)

  // 3. The old version reads all of it, and writes in both of its ways.
  const atOld = open(sides.old, folder, { time: at(22) })
  const reopened = look(folder)
  same('the rows after the old version opened it again', refreshed, reopened)
  sameStructure('the structure after the old version opened it again', reopened)
  equal('what the old version reads', atOld.seen, atNew.seen)
  equal('the preferences in the old version', atOld.preferences, atNew.preferences)
  const byLibrary = open(sides.old, folder, { time: at(23), actions: OLD_WRITES })
  const beforeOld = look(folder)
  const readByNew = open(sides.new, folder, { time: at(23) })
  equal('what the new version reads of the old one', readByNew.seen, byLibrary.seen)
  same('the rows after the new version read the old one', beforeOld, look(folder))
  open(sides.old, folder, { time: at(24), withLibrary: false, actions: WITHOUT_LIBRARY })

  // 4. The new version brings it back, as the old one does with a copy of the same folder.
  const before = look(folder)
  const copy = mkdtempSync(join(work, 'copy-'))
  cpSync(folder, copy, { recursive: true })
  open(sides.old, copy, { time: at(25) })
  const end = open(sides.new, folder, { time: at(25) })
  const final = look(folder)
  const known = JSON.stringify(before.tables).match(/[0-9a-f-]{36}/gu) ?? []
  check(
    'what both versions bring back',
    show(
      differences(
        withoutNewIds(look(copy).tables, known),
        withoutNewIds(final.tables, known),
        allTables(before.tables, final.tables)
      )
    )
  )
  const atEnd = Object.fromEntries(
    Object.keys(EXPECTED_AT_END).map((key) => {
      const { marks, notes } = end.seen.works[key]
      const names = Object.keys(marks).filter((mark) => marks[mark])
      return [key, { marks: names.join(' '), notes: notes.map(({ text }) => text) }]
    })
  )
  equal('what is brought back', atEnd, EXPECTED_AT_END)
  const firstNotes = end.seen.works[FIRST].notes.map(({ id }) => id)
  equal(
    'the deletions of the old version',
    [NOTE_DELETED, NOTE_KEPT].map((id) => firstNotes.includes(id)).concat(end.seen.projects.length),
    [false, true, atNew.seen.projects.length - 1]
  )
  const again = open(sides.new, folder, { time: at(26), ...faultAt('new opens again') })
  const last = look(folder)
  same('the rows after the second opening of the new version', final, last)
  equal('what the second opening reads', again.seen.works, end.seen.works)
  sameStructure('the structure at the end', last)
  equal(
    'the version of the preferences',
    [settled, refreshed, last].map(({ preferenceVersion }) => preferenceVersion),
    Array(3).fill(settled.preferenceVersion)
  )
  equal('the backups at the end', last.backups, opened.backups)
  return { name, checks, expected }
}

function attempt(run) {
  try {
    return { value: run() }
  } catch (error) {
    if (!(error instanceof Failed)) return { title: 'a start', detail: String(error.message) }
    return { title: error.message, detail: error.cause }
  }
}

const sides = { old: takeOut('old', asked.old), new: takeOut('new', asked.new) }
for (const { name, commit, title } of Object.values(sides)) say(`${name}: ${commit}\n  ${title}`)
const { version: installed } = JSON.parse(
  readFileSync(join(ROOT, 'node_modules', 'better-sqlite3', 'package.json'), 'utf8')
)
say(
  `better-sqlite3: ${installed} for both (old lock file ${sides.old.sqlite}, new lock file ${sides.new.sqlite})`
)

const { running: runningReceipts, ends: receiptEnds } = readReceipts(sides.old)
let failures = 0
for (const database of DATABASES) {
  const { value, title, detail } = attempt(() => roundTrip(database, sides))
  if (value) {
    say(`\npassed: ${database.name}, ${value.checks} checks. Expected differences:`)
    for (const line of value.expected) say(`  - ${line}`)
  } else {
    failures += 1
    say(`\nFAILED: ${database.name}\n  ${title}\n      ${detail}`)
  }
}

say('\nFaults that the check must find:')
for (const fault of FAULTS) {
  const { title = 'nothing' } = attempt(() => roundTrip(DATABASES[0], sides, fault))
  const isFound = title === fault.finds
  if (!isFound) failures += 1
  say(`  ${isFound ? 'found' : 'NOT FOUND'}: ${fault.name} (${title})`)
}
say(failures === 0 ? '\nThe round trip passed.' : `\nThe round trip failed: ${failures}`)
process.exitCode = failures === 0 ? 0 : 1
