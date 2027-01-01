import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  type BigIntStats
} from 'node:fs'

/**
 * The folder of the backups and the names in it. The application and the installer in `scripts/` use this one check, so
 * this file imports only Node.js. Contract: M5_CONTRACT.md, section 8.
 */
export interface PrivateFolder {
  /** Throws when the path is no longer the same private folder. */
  check(): void
}

const OWNER = 0o700n
const OTHERS = 0o077n
/** The bits for setuid, setgid and sticky. Only the rights of others may be corrected. */
const SPECIAL = 0o7000n

function refuse(): never {
  throw new Error('The backup folder is not a private folder of the current user')
}

/** A real folder of this user, who has every right in it. No missing right is ever added. */
const isOwnFolder = (stat: BigIntStats): boolean =>
  stat.isDirectory() &&
  stat.uid === BigInt(process.getuid?.() ?? 0) &&
  (stat.mode & OWNER) === OWNER &&
  (stat.mode & SPECIAL) === 0n

const isSame = (one: BigIntStats, other: BigIntStats): boolean =>
  one.dev === other.dev && one.ino === other.ino

/**
 * Makes the folder, or accepts the one that exists. Earlier installers made it readable for others;
 * only that is corrected, in the folder that was looked at and never through a link. The files in
 * it are neither read nor changed.
 */
export function preparePrivateFolder(path: string): PrivateFolder {
  try {
    mkdirSync(path, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const known = lstatSync(path, { bigint: true })
  if (!isOwnFolder(known)) refuse()

  const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY } = constants
  const descriptor = openSync(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK)
  try {
    const stat = fstatSync(descriptor, { bigint: true })
    if (!isSame(stat, known) || !isOwnFolder(stat)) refuse()
    if ((stat.mode & OTHERS) !== 0n) fchmodSync(descriptor, 0o700)
  } finally {
    closeSync(descriptor)
  }

  const check = (): void => {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
    if (!stat || !isSame(stat, known) || !isOwnFolder(stat) || (stat.mode & OTHERS) !== 0n) refuse()
  }
  check()
  return { check }
}

/**
 * SQLite takes these files as parts of the database with that name and can remove them. So a new
 * backup needs a name without them, and everything that is not certain stops it, also a link that
 * leads nowhere. Call it before the file of the backup exists.
 */
export function requireFreeName(backupPath: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      lstatSync(backupPath + suffix)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    throw new Error(`Another file is beside the name of the backup: ${backupPath}${suffix}`)
  }
}
