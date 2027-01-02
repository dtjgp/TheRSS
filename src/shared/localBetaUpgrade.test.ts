import type { BigIntStats } from 'node:fs'
import {
  chmod,
  copyFile,
  cp,
  link,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  bundleFingerprint,
  installLocalBeta,
  type LocalBetaInstallOptions
} from '../../scripts/local-beta-installer.mjs'
import {
  copyFixture,
  copyRows,
  makeApp,
  makeDatabase,
  makeRelease,
  makeRoot
} from './localBetaInstaller.testSupport'

vi.mock('../main/macSystem', async (original) =>
  (await import('../main/macSystem.testSupport')).macSystemOr(original)
)

/** Changes what the installer sees of one path. */
const system = vi.hoisted(() => ({
  lstat: null as ((path: string, stat: BigIntStats) => BigIntStats) | null,
  /** A path that cannot be asked for, which `existsSync` answers with false. */
  hidden: null as string | null
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const lstatSync = ((path: string, options: object) => {
    const change = system.lstat
    if (!change) return fs.lstatSync(path, options)
    const stat = fs.lstatSync(path, { ...options, throwIfNoEntry: false }) as
      BigIntStats | undefined
    const seen = change(path, stat as BigIntStats)
    return seen ?? fs.lstatSync(path, options)
  }) as typeof fs.lstatSync
  const existsSync = (path: string) => path !== system.hidden && fs.existsSync(path)
  return { ...fs, default: { ...fs, lstatSync, existsSync }, lstatSync, existsSync }
})
afterEach(() => {
  system.lstat = null
  system.hidden = null
})

/** The first upgrade: M5_CONTRACT.md, sections 8 and 9 (SW5a, SW6). */
describe('the installation over an earlier version', () => {
  const timestamp = '2026-12-31T08-00-00-000Z'
  const setup = async (hasDatabase = true) => {
    const root = await makeRoot()
    const applications = join(root, 'Applications')
    const [sourceApp, targetApp] = [
      join(root, 'release', 'TheRSS.app'),
      join(applications, 'TheRSS Dev.app')
    ]
    const support = join(root, 'data')
    const [databasePath, backups] = [join(support, 'therss.sqlite'), join(support, 'backups')]
    await makeRelease(sourceApp, 'new')
    await makeApp(targetApp, 'old')
    await mkdir(support)
    if (hasDatabase) makeDatabase(databasePath)
    const install = (options: Partial<LocalBetaInstallOptions> = {}) =>
      installLocalBeta({
        ...{ applicationsDirectory: applications, applicationVersion: '0.6.0', processId: 120 },
        ...{ databasePath, sourceApp, timestamp, copyApp: copyFixture, isAppRunning: () => false },
        ...options
      })
    /** Nothing was replaced, and nothing temporary is left. */
    const expectOld = async () => {
      expect(await readdir(applications)).toEqual(['TheRSS Dev.app'])
      expect(await readFile(join(targetApp, 'Contents/Resources/app.asar'), 'utf8')).toBe('old')
      if ((await lstat(support)).isDirectory())
        expect(await readdir(support)).not.toContain('install.lock')
    }
    return {
      root,
      applications,
      sourceApp,
      targetApp,
      support,
      databasePath,
      backups,
      install,
      expectOld
    }
  }
  const modeOf = async (path: string) => (await lstat(path)).mode & 0o777
  const folder = async (path: string, mode: number) => {
    await mkdir(path)
    await chmod(path, mode)
  }
  const evidence = (path: string) => {
    const database = new Database(path, { readonly: true, fileMustExist: true })
    try {
      return database.prepare('SELECT id FROM evidence').pluck().all()
    } finally {
      database.close()
    }
  }

  it('closes the folder for others before it writes a private and checked backup', async () => {
    const { backups, databasePath, install } = await setup()
    await folder(backups, 0o755)
    const earlier = join(backups, 'therss-earlier.sqlite')
    await writeFile(earlier, 'Earlier')
    await chmod(earlier, 0o644)
    let before: unknown
    const receipt = await install({
      copyDatabase: async (source, destination) => {
        before = [await modeOf(backups), await modeOf(destination), (await lstat(destination)).size]
        copyRows(source, destination)
      }
    })
    expect(before).toEqual([0o700, 0o600, 0])
    expect([await modeOf(backups), await modeOf(receipt.databaseBackup!)]).toEqual([0o700, 0o600])
    expect([await readFile(earlier, 'utf8'), await modeOf(earlier)]).toEqual(['Earlier', 0o644])
    expect(evidence(databasePath)).toEqual(['retained-research-record'])
  })

  it('has a backup with the last committed value, also when only the log has it', async () => {
    const { root, backups, databasePath, install } = await setup()
    const writer = new Database(databasePath)
    try {
      writer.pragma('journal_mode = WAL')
      writer.pragma('wal_autocheckpoint = 0')
      writer.exec("UPDATE evidence SET id = 'before'")
      writer.pragma('wal_checkpoint(TRUNCATE)')
      writer.exec("UPDATE evidence SET id = 'after'")
      // The file alone is intact and has as many rows, but the old value.
      const alone = join(root, 'alone.sqlite')
      await copyFile(databasePath, alone)
      expect(evidence(alone)).toEqual(['before'])

      const receipt = await install()
      const { databaseBackup } = JSON.parse(await readFile(receipt.receiptPath, 'utf8'))
      const clean = join(root, 'clean')
      await mkdir(clean)
      await copyFile(databaseBackup, join(clean, 'therss.sqlite'))
      expect(evidence(join(clean, 'therss.sqlite'))).toEqual(['after'])
      expect(await readdir(backups)).toEqual([`therss-${timestamp}.sqlite`])
    } finally {
      writer.close()
    }
  })

  const COPIES: [string, string, (source: string, destination: string) => void | Promise<void>][] =
    [
      [
        'misses a row',
        'not complete',
        (source, destination) => {
          copyRows(source, destination)
          const copy = new Database(destination)
          copy.exec('DELETE FROM evidence')
          copy.close()
        }
      ],
      ['is damaged', 'database', (_, destination) => writeFile(destination, 'No database')],
      [
        'was replaced',
        'replaced',
        async (source, destination) => {
          // The first file stays, because Linux gives the number of a deleted file to the next one.
          await rename(destination, `${destination}.first`)
          copyRows(source, destination)
          await chmod(destination, 0o600)
        }
      ]
    ]
  it.each(COPIES)('replaces nothing when the backup %s', async (_name, message, copyDatabase) => {
    const { support, install, expectOld } = await setup()
    const [copyApp, renameApp] = [vi.fn(copyFixture), vi.fn(rename)]
    await expect(install({ copyDatabase, copyApp, renameApp })).rejects.toThrow(message)
    expect(copyApp).not.toHaveBeenCalled()
    expect(renameApp).not.toHaveBeenCalled()
    expect(await readdir(support)).not.toContain('install-receipts')
    await expectOld()
  })

  it('stops for a backup with the same name and leaves it', async () => {
    const { backups, install, expectOld } = await setup()
    await folder(backups, 0o700)
    const path = join(backups, `therss-${timestamp}.sqlite`)
    await writeFile(path, 'Another file')
    await expect(install()).rejects.toThrow('backup already exists')
    expect(await readFile(path, 'utf8')).toBe('Another file')
    await expectOld()
  })

  it.each(['-wal', '-shm', '-journal'])(
    'stops for a file that SQLite would take as its own: %s (R1)',
    async (suffix) => {
      const { support, backups, install, expectOld } = await setup()
      await folder(backups, 0o700)
      const path = join(backups, `therss-${timestamp}.sqlite${suffix}`)
      await writeFile(path, 'Another file')
      await chmod(path, 0o644)
      const renameApp = vi.fn(rename)
      await expect(install({ renameApp })).rejects.toThrow('beside the name of the backup')
      expect([await readFile(path, 'utf8'), await modeOf(path)]).toEqual(['Another file', 0o644])
      expect(await readdir(backups)).toEqual([basename(path)])

      await rm(path)
      await symlink(join(backups, 'none'), path)
      await expect(install({ renameApp })).rejects.toThrow('beside the name of the backup')
      expect((await lstat(path)).isSymbolicLink()).toBe(true)

      await rm(path)
      system.lstat = (asked, stat) => {
        if (asked === path) throw Object.assign(new Error('Injected'), { code: 'EACCES' })
        return stat
      }
      await expect(install({ renameApp })).rejects.toThrow('Injected')
      expect(await readdir(backups)).toEqual([])
      expect(renameApp).not.toHaveBeenCalled()
      expect(await readdir(support)).not.toContain('install-receipts')
      await expectOld()
    }
  )

  const FOLDERS: [string, (path: string, root: string) => Promise<void>][] = [
    [
      'a link',
      async (path, root) => {
        await folder(join(root, 'other'), 0o755)
        await symlink(join(root, 'other'), path)
      }
    ],
    ['a file', (path) => writeFile(path, 'A file')],
    ['closed for its owner', (path) => folder(path, 0o500)]
  ]
  it.each(FOLDERS)('refuses a backup folder that is %s, and changes no right', async (_, make) => {
    const { root, backups, install, expectOld } = await setup()
    await make(backups, root)
    const before = await lstat(backups)
    await expect(install()).rejects.toThrow('private folder')
    const { mode, ino } = await lstat(backups)
    expect([mode, ino]).toEqual([before.mode, before.ino])
    await expectOld()
    // After the repair the same call succeeds.
    await rm(backups, { recursive: true })
    expect((await install()).status).toBe('completed')
  })

  it('refuses a backup folder that is replaced during the copy', async () => {
    const { backups, install, expectOld } = await setup()
    const copyDatabase = async (source: string, destination: string) => {
      copyRows(source, destination)
      await rename(backups, `${backups}-moved`)
      await cp(`${backups}-moved`, backups, { recursive: true })
      await chmod(backups, 0o700)
    }
    await expect(install({ copyDatabase })).rejects.toThrow('private folder')
    await expectOld()
  })

  const FILES: [string, (path: string, root: string) => Promise<unknown>][] = [
    [
      'a data folder that is a link',
      async (path, root) => {
        await rename(dirname(path), join(root, 'elsewhere'))
        await symlink(join(root, 'elsewhere'), dirname(path))
      }
    ],
    [
      'a database that is a link',
      async (path, root) => {
        await rename(path, join(root, 'elsewhere'))
        await symlink(join(root, 'elsewhere'), path)
      }
    ],
    ['a database with a second name', (path, root) => link(path, join(root, 'second'))],
    ['a log that is a link', (path, root) => symlink(join(root, 'none'), `${path}-wal`)],
    ['a log that is a folder', (path) => mkdir(`${path}-shm`)],
    [
      'a log without its database',
      async (path) => {
        await rm(path)
        await writeFile(`${path}-wal`, 'Log')
      }
    ]
  ]
  it.each(FILES)('reads nothing and replaces nothing for %s', async (_name, spoil) => {
    const { root, databasePath, install, expectOld } = await setup()
    // Any read would end with another error.
    await writeFile(databasePath, 'No database')
    await spoil(databasePath, root)
    const copyDatabase = vi.fn(copyRows)
    await expect(install({ copyDatabase })).rejects.toThrow('current user')
    expect(copyDatabase).not.toHaveBeenCalled()
    expect(await readdir(root)).not.toContain('install.lock')
    await expectOld()
  })

  it('refuses the data of another user', async () => {
    const { install, expectOld } = await setup()
    const other = vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1)
    try {
      await expect(install()).rejects.toThrow('current user')
    } finally {
      other.mockRestore()
    }
    await expectOld()
  })

  it('refuses only the backup folder of another user, and changes no right (R5)', async () => {
    const { backups, install, expectOld } = await setup()
    await folder(backups, 0o755)
    let asked = 0
    system.lstat = (path, stat) => {
      if (path !== backups) return stat
      asked += 1
      return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, {
        uid: stat.uid + 1n
      })
    }
    const [copyDatabase, copyApp] = [vi.fn(copyRows), vi.fn(copyFixture)]
    await expect(install({ copyDatabase, copyApp })).rejects.toThrow('private folder')
    expect(asked).toBeGreaterThan(0)
    expect(copyDatabase).not.toHaveBeenCalled()
    expect(copyApp).not.toHaveBeenCalled()
    expect([await modeOf(backups), await readdir(backups)]).toEqual([0o755, []])
    await expectOld()
  })

  it('writes null for the backup when there is no database, and makes no folder', async () => {
    const { support, install } = await setup(false)
    const receipt = await install()
    expect(receipt).toMatchObject({ databaseBackup: null, databasePreserved: false })
    expect(JSON.parse(await readFile(receipt.receiptPath, 'utf8')).databaseBackup).toBeNull()
    expect(await readdir(support)).toEqual(['install-receipts'])
  })

  const ARRIVALS: [string, string, (path: string) => void | Promise<void>][] = [
    ['a database', 'appeared', makeDatabase],
    ['only a log', 'missing beside its log', (path) => writeFile(`${path}-wal`, 'Log')]
  ]
  it.each(ARRIVALS)('stops when %s arrives during the copy (R3)', async (_, message, arrive) => {
    const { databasePath, support, install, expectOld } = await setup(false)
    const renameApp = vi.fn(rename)
    const copyApp = async (source: string, destination: string) => {
      await copyFixture(source, destination)
      await arrive(databasePath)
    }
    await expect(install({ copyApp, renameApp })).rejects.toThrow(message)
    expect(renameApp).not.toHaveBeenCalled()
    expect(await readdir(support)).not.toContain('install-receipts')
    await expectOld()
  })

  it.each(ARRIVALS)('goes back when %s arrives later (R3)', async (_, message, arrive) => {
    const { applications, databasePath, support, targetApp, install } = await setup(false)
    const renameApp = async (from: string, to: string) => {
      await rename(from, to)
      if (from.includes('.installing-')) await arrive(databasePath)
    }
    await expect(install({ renameApp })).rejects.toThrow(message)
    expect(await readdir(support)).not.toContain('install-receipts')
    expect(await readdir(support)).not.toContain('install.lock')
    expect(await readFile(join(targetApp, 'Contents/Resources/app.asar'), 'utf8')).toBe('old')
    const failed = `TheRSS Dev.failed-${timestamp}.app`
    expect((await readdir(applications)).sort()).toEqual(['TheRSS Dev.app', failed])
  })

  it('makes a new data folder for the user only', async () => {
    const { support, install } = await setup(false)
    await rm(support, { recursive: true })
    await install()
    expect(await modeOf(support)).toBe(0o700)
  })

  it('installs only the package with the expected fingerprint', async () => {
    const { sourceApp, support, install, expectOld } = await setup()
    const expected = await bundleFingerprint(sourceApp)
    const native = join(sourceApp, 'Contents/Resources/native.node')
    await writeFile(native, 'Built again')
    await expect(install({ expectedFingerprint: expected, force: true })).rejects.toThrow(
      'fingerprint'
    )
    await expectOld()
    expect(await readdir(support)).toEqual(['therss.sqlite'])
    await rm(native)
    const receipt = await install({ expectedFingerprint: expected })
    expect([receipt.sourceBundleSha256, receipt.installedBundleSha256]).toEqual([
      expected,
      expected
    ])
  })

  it('moves the old application back when the new one cannot take its place', async () => {
    const { applications, targetApp, install, expectOld } = await setup()
    const moves: string[][] = []
    const renameApp = async (from: string, to: string) => {
      moves.push([from, to])
      if (moves.length === 2) {
        expect(await readdir(applications)).not.toContain('TheRSS Dev.app')
        throw new Error('Injected')
      }
      await rename(from, to)
    }
    await expect(install({ renameApp })).rejects.toThrow('Injected')
    expect(moves).toHaveLength(3)
    expect(moves[2]).toEqual([moves[0]![1], targetApp])
    await expectOld()
    expect((await install({ timestamp: 'later' })).status).toBe('completed')
  })

  /** Both the new application and then the old one cannot take the place. */
  const stuck = (meanwhile: () => Promise<void> = async () => {}) => {
    let count = 0
    return async (from: string, to: string) => {
      count += 1
      if (count > 1) {
        await meanwhile()
        throw new Error(`Injected ${count}`)
      }
      await rename(from, to)
    }
  }
  const kept = `TheRSS Dev.backup-${timestamp}.app`

  it('keeps its lock when the old application cannot be moved back (R2)', async () => {
    const { applications, support, targetApp, install } = await setup()
    await expect(install({ renameApp: stuck() })).rejects.toThrow(join(applications, kept))
    expect(await readdir(applications)).toEqual([kept])
    const lock = join(support, 'install.lock')
    const { startedAt } = JSON.parse(await readFile(lock, 'utf8'))
    expect(`TheRSS Dev.backup-${startedAt}.app`).toBe(kept)
    expect(await readdir(support)).not.toContain('install-receipts')

    // Another installation would otherwise finish without the old application.
    await expect(install({ timestamp: 'later' })).rejects.toThrow('already in progress')
    expect(await readdir(applications)).toEqual([kept])
    await rename(join(applications, kept), targetApp)
    await rm(lock)
    const receipt = await install({ timestamp: 'later' })
    expect(receipt.previousApp).toBe(join(applications, 'TheRSS Dev.backup-later.app'))
  })

  it('tells first where the old application is, also when the cleaning fails (R2)', async () => {
    const { applications, support, install } = await setup()
    const staging = join(applications, '.TheRSS Dev.installing-120')
    const failure = await install({ renameApp: stuck(() => chmod(staging, 0o500)) }).then(
      () => null,
      (error: Error) => error
    )
    await chmod(staging, 0o700)
    expect(failure?.message).toContain(join(applications, kept))
    const causes = (failure?.cause as AggregateError).errors.map(String)
    expect(causes).toEqual([
      expect.stringContaining('Injected 2'),
      expect.stringContaining('Injected 3'),
      expect.stringContaining('EACCES')
    ])
    expect(await readdir(support)).toContain('install.lock')
  })

  it('does not take the new application for the old one when a question fails (R2)', async () => {
    const { applications, databasePath, support, targetApp, install } = await setup(false)
    // The new application cannot be moved away, because its other name is taken.
    const taken = join(applications, `TheRSS Dev.failed-${timestamp}.app`)
    await mkdir(taken)
    await writeFile(join(taken, 'mark'), 'Mark')
    const renameApp = async (from: string, to: string) => {
      if (to === taken) system.hidden = join(applications, kept)
      await rename(from, to)
      if (from.includes('.installing-')) await writeFile(`${databasePath}-wal`, 'Log')
    }
    await expect(install({ renameApp })).rejects.toThrow(join(applications, kept))
    const contents = 'Contents/Resources/app.asar'
    expect(await readFile(join(applications, kept, contents), 'utf8')).toBe('old')
    expect(await readFile(join(targetApp, contents), 'utf8')).not.toBe('old')
    expect(await readFile(join(taken, 'mark'), 'utf8')).toBe('Mark')
    const { startedAt } = JSON.parse(await readFile(join(support, 'install.lock'), 'utf8'))
    expect(startedAt).toBe(timestamp)
    expect(await readdir(support)).not.toContain('install-receipts')
  })

  it('keeps its lock when it cannot look at the old application afterwards (R2)', async () => {
    const { applications, support, targetApp, install } = await setup()
    const renameApp = async (from: string, to: string) => {
      if (from.includes('.installing-')) {
        system.lstat = (path, stat) => {
          if (path === targetApp) throw Object.assign(new Error('Unreadable'), { code: 'EACCES' })
          return stat
        }
        throw new Error('Injected')
      }
      await rename(from, to)
    }
    const failure = await install({ renameApp }).then(
      () => null,
      (error: Error) => error
    )
    expect(failure?.message).toContain(join(applications, kept))
    const causes = (failure?.cause as AggregateError).errors.map((cause: Error) => cause.message)
    expect(causes).toEqual(['Injected', 'Unreadable'])
    expect(await readdir(support)).toContain('install.lock')
  })

  it('releases its lock when the old application was never moved (R2)', async () => {
    const { support, install, expectOld } = await setup()
    const renameApp = () => Promise.reject(new Error('Injected'))
    await expect(install({ renameApp })).rejects.toThrow(/^Injected$/u)
    expect(await readdir(support)).not.toContain('install.lock')
    await expectOld()
  })

  it('keeps the first error when only the cleaning fails (R2)', async () => {
    const { applications, support, targetApp, install } = await setup()
    const staging = join(applications, '.TheRSS Dev.installing-120')
    const renameApp = async (from: string, to: string) => {
      if (from.startsWith(staging)) {
        await chmod(staging, 0o500)
        throw new Error('Injected')
      }
      await rename(from, to)
    }
    await expect(install({ renameApp })).rejects.toThrow('Injected')
    await chmod(staging, 0o700)
    expect(await readFile(join(targetApp, 'Contents/Resources/app.asar'), 'utf8')).toBe('old')
    expect(await readdir(support)).not.toContain('install.lock')
  })
})
