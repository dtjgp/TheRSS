import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { A, B, Lab, T0, day } from './lab.testSupport'
import type { MigrationStep } from './migrate'
import { LibraryFailure } from './problems'

const random = vi.hoisted(() => ({ bytes: null as Buffer | null }))
vi.mock('node:crypto', async (original) => {
  const crypto = await original<typeof import('node:crypto')>()
  const randomBytes = (size: number) => random.bytes ?? crypto.randomBytes(size)
  return { ...crypto, default: { ...crypto, randomBytes }, randomBytes }
})

const P = '2612.00001'
const Q = '2612.00002'
const failure = (run: () => unknown): LibraryFailure => {
  try {
    run()
  } catch (error) {
    if (error instanceof LibraryFailure) return error
    throw error
  }
  throw new Error('Expected a failure')
}
const folder = (lab: Lab) => join(lab.userData, 'backups')
const backups = (lab: Lab): string[] =>
  existsSync(folder(lab)) ? readdirSync(folder(lab)).filter((name) => name.endsWith('.sqlite')) : []

const filled = () =>
  new Lab()
    .item('v1', { externalId: `${P}v1`, triage: 'saved', at: day(2) })
    .item('v2', { externalId: `${P}v2`, triage: 'dismissed', at: day(3) })
    .item('gone', { source: 'github', kind: 'repository', triage: 'dismissed', at: day(4) })
    .item('seen', { source: 'github', kind: 'repository', triage: 'viewed' })
    .analysis('one', 'v1')
    .analysis('two', 'seen')
    .reader(A, P, { bookmarked: true, read: true, projects: ['Edge', 'Audio'], notes: ['X', 'X'] })
    .reader(B, P, { projects: ['Edge'], notes: ['X', 'Y'] })
    .reader(B, Q, { read: true })

describe('D1: the numbers of the migration', () => {
  it('are those of the old rows, and the old rows stay', () => {
    const lab = filled()
    const before = lab.oldRows()
    lab.open()
    expect(lab.oldRows()).toBe(before)
    const [meta] = lab.rows('SELECT version, backup_name, counts_json FROM library_meta')
    expect(JSON.parse(String(meta?.['counts_json']))).toEqual({
      works: 4,
      saved: 1,
      dismissed: 1,
      read: 2,
      projects: 2,
      memberships: 2,
      notes: 3,
      items: 4,
      readers: 3,
      analyzed: 2
    })
    expect(backups(lab)).toEqual([meta?.['backup_name']])
  })

  it('stay the same when the library opens again', () => {
    const lab = filled()
    lab.open()
    const [rows, meta] = [lab.newRows(), lab.rows('SELECT * FROM library_meta')]
    lab.restart()
    lab.restart()
    expect(lab.newRows()).toEqual(rows)
    expect(lab.rows('SELECT * FROM library_meta')).toEqual(meta)
    expect(backups(lab)).toHaveLength(1)
  })

  it('must match, or everything is taken back', () => {
    const lab = filled()
    const before = lab.oldRows()
    const onStep = (step: MigrationStep) => {
      if (step === 'absorbed')
        lab.sql("INSERT INTO library_project(id, name, created_at) VALUES ('p', 'Extra', ?)", T0)
    }
    expect(failure(() => lab.open({ onStep })).problem).toBe('counts')
    expect(lab.hasLibrary()).toBe(false)
    expect(lab.oldRows()).toBe(before)
  })

  it('include the row counts of the old tables and the references between the new ones', () => {
    for (const change of [
      "DELETE FROM analysis_artifact WHERE id = 'one'",
      "INSERT INTO library_note(id, work_key, body, position) VALUES ('n', 'item:none', 'X', 0)"
    ]) {
      const lab = filled()
      lab.database.pragma('foreign_keys = OFF')
      const onStep = (step: MigrationStep) => {
        if (step !== 'absorbed') return
        lab.sql(change)
        if (change.startsWith('INSERT')) lab.sql("DELETE FROM library_note WHERE body = 'Y'")
      }
      expect(failure(() => lab.open({ onStep })).problem).toBe('counts')
      expect(lab.hasLibrary()).toBe(false)
    }
  })
})

describe('D14: old data that cannot be read', () => {
  const many = (count: number, make: (index: number) => string) =>
    JSON.stringify(Array.from({ length: count }, (_, index) => make(index)))
  const reader =
    (projects: string, notes: string, at = T0, id = P, scope = 'scope-c') =>
    (lab: Lab) =>
      lab.sql(
        'INSERT INTO reader_paper_state VALUES (?, ?, 0, 0, ?, ?, ?)',
        scope,
        id,
        projects,
        notes,
        at
      )
  it.each([
    ['reader-json', reader('[', '[]')],
    ['reader-json', reader('[]', 'Private text')],
    ['reader-values', reader('{}', '[]')],
    ['reader-values', reader('[]', '[7]')],
    [
      'reader-values',
      reader(
        '[]',
        many(21, (index) => `Note ${index}`)
      )
    ],
    [
      'reader-values',
      reader(
        many(21, (index) => `P${index}`),
        '[]'
      )
    ],
    ['reader-values', reader('[]', '[" "]')],
    ['reader-values', reader('[]', JSON.stringify(['x'.repeat(4_001)]))],
    ['reader-values', reader('[]', '[]', T0, 'math/0309136')],
    ['reader-values', reader('[]', '[]', T0, `${P}v2`)],
    ['reader-scope', reader('[]', '[]', T0, P, '../reports')],
    ['reader-time', reader('[]', '[]', '2026-02-30T00:00:00Z')],
    ['item-time', (lab: Lab) => lab.item('bad', { triage: 'saved', at: 'Tuesday' })],
    ['item-time', (lab: Lab) => lab.item('bad', { triage: 'dismissed', at: '2026-12-01' })],
    ['item-id', (lab: Lab) => lab.item('x'.repeat(301))],
    ['item-id', (lab: Lab) => lab.item('', { externalId: 'x' })]
  ] as const)('stops for %s before a backup exists', (category, spoil) => {
    const lab = filled()
    spoil(lab.reader(B, '2612.00009', {}))
    const before = lab.oldRows()
    const error = failure(() => lab.open())
    expect(error.problem).toBe('old-data')
    expect(error.fault).toEqual({ category, count: 1 })
    expect(JSON.stringify({ ...error, message: error.message, cause: error.cause })).not.toContain(
      'Private'
    )
    expect(lab.oldRows()).toBe(before)
    expect(lab.hasLibrary()).toBe(false)
    expect(existsSync(folder(lab))).toBe(false)
  })

  it('counts one source with more than 5,000 rows, and only one category at a time', () => {
    const lab = new Lab()
    const insert = lab.database.prepare(
      "INSERT INTO reader_paper_state VALUES (?, ?, 0, 0, '[]', '[]', ?)"
    )
    lab.database.transaction(() => {
      for (let index = 1; index <= 5_001; index += 1)
        insert.run(A, `2612.${String(index).padStart(5, '0')}`, T0)
    })()
    expect(failure(() => lab.open()).fault).toEqual({ category: 'reader-limit', count: 1 })
    lab
      .item('v1', { triage: 'saved', at: '' })
      .sql("UPDATE reader_paper_state SET notes_json = '' WHERE arxiv_id < '2612.00003'")
    expect(failure(() => lab.open()).fault).toEqual({ category: 'reader-json', count: 2 })
  })

  it('does not need the time of an item without a mark', () => {
    const lab = new Lab().item('v1', { externalId: P, at: '' })
    expect(lab.marks(P)).toBe('')
  })
})

describe('L6 and D15: a failure at each step', () => {
  const steps: MigrationStep[] = [
    'locked',
    'checked',
    'backed-up',
    'created',
    'absorbed',
    'verified'
  ]
  it.each(steps)('after "%s" leaves the old data, and the next start succeeds', (failing) => {
    const lab = filled()
    const before = lab.oldRows()
    const onStep = (step: MigrationStep) => {
      if (step === failing) throw new Error('Injected')
    }
    expect(failure(() => lab.open({ onStep })).problem).toBe('other')
    expect(lab.oldRows()).toBe(before)
    expect(lab.hasLibrary()).toBe(false)
    lab.restart()
    expect(lab.marks(P)).toBe('saved read')
    // The backup of the failed attempt stays too.
    expect(backups(lab)).toContain(
      lab.rows('SELECT backup_name FROM library_meta')[0]?.['backup_name']
    )
    const made = !['locked', 'checked'].includes(failing)
    expect(backups(lab)).toHaveLength(made ? 2 : 1)
  })

  it('after the commit keeps the library without a second migration', () => {
    const lab = filled()
    const onStep = (step: MigrationStep) => {
      if (step === 'committed') throw new Error('Injected')
    }
    expect(failure(() => lab.open({ onStep })).problem).toBe('other')
    const meta = lab.rows('SELECT * FROM library_meta')
    lab.restart()
    expect(lab.rows('SELECT * FROM library_meta')).toEqual(meta)
    expect(backups(lab)).toHaveLength(1)
  })
})

describe('D15: the backup', () => {
  it('is a private and complete copy of the state before', () => {
    const lab = filled()
    const before = lab.oldRows()
    lab.open()
    expect(statSync(folder(lab)).mode & 0o777).toBe(0o700)
    expect(readdirSync(folder(lab)).sort()).toEqual(backups(lab))
    for (const name of readdirSync(folder(lab))) {
      const stat = lstatSync(join(folder(lab), name))
      expect([stat.isFile(), stat.mode & 0o777, stat.nlink]).toEqual([true, 0o600, 1])
    }
    const [name] = backups(lab)
    expect(name).toMatch(/^therss-before-library-\d{8}T\d{6}Z-[0-9a-f]{8}\.sqlite$/u)
    const copy = new Database(join(folder(lab), String(name)), { readonly: true })
    const rows = copy.prepare('SELECT id FROM discovery_item ORDER BY id').pluck().all()
    copy.close()
    expect(rows).toEqual(['gone', 'seen', 'v1', 'v2'])
    expect(lab.oldRows()).toBe(before)
  })

  it('stops when the database is another file, before the migration and at the copy', () => {
    const lab = filled()
    const other = () => {
      throw new Error('Another file')
    }
    expect(failure(() => lab.open({ check: other })).problem).toBe('other')
    expect(existsSync(folder(lab))).toBe(false)
    let calls = 0
    const later = () => {
      calls += 1
      if (calls === 2) other()
    }
    expect(failure(() => lab.open({ check: later })).problem).toBe('backup')
    expect(lab.hasLibrary()).toBe(false)
  })

  const FOLDERS: [string, (path: string, lab: Lab) => void][] = [
    ['a link', (path, lab) => symlinkSync(lab.userData, path)],
    ['a file', (path) => writeFileSync(path, '')],
    [
      'closed for its owner',
      (path) => {
        mkdirSync(path)
        chmodSync(path, 0o500)
      }
    ]
  ]
  it.each(FOLDERS)('is refused when the folder is %s, until that is repaired', (_name, make) => {
    const lab = filled()
    make(folder(lab), lab)
    const { mode, ino } = lstatSync(folder(lab))
    expect(failure(() => lab.open()).problem).toBe('backup')
    expect(lab.hasLibrary()).toBe(false)
    const now = lstatSync(folder(lab))
    expect([now.mode, now.ino]).toEqual([mode, ino])
    rmSync(folder(lab), { recursive: true })
    lab.open()
    expect(lab.marks(P)).toBe('saved read')
    expect(backups(lab)).toHaveLength(1)
  })

  it('is refused when the folder belongs to another user', () => {
    const lab = filled()
    mkdirSync(folder(lab), { mode: 0o755 })
    const other = vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1)
    expect(failure(() => lab.open()).problem).toBe('backup')
    other.mockRestore()
    expect([lab.hasLibrary(), backups(lab)]).toEqual([false, []])
  })

  it('is refused when the folder is replaced before the copy, which then gets nothing', () => {
    const lab = filled()
    let calls = 0
    const check = () => {
      calls += 1
      if (calls !== 2) return
      renameSync(folder(lab), `${folder(lab)}-moved`)
      mkdirSync(folder(lab), { mode: 0o700 })
    }
    expect(failure(() => lab.open({ check })).problem).toBe('backup')
    expect([lab.hasLibrary(), backups(lab)]).toEqual([false, []])
  })

  it('closes the folder for others and keeps what is in it (C3)', () => {
    const lab = filled()
    mkdirSync(folder(lab))
    chmodSync(folder(lab), 0o755)
    const earlier = join(folder(lab), 'therss-earlier.sqlite')
    writeFileSync(earlier, 'Earlier')
    chmodSync(earlier, 0o644)
    lab.open()
    expect(statSync(folder(lab)).mode & 0o777).toBe(0o700)
    expect([readFileSync(earlier, 'utf8'), statSync(earlier).mode & 0o777]).toEqual([
      'Earlier',
      0o644
    ])
    expect(backups(lab)).toHaveLength(2)
  })

  it.each(['-wal', '-shm', '-journal'])(
    'stops for a file that SQLite would take as its own: %s (R1)',
    (suffix) => {
      const lab = filled()
      const path = join(
        folder(lab),
        `therss-before-library-20261231T080000Z-abababab.sqlite${suffix}`
      )
      vi.useFakeTimers({ now: new Date('2026-12-31T08:00:00Z'), toFake: ['Date'] })
      random.bytes = Buffer.alloc(4, 0xab)
      try {
        mkdirSync(folder(lab), { mode: 0o700 })
        writeFileSync(path, 'Another file')
        chmodSync(path, 0o644)
        expect(failure(() => lab.open()).problem).toBe('backup')
        expect(readFileSync(path, 'utf8')).toBe('Another file')
        expect(statSync(path).mode & 0o777).toBe(0o644)
        expect([lab.hasLibrary(), backups(lab)]).toEqual([false, []])
        rmSync(path)
        symlinkSync(join(folder(lab), 'none'), path)
        expect(failure(() => lab.open()).problem).toBe('backup')
        expect(lstatSync(path).isSymbolicLink()).toBe(true)
        expect([lab.hasLibrary(), backups(lab)]).toEqual([false, []])
      } finally {
        random.bytes = null
        vi.useRealTimers()
      }
    }
  )

  it('stops for a file with the same name and leaves it', () => {
    const lab = filled()
    vi.useFakeTimers({ now: new Date('2026-12-31T08:00:00Z'), toFake: ['Date'] })
    const [name] = ['therss-before-library-20261231T080000Z-abababab.sqlite']
    random.bytes = Buffer.alloc(4, 0xab)
    try {
      mkdirSync(folder(lab), { mode: 0o700 })
      writeFileSync(join(folder(lab), name!), 'Another file')
      expect(failure(() => lab.open()).problem).toBe('backup')
      expect(readFileSync(join(folder(lab), name!), 'utf8')).toBe('Another file')
      expect([lab.hasLibrary(), backups(lab)]).toEqual([false, [name]])
    } finally {
      random.bytes = null
      vi.useRealTimers()
    }
    lab.open()
    expect(backups(lab)).toHaveLength(2)
  })
})

describe('D15: no backup is removed', () => {
  const interrupted = () => {
    const lab = filled()
    const onStep = (step: MigrationStep) => {
      if (step === 'created') throw new Error('Injected')
    }
    failure(() => lab.open({ onStep }))
    const [name] = backups(lab)
    return { lab, name: String(name), path: join(folder(lab), String(name)) }
  }

  it('keeps a file that took the name of a backup', () => {
    const { lab, path } = interrupted()
    rmSync(path)
    writeFileSync(path, 'Another file', { mode: 0o600 })
    lab.open()
    expect(readFileSync(path, 'utf8')).toBe('Another file')
    lab.restart()
    expect(readFileSync(path, 'utf8')).toBe('Another file')
  })

  it('keeps the backup of another library that took the place of this one (R01)', () => {
    const here = filled()
    here.open()
    const { lab: there } = interrupted()
    there.restart()
    const kept = backups(there)
    here.reconnect()
    const own = statSync(here.userData).ino
    renameSync(here.userData, `${here.userData}-moved`)
    renameSync(there.userData, here.userData)
    try {
      const check = vi.fn(() => {
        if (statSync(here.userData).ino !== own) throw new Error('Another folder')
      })
      expect(failure(() => here.open({ check })).problem).toBe('other')
      expect(check).toHaveBeenCalledOnce()
      expect(backups(here)).toEqual(kept)
      // Also when nobody notices the change, no backup of the other library is touched.
      try {
        here.open()
      } catch {
        // SQLite itself can notice that its file has moved.
      }
      expect(backups(here)).toEqual(kept)
    } finally {
      renameSync(here.userData, there.userData)
      renameSync(`${here.userData}-moved`, here.userData)
    }
  })

  it('keeps a successful backup after the database was restored from it (R02)', () => {
    const lab = filled()
    lab.open()
    const [first] = backups(lab)
    for (let count = 2; count <= 3; count += 1) {
      lab.database.close()
      for (const suffix of ['-wal', '-shm']) rmSync(lab.path + suffix, { force: true })
      copyFileSync(join(folder(lab), String(first)), lab.path)
      lab.reconnect()
      expect(lab.hasLibrary()).toBe(false)
      lab.open()
      expect(backups(lab)).toHaveLength(count)
      lab.restart()
      expect(backups(lab)).toHaveLength(count)
    }
    expect(backups(lab)).toContain(first)
  })

  it('keeps the backup when it is not certain whether the commit happened', () => {
    const lab = filled()
    const exec = lab.database.exec.bind(lab.database)
    const commit = vi.spyOn(lab.database, 'exec').mockImplementation((text) => {
      if (text === 'COMMIT') throw new Error('Injected')
      return exec(text)
    })
    expect(failure(() => lab.open()).problem).toBe('other')
    commit.mockRestore()
    const [name] = backups(lab)
    lab.restart()
    expect(backups(lab)).toContain(name)
    expect(backups(lab)).toHaveLength(2)
  })

  it('keeps the failed one, also in every later start', () => {
    const { lab, name, path } = interrupted()
    const bytes = readFileSync(path)
    lab.open()
    expect(lab.marks(P)).toBe('saved read')
    const both = backups(lab)
    expect(both).toHaveLength(2)
    expect(both).toContain(name)
    lab.restart()
    lab.restart()
    expect(backups(lab)).toEqual(both)
    expect(readFileSync(path)).toEqual(bytes)
  })
})

it('refuses a library of a newer version and changes nothing', () => {
  const lab = filled()
  lab.open()
  lab.sql('UPDATE library_meta SET version = 2').triage('seen', 'saved')
  const rows = lab.newRows()
  expect(failure(() => lab.open()).problem).toBe('newer')
  expect(lab.newRows()).toEqual(rows)
})

it('refuses a library without its version instead of migrating again', () => {
  const lab = filled()
  lab.open()
  lab.sql('DELETE FROM library_meta')
  const [rows, old, copies] = [lab.newRows(), lab.oldRows(), backups(lab)]
  expect(failure(() => lab.open()).problem).toBe('other')
  expect([lab.newRows(), lab.oldRows(), backups(lab)]).toEqual([rows, old, copies])
})
