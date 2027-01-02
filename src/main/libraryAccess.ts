import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  type BigIntStats
} from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { ResearchRepository } from '../core/storage/researchRepository'
import { parseStrictReaderSettings } from '../shared/readerWorkspace'
import { NOT_SAVED } from '../shared/unifiedSettings'
import type { ReaderWiring } from './readerWiring'
import type { TrialGuard, TrialLaunch, TrialRefusalOutput } from './trial/guard'

/**
 * The checks of the folder and of the database that a start may open, and the access of the trial,
 * the desktop tests and the test package. `defaultStart.ts` decides about all other starts.
 * Contracts: M3_CONTRACT.md, section 9.1, and M5_CONTRACT.md, section 7.
 */

/** The names of the disposable folders of the desktop tests, shared with their support code. */
export const TEST_FOLDER_PREFIXES = ['therss-reader-e2e-', 'therss-unified-e2e-'] as const

const DATABASE_FILE = 'therss.sqlite'
/** The other files in the folder: two of this interface and one that version 0.6.0 can have made. */
const SETTING_FILES = ['unified-ui.json', 'window-state.json', 'native-ui.json']
/** The links that Chromium makes itself to hold the lock of its folder. */
const LOCK_LINKS = ['SingletonLock', 'SingletonCookie', 'SingletonSocket']
const AUXILIARY_FILES = ['-wal', '-shm', '-journal'].map((suffix) => DATABASE_FILE + suffix)
export const FIXTURE_MARK = 'THERSS_E2E_FIXTURES'
const REPORT_FOLDER = 'THERSS_E2E_READER_ENV_PATH'

export type Identity = Pick<BigIntStats, 'dev' | 'ino'>

/** Why a start is refused. A user sees both languages, and never the text of another error. */
export class StartRefusal extends Error {
  constructor(
    reason: string,
    readonly english: string
  ) {
    super(reason)
    this.name = 'StartRefusal'
  }
}

export function refuse(reason: string, english = 'This start is not complete.'): never {
  throw new StartRefusal(reason, english)
}

export function statOf(path: string): BigIntStats | null {
  return lstatSync(path, { bigint: true, throwIfNoEntry: false }) ?? null
}

export const isOwn = (stat: BigIntStats): boolean => stat.uid === BigInt(process.getuid?.() ?? -1)

export const isSame = (stat: BigIntStats | null, { dev, ino }: Identity): boolean =>
  stat?.dev === dev && stat.ino === ino

/** The folder itself: a link or a folder of another user is refused. */
export function folderIdentity(path: string, name: string, english = name): Identity {
  const stat = statOf(path)
  if (!stat?.isDirectory() || !isOwn(stat) || realpathSync(path) !== path)
    refuse(
      `${name} 不是当前用户的真实文件夹`,
      `${english} is not a real folder of the current user.`
    )
  return { dev: stat.dev, ino: stat.ino }
}

function checkFile(path: string): BigIntStats | null {
  const stat = statOf(path)
  if (stat && (!stat.isFile() || !isOwn(stat) || stat.nlink !== 1n))
    refuse(
      `${basename(path)} 不是当前用户的独立普通文件`,
      `${basename(path)} is not a separate, ordinary file of the current user.`
    )
  return stat
}

/** Reads the switch as Chromium does, which also accepts one dash and uses the last value. */
export const folderSwitches = (argv: readonly string[]): readonly string[] =>
  argv.filter((argument) => /^--?user-data-dir(?:=|$)/u.test(argument))

/** The value of the only switch, which must be an absolute path. */
function folderArgument(argv: readonly string[]): string {
  const switches = folderSwitches(argv)
  const folder = /=(.*)$/su.exec(switches[0] ?? '')?.[1] ?? ''
  if (switches.length !== 1) refuse('命令行中没有唯一的 --user-data-dir')
  if (!isAbsolute(folder)) refuse('--user-data-dir 不是绝对路径')
  return folder
}

/** A mark of the isolated trial, complete or not. */
export const hasTrialMark = ({ env, argv }: Pick<TrialLaunch, 'env' | 'argv'>): boolean =>
  env.THERSS_TRIAL_FIXTURES !== undefined ||
  argv.some((argument) => argument.startsWith('--therss-trial-id'))

/** The verified folder and database file of one start. */
export interface LibraryProfile {
  readonly folder: string
  /**
   * The last check before SQLite opens the files. The auxiliary files that existed at the start
   * check must still be the same ones, because SQLite would read their content.
   */
  checkBeforeOpen(): void
  /**
   * Throws when the folder or the database file is no longer the verified one. An open database
   * makes and replaces its auxiliary files itself, so only their type counts here.
   */
  check(): void
}

interface FolderName {
  readonly name: string
  readonly english: string
  /** Refuses other files of a database without the database, which SQLite would read. */
  readonly refusesRest?: boolean
}
const PROFILE: FolderName = { name: '用户数据目录 profile', english: 'The profile' }

/** Looks at the folder and its database files. Only `createDatabase` writes. */
export function inspectProfile(
  folder: string,
  { name, english, refusesRest = false }: FolderName = PROFILE
): LibraryProfile & { createDatabase(): void } {
  const folderId = folderIdentity(folder, name, english)
  const database = join(folder, DATABASE_FILE)
  const auxiliary = (): (BigIntStats | null)[] =>
    AUXILIARY_FILES.map((name) => checkFile(join(folder, name)))
  const auxiliaryIds = auxiliary()
  let databaseId: Identity | null = checkFile(database)
  const checkFolder = (): void => {
    if (!isSame(statOf(folder), folderId)) refuse(`${name}已被替换`, `${english} was replaced.`)
  }
  const checkRest = (): void => {
    if (refusesRest && !databaseId && auxiliary().some(Boolean))
      refuse(
        `没有 ${DATABASE_FILE}，却有它的伴随文件`,
        `There are other files of the database, but no ${DATABASE_FILE}.`
      )
  }
  checkRest()
  const createDatabase = (): void => {
    if (databaseId) return
    checkFolder()
    checkRest()
    const { O_CREAT, O_EXCL, O_NOFOLLOW, O_RDWR } = constants
    const descriptor = openSync(database, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    try {
      databaseId = fstatSync(descriptor, { bigint: true })
    } finally {
      closeSync(descriptor)
    }
  }
  const check = (): (BigIntStats | null)[] => {
    checkFolder()
    if (!databaseId || !isSame(checkFile(database), databaseId))
      refuse(`${DATABASE_FILE} 已被替换`, `${DATABASE_FILE} was replaced.`)
    return auxiliary()
  }
  return {
    folder,
    createDatabase,
    check: () => void check(),
    checkBeforeOpen: () => {
      createDatabase()
      const found = check()
      auxiliaryIds.forEach((known, index) => {
        if (known && !isSame(found[index] ?? null, known))
          refuse(
            `${AUXILIARY_FILES[index]} 已被替换或移走`,
            `${AUXILIARY_FILES[index]} was replaced or removed.`
          )
      })
    }
  }
}

/**
 * The conditions that an isolated trial and a desktop test share. `folder` was checked by the
 * caller. An absent database is created empty and exclusively, so that SQLite opens a file whose
 * identity is known. Only a trial, which has no lock, does so at once: another start could lose the
 * lock of its folder, and would leave the file to the first one (R3).
 */
export function verifyProfile(
  launch: Pick<TrialLaunch, 'argv' | 'env' | 'userData'>,
  folder: string
): ReturnType<typeof inspectProfile> {
  if (folderArgument(launch.argv) !== launch.userData)
    refuse('--user-data-dir 不是应用使用的用户数据目录')
  if (launch.userData !== folder) refuse('用户数据目录不是通过检查的目录')
  if (launch.env.ELECTRON_RENDERER_URL !== undefined) refuse('只能加载构建后的页面')
  return inspectProfile(folder)
}

/** Chromium keeps its data in the session folder, by path. */
export function checkSessionFolder({
  userData,
  sessionData
}: Pick<TrialLaunch, 'userData' | 'sessionData'>): void {
  if (sessionData !== userData && !isInside(userData, sessionData))
    refuse('会话目录不在用户数据目录中')
}

/**
 * The application and Chromium would follow such a link out of the folder. This looks only at the
 * top, and at the hard links only of the files that the application itself keeps there.
 */
export function checkLinks({
  userData,
  sessionData
}: Pick<TrialLaunch, 'userData' | 'sessionData'>): void {
  for (const folder of new Set([userData, sessionData])) {
    if (!statOf(folder)) continue
    for (const entry of readdirSync(folder, { withFileTypes: true }))
      if (entry.isSymbolicLink() && !LOCK_LINKS.includes(entry.name))
        refuse(`${entry.name} 是符号链接`)
  }
  for (const name of SETTING_FILES) checkFile(join(userData, name))
}

/** `closed` shows the notice page, and nothing else may start. */
export interface LibraryAccess {
  readonly kind: 'closed' | 'open'
  /**
   * Throws for a saved folder of reports that this start may not have. Null without a limit: only a
   * desktop test has one, and no other start reads these values before it needs them.
   */
  readonly checkAtStart: ((path: string | null) => void) | null
  /** Throws when the verified files were replaced. */
  check(): void
  /** Also covers the auxiliary files, which only SQLite may replace after it opened them. */
  checkBeforeOpen(): void
  /**
   * Throws when a desktop test would read reports outside its folder. The reader calls it for each
   * value at the place where it finds its folder.
   */
  checkSource(path: string | null): void
  /** The reader settings of a desktop test accept no folder outside its own. */
  guardReader(wiring: ReaderWiring): ReaderWiring
}
/** The access to a verified folder without a limit for the folders of the reports. */
export const accessTo = (
  kind: LibraryAccess['kind'],
  { check, checkBeforeOpen }: Pick<LibraryProfile, 'check' | 'checkBeforeOpen'>
): LibraryAccess => ({
  ...{ kind, checkAtStart: null, check, checkBeforeOpen },
  checkSource: () => undefined,
  guardReader: (wiring) => wiring
})

/** Follows no link, also when the last folders of the path do not exist yet. */
function isInside(parent: string, path: string): boolean {
  if (resolve(path) !== path || !path.startsWith(parent + sep)) return false
  let existing = path
  while (!statOf(existing)) existing = dirname(existing)
  return realpathSync(existing) === existing
}

function verifyTest(launch: TrialLaunch): LibraryAccess {
  const { env, temporary, userData } = launch
  const parent = dirname(userData)
  if (dirname(parent) !== realpathSync(temporary)) refuse('测试目录不在系统临时目录中')
  if (!TEST_FOLDER_PREFIXES.some((prefix) => basename(parent).startsWith(prefix)))
    refuse('测试目录的名称不符')
  const parentId = folderIdentity(parent, '测试目录')
  const reports = env[REPORT_FOLDER]
  if (reports !== undefined && !isInside(parent, reports)) refuse('报告目录不在测试目录中')
  const profile = verifyProfile(launch, userData)
  const refuseOtherFolder = (path: string | null): void => {
    if (path !== null && !isInside(parent, path)) refuse('报告目录不在测试目录中')
  }
  const checkParent = (): void => {
    if (!isSame(statOf(parent), parentId)) refuse('测试目录已被替换')
  }
  return {
    ...{ kind: 'open', checkAtStart: refuseOtherFolder },
    check: () => {
      checkParent()
      profile.check()
    },
    checkBeforeOpen: () => {
      checkParent()
      profile.checkBeforeOpen()
    },
    checkSource: refuseOtherFolder,
    guardReader: ({ reader, wikiSettings }) => ({
      reader: {
        ...reader,
        saveSettings: async (settings, stillWanted) => {
          refuseOtherFolder(parseStrictReaderSettings(settings).root)
          return reader.saveSettings(settings, stillWanted)
        }
      },
      wikiSettings: {
        state: () => wikiSettings.state(),
        select: async (path) => {
          try {
            refuseOtherFolder(path)
          } catch {
            return NOT_SAVED
          }
          return wikiSettings.select(path)
        }
      }
    })
  }
}

/** Its identity, environment and place were checked before: see `testPackage.ts`. */
function verifyPackage(launch: TrialLaunch, folder: string): LibraryAccess {
  if (launch.userData !== folder) refuse('用户数据目录不是通过检查的目录')
  if (launch.env[FIXTURE_MARK] !== undefined) return verifyTest(launch)
  return accessTo('open', inspectProfile(folder))
}

/**
 * The library of the test package, of an accepted trial or else of a desktop test. Throws when
 * the start is not complete.
 */
export function decideLibraryAccess(launch: TrialLaunch, trial: TrialGuard | null): LibraryAccess {
  if (launch.testPackage) return verifyPackage(launch, launch.testPackage.userData)
  if (!trial) {
    if (launch.env[FIXTURE_MARK] !== '1') refuse(`${FIXTURE_MARK} 不是 1`)
    return verifyTest(launch)
  }
  return accessTo('open', {
    check: () => void trial.checkDatabase(),
    checkBeforeOpen: () => void trial.checkBeforeDatabase()
  })
}

type SavedSources = Pick<ResearchRepository, 'getReaderSettings' | 'getLlmWikiVaultPath'>

/**
 * The folders that the reader can use, also when another one hides them now. A start without a limit
 * reads no setting here, because even an invalid one must not stop the application.
 */
export function checkSavedSources({ checkAtStart }: LibraryAccess, saved: SavedSources): void {
  if (!checkAtStart) return
  checkAtStart(saved.getReaderSettings().root)
  checkAtStart(saved.getLlmWikiVaultPath())
}

/** Before the library and the reader exist. False ends the start. */
export function acceptSavedSources(
  access: LibraryAccess,
  saved: SavedSources,
  output: TrialRefusalOutput
): boolean {
  try {
    checkSavedSources(access, saved)
    return true
  } catch (error) {
    refuseLibrary(error, output)
    return false
  }
}

/** Reports a refused start in one line and ends the process. */
export function refuseLibrary(error: unknown, output: TrialRefusalOutput): 'refused' {
  const reason = error instanceof Error ? error.message : String(error)
  output.write(`新界面没有启动：${reason.replaceAll(/\s+/gu, ' ')}\n`)
  output.exit(1)
  return 'refused'
}
