import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { App } from 'electron'
import { holdLock } from './defaultStart'
import {
  checkLinks,
  checkSessionFolder,
  decideLibraryAccess,
  folderSwitches,
  hasTrialMark,
  refuse,
  statOf
} from './libraryAccess'
import { bundleIdentifier } from './macSystem'
import { checkTemporary } from './temporaryRoot'

/** Everything that the start knows before Electron is ready. The checks read the rest themselves. */
export interface TestPackageStart {
  readonly packaged: boolean
  readonly env: Readonly<Record<string, string | undefined>>
  readonly argv: readonly string[]
  /** The name of the running application, which decides its folder and its keychain entry. */
  readonly name: string
  /** The packaged application code, with its `package.json`. */
  readonly appPath: string
  /** The executable. The `Info.plist` of the bundle is next to its folder. */
  readonly executable: string
  readonly appData: string
  readonly userData: string
  readonly sessionData: string
  /** The temporary folder of the system. */
  readonly temporary: string
}

/** A packaged application that passed every check of the test package. */
export interface TestPackage {
  /** The checked folder of its own data. */
  readonly userData: string
}

/** Written into the package by `scripts/package-test.mjs`. */
const NAME = 'therss-unified-test'
const MARK = 'unified-test'
const IDENTIFIER = 'dev.dtjgp.therss.unified-test'

interface PackageIdentity {
  /** The value of `therssPackage`; undefined when the field is absent. */
  readonly mark: unknown
  readonly name: unknown
  readonly identifier: string | null
}

function readOrNull<T>(read: () => T): T | null {
  try {
    return read()
  } catch {
    return null
  }
}

/** What cannot be read is no sign of the test package, but it also does not pass its check. */
function readIdentity({ appPath, executable }: TestPackageStart): PackageIdentity {
  const manifest = readOrNull(
    () => JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')) as Record<string, unknown>
  )
  return {
    mark: manifest?.therssPackage,
    name: manifest?.name,
    identifier: bundleIdentifier(join(dirname(dirname(executable)), 'Info.plist'))
  }
}

/**
 * Null for the default package and for every start from the source. Throws when the application has
 * a sign of the test package but does not pass its checks; then it must end, and never start as the
 * default package. Contract: M4_CONTRACT.md, section 12.
 */
export function checkTestPackage(start: TestPackageStart): TestPackage | null {
  if (!start.packaged) return null
  const { mark, name, identifier } = readIdentity(start)
  const hasSign =
    mark !== undefined || name === NAME || start.name === NAME || identifier === IDENTIFIER
  if (!hasSign) return null

  if (mark !== MARK) refuse('包内没有测试包的标记，或标记不符')
  if (name !== NAME) refuse('包内的名称不符')
  if (start.name !== NAME) refuse('应用的名称不符')
  if (identifier !== IDENTIFIER) refuse('应用标识不符，或不能读取')

  const { argv, env, userData } = start
  if (env.ELECTRON_RENDERER_URL !== undefined) refuse('只能加载构建后的页面')
  if (hasTrialMark(start)) refuse('测试包不能用于隔离试用')
  checkTemporary(start)

  const fixtures = env.THERSS_E2E_FIXTURES
  const isNormal = fixtures === undefined
  if (isNormal) {
    if (folderSwitches(argv).length > 0) refuse('正常启动不能使用 --user-data-dir')
    if (userData !== join(start.appData, NAME)) refuse('用户数据目录不是测试包的目录')
  } else if (fixtures !== '1') refuse('THERSS_E2E_FIXTURES 不是 1')
  checkSessionFolder(start)
  // Without `recursive` this fails when something is already there.
  if (isNormal && !statOf(userData)) mkdirSync(userData, { mode: 0o700 })
  const testPackage: TestPackage = { userData }
  // The conditions of the folder and its files. This looks at them and creates no file.
  decideLibraryAccess({ ...start, testPackage }, null)
  checkLinks(start)
  return testPackage
}

interface RefusalOutput {
  write(line: string): void
  exit(code: number): void
}

/** Reports a refused test package in one line and ends the process. */
export function guardTestPackage(
  start: TestPackageStart,
  output: RefusalOutput,
  check = checkTestPackage
): TestPackage | 'refused' | null {
  try {
    return check(start)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    output.write(`测试包没有启动：${reason.replaceAll(/\s+/gu, ' ')}\n`)
    output.exit(1)
    return 'refused'
  }
}

/**
 * The lock of the test package, see `holdLock`. The first start also gets a new private folder in the temporary folder that `checkTestPackage`
 * accepted. The local agent works there. The folder is removed at the end.
 */
export function holdSingleInstance(
  application: Pick<App, 'requestSingleInstanceLock' | 'setPath'> & {
    on(event: 'second-instance' | 'quit', listener: () => void): unknown
  },
  output: RefusalOutput,
  showWindow: () => void
): boolean {
  if (!holdLock(application, output, '测试包已经打开。', showWindow)) return false
  const temporary = mkdtempSync(join(realpathSync(tmpdir()), `${NAME}-`))
  application.setPath('temp', temporary)
  application.on('quit', () => rmSync(temporary, { recursive: true, force: true }))
  return true
}
