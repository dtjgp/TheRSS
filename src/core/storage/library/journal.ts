import type { LibraryTables } from './tables'

type Value = string | number | null
type Values = Readonly<Record<string, Value>>

/** The tables that a write of the user changes, with their primary keys. */
const KEYS = {
  library_work: ['work_key'],
  library_item: ['item_id'],
  library_note: ['id'],
  library_project: ['id'],
  library_project_work: ['project_id', 'work_key'],
  library_reader: ['scope', 'arxiv_id'],
  discovery_item: ['id'],
  reader_paper_state: ['scope', 'arxiv_id']
} as const
type Table = keyof typeof KEYS

type Step =
  | { readonly kind: 'insert'; readonly table: Table; readonly key: Values }
  | { readonly kind: 'remove'; readonly table: Table; readonly row: Values }
  | {
      readonly kind: 'update'
      readonly table: Table
      readonly key: Values
      readonly before: Values
      readonly after: Values
    }

const LISTS: ReadonlySet<string> = new Set(['projects_json', 'notes_json'])
const OLD_LIST_MAX = 20

const where = (table: Table): string => KEYS[table].map((column) => `${column} = ?`).join(' AND ')
const keyValues = (table: Table, row: Values): Value[] =>
  KEYS[table].map((column) => row[column] ?? null)

/**
 * Changes rows and remembers the prior value of each written field. An undo restores those values
 * and computes nothing from names or numbers. It lives in memory and never goes to a log.
 */
export class Journal {
  readonly #steps: Step[] = []

  constructor(private readonly tables: LibraryTables) {}

  insert(table: Table, row: Values): void {
    const columns = Object.keys(row)
    this.tables
      .sql(
        `INSERT INTO ${table}(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
      )
      .run(...Object.values(row))
    this.#steps.push({ kind: 'insert', table, key: row })
  }

  remove(table: Table, key: Values): void {
    const row = this.tables
      .sql(`DELETE FROM ${table} WHERE ${where(table)} RETURNING *`)
      .get(...keyValues(table, key)) as Values | undefined
    if (row) this.#steps.push({ kind: 'remove', table, row })
  }

  update(table: Table, key: Values, values: Values): void {
    const columns = Object.keys(values)
    const before = this.tables
      .sql(`SELECT ${columns.join(', ')} FROM ${table} WHERE ${where(table)}`)
      .get(...keyValues(table, key)) as Values | undefined
    if (!before) throw new Error(`A row of ${table} is missing`)
    this.#write(table, key, values)
    this.#steps.push({ kind: 'update', table, key, before, after: values })
  }

  /** The highest place of a removed note, so that a new note stays behind it after an undo. */
  lastPosition(workKey: string): number {
    return Math.max(
      -1,
      ...this.#steps.map((step) =>
        step.kind === 'remove' && step.table === 'library_note' && step.row['work_key'] === workKey
          ? Number(step.row['position'])
          : -1
      )
    )
  }

  /** The notes and projects that this write removed. */
  removedIds(): string[] {
    return this.#steps.flatMap((step) =>
      step.kind === 'remove' && (step.table === 'library_note' || step.table === 'library_project')
        ? [String(step.row['id'])]
        : []
    )
  }

  /** Runs inside a write transaction, after the takeover found no change of another writer. */
  restore(): void {
    for (const step of [...this.#steps].reverse()) {
      if (step.kind === 'update') this.#restoreFields(step)
      else if (step.kind === 'insert')
        this.tables
          .sql(`DELETE FROM ${step.table} WHERE ${where(step.table)}`)
          .run(...keyValues(step.table, step.key))
      else {
        const columns = Object.keys(step.row)
        this.tables
          .sql(
            `INSERT INTO ${step.table}(${columns.join(', ')})
             VALUES (${columns.map(() => '?').join(', ')})`
          )
          .run(...Object.values(step.row))
      }
    }
  }

  #restoreFields({ table, key, before, after }: Extract<Step, { kind: 'update' }>): void {
    const current = this.tables
      .sql(`SELECT * FROM ${table} WHERE ${where(table)}`)
      .get(...keyValues(table, key)) as Values | undefined
    if (!current) throw new Error(`A row of ${table} is missing`)
    const values: Record<string, Value> = {}
    for (const [column, prior] of Object.entries(before)) {
      if (LISTS.has(column)) {
        const list = withLaterEntries(prior, after[column] ?? null, current[column] ?? null)
        if (list !== null) values[column] = list
      } else if (column !== 'updated_at' || current[column] === after[column])
        values[column] = prior
    }
    this.#write(table, key, values)
  }

  #write(table: Table, key: Values, values: Values): void {
    const columns = Object.keys(values)
    if (columns.length === 0) return
    this.tables
      .sql(
        `UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(', ')}
         WHERE ${where(table)}`
      )
      .run(...Object.values(values), ...keyValues(table, key))
  }
}

/**
 * Since the write only a new note can have come to the end of an old list. It stays. Null when
 * the old place cannot hold all entries: the undo then restores the new tables alone.
 */
function withLaterEntries(before: Value, after: Value, current: Value): string | null {
  const [prior, written, now] = [before, after, current].map(
    (json) => JSON.parse(String(json)) as string[]
  ) as [string[], string[], string[]]
  const entries = [...prior, ...now.slice(written.length)]
  if (entries.length === prior.length) return String(before)
  return entries.length <= OLD_LIST_MAX ? JSON.stringify(entries) : null
}
