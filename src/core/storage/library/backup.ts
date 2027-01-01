import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  type BigIntStats
} from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { tableCounts } from './counts'
import { preparePrivateFolder, requireFreeName } from './privateFolder'

/**
 * The backup before the first migration. It only adds one file: nothing here reads, changes, renames
 * or removes another file of the folder. Contract: M3_CONTRACT.md, section 9.3, and M5_CONTRACT.md,
 * section 8.
 */
const BACKUP_FOLDER = 'backups'

const isOwnFile = (stat: BigIntStats): boolean =>
  stat.isFile() &&
  stat.nlink === 1n &&
  stat.uid === BigInt(process.getuid?.() ?? 0) &&
  (stat.mode & 0o777n) === 0o600n

function syncPath(path: string): void {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
}

/**
 * Copies the database while the caller holds its write lock. The second connection only reads.
 * `check` throws when the database file is no longer the one that the start check accepted.
 */
export function createBackup(
  database: Database.Database,
  userData: string,
  check: () => void
): string {
  const folder = join(userData, BACKUP_FOLDER)
  const checked = preparePrivateFolder(folder)
  const time = new Date().toISOString().replace(/[-:]|\.\d{3}/gu, '')
  const name = `therss-before-library-${time}-${randomBytes(4).toString('hex')}.sqlite`
  const path = join(folder, name)
  requireFreeName(path)
  const file = openSync(path, 'wx', 0o600)
  let created: BigIntStats
  try {
    created = fstatSync(file, { bigint: true })
  } finally {
    closeSync(file)
  }

  const source = new Database(database.name, { readonly: true, fileMustExist: true })
  try {
    check()
    checked.check()
    source.prepare('VACUUM INTO ?').run(path)
  } finally {
    source.close()
  }

  const stat = lstatSync(path, { bigint: true })
  if (!isOwnFile(stat) || stat.dev !== created.dev || stat.ino !== created.ino)
    throw new Error('The backup was replaced')
  const copy = new Database(path, { readonly: true, fileMustExist: true })
  try {
    if (copy.pragma('integrity_check', { simple: true }) !== 'ok')
      throw new Error('The backup is damaged')
    const [expected, stored] = [tableCounts(database), tableCounts(copy)]
    if (JSON.stringify([...expected]) !== JSON.stringify([...stored]))
      throw new Error('The backup is not complete')
  } finally {
    copy.close()
  }
  syncPath(path)
  syncPath(folder)
  return name
}
