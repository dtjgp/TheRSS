import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'

it('writes the first data once, also after the process was killed during it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'therss-seed-'))
  const path = join(folder, 'therss.sqlite')
  const child = join(import.meta.dirname, 'seedChild.testSupport.ts')
  const run = (...more: string[]) => {
    const { status, signal } = spawnSync(process.execPath, [
      '--import',
      'tsx',
      child,
      path,
      ...more
    ])
    const database = new Database(path)
    const count = (table: string) =>
      database.prepare(`SELECT count(*) FROM sqlite_master WHERE name = ?`).pluck().get(table)
        ? database.prepare(`SELECT count(*) FROM ${table}`).pluck().get()
        : null
    const found = [status, signal, count('seeded'), count('trial_seed')]
    database.close()
    return found
  }
  try {
    expect(run('kill')).toEqual([null, 'SIGKILL', 0, null])
    expect(run()).toEqual([0, null, 1, 1])
    expect(run()).toEqual([0, null, 1, 1])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
