import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, lstatSync, realpathSync } from 'node:fs'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  rename,
  rm,
  unlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import process, { platform } from 'node:process'
import { isDeepStrictEqual } from 'node:util'
import Database from 'better-sqlite3'
import { preparePrivateFolder, requireFreeName } from '../src/core/storage/library/privateFolder.ts'
import { DEFAULT_PACKAGE, packageIdentity } from './package-identity.mjs'

function asarPath(applicationPath) {
  return join(applicationPath, 'Contents', 'Resources', 'app.asar')
}

async function sha256File(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** Covers every file, link and right of an application. A receipt has the one that it installed. */
export async function bundleFingerprint(applicationPath) {
  const hash = createHash('sha256')
  const visit = async (relative) => {
    const path = join(applicationPath, relative),
      stat = await lstat(path)
    hash.update(`${relative}\0${stat.mode & 0o777}\0`)
    if (stat.isSymbolicLink()) hash.update(`link\0${await readlink(path)}\0`)
    else if (stat.isDirectory()) {
      hash.update('directory\0')
      for (const name of (await readdir(path)).sort()) await visit(join(relative, name))
    } else if (stat.isFile()) hash.update(`file\0${await sha256File(path)}\0`)
    else throw new Error('The application bundle contains an unsupported filesystem entry')
  }
  await visit('')
  return hash.digest('hex')
}

/** `--expect` names the one package that was checked before. Everything else is refused. */
export function installerArguments(given) {
  const expected = given.filter((argument) => argument.startsWith('--expect'))
  const fingerprint = /^--expect=([0-9a-f]{64})$/u.exec(expected[0] ?? '')?.[1]
  const isKnown = given.every((argument) => argument === '--force' || expected.includes(argument))
  if (!isKnown || expected.length > 1 || (expected.length === 1 && !fingerprint))
    throw new Error(`Unsupported installer argument: ${given.join(' ')}`)
  return {
    force: given.includes('--force'),
    ...(fingerprint ? { expectedFingerprint: fingerprint } : {})
  }
}

function defaultIsAppRunning(applicationPath) {
  if (platform !== 'darwin') return false
  const executable = join(applicationPath, 'Contents', 'MacOS', 'TheRSS')
  // Inspect executable paths only, never another process's arguments or secrets.
  const commands = execFileSync('/bin/ps', ['-wwaxo', 'comm='], { encoding: 'utf8', timeout: 5000 })
  return commands.split('\n').some((command) => command.trim() === executable)
}

async function assertDirectoryApplication(path, label) {
  if (!existsSync(path)) throw new Error(`${label} is missing: ${path}`)
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`${label} must be a non-symbolic-link directory`)
  }
  if (!existsSync(asarPath(path))) throw new Error(`${label} has no app.asar: ${path}`)
}

/**
 * Only the default package may replace the installed application. The start of the application
 * refuses a package with a sign of the test package, so such an installation would not open.
 */
function assertDefaultPackage(applicationPath) {
  let identity = null
  try {
    identity = packageIdentity(applicationPath)
  } catch {
    // An identity that cannot be read is not the one of the default package.
  }
  if (!isDeepStrictEqual(identity, DEFAULT_PACKAGE))
    throw new Error(
      'This is not the default package. The test package, or a package whose identity cannot be ' +
        'read, cannot replace the installed application'
    )
}

async function assertFrameworkIntegrity(applicationPath) {
  const frameworkDirectory = join(
    applicationPath,
    'Contents',
    'Frameworks',
    'Electron Framework.framework'
  )
  const currentVersionLink = await readlink(join(frameworkDirectory, 'Versions', 'Current'))
  const resourcesLink = await readlink(join(frameworkDirectory, 'Resources'))
  const icuData = join(frameworkDirectory, 'Versions', 'A', 'Resources', 'icudtl.dat')
  if (
    currentVersionLink !== 'A' ||
    resourcesLink !== 'Versions/Current/Resources' ||
    !existsSync(icuData)
  ) {
    throw new Error('Copied app failed the Electron framework bundle integrity check')
  }
}

const isOwn = (stat) => stat.uid === BigInt(process.getuid?.() ?? 0)
const isSameFile = (one, other) => one.dev === other.dev && one.ino === other.ino

function statOwnFile(path) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  if (stat && (!stat.isFile() || !isOwn(stat) || stat.nlink !== 1n))
    throw new Error(`${path} is not a separate regular file of the current user`)
  return stat ?? null
}

/** As the start of the application, which would refuse such a folder after the replacement. */
function assertDataFolder(path) {
  const stat = lstatSync(path, { bigint: true })
  if (!stat.isDirectory() || !isOwn(stat) || realpathSync(path) !== path)
    throw new Error(`${path} is not a real folder of the current user`)
}

/** Null when there is no database. SQLite would also read the files beside it. */
function inspectDatabase(databasePath) {
  const database = statOwnFile(databasePath)
  const beside = ['-wal', '-shm', '-journal'].map((suffix) => statOwnFile(databasePath + suffix))
  if (!database && beside.some(Boolean))
    throw new Error(`The database of the current user is missing beside its log: ${databasePath}`)
  return database
}

function assertIntact(path, message) {
  const database = new Database(path, { readonly: true, fileMustExist: true })
  try {
    if (database.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error(message)
  } finally {
    database.close()
  }
}

/** `known` is the file of the first look, or null when there was none. Then none may arrive. */
function assertDatabase(databasePath, known) {
  if (!known) {
    if (inspectDatabase(databasePath))
      throw new Error('A TheRSS database appeared during installation; install again')
    return
  }
  if (!existsSync(databasePath)) {
    throw new Error('The existing TheRSS database disappeared during installation')
  }
  if (!isSameFile(inspectDatabase(databasePath), known))
    throw new Error('The existing TheRSS database was replaced during installation')
  assertIntact(databasePath, 'The existing TheRSS database failed its installation integrity check')
}

/** The number of rows of every table. */
function rowCounts(path) {
  const database = new Database(path, { readonly: true, fileMustExist: true })
  try {
    const names = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all()
    return names.map((name) => [
      name,
      database
        .prepare(`SELECT count(*) FROM "${name.replaceAll('"', '""')}"`)
        .pluck()
        .get()
    ])
  } finally {
    database.close()
  }
}

/** The online backup of SQLite, which includes what is committed but only in the log. */
async function defaultCopyDatabase(databasePath, backupPath) {
  const database = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    await database.backup(backupPath)
  } finally {
    database.close()
  }
  // Without the log mode of the original, no reader makes other files beside the backup.
  const backup = new Database(backupPath, { fileMustExist: true })
  try {
    backup.pragma('journal_mode = DELETE')
  } finally {
    backup.close()
  }
}

/**
 * The only way back from the first migration of an old database, so it is complete and checked
 * before anything is replaced. No backup is removed, also none that failed.
 */
async function backupDatabase({ copyDatabase, databasePath, timestamp }) {
  const backupDirectory = join(dirname(databasePath), 'backups')
  const backupPath = join(backupDirectory, `therss-${timestamp}.sqlite`)
  const folder = preparePrivateFolder(backupDirectory)
  requireFreeName(backupPath)
  let file
  try {
    file = await open(backupPath, 'wx', 0o600)
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    throw new Error(`A database backup already exists: ${backupPath}`, { cause: error })
  }
  let created
  try {
    created = await file.stat({ bigint: true })
  } finally {
    await file.close()
  }
  await copyDatabase(databasePath, backupPath)

  folder.check()
  const stored = statOwnFile(backupPath)
  if (!stored || !isSameFile(stored, created) || (stored.mode & 0o777n) !== 0o600n)
    throw new Error('The database backup was replaced')
  assertIntact(backupPath, 'The database backup is damaged')
  if (!isDeepStrictEqual(rowCounts(backupPath), rowCounts(databasePath)))
    throw new Error('The database backup is not complete')
  for (const path of [backupPath, backupDirectory]) {
    const handle = await open(path, 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  }
  return backupPath
}

function defaultCopyApp(sourceApp, temporaryApp) {
  execFileSync('/usr/bin/ditto', ['--rsrc', '--extattr', '--acl', sourceApp, temporaryApp])
}

// Temporary copies live in a hidden folder beside the target so the final rename stays on one
// volume and Spotlight never indexes a temporary app name. The first pattern is the older format.
const TEMPORARY_INSTALL_PATTERNS = [
  /^TheRSS Dev\.app\.installing-\d+$/u,
  /^\.TheRSS Dev\.installing-\d+$/u
]

async function assertNoTemporaryInstall(applicationsDirectory) {
  for (const name of (await readdir(applicationsDirectory)).sort()) {
    if (TEMPORARY_INSTALL_PATTERNS.some((pattern) => pattern.test(name)))
      throw new Error(`A previous temporary install remains: ${join(applicationsDirectory, name)}`)
  }
}

async function acquireInstallLock(lockPath, processId, timestamp) {
  let handle
  try {
    handle = await open(lockPath, 'wx')
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
      throw new Error(`Another TheRSS installation is already in progress: ${lockPath}`, {
        cause: error
      })
    }
    throw error
  }
  try {
    await handle.writeFile(`${JSON.stringify({ pid: processId, startedAt: timestamp })}\n`)
    return handle
  } catch (error) {
    await handle.close()
    await unlink(lockPath)
    throw error
  }
}

/**
 * Written before anything moves. Without a receipt, only this fingerprint says which application is
 * the old one. It is null for a first installation. The longer text covers the earlier one.
 */
async function recordPreviousApplication(lockHandle, { pid, startedAt, previousBundleSha256 }) {
  await lockHandle.write(`${JSON.stringify({ pid, startedAt, previousBundleSha256 })}\n`, 0)
  await lockHandle.sync()
}

/** The old application gets its name back. A new one is kept under another name. */
async function restoreApplication({
  applicationsDirectory,
  previousApp,
  renameApp,
  targetApp,
  targetReplaced,
  timestamp
}) {
  if (targetReplaced && existsSync(targetApp))
    await renameApp(targetApp, join(applicationsDirectory, `TheRSS Dev.failed-${timestamp}.app`))
  if (previousApp && existsSync(previousApp)) await renameApp(previousApp, targetApp)
}

/** The first error stays the message, unless the user must first bring an application back. */
function installationError({ error, isLost, previousApp, problems }) {
  if (!isLost && problems.length === 0) return error
  const message = isLost
    ? `The installation failed, and the previous application is not confirmed to be back in its place. It was moved to: ${previousApp}`
    : `The installation failed, and so did a step after it: ${error.message}`
  return new Error(message, { cause: new AggregateError([error, ...problems]) })
}

export async function installLocalBeta({
  applicationsDirectory,
  applicationVersion,
  copyApp = defaultCopyApp,
  copyDatabase = defaultCopyDatabase,
  databasePath,
  expectedFingerprint,
  force = false,
  isAppRunning = defaultIsAppRunning,
  processId,
  renameApp = rename,
  sourceApp,
  timestamp
}) {
  const targetApp = join(applicationsDirectory, 'TheRSS Dev.app')
  const stagingDirectory = join(applicationsDirectory, `.TheRSS Dev.installing-${processId}`)
  const temporaryApp = join(stagingDirectory, 'TheRSS Dev.app')
  if (dirname(targetApp) !== applicationsDirectory || basename(targetApp) !== 'TheRSS Dev.app') {
    throw new Error('Refusing to install outside the exact TheRSS Dev.app target')
  }
  await assertDirectoryApplication(sourceApp, 'Packaged application')
  assertDefaultPackage(sourceApp)
  if (existsSync(targetApp)) await assertDirectoryApplication(targetApp, 'Installed application')
  if (existsSync(targetApp) && isAppRunning(targetApp))
    throw new Error('Quit TheRSS Dev before installing; the running application was not replaced')

  await mkdir(applicationsDirectory, { recursive: true })
  const supportDirectory = dirname(databasePath)
  await mkdir(supportDirectory, { recursive: true, mode: 0o700 })
  assertDataFolder(supportDirectory)
  const lockPath = join(supportDirectory, 'install.lock')
  const lockHandle = await acquireInstallLock(lockPath, processId, timestamp)

  // The lock says when this installation began, and stays when only the user can go on.
  const releaseLock = async ({ keep }) => {
    await lockHandle.close()
    if (!keep) await unlink(lockPath)
  }

  let receipt
  let previousApp = null
  let previousIdentity = null
  let isPreviousKnown = true
  let targetReplaced = false
  let stagingCreated = false
  try {
    await assertNoTemporaryInstall(applicationsDirectory)
    const sourceAsarSha256 = await sha256File(asarPath(sourceApp))
    const sourceBundleSha256 = await bundleFingerprint(sourceApp)
    if (expectedFingerprint !== undefined && sourceBundleSha256 !== expectedFingerprint)
      throw new Error(
        `The packaged application has another fingerprint than the expected one: ${sourceBundleSha256}`
      )
    const previousBundleSha256 = existsSync(targetApp) ? await bundleFingerprint(targetApp) : null
    if (!force && sourceBundleSha256 === previousBundleSha256) {
      throw new Error(
        'The installed TheRSS Dev.app already matches the packaged release; use --force to reinstall'
      )
    }
    await recordPreviousApplication(lockHandle, {
      ...{ pid: processId, startedAt: timestamp, previousBundleSha256 }
    })

    const database = inspectDatabase(databasePath)
    assertDatabase(databasePath, database)
    const databaseBackup = database
      ? await backupDatabase({ copyDatabase, databasePath, timestamp })
      : null

    await mkdir(stagingDirectory)
    stagingCreated = true
    await copyApp(sourceApp, temporaryApp)
    await assertDirectoryApplication(temporaryApp, 'Copied application')
    await assertFrameworkIntegrity(temporaryApp)
    if ((await bundleFingerprint(temporaryApp)) !== sourceBundleSha256)
      throw new Error('Copied application bundle does not match the packaged release')
    assertDatabase(databasePath, database)

    // Copying takes time. Only the application that the lock names may be moved.
    const presentSha256 = existsSync(targetApp) ? await bundleFingerprint(targetApp) : null
    if (presentSha256 !== previousBundleSha256)
      throw new Error('The installed TheRSS Dev.app changed during installation; install again')
    if (previousBundleSha256 !== null) {
      if (isAppRunning(targetApp))
        throw new Error(
          'Quit TheRSS Dev before installing; the running application was not replaced'
        )
      const keptApp = join(applicationsDirectory, `TheRSS Dev.backup-${timestamp}.app`)
      if (existsSync(keptApp)) throw new Error(`App backup already exists: ${keptApp}`)
      previousIdentity = lstatSync(targetApp, { bigint: true })
      previousApp = keptApp
      await renameApp(targetApp, keptApp)
    }

    await renameApp(temporaryApp, targetApp)
    targetReplaced = true
    await rm(stagingDirectory, { recursive: true })
    stagingCreated = false
    const installedAsarSha256 = await sha256File(asarPath(targetApp))
    const installedBundleSha256 = await bundleFingerprint(targetApp)
    if (installedAsarSha256 !== sourceAsarSha256) {
      throw new Error('Installed app.asar does not match the packaged release')
    }
    if (installedBundleSha256 !== sourceBundleSha256)
      throw new Error('Installed application bundle does not match the packaged release')
    assertDatabase(databasePath, database)
    if (previousApp) {
      // Until this is answered nobody knows which application is the old one, so nothing moves.
      isPreviousKnown = false
      if ((await bundleFingerprint(previousApp)) !== previousBundleSha256)
        throw new Error('The retained application is not the one that the lock names')
      isPreviousKnown = true
    }

    const receiptDirectory = join(supportDirectory, 'install-receipts')
    const receiptPath = join(receiptDirectory, `install-${timestamp}.json`)
    await mkdir(receiptDirectory, { recursive: true })
    receipt = {
      schemaVersion: 1,
      status: 'completed',
      applicationVersion,
      completedAt: timestamp,
      targetApp,
      previousApp,
      previousBundleSha256,
      databasePath,
      databaseBackup,
      databasePreserved: database !== null,
      sourceAsarSha256,
      installedAsarSha256,
      sourceBundleSha256,
      installedBundleSha256,
      receiptPath
    }
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' })
  } catch (error) {
    const problems = []
    const attempt = async (run) => {
      try {
        await run()
      } catch (problem) {
        problems.push(problem)
      }
    }
    if (isPreviousKnown)
      await attempt(() =>
        restoreApplication({
          ...{ applicationsDirectory, previousApp, renameApp, targetApp, targetReplaced, timestamp }
        })
      )
    // Only the same folder in its place is the old application. The new one can still be there.
    let isLost = previousApp !== null
    if (isLost)
      await attempt(() => {
        const stat = lstatSync(targetApp, { bigint: true, throwIfNoEntry: false })
        isLost = !stat || !isSameFile(stat, previousIdentity)
      })
    if (stagingCreated) await attempt(() => rm(stagingDirectory, { recursive: true }))
    await attempt(() => releaseLock({ keep: isLost }))
    throw installationError({ error, isLost, previousApp, problems })
  }
  await releaseLock({ keep: false })
  return receipt
}
