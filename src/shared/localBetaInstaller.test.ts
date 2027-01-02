import { execFileSync } from 'node:child_process'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { installLocalBeta, installerArguments } from '../../scripts/local-beta-installer.mjs'
import {
  copyFixture,
  makeApp,
  makeDatabase,
  makeRelease,
  makeRoot
} from './localBetaInstaller.testSupport'

vi.mock('../main/macSystem', async (original) =>
  (await import('../main/macSystem.testSupport')).macSystemOr(original)
)

describe('installLocalBeta', () => {
  it('installs changed native payloads even when app.asar is identical', async () => {
    const root = await makeRoot(),
      applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app'),
      targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    await makeRelease(sourceApp, 'same-asar')
    await makeRelease(targetApp, 'same-asar')
    await writeFile(join(sourceApp, 'Contents', 'Resources', 'native.node'), 'new native bytes')
    await writeFile(join(targetApp, 'Contents', 'Resources', 'native.node'), 'old native bytes')
    const receipt = await installLocalBeta({
      applicationsDirectory,
      sourceApp,
      databasePath: join(root, 'data', 'therss.sqlite'),
      applicationVersion: '0.3.0',
      processId: 105,
      timestamp: '2026-09-07-native-change',
      copyApp: copyFixture,
      isAppRunning: () => false
    })
    expect(receipt.sourceBundleSha256).toBe(receipt.installedBundleSha256)
    expect(await readFile(join(targetApp, 'Contents', 'Resources', 'native.node'), 'utf8')).toBe(
      'new native bytes'
    )
  })
  it('does not replace a running installed application', async () => {
    const root = await makeRoot(),
      applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app'),
      targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    await makeRelease(sourceApp, 'new')
    await makeApp(targetApp, 'old')
    await expect(
      installLocalBeta({
        applicationsDirectory,
        sourceApp,
        databasePath: join(root, 'data', 'therss.sqlite'),
        applicationVersion: '0.3.0',
        processId: 106,
        timestamp: '2026-09-07-running',
        copyApp: copyFixture,
        isAppRunning: () => true
      })
    ).rejects.toThrow(/Quit TheRSS/)
    expect(await readFile(join(targetApp, 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe('old')
  })
  it('refuses an identical release without creating duplicate backups or a receipt', async () => {
    const root = await makeRoot()
    const applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app')
    const targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    const databasePath = join(root, 'Library', 'Application Support', 'therss', 'therss.sqlite')
    await makeRelease(sourceApp, 'same-release')
    await makeRelease(targetApp, 'same-release')
    await mkdir(join(databasePath, '..'), { recursive: true })
    makeDatabase(databasePath)

    await expect(
      installLocalBeta({
        applicationsDirectory,
        applicationVersion: '0.2.0',
        copyApp: copyFixture,
        isAppRunning: () => false,
        databasePath,
        processId: 101,
        sourceApp,
        timestamp: '2026-08-26T18-00-00-000Z'
      })
    ).rejects.toThrow('already matches the packaged release')

    expect(await readdir(applicationsDirectory)).toEqual(['TheRSS Dev.app'])
    expect(await readdir(join(root, 'Library', 'Application Support', 'therss'))).toEqual([
      'therss.sqlite'
    ])
  })

  it('creates one recoverable app/database backup and a completed receipt', async () => {
    const root = await makeRoot()
    const applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app')
    const targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    const databasePath = join(root, 'Library', 'Application Support', 'therss', 'therss.sqlite')
    const timestamp = '2026-08-26T18-01-00-000Z'
    await makeRelease(sourceApp, 'new-release')
    await makeApp(targetApp, 'old-release')
    await mkdir(join(databasePath, '..'), { recursive: true })
    makeDatabase(databasePath)

    const result = await installLocalBeta({
      applicationsDirectory,
      applicationVersion: '0.2.0',
      copyApp: copyFixture,
      isAppRunning: () => false,
      databasePath,
      processId: 102,
      sourceApp,
      timestamp
    })

    expect(result.status).toBe('completed')
    expect(result.previousApp).toBe(
      join(applicationsDirectory, `TheRSS Dev.backup-${timestamp}.app`)
    )
    expect(result.databaseBackup).toBe(
      join(databasePath, '..', 'backups', `therss-${timestamp}.sqlite`)
    )
    expect(result.sourceAsarSha256).toBe(result.installedAsarSha256)
    expect(result.sourceBundleSha256).toBe(result.installedBundleSha256)
    expect(await readFile(result.receiptPath, 'utf8')).toContain('"status": "completed"')
    expect(await readFile(join(targetApp, 'Contents', 'Resources', 'app.asar'), 'utf8')).toContain(
      'new-release'
    )

    const liveDatabase = new Database(databasePath, { readonly: true, fileMustExist: true })
    try {
      expect(liveDatabase.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(liveDatabase.prepare('SELECT id FROM evidence').all()).toEqual([
        { id: 'retained-research-record' }
      ])
    } finally {
      liveDatabase.close()
    }
  })

  it('refuses a concurrent installation while the scoped lock exists', async () => {
    const root = await makeRoot()
    const applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app')
    const supportDirectory = join(root, 'Library', 'Application Support', 'therss')
    const databasePath = join(supportDirectory, 'therss.sqlite')
    await makeRelease(sourceApp, 'new-release')
    await mkdir(supportDirectory, { recursive: true })
    await writeFile(join(supportDirectory, 'install.lock'), '{"pid":99}')

    await expect(
      installLocalBeta({
        applicationsDirectory,
        applicationVersion: '0.2.0',
        copyApp: copyFixture,
        isAppRunning: () => false,
        databasePath,
        processId: 103,
        sourceApp,
        timestamp: '2026-08-26T18-02-00-000Z'
      })
    ).rejects.toThrow('Another TheRSS installation is already in progress')
  })

  it('rejects a corrupt copied native file before replacing the installed application', async () => {
    const root = await makeRoot(),
      applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app'),
      targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    await makeRelease(sourceApp, 'new')
    await makeApp(targetApp, 'old')
    await writeFile(join(sourceApp, 'Contents', 'Resources', 'native.node'), 'verified bytes')
    await expect(
      installLocalBeta({
        applicationsDirectory,
        sourceApp,
        databasePath: join(root, 'data', 'therss.sqlite'),
        applicationVersion: '0.3.0',
        processId: 107,
        timestamp: '2026-09-07-corrupt',
        isAppRunning: () => false,
        copyApp: async (source, destination) => {
          await copyFixture(source, destination)
          await writeFile(
            join(destination, 'Contents', 'Resources', 'native.node'),
            'corrupted bytes'
          )
        }
      })
    ).rejects.toThrow('Copied application bundle does not match')
    expect(await readFile(join(targetApp, 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe('old')
  })

  it('restores the previous application when the final receipt cannot be written', async () => {
    const root = await makeRoot(),
      applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app'),
      targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    const support = join(root, 'data'),
      timestamp = '2026-09-07-receipt-collision'
    await makeRelease(sourceApp, 'new')
    await makeApp(targetApp, 'old')
    await mkdir(join(support, 'install-receipts'), { recursive: true })
    await writeFile(
      join(support, 'install-receipts', `install-${timestamp}.json`),
      'Existing receipt'
    )
    await expect(
      installLocalBeta({
        applicationsDirectory,
        sourceApp,
        databasePath: join(support, 'therss.sqlite'),
        applicationVersion: '0.3.0',
        processId: 108,
        timestamp,
        copyApp: copyFixture,
        isAppRunning: () => false
      })
    ).rejects.toThrow()
    expect(await readFile(join(targetApp, 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe('old')
  })

  it('stages the copy in a hidden folder so Spotlight never lists a temporary app name', async () => {
    const root = await makeRoot(),
      applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app'),
      targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    const timestamp = '2026-10-28-hidden-staging'
    await makeRelease(sourceApp, 'new')
    await makeApp(targetApp, 'old')
    const destinations: string[] = []
    await installLocalBeta({
      applicationsDirectory,
      sourceApp,
      databasePath: join(root, 'data', 'therss.sqlite'),
      applicationVersion: '0.4.0',
      processId: 109,
      timestamp,
      isAppRunning: () => false,
      copyApp: async (source, destination) => {
        destinations.push(destination)
        await copyFixture(source, destination)
      }
    })
    expect(destinations).toEqual([
      join(applicationsDirectory, '.TheRSS Dev.installing-109', 'TheRSS Dev.app')
    ])
    expect((await readdir(applicationsDirectory)).sort()).toEqual([
      'TheRSS Dev.app',
      `TheRSS Dev.backup-${timestamp}.app`
    ])
  })

  it('removes the hidden staging folder when the copied bundle fails verification', async () => {
    const root = await makeRoot(),
      applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app'),
      targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    await makeRelease(sourceApp, 'new')
    await makeApp(targetApp, 'old')
    await expect(
      installLocalBeta({
        applicationsDirectory,
        sourceApp,
        databasePath: join(root, 'data', 'therss.sqlite'),
        applicationVersion: '0.4.0',
        processId: 110,
        timestamp: '2026-10-28-staging-cleanup',
        isAppRunning: () => false,
        copyApp: async (source, destination) => {
          await copyFixture(source, destination)
          await writeFile(join(destination, 'Contents', 'Resources', 'app.asar'), 'corrupted')
        }
      })
    ).rejects.toThrow('Copied application bundle does not match')
    expect(await readdir(applicationsDirectory)).toEqual(['TheRSS Dev.app'])
  })

  it.each(['TheRSS Dev.app.installing-55', '.TheRSS Dev.installing-55'])(
    'refuses to install over a leftover temporary install (%s) from any process',
    async (leftover) => {
      const root = await makeRoot(),
        applicationsDirectory = join(root, 'Applications')
      const sourceApp = join(root, 'release', 'TheRSS.app'),
        targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
      const support = join(root, 'data')
      await makeRelease(sourceApp, 'new')
      await makeApp(targetApp, 'old')
      await mkdir(join(applicationsDirectory, leftover))
      const install = () =>
        installLocalBeta({
          applicationsDirectory,
          sourceApp,
          databasePath: join(support, 'therss.sqlite'),
          applicationVersion: '0.4.0',
          processId: 111,
          timestamp: '2026-10-28-leftover',
          copyApp: copyFixture,
          isAppRunning: () => false
        })
      await expect(install()).rejects.toThrow(
        `A previous temporary install remains: ${join(applicationsDirectory, leftover)}`
      )
      expect(await readFile(join(targetApp, 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe(
        'old'
      )
      // The scoped lock is released, so the next attempt reports the leftover again.
      await expect(install()).rejects.toThrow('A previous temporary install remains')
    }
  )

  it('fails before app replacement when an existing database disappears during copying', async () => {
    const root = await makeRoot()
    const applicationsDirectory = join(root, 'Applications')
    const sourceApp = join(root, 'release', 'TheRSS.app')
    const targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
    const databasePath = join(root, 'Library', 'Application Support', 'therss', 'therss.sqlite')
    await makeRelease(sourceApp, 'new-release')
    await makeApp(targetApp, 'old-release')
    await mkdir(join(databasePath, '..'), { recursive: true })
    makeDatabase(databasePath)

    await expect(
      installLocalBeta({
        applicationsDirectory,
        applicationVersion: '0.2.0',
        isAppRunning: () => false,
        copyApp: async (source, destination) => {
          await copyFixture(source, destination)
          await rm(databasePath)
        },
        databasePath,
        processId: 104,
        sourceApp,
        timestamp: '2026-08-26T18-03-00-000Z'
      })
    ).rejects.toThrow('The existing TheRSS database disappeared during installation')

    expect(await readFile(join(targetApp, 'Contents', 'Resources', 'app.asar'), 'utf8')).toBe(
      'old-release'
    )
  })
})

describe('the arguments of the installer', () => {
  const fingerprint = 'a1'.repeat(32)
  it('are the switch for the same package and one fingerprint', () => {
    expect(installerArguments([])).toEqual({ force: false })
    expect(installerArguments(['--force', `--expect=${fingerprint}`])).toEqual({
      ...{ force: true, expectedFingerprint: fingerprint }
    })
  })

  it.each([
    [['--expect']],
    [['--expect=']],
    [['--expect=a1']],
    [[`--expect=${fingerprint.toUpperCase()}`]],
    [[`--expect=${fingerprint}`, `--expect=${fingerprint}`]],
    [['--expect', fingerprint]],
    [['--other']]
  ])('are refused when they are %j', (given) => {
    expect(() => installerArguments(given)).toThrow('installer argument')
  })
})

it('runs with Node.js alone, which reads the TypeScript of the shared check', () => {
  const module = pathToFileURL(join(import.meta.dirname, '../../scripts/local-beta-installer.mjs'))
  const text = `import(${JSON.stringify(module.href)}).then((m) => console.log(typeof m.installLocalBeta))`
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', text], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  expect(output.trim()).toBe('function')
})
