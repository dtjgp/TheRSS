import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findOldWrites, readCode } from './oldWriteInventory.testSupport'

/** J01: a new write of an old table must come here first, wherever it is and however it is written. */
const root = join(__dirname, '../../..')
const STORAGE = 'core/storage/'
const REPOSITORY = `${STORAGE}researchRepository.ts`
const SNAPSHOTS = `${STORAGE}discoverSnapshotStore.ts`
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/u.test(file) && !/\.(?:test|testSupport)\.tsx?$/u.test(file))
  .map((file): [string, string] => [file, readFileSync(join(root, file), 'utf8')])
const code = files.flatMap(([file, text]) => readCode(file, text))

/** The library checks its own writes. The schema only makes and extends tables. */
const isOldInterface = (file: string): boolean =>
  file.startsWith(STORAGE) &&
  !file.startsWith(`${STORAGE}library/`) &&
  file !== `${STORAGE}researchSchema.ts`

const STATEMENTS = [
  `${SNAPSHOTS}: upsertDiscoverResult (discovery_item)`,
  `${STORAGE}library/absorb.ts: #endDismissal (discovery_item)`,
  `${STORAGE}library/items.ts: insertFoundItem (discovery_item)`,
  `${STORAGE}library/journal.ts: #write (?)`,
  `${STORAGE}library/journal.ts: insert (?)`,
  `${STORAGE}library/journal.ts: remove (?)`,
  `${STORAGE}library/journal.ts: restore (?)`,
  `${STORAGE}library/oldWrites.ts: readerIn (reader_paper_state)`,
  `${STORAGE}readerStateStore.ts: updateReaderState (reader_paper_state)`,
  `${REPOSITORY}: #upsertRankedItems (discovery_item)`,
  `${REPOSITORY}: replaceDailySourceItems (discovery_item)`,
  `${REPOSITORY}: setTriageState (discovery_item)`,
  `${STORAGE}researchSchema.ts: migrateResearchDatabase (discovery_item)`,
  // The trial fills a database of its own before its service exists.
  'main/trial/syntheticLibrary.ts: writeTrialLibrary (discovery_item, reader_paper_state)'
]
/** They write without a check of their own. Only the guarded methods below may use them. */
const OPEN = [
  `${SNAPSHOTS}: materializeDiscoverResultForAnalysis`,
  `${SNAPSHOTS}: materializeDiscoverResultForLlmWikiInboxCapture`,
  `${SNAPSHOTS}: materializeDiscoverResultForLlmWikiPromotion`,
  `${SNAPSHOTS}: replaceSavedDiscoverSnapshot`,
  `${SNAPSHOTS}: saveDiscoverResult`,
  `${SNAPSHOTS}: upsertDiscoverResult`,
  `${STORAGE}readerStateStore.ts: updateReaderState`,
  `${REPOSITORY}: #upsertRankedItems`,
  `${STORAGE}savedSourceUpdateStore.ts: applySavedSourceUpdate`
]
const GUARDED = [
  '#useItem',
  'applySavedSourceUpdate',
  'materializeDiscoverResultForAnalysis',
  'materializeDiscoverResultForLlmWikiInboxCapture',
  'materializeDiscoverResultForLlmWikiPromotion',
  'replaceDailySourceItems',
  'saveDiscoverResult',
  'setTriageState',
  'updateReaderState',
  'upsertRankedItems',
  'upsertSourceHistoryItems'
].map((name) => `${REPOSITORY}: ${name}`)

describe('J01: the writes of the old tables', () => {
  it('are exactly these, and only guarded methods reach them', () => {
    expect(findOldWrites(code, isOldInterface)).toEqual({
      statements: STATEMENTS,
      open: OPEN,
      guarded: GUARDED
    })
  })

  it('are not used outside the storage', () => {
    const stores =
      /['"][^'"]*(?:discoverSnapshotStore|readerStateStore|savedSourceUpdateStore)['"]/u
    const users = files
      .filter(([file, text]) => !file.startsWith(STORAGE) && stores.test(text))
      .map(([file]) => file)
    expect(users).toEqual([])
  })

  const method = (body: string) =>
    ((text) =>
      text.replace(/\n\}\s*$/u, `\n  unlistedMethod(id: string, table: string) { ${body} }\n}\n`))(
      files.find(([file]) => file === REPOSITORY)![1]
    )
  /** The name is used nowhere else, so that nothing but the write itself can show the sample. */
  const NAME = 'unlistedMethod'
  /** The last part is the table of the new statement, or null when the sample adds none. */
  const SAMPLES: [string, string, string, string | null][] = [
    [
      'a new method in a known file',
      REPOSITORY,
      method("this.#database.prepare('UPDATE discovery_item SET score = 1').run()"),
      'discovery_item'
    ],
    [
      'a new method that uses a known one',
      REPOSITORY,
      method('discoverSnapshots.saveDiscoverResult(this.#database, id, id, id)'),
      null
    ],
    [
      'a table in single quotes in a known file',
      REPOSITORY,
      method(`this.#database.prepare("UPDATE 'discovery_item' SET score = 1").run()`),
      'discovery_item'
    ],
    [
      'single quotes after the name of the database',
      `${STORAGE}qa.ts`,
      `export const unlistedMethod = "DELETE FROM 'main'.'reader_paper_state'"`,
      'reader_paper_state'
    ],
    [
      'a new file',
      `${STORAGE}qa.ts`,
      "export const unlistedMethod = 'UPDATE discovery_item SET score = 1'",
      'discovery_item'
    ],
    [
      'small letters',
      `${STORAGE}qa.ts`,
      "export const unlistedMethod = 'update discovery_item set score = 1'",
      'discovery_item'
    ],
    [
      'the name of the database',
      `${STORAGE}qa.ts`,
      "export const unlistedMethod = 'UPDATE main.discovery_item SET score = 1'",
      'discovery_item'
    ],
    [
      'quotes, a comment and lines',
      `${STORAGE}qa.ts`,
      'export const unlistedMethod = `insert or replace /* x */ into\n "main" . [reader_paper_state] (scope) VALUES (1)`',
      'reader_paper_state'
    ],
    [
      'a table that is known only at run time',
      `${STORAGE}qa.ts`,
      'export function unlistedMethod(table: string) { return `DELETE FROM ${table}` }',
      '?'
    ],
    [
      'a sum of texts',
      `${STORAGE}qa.ts`,
      "export const unlistedMethod = 'UPDATE ' + 'discovery_item' + ' SET score = 1'",
      'discovery_item'
    ]
  ]
  it.each(SAMPLES)('shows %s', (_name, file, text, table) => {
    expect(files.filter(([, known]) => known.includes(NAME))).toEqual([])
    const others = code.filter((entry) => entry.file !== file)
    const found = findOldWrites([...others, ...readCode(file, text)], isOldInterface)
    const title = `${file}: ${NAME}`
    expect(found.open.filter((entry) => !OPEN.includes(entry))).toEqual([title])
    // The list of the statements changes by exactly this one.
    expect(found.statements.filter((entry) => !STATEMENTS.includes(entry))).toEqual(
      table === null ? [] : [`${title} (${table})`]
    )
  })

  it('leaves reads and other tables out', () => {
    const text = `const a = 'SELECT * FROM discovery_item'
      const b = 'UPDATE discovery_items SET a = 1; DELETE FROM library_item'
      const c = 'The update of discovery_item'`
    expect(findOldWrites(readCode('a.ts', text), () => true).statements).toEqual([])
  })
})
