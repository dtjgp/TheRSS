import { mkdirSync, mkdtempSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { App } from 'electron'
import { LlmWikiInboxStore } from '../core/storage/llmWikiInboxStore'
import { ResearchRepository } from '../core/storage/researchRepository'
import { refuseDevelopmentServer } from './e2eNetwork'
import {
  FIXTURE_MARK,
  StartRefusal,
  accessTo,
  checkLinks,
  checkSessionFolder,
  decideLibraryAccess,
  folderIdentity,
  folderSwitches,
  hasTrialMark,
  inspectProfile,
  refuse,
  statOf,
  type LibraryAccess,
  type LibraryProfile
} from './libraryAccess'
import { checkTemporary, refuseRealData } from './temporaryRoot'
import type { TrialGuard, TrialLaunch, TrialRefusalOutput } from './trial/guard'

/**
 * What every start does before it has services: which folder it may use, one start for each folder,
 * the opening of the database, and the words when one of these fails.
 * Contract: M5_CONTRACT.md, section 7.
 */

/** The name of the application, which is also the name of the folder of its data. */
const NAME = 'therss'

export type StartLaunch = TrialLaunch
export interface StartOutput extends TrialRefusalOutput {
  /** Opens a window of the system and waits for the user. */
  readonly showError: (title: string, text: string) => void
}

const SERVER = [
  '只能加载构建后的页面',
  'TheRSS loads only its built pages, and no development server.'
] as const

/**
 * The folder of the default package. Its rights are not looked at, because version 0.5.0 made it
 * with others. The first start makes it, and nothing else is changed here.
 */
export function verifyDefault({ appData, argv, userData }: StartLaunch): LibraryProfile {
  if (folderSwitches(argv).length > 0)
    refuse('正常启动不能使用 --user-data-dir', 'A normal start cannot use --user-data-dir.')
  if (userData !== join(appData, NAME))
    refuse('数据文件夹不是 TheRSS 的文件夹', 'The data folder is not the one of TheRSS.')
  if (!statOf(userData)) {
    folderIdentity(appData, '系统的应用数据文件夹', 'The folder of the system for application data')
    // Without `recursive` this fails when something is there meanwhile.
    mkdirSync(userData, { mode: 0o700 })
  }
  return inspectProfile(userData, {
    ...{ name: '数据文件夹', english: 'The data folder', refusesRest: true }
  })
}

/** Looks only, because the start can still lose the lock of its folder. */
function verifyDesktopTest(launch: StartLaunch): LibraryAccess {
  checkTemporary(launch)
  const access = decideLibraryAccess(launch, null)
  refuseRealData(launch.userData, launch.appData)
  checkSessionFolder(launch)
  checkLinks(launch)
  return access
}

/**
 * The first rule that fits decides, and an incomplete start never tries the next one. `trial` is
 * the accepted trial. The test package and the trial were judged before.
 */
export function decideStart(launch: StartLaunch, trial: TrialGuard | null): LibraryAccess {
  if (launch.testPackage || trial) return decideLibraryAccess(launch, trial)
  const { env, packaged } = launch
  const mark = env[FIXTURE_MARK]
  if (mark !== undefined && mark !== '1')
    refuse(`${FIXTURE_MARK} 不是 1`, `${FIXTURE_MARK} is set, but it is not 1.`)
  if (hasTrialMark(launch))
    refuse('这次启动不能用于隔离试用', 'This start cannot be an isolated trial.')
  const isTest = mark === '1'
  if ((packaged || isTest) && env.ELECTRON_RENDERER_URL !== undefined) refuse(...SERVER)
  if (isTest) return verifyDesktopTest(launch)
  if (packaged) return accessTo('open', verifyDefault(launch))
  // A start from the source would use the folder of the default package.
  return accessTo('closed', { check: () => undefined, checkBeforeOpen: () => undefined })
}

/** Nobody waits in front of a desktop test or of a start from a terminal. */
const isSeen = ({ packaged, env }: StartLaunch): boolean => packaged && env[FIXTURE_MARK] !== '1'

/** Nobody may read the output any more, and that must not keep a process alive. */
function attempt(say: () => void): void {
  try {
    say()
  } catch {
    // What follows still runs, above all the end of the process.
  }
}
export const writeLine = (line: string, descriptor = 2): void =>
  attempt(() => writeSync(descriptor, line))

/** Reports in one line, and to the user in both languages. */
function tell(launch: StartLaunch, output: StartOutput, line: string, title: string, text: string) {
  attempt(() => output.write(`${line.replaceAll(/\s+/gu, ' ')}\n`))
  if (isSeen(launch)) attempt(() => output.showError(title, text))
}

/** Only before the database is open: later nobody can promise that the data has not changed. */
export function refuseStart(error: unknown, launch: StartLaunch, output: StartOutput): 'refused' {
  const { message, english } =
    error instanceof StartRefusal
      ? error
      : { message: '不能检查数据文件夹', english: 'The data folder could not be checked.' }
  // A developer needs the reason of the system. It can name a path, so a user does not get it.
  const reason = !isSeen(launch) && error instanceof Error ? error.message : message
  const name = isSeen(launch) ? 'TheRSS ' : '新界面'
  tell(
    ...([launch, output, `${name}没有启动：${reason}`] as const),
    'TheRSS 没有启动 / TheRSS did not start',
    `${message}。你的数据没有改变。\n\n${english} Your data has not changed.`
  )
  output.exit(1)
  return 'refused'
}

/**
 * Before Electron is ready. The notice page gets a new private folder for the data of Chromium,
 * which would else write into the real folder, although the page keeps nothing. This folder is
 * directly in the one of the system, whatever the environment says.
 */
export function guardStart(
  launch: StartLaunch,
  trial: TrialGuard | 'refused' | null,
  output: StartOutput,
  setSessionFolder: (folder: string) => void
): LibraryAccess | 'refused' {
  if (trial === 'refused') return 'refused'
  if (!launch.testPackage && !trial && refuseDevelopmentServer(launch.env, output)) return 'refused'
  try {
    const access = decideStart(launch, trial)
    if (access.kind === 'closed')
      setSessionFolder(mkdtempSync(join(checkTemporary(launch), 'therss-notice-')))
    return access
  } catch (error) {
    return refuseStart(error, launch, output)
  }
}

/**
 * One start for each folder. A second one ends before it opens the database, and the first one shows
 * its main window. False ends this start.
 */
export function holdLock(
  application: Pick<App, 'requestSingleInstanceLock'> & {
    on(event: 'second-instance', listener: () => void): unknown
  },
  output: TrialRefusalOutput,
  line: string,
  showWindow: () => void
): boolean {
  if (!application.requestSingleInstanceLock()) {
    attempt(() => output.write(`${line}\n`))
    output.exit(1)
    return false
  }
  application.on('second-instance', showWindow)
  return true
}

const STEPS = {
  open: ['打开数据库', 'opening the database'],
  migrate: ['更新数据库', 'updating the database'],
  finish: ['整理没有完成的记录', 'finishing the open records'],
  start: ['启动界面', 'starting the interface']
} as const

const reasonFor = (launch: StartLaunch, error: unknown): string =>
  isSeen(launch) || !(error instanceof Error) ? '' : `：${error.message}`

/**
 * After the database may be open. A change can be saved already, so the words promise nothing about
 * the data.
 */
function reportStart(
  step: keyof typeof STEPS,
  error: unknown,
  launch: StartLaunch,
  output: StartOutput
): void {
  const [chinese, english] = STEPS[step]
  const path = join(launch.userData, `${NAME}.sqlite`)
  const backups = join(launch.userData, 'backups')
  tell(
    ...([launch, output, `TheRSS 没有完成打开：${chinese}${reasonFor(launch, error)}`] as const),
    'TheRSS 没有完成打开 / TheRSS did not finish opening',
    `TheRSS 没有完成打开。失败的步骤：${chinese}。\n数据文件：${path}\n备份（如果有）：${backups}` +
      `\n\nTheRSS did not finish opening. The step that failed: ${english}.\n` +
      `Data file: ${path}\nBackups, if there are any: ${backups}`
  )
}

/** Reports and ends. Without this end the process would stay without a window and keep its lock. */
export function failStart(...failure: Parameters<typeof reportStart>): void {
  reportStart(...failure)
  failure[3].exit(1)
}

/** The application goes on without its main window. The next request makes a new one. */
export function reportWindow(error: unknown, launch: StartLaunch, output: StartOutput): void {
  tell(
    ...([launch, output, `TheRSS 没有打开窗口${reasonFor(launch, error)}`] as const),
    'TheRSS 没有打开窗口 / TheRSS did not open its window',
    'TheRSS 没有打开窗口，但仍在运行。请再点一次 Dock 图标，或再打开一次 TheRSS。\n\n' +
      'TheRSS did not open its window, but it is still running. ' +
      'Click its Dock icon again, or open TheRSS again.'
  )
}

export interface OpenedResearch {
  readonly database: Database.Database
  readonly repository: ResearchRepository
  readonly inboxStore: LlmWikiInboxStore
}

/**
 * Runs `start` when Electron is ready. A start that fails ends the application, but not when it is
 * decided that the application quits: then its window fails to load. A question that is still open
 * or that the user answered with a return is no such decision. With services, `end` first lets what
 * they have accepted come to its end.
 */
export function runStart(
  application: Pick<App, 'whenReady'>,
  start: () => Promise<void>,
  isQuitting: () => boolean,
  launch: StartLaunch,
  output: StartOutput,
  end = (report: () => void, exit: () => void): void => {
    report()
    exit()
  }
): void {
  void application
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      if (isQuitting()) return
      end(
        () => reportStart('start', error, launch, output),
        () => output.exit(1)
      )
    })
}

/**
 * Opens the database, updates its structure and ends the receipts that an earlier start left open.
 * Null ends the start. `acceptsSources` reports and ends the start itself.
 */
export function openResearch(
  launch: StartLaunch,
  acceptsSources: (repository: ResearchRepository) => boolean,
  output: StartOutput
): OpenedResearch | null {
  let step: keyof typeof STEPS = 'open'
  let database: Database.Database | null = null
  try {
    database = new Database(join(launch.userData, `${NAME}.sqlite`))
    // SQLite reads the file only now.
    database.pragma('schema_version')
    step = 'migrate'
    const repository = new ResearchRepository(database)
    if (!acceptsSources(repository)) {
      database.close()
      return null
    }
    step = 'finish'
    repository.reconcileInterruptedLlmWikiPromotions()
    const inboxStore = new LlmWikiInboxStore(database)
    inboxStore.reconcileInterruptedReceipts()
    return { database, repository, inboxStore }
  } catch (error) {
    database?.close()
    failStart(step, error, launch, output)
    return null
  }
}
