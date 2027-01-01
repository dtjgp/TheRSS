import {
  closeSync,
  constants,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  folderIdentity,
  isOwn,
  isSame,
  refuse,
  statOf,
  verifyProfile,
  type Identity
} from '../libraryAccess'
import { checkTemporary, refuseRealData } from '../temporaryRoot'
import type { TestPackage } from '../testPackage'

/**
 * Decides whether this start is an isolated trial. It is the only file of this folder that a normal
 * start loads. Everything is synchronous, because it must end before Electron is ready: from then
 * on Chromium writes into the profile. Contract: M2_CONTRACT.md, sections 10.1 and 10.2.
 */

const ENV_MARK = 'THERSS_TRIAL_FIXTURES'
const ARGUMENT_MARK = '--therss-trial-id'
const FOLDER_PREFIX = 'therss-unified-trial-'
/** The trial script recognizes the processes of a trial by this name. */
const SESSION_PREFIX = 'session-'
const RECORD_FILE = 'trial.json'
/** In `stage`. The trial script reads it to compare the folder of Chromium before it stops a trial. */
const SESSION_FILE = 'session.json'
const MARKER_FILE = '.therss-trial'
const MAX_FILE_BYTES = 65_536n
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

export interface TrialLaunch {
  readonly packaged: boolean
  readonly env: Readonly<Record<string, string | undefined>>
  readonly argv: readonly string[]
  /** The checked test package, which may open its own library. */
  readonly testPackage?: TestPackage | null
  readonly userData: string
  /** The folder of the data of Chromium. A start without another choice uses `userData`. */
  readonly sessionData: string
  /** The folder of the system for the data of all applications. */
  readonly appData: string
  /** The temporary folder of this process, which the environment decides. */
  readonly temporary: string
}

export interface TrialGuard {
  readonly id: string
  readonly directory: string
  readonly profile: string
  readonly vault: string
  readonly stage: string
  /** Checks the folders again. Returns the only vault that may be used, or throws. */
  check(): string
  /** Also checks the profile and the database files, which must be the verified ones. */
  checkBeforeDatabase(): string
  /** The same while the database is open, when SQLite may replace its auxiliary files. */
  checkDatabase(): string
}

const RECORDED_FOLDERS = ['profile', 'vault', 'stage'] as const
type FolderName = 'directory' | (typeof RECORDED_FOLDERS)[number]

/** Opens without following a link, so that the checked file is the one that is read. */
function readOwnFile(path: string): string {
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  )
  try {
    const stat = fstatSync(descriptor, { bigint: true })
    if (!stat.isFile() || !isOwn(stat) || stat.size > MAX_FILE_BYTES) refuse('不是普通文件')
    return readFileSync(descriptor, 'utf8')
  } finally {
    closeSync(descriptor)
  }
}

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** The script records every folder when it makes it, so another folder in its place is refused. */
function checkRecord(
  directory: string,
  id: string,
  identities: Readonly<Record<FolderName, Identity>>
): void {
  let record: unknown
  try {
    record = JSON.parse(readOwnFile(join(directory, RECORD_FILE)))
  } catch {
    refuse(`${RECORD_FILE} 不存在、不是普通文件或已损坏`)
  }
  const fields = fieldsOf(record)
  if (fields.version !== 1 || fields.id !== id || fields.directory !== directory)
    refuse(`${RECORD_FILE} 中的版本、编号或目录不符`)
  if (fields.inode !== String(identities.directory.ino)) refuse('试用目录已被替换')
  const recorded = fieldsOf(fields.folderIdentities)
  for (const name of RECORDED_FOLDERS)
    if (recorded[name] !== `${identities[name].dev}:${identities[name].ino}`)
      refuse(`${name} 不是试用脚本创建的文件夹，或 ${RECORD_FILE} 没有记录它`)
}

function checkMarker(vault: string, id: string): void {
  let content: string | null = null
  try {
    content = readOwnFile(join(vault, MARKER_FILE))
  } catch {
    // Reported below.
  }
  if (content !== id) refuse('知识库中没有这次试用的标记文件')
}

function trialId(argv: readonly string[]): string {
  const marks = argv.filter((argument) => argument.startsWith(ARGUMENT_MARK))
  const id = marks[0]?.slice(ARGUMENT_MARK.length + 1) ?? ''
  if (marks.length !== 1 || marks[0] !== `${ARGUMENT_MARK}=${id}` || !UUID.test(id))
    refuse('命令行中没有唯一的试用编号')
  return id
}

/** Null when this start has no mark of a trial. Throws when a marked start is not complete. */
export function verifyTrial(launch: TrialLaunch): TrialGuard | null {
  const { env, argv, userData, temporary } = launch
  const marked =
    env[ENV_MARK] !== undefined || argv.some((argument) => argument.startsWith(ARGUMENT_MARK))
  if (launch.packaged || !marked) return null

  if (env[ENV_MARK] !== '1') refuse(`${ENV_MARK} 不是 1`)
  const id = trialId(argv)
  if (env.THERSS_E2E_FIXTURES !== undefined) refuse('不能同时设置 THERSS_E2E_FIXTURES')

  checkTemporary(launch)
  const directory = dirname(userData)
  if (dirname(directory) !== realpathSync(temporary)) refuse('试用目录不在系统临时目录中')
  if (!basename(directory).startsWith(FOLDER_PREFIX)) refuse('试用目录的名称不符')
  const paths: Readonly<Record<FolderName, string>> = {
    directory,
    profile: join(directory, 'profile'),
    vault: join(directory, 'vault'),
    stage: join(directory, 'stage')
  }
  if (userData !== paths.profile) refuse('用户数据目录不是试用目录中的 profile')
  refuseRealData(directory, launch.appData)
  if (env.THERSS_LLM_WIKI_PATH !== paths.vault) refuse('知识库不是试用目录中的 vault')

  const identities: Readonly<Record<FolderName, Identity>> = {
    directory: folderIdentity(directory, '试用目录'),
    profile: folderIdentity(paths.profile, 'profile'),
    vault: folderIdentity(paths.vault, 'vault'),
    stage: folderIdentity(paths.stage, 'stage')
  }
  checkRecord(directory, id, identities)
  checkMarker(paths.vault, id)
  const library = verifyProfile(launch, paths.profile)
  library.createDatabase()

  const checkFolders = (names: readonly FolderName[]): string => {
    for (const name of names) {
      const stat = statOf(paths[name])
      if (!stat?.isDirectory() || !isSame(stat, identities[name]))
        refuse(`试用中的文件夹已被替换：${name}`)
    }
    checkMarker(paths.vault, id)
    return paths.vault
  }
  const checkWith = (checkFiles: () => void) => (): string => {
    const root = checkFolders(['directory', 'profile', 'vault', 'stage'])
    checkFiles()
    return root
  }
  return {
    id,
    ...paths,
    check: () => checkFolders(['directory', 'vault', 'stage']),
    checkBeforeDatabase: checkWith(library.checkBeforeOpen),
    checkDatabase: checkWith(library.check)
  }
}

export interface TrialRefusalOutput {
  readonly write: (line: string) => void
  readonly exit: (code: number) => void
}

/** Reports a refused trial in one line. */
export function refuseTrial(error: unknown, output: TrialRefusalOutput): 'refused' {
  const reason = error instanceof Error ? error.message : String(error)
  output.write(`试用没有启动：${reason.replaceAll(/\s+/gu, ' ')}\n`)
  output.exit(1)
  return 'refused'
}

/** An accepted trial and the folder that this start made for the data of Chromium. */
export interface LaunchedTrial extends TrialGuard {
  /** Whether that very folder is still at its path. A link to it does not count. */
  sessionInPlace(): boolean
}

function makeSessionFolder(guard: TrialGuard): { path: string; inPlace: () => boolean } {
  // `mkdtemp` accepts no existing folder and makes one with the mode 0700.
  const path = mkdtempSync(join(guard.directory, SESSION_PREFIX))
  const { dev, ino } = folderIdentity(path, 'session')
  const record = join(guard.stage, SESSION_FILE)
  rmSync(record, { force: true })
  // `wx` follows no link.
  writeFileSync(record, JSON.stringify({ name: basename(path), identity: `${dev}:${ino}` }), {
    flag: 'wx',
    mode: 0o600
  })
  return {
    path,
    inPlace: () => {
      try {
        const stat = statOf(path)
        return stat !== null && stat.isDirectory() && stat.dev === dev && stat.ino === ino
      } catch {
        return false
      }
    }
  }
}

/**
 * A refused trial ends the process. It never continues with the real services. An accepted one
 * gets a new private folder for the data of Chromium, which keeps writing by path: in the profile
 * it would also write to a folder that takes the place of the profile later.
 */
export function guardTrialLaunch(
  launch: TrialLaunch,
  output: TrialRefusalOutput,
  setSessionFolder: (folder: string) => void
): LaunchedTrial | 'refused' | null {
  try {
    const guard = verifyTrial(launch)
    if (!guard) return null
    const session = makeSessionFolder(guard)
    setSessionFolder(session.path)
    return { ...guard, sessionInPlace: session.inPlace }
  } catch (error) {
    return refuseTrial(error, output)
  }
}

/** The parts of Electron's `app` that tell when Chromium is about to save its data. */
export interface QuittingApplication {
  on(event: 'before-quit' | 'will-quit', listener: () => void): unknown
  on(
    event: 'browser-window-created',
    listener: (
      event: unknown,
      window: { on(event: 'close', listener: () => void): unknown }
    ) => void
  ): unknown
}

/**
 * Chromium saves its data by path when a window closes and when the application quits. When another
 * folder is at that path, `kill` must end the process at once, without a normal shutdown. Returns
 * the check for an end that has none of these events. Register this before all other listeners.
 */
export function protectSessionFolder(
  application: QuittingApplication,
  trial: LaunchedTrial,
  { write, kill }: { write: (line: string) => void; kill: () => void }
): () => void {
  const check = (): void => {
    if (trial.sessionInPlace()) return
    try {
      write('试用的 session 目录已被替换或移走。应用直接结束，没有保存浏览器数据。\n')
    } finally {
      kill()
    }
  }
  application.on('before-quit', check)
  application.on('will-quit', check)
  application.on('browser-window-created', (_event, window) => window.on('close', check))
  return check
}
