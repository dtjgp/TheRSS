import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { A, Lab } from './lab.testSupport'

/**
 * H01, R4-1: the application only adds one file to the folder of the backups. Each file that is
 * already there stays the same byte by byte, also the list that earlier versions wrote.
 */
const P = '2612.00001'
const LIST = 'library-attempts.json'

/** As after a return to the state before the migration. The file stays the same one. */
const removeLibrary = (lab: Lab) => {
  lab.reconnect()
  const tables = "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'library_%'"
  const names = lab.rows(tables)
  lab.database.pragma('foreign_keys = OFF')
  for (const { name } of names) lab.database.exec(`DROP TABLE ${String(name)}`)
}

const setup = () => {
  const lab = new Lab().reader(A, P, { notes: ['X'] })
  const folder = join(lab.userData, 'backups')
  mkdirSync(folder, { mode: 0o700 })
  const files = () =>
    Object.fromEntries(
      readdirSync(folder).map((name) => {
        const path = join(folder, name)
        const stat = lstatSync(path)
        const content = stat.isFile()
          ? readFileSync(path, 'base64')
          : stat.isSymbolicLink()
            ? readlinkSync(path)
            : ''
        return [name, [stat.ino, stat.mode, stat.mtimeMs, content]]
      })
    )
  return { lab, folder, files }
}
type Place = ReturnType<typeof setup>

/** A finished migration, a failed one, another finished one and a usual start. */
const useAll = ({ lab, files }: Place) => {
  const known = files()
  const check = (added: number) => {
    const now = files()
    expect(now).toMatchObject(known)
    const names = Object.keys(now).filter((name) => !(name in known))
    expect(names).toHaveLength(added)
    for (const name of names) {
      expect(name).toMatch(/^therss-before-library-\d{8}T\d{6}Z-[0-9a-f]{8}\.sqlite$/u)
      known[name] = now[name]!
    }
  }
  lab.open()
  check(1)
  expect(lab.rows('SELECT backup_name FROM library_meta')).toEqual([
    { backup_name: Object.keys(known).findLast((name) => name.endsWith('.sqlite')) }
  ])
  removeLibrary(lab)
  const onStep = (step: string) => {
    if (step === 'verified') throw new Error('Injected')
  }
  expect(() => lab.open({ onStep })).toThrow()
  check(1)
  lab.reconnect()
  lab.open()
  check(1)
  lab.restart()
  check(0)
  expect(lab.notes(P)).toEqual(['X'])
}

describe('H01: every file in the folder of the backups stays', () => {
  it('adds one backup in each migration and nothing else', () => useAll(setup()))

  const LISTS: [string, string | Buffer][] = [
    ['a usual list', '[{"name":"old-record","state":"committing"}]'],
    ['a name out of the folder', '[{"name":"../therss.sqlite","state":"failed"}]'],
    ['half of a list', '[{"name":"old-rec'],
    ['no text', ''],
    ['a byte that is no UTF-8 (K2)', Buffer.from([0x5b, 0x22, 0xff, 0x22, 0x5d])]
  ]
  it.each(LISTS)('leaves a list of an earlier version with %s', (_name, content) => {
    const place = setup()
    writeFileSync(join(place.folder, LIST), content, { mode: 0o600 })
    // The names that the earlier version used while it replaced a list (K1, K11).
    writeFileSync(join(place.folder, `${LIST}.3333333333333333`), 'half', { mode: 0o600 })
    writeFileSync(join(place.folder, `${LIST}.3333333333333333.unread`), 'earlier', { mode: 0o600 })
    useAll(place)
  })

  it('leaves a list that is a link, and its target', () => {
    const place = setup()
    const target = join(place.lab.userData, 'elsewhere')
    writeFileSync(target, 'Elsewhere')
    symlinkSync(target, join(place.folder, LIST))
    useAll(place)
    expect(readFileSync(target, 'utf8')).toBe('Elsewhere')
  })

  it('does not wait for a list that is a named pipe (S3)', () => {
    const { lab, folder, files } = setup()
    execFileSync('/usr/bin/mkfifo', ['-m', '600', join(folder, LIST)])
    const known = files()
    const child = spawnSync(
      process.execPath,
      [
        ...['--import', 'tsx', '-e'],
        `const [folder] = process.argv.slice(1)
         const Database = require('better-sqlite3')
         const { Library } = require(${JSON.stringify(join(import.meta.dirname, 'library.ts'))})
         Library.open(new Database(folder + '/therss.sqlite'), { userData: folder, check() {} })`,
        lab.userData
      ],
      { cwd: process.cwd(), timeout: 10_000, encoding: 'utf8' }
    )
    expect([child.signal, child.status, child.stderr]).toEqual([null, 0, ''])
    expect(lab.hasLibrary()).toBe(true)
    expect(files()).toMatchObject(known)
  })

  it('needs no write in the folder after the backup is complete', () => {
    const { lab, folder } = setup()
    try {
      lab.open({
        onStep: (step) => {
          if (step === 'backed-up') chmodSync(folder, 0o500)
        }
      })
    } finally {
      chmodSync(folder, 0o700)
    }
    expect(lab.notes(P)).toEqual(['X'])
  })
})
