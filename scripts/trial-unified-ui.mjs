import { Buffer } from 'node:buffer'
import { execFile, spawn as spawnProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import currentProcess, {
  argv,
  env as ownEnvironment,
  execPath,
  exit,
  getuid,
  kill,
  pid as ownPid,
  platform,
  stderr,
  stdout
} from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { userTemporaryFolder } from '../src/main/macSystem.ts'
import { writeSyntheticReports } from './synthetic-reader-reports.mjs'
import { writeSyntheticWikiVault } from './synthetic-wiki-vault.mjs'
import {
  folderIdentity,
  makeFolder,
  readRequests,
  readResult,
  removeFolder,
  removeReply,
  requestResult,
  sendResult
} from './trial-private-folders.mjs'
import { processInfo, profileProcesses, waitForHelpers } from './trial-processes.mjs'
import { sessionProblem, STAGE_PROBLEM, watchSession } from './trial-session.mjs'

/**
 * Opens the unified interface on a disposable profile and synthetic reports, never on personal
 * data. Processes are only signalled after the trial record, the owner and the complete command
 * line were checked. Contract: docs/audits/2026-12-27-unified-ui/M1_CONTRACT.md.
 */

const SCRIPT = realpathSync(fileURLToPath(import.meta.url))
const REPOSITORY = dirname(dirname(SCRIPT))
const PREFIX = 'therss-unified-trial-'
const RECORD = 'trial.json'
const MARKER = '.therss-trial'
const FOLDERS = ['profile', 'vault', 'stage']
const WINDOW_TIMEOUT = 30_000
const STOP_TIMEOUT = 10_000
/** Longer than the 5 seconds for the helpers, because the guard waits for the helpers before it deletes. */
const CLEANUP_TIMEOUT = 8_000
const REAPPEAR_TIME = 500
const LOG_TAIL_BYTES = 4_096
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const KEPT_VARIABLE =
  /^(?:PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_.*|__CF_USER_TEXT_ENCODING)$/u
const USAGE = `用法：
  npm run trial:unified [-- --keep]             在当前终端运行
  npm run trial:unified -- --detach [--keep]    打开独立窗口
  npm run trial:unified -- --status <目录>      查看状态
  npm run trial:unified -- --stop <目录>        结束试用`

const run = promisify(execFile)
const note = (message) => stderr.write(`${message}\n`)
const report = (value) => stdout.write(`${JSON.stringify(value)}\n`)

export function parseArguments(args) {
  const invalid = (reason) => new Error(`${reason}\n${USAGE}`)
  const [first, second] = args
  if (first === '--status' || first === '--stop' || first === '--guard') {
    if (args.length !== 2 || !second || second.startsWith('--'))
      throw invalid(`${first} 需要且只需要一个目录`)
    return { command: first.slice(2), directory: second }
  }
  const flags = new Set(args)
  if (flags.size !== args.length) throw invalid('参数重复')
  for (const flag of flags)
    if (!['--detach', '--keep', '--no-build'].includes(flag)) throw invalid(`不支持的参数：${flag}`)
  return {
    command: flags.has('--detach') ? 'detach' : 'run',
    keep: flags.has('--keep'),
    build: !flags.has('--no-build')
  }
}

/** Keeps a short list of variables instead of removing known bad ones, so nothing is overlooked. */
export function allowedEnvironment(source) {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name, value]) => KEPT_VARIABLE.test(name) && value !== undefined
    )
  )
}

/** The Electron of this repository. Its package reads the override variable, so that goes first. */
export function electronExecutable(source = ownEnvironment) {
  delete source.ELECTRON_OVERRIDE_DIST_PATH
  delete ownEnvironment.ELECTRON_OVERRIDE_DIST_PATH
  const executable = realpathSync(createRequire(import.meta.url)('electron'))
  if (!executable.startsWith(join(REPOSITORY, 'node_modules', 'electron') + sep))
    throw new Error('Electron 不在本仓库的 node_modules/electron/ 内')
  return executable
}

function applicationCommand(trial) {
  return [
    electronExecutable(),
    `--user-data-dir=${trial.profile}`,
    REPOSITORY,
    `--therss-trial-id=${trial.id}`
  ]
}

/** The only place that starts the build, the guard and the application. */
export function startProcess(
  role,
  trial,
  { spawn = spawnProcess, source = ownEnvironment, log = 'ignore' } = {}
) {
  const env = allowedEnvironment(source)
  const options = { cwd: REPOSITORY, env, detached: role === 'guard', stdio: ['ignore', log, log] }
  if (role === 'build') return spawn('npm', ['run', 'build'], options)
  if (role === 'guard') return spawn(execPath, [SCRIPT, '--guard', trial.directory], options)
  const [command, ...args] = applicationCommand(trial)
  // The application then uses simulated services only, or refuses to start.
  env.THERSS_TRIAL_FIXTURES = '1'
  env.THERSS_LLM_WIKI_PATH = trial.vault
  return spawn(command, args, options)
}

function describe({ directory, id, log, keep }) {
  return {
    directory,
    id,
    log,
    keep,
    profile: join(directory, 'profile'),
    vault: join(directory, 'vault'),
    stage: join(directory, 'stage')
  }
}

function isRecord(value) {
  if (typeof value !== 'object' || value === null) return false
  const { version, id, state, directory, inode, folderIdentities, log, keep } = value
  const { pid, guardPid, command, sessionRecord, problem } = value
  const isPid = (candidate) => Number.isSafeInteger(candidate) && candidate > 0
  return (
    version === 1 &&
    typeof id === 'string' &&
    UUID.test(id) &&
    typeof directory === 'string' &&
    typeof inode === 'string' &&
    (folderIdentities === undefined ||
      FOLDERS.every((name) => typeof folderIdentities?.[name] === 'string')) &&
    log === join(directory, 'trial.log') &&
    typeof keep === 'boolean' &&
    (sessionRecord === undefined || sessionRecord === true) &&
    (problem === undefined || typeof problem === 'string') &&
    (guardPid === undefined || isPid(guardPid)) &&
    (state === 'prepared' ||
      ((state === 'running' || state === 'exited') &&
        isPid(pid) &&
        Array.isArray(command) &&
        command.length === 4 &&
        command.every((part) => typeof part === 'string') &&
        command[1] === `--user-data-dir=${join(directory, 'profile')}` &&
        command[3] === `--therss-trial-id=${id}`))
  )
}

/** Identifies the folder itself, not only its path. Null when nothing is there. */
async function inodeOf(path) {
  const stat = await lstat(path, { bigint: true }).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  return stat && String(stat.ino)
}

/** Checks that `directory` is one of our trials before anything in it is used or removed. */
async function readTrial(directory, { temporary = tmpdir() } = {}) {
  if (!isAbsolute(directory)) throw new Error('核对失败：目录必须是绝对路径')
  const actual = await realpath(directory).catch(() => null)
  if (actual === null) throw new Error('核对失败：目录不存在')
  if (actual !== directory) throw new Error('核对失败：目录不是真实路径，可能是符号链接')
  if (!basename(directory).startsWith(PREFIX))
    throw new Error(`核对失败：目录名称不以 ${PREFIX} 开头`)
  if (dirname(directory) !== (await realpath(temporary)))
    throw new Error('核对失败：目录不在系统临时目录中')
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.uid !== getuid()) throw new Error('核对失败：目录不属于当前用户')
  const record = await parseRecord(directory)
  if (record.directory !== directory) throw new Error(`核对失败：${RECORD} 中的目录不符`)
  // A copy of the record in another folder names the right path, but not the same folder.
  if (record.inode !== (await inodeOf(directory))) throw new Error('核对失败：目录已被替换')
  return record
}

async function parseRecord(directory) {
  const path = join(directory, RECORD)
  const recordStat = await lstat(path).catch(() => null)
  if (!recordStat?.isFile()) throw new Error(`核对失败：${RECORD} 不存在或不是普通文件`)
  let record
  try {
    record = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    throw new Error(`核对失败：${RECORD} 已损坏`)
  }
  if (!isRecord(record)) throw new Error(`核对失败：${RECORD} 格式不正确`)
  return record
}

async function writeRecord(record) {
  const path = join(record.directory, RECORD)
  const next = `${path}.${randomUUID()}`
  await writeFile(next, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  await rename(next, path)
}

export async function createTrial({ temporary = tmpdir(), keep = false } = {}) {
  // The system temporary directory is a symbolic link on macOS; the reader refuses such paths.
  const parent = await realpath(temporary)
  // TMPDIR can name any folder, also the one of the real data. The system says which one is right.
  const root = userTemporaryFolder()
  if (parent !== root && !parent.startsWith(root + sep))
    throw new Error('临时目录不在系统给当前用户的临时目录中，没有建立试用目录')
  const directory = await realpath(await mkdtemp(join(parent, PREFIX)))
  // An existing folder is not accepted, and each identity is taken directly after the folder is
  // made. The application starts only with exactly these folders.
  const folderIdentities = {}
  for (const name of FOLDERS) {
    const path = join(directory, name)
    await mkdir(path, { mode: 0o700 })
    folderIdentities[name] = await folderIdentity(path)
  }
  const record = {
    version: 1,
    id: randomUUID(),
    state: 'prepared',
    directory,
    inode: await inodeOf(directory),
    folderIdentities,
    // The application records its folder for Chromium; without this record nothing is deleted.
    sessionRecord: true,
    log: join(directory, 'trial.log'),
    keep
  }
  await writeRecord(record)
  return describe(record)
}

/** Run before the reports are written and again before the application starts. */
async function checkFolders(trial, options) {
  const record = await readTrial(trial.directory, options)
  if (record.id !== trial.id) throw new Error('路径检查失败：试用编号不符')
  for (const name of FOLDERS) {
    const path = join(trial.directory, name)
    const stat = await lstat(path).catch(() => null)
    if (!stat?.isDirectory() || trial[name] !== path || (await realpath(path)) !== path)
      throw new Error(`路径检查失败：${name} 不是试用目录内的真实文件夹`)
    if ((await folderIdentity(path)) !== record.folderIdentities?.[name])
      throw new Error(`路径检查失败：${name} 已被替换`)
  }
  return record
}

export async function fillTrial(trial, options = {}) {
  await checkFolders(trial, options)
  await writeSyntheticReports(trial.vault, {
    longEdition: true,
    runStates: true,
    weeklyHistory: true
  })
  await writeSyntheticWikiVault(trial.vault)
  // The application writes only to a folder that has this mark.
  await writeFile(join(trial.vault, MARKER), trial.id, { flag: 'wx', mode: 0o600 })
}

/**
 * The application writes to `stage` while the trial runs, so another folder there is not deleted.
 * A trial of an earlier script has neither the folder nor its identity.
 */
async function checkStage(directory, record, session) {
  const { folderIdentities } = record
  const problem = await sessionProblem(directory, record, session)
  if (problem) throw new Error(`核对失败：${problem}`)
  // A link or a file is as wrong as another folder.
  const identity = await folderIdentity(join(directory, 'stage')).catch((error) =>
    error.code === 'ENOENT' ? undefined : null
  )
  if (identity !== folderIdentities?.stage) throw new Error('核对失败：stage 已被替换或移走')
}

/**
 * Deletes a trial once, after its processes have ended. Until then the folder and its record stay,
 * because a helper of a killed application can still write to the profile. After the last check of
 * the path, the folder moves in one step to a new private place, where nothing else can take its
 * name. Only what arrived there is checked and deleted; if it is something else, it stays there.
 * It does not move back, because the old path can have new content. Links are not followed.
 */
export async function removeTrial(
  directory,
  id,
  { findHelpers = profileProcesses, ...options } = {}
) {
  const check = async () => {
    if ((await readTrial(directory, options)).id !== id) throw new Error('核对失败：试用编号不符')
  }
  await check()
  await waitForHelpers(join(directory, 'profile'), findHelpers)
  await check()
  // Checked again after the move. A trial with a problem does not even move; only another stage is
  // found after it.
  const problem = await sessionProblem(directory, await parseRecord(directory), options.session)
  if (problem && problem !== STAGE_PROBLEM) throw new Error(`核对失败：${problem}`)
  const identity = await folderIdentity(directory)
  const place = await makeFolder(dirname(directory), `${PREFIX}delete-`)
  const moved = join(place.path, 'trial')
  const removePlace = async () => {
    const problem = await removeFolder(place)
    if (problem) note(problem)
  }
  try {
    await rename(directory, moved)
  } catch (error) {
    await removePlace()
    throw error
  }
  try {
    if ((await folderIdentity(moved)) !== identity) throw new Error('核对失败：目录已被替换')
    const record = await parseRecord(moved)
    if (
      record.id !== id ||
      record.directory !== directory ||
      !identity.endsWith(`:${record.inode}`)
    )
      throw new Error('核对失败：试用记录已改变')
    await checkStage(moved, record, options.session)
    // The only deletion of a folder with its content: nothing waits between the check and this.
    await rm(moved, { recursive: true })
  } catch (error) {
    throw new Error(`${error.message}；现在位于：${moved}`, { cause: error })
  }
  await removePlace()
}

/** Whatever appears at the path of a deleted trial is not ours, so it is only reported. */
async function reportReappeared(directory) {
  if (await waitUntil(() => existsSync(directory), REAPPEAR_TIME))
    note(`同一位置现在有其他内容，没有删除：${directory}`)
}

/** Removes the trial, or says where it is when it must stay or could not be verified. */
async function finishTrial(trial, options, problem = null) {
  const kept = (message) => {
    note(message)
    return { removed: false, message }
  }
  if (problem) return kept(`试用目录没有删除：${trial.directory}（核对失败：${problem}）`)
  if (trial.keep) return kept(`试用目录已保留：${trial.directory}`)
  try {
    await removeTrial(trial.directory, trial.id, options)
  } catch (error) {
    return kept(`试用目录没有删除：${trial.directory}（${error.message}）`)
  }
  note('试用目录已删除。')
  await reportReappeared(trial.directory)
  return { removed: true, message: '' }
}

/**
 * Verifies a trial and its recorded process. Any mismatch throws; an ended process does not.
 * `expected` is the record of an earlier check that must still describe the same process.
 */
export async function inspectTrial(directory, { expected, ...options } = {}) {
  const record = await readTrial(directory, options)
  if (expected && (record.id !== expected.id || record.pid !== expected.pid))
    throw new Error('核对失败：试用记录已改变')
  if (record.state !== 'running')
    return { record, process: record.state === 'exited' ? 'exited' : 'not-started' }
  // The record is only a file. The command it names must be the one that this script starts.
  const command = applicationCommand(describe(record))
  if (record.command.some((part, index) => part !== command[index]))
    throw new Error('核对失败：记录的命令不是本仓库启动试用的命令')
  const info = await processInfo(record.pid)
  if (!info) return { record, process: 'exited' }
  if (info.uid !== getuid()) throw new Error('核对失败：记录的进程不属于当前用户')
  if (info.command !== command.join(' ')) throw new Error('核对失败：记录的进程参数与本次试用不同')
  return { record, process: 'running' }
}

const WINDOW_QUERY = `
ObjC.import('CoreGraphics')
function run(argv) {
  // 17 = on-screen windows only, without desktop elements.
  const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))
  for (let index = 0; index < list.count; index += 1) {
    const entry = list.objectAtIndex(index)
    const read = (key) => ObjC.deepUnwrap(entry.objectForKey(key))
    if (read('kCGWindowOwnerPID') !== Number(argv[0])) continue
    if (read('kCGWindowLayer') !== 0 || !(read('kCGWindowAlpha') > 0)) continue
    const { X, Y, Width, Height } = read('kCGWindowBounds')
    const bounds = { x: X, y: Y, width: Width, height: Height }
    return JSON.stringify({ windowId: read('kCGWindowNumber'), bounds })
  }
  return 'null'
}`

/** The on-screen window of one process. Titles and contents are never read. */
async function findProcessWindow(pid) {
  const { stdout: output } = await run(
    '/usr/bin/osascript',
    ['-l', 'JavaScript', '-e', WINDOW_QUERY, String(pid)],
    { env: allowedEnvironment(ownEnvironment), timeout: 10_000 }
  )
  return JSON.parse(output)
}

function ended(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(child.exitCode)
  return new Promise((done, failed) => {
    child.once('exit', (code) => done(code))
    child.once('error', failed)
  })
}

async function buildApplication(build) {
  if (build) {
    note('正在构建应用……')
    // Build output goes to stderr, so stdout carries only the JSON result.
    if ((await ended(startProcess('build', null, { log: 2 }))) !== 0)
      throw new Error('构建失败，没有启动试用')
  } else note('没有重新构建，使用 out/ 中现有的文件。--no-build 只供自动测试使用。')
  if (!existsSync(join(REPOSITORY, 'out/renderer/unified.html')))
    throw new Error('缺少 out/renderer/unified.html，没有启动试用')
}

async function listLeftovers(options = {}) {
  const temporary = await realpath(options.temporary ?? tmpdir())
  for (const name of await readdir(temporary)) {
    if (!name.startsWith(PREFIX)) continue
    const directory = join(temporary, name)
    const state = await inspectTrial(directory, options).then(
      (inspected) => inspected.process,
      () => 'unknown'
    )
    if (state !== 'running') note(`发现遗留的试用目录，没有自动删除：${directory}`)
  }
}

/** Cleans up after a guard that ended before it could, but never under a running application. */
export async function discardTrial(trial, options) {
  if (!existsSync(trial.directory)) return
  const { process: state, record } = await inspectTrial(trial.directory, options).catch(() => ({
    process: 'unknown'
  }))
  if (state === 'running') note(`应用仍在运行，试用目录没有删除：${trial.directory}`)
  else if (state === 'unknown')
    note(`无法确认应用是否已经退出，试用目录没有删除：${trial.directory}`)
  else {
    // Only the guard knew the folder for Chromium and how the application ended.
    const started = state === 'exited'
    const problem = started ? await sessionProblem(trial.directory, record, null) : null
    await finishTrial(trial, options, record.problem ?? problem)
  }
}

async function prepareTrial(options) {
  const trial = await createTrial(options)
  try {
    await fillTrial(trial, options)
  } catch (error) {
    await finishTrial({ ...trial, keep: false }, options)
    throw error
  }
  return trial
}

/**
 * Starts the application, waits until it has ended, and passes on a request to quit. A result, also
 * one with an `error`, means that the cleanup is finished: the trial is deleted or stays on purpose.
 * An exception means that there was no cleanup.
 */
async function superviseTrial(directory, options = {}) {
  const trial = describe(await readTrial(directory, options))
  const record = await checkFolders(trial, options)
  if (record.state !== 'prepared') throw new Error('这个试用目录已经启动过')
  const log = openSync(trial.log, 'a+', 0o600)
  let child
  let session
  let problem = null
  let quitting = false
  const quit = () => {
    quitting = true
    child?.kill('SIGTERM')
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  for (const signal of signals) currentProcess.on(signal, quit)
  /** Of all signals, only SIGTERM is a request to quit. After another one nothing is certain. */
  const checkEnd = async () => {
    session.stop()
    const signal = child.signalCode
    problem =
      signal && signal !== 'SIGTERM'
        ? `应用被信号 ${signal} 结束`
        : await sessionProblem(directory, record, session.session)
    // `removeTrial` moves such a trial to its private place before it finds this.
    if (problem === STAGE_PROBLEM && !trial.keep) problem = null
  }
  try {
    child = startProcess('application', trial, { log })
    session = watchSession(directory, record)
    const exited = ended(child)
    // Handled below; this keeps an early failure from ending the guard before cleanup.
    exited.catch(() => undefined)
    if (child.pid) {
      const running = {
        ...record,
        state: 'running',
        guardPid: ownPid,
        pid: child.pid,
        command: applicationCommand(trial)
      }
      try {
        await replaceRecord(record, running, options)
      } catch (error) {
        quit()
        await exited
        await checkEnd()
        throw error
      }
      if (quitting) quit()
      const code = await exited
      await checkEnd()
      if (trial.keep || problem) problem = await recordEnd(running, problem, options)
      return { code, quitting, tail: logTail(log), error: null, problem }
    }
    return { code: await exited, quitting, tail: '', error: null, problem }
  } catch (error) {
    return { code: null, quitting, tail: '', error, problem }
  } finally {
    session?.stop()
    closeSync(log)
    // The handlers stay until the end, so that a second request cannot interrupt the cleanup.
    const replies = await readRequests(trial.directory)
    const known = { ...options, session: session?.session ?? null }
    await sendResult(replies, record, await finishTrial(trial, known, problem))
    for (const signal of signals) currentProcess.off(signal, quit)
  }
}

/** Writes only over the record that this guard knows. Another trial can be at the same path now. */
async function replaceRecord(known, next, options) {
  const current = await readTrial(known.directory, options)
  for (const name of ['id', 'inode', 'pid', 'guardPid', 'state'])
    if (current[name] !== known[name]) throw new Error('核对失败：试用记录已改变')
  await writeRecord(next)
}

/** For a trial that stays. Returns the problem, also when the record could not be written. */
async function recordEnd(running, problem, options) {
  const end = { ...running, state: 'exited', ...(problem && { problem }) }
  try {
    await replaceRecord(running, end, options)
    return problem
  } catch (error) {
    note(`没有写入试用记录：${running.directory}（${error.message}）`)
    return problem ?? '试用记录已改变'
  }
}

/** The end of a log through its open descriptor, which still works after the guard removed it. */
function logTail(descriptor) {
  const { size } = fstatSync(descriptor)
  const buffer = Buffer.alloc(Math.min(size, LOG_TAIL_BYTES))
  readSync(descriptor, buffer, 0, buffer.length, size - buffer.length)
  return buffer.toString('utf8').trim()
}

/** Starts the guard in its own session and returns once the window is on screen. */
export async function detachTrial({
  temporary = tmpdir(),
  keep = false,
  source = ownEnvironment,
  findWindow = findProcessWindow,
  timeout = WINDOW_TIMEOUT
} = {}) {
  const options = { temporary, keep }
  const trial = await prepareTrial(options)
  const log = openSync(trial.log, 'a+', 0o600)
  let guard
  let guardEnd
  let interrupted = false
  const interrupt = () => (interrupted = true)
  currentProcess.on('SIGINT', interrupt)
  currentProcess.on('SIGTERM', interrupt)
  try {
    guard = startProcess('guard', trial, { source, log })
    guard.unref()
    // The guard returns 0 only after its cleanup, whether it deleted the trial or kept it.
    guardEnd = ended(guard).then(
      (code) => (code === 0 ? 'handled' : 'failed'),
      () => 'failed'
    )
    const deadline = Date.now() + timeout
    while (Date.now() < deadline && !interrupted) {
      if (guard.exitCode !== null || guard.signalCode !== null) break
      const inspected = await inspectTrial(trial.directory, options).catch(() => null)
      if (inspected?.process === 'exited') break
      if (inspected?.process === 'running') {
        const { pid } = inspected.record
        const window = await findWindow(pid)
        if (window)
          return {
            state: 'window-visible',
            pid,
            windowId: window.windowId,
            bounds: window.bounds,
            directory: trial.directory,
            log: trial.log
          }
      }
      await sleep(200)
    }
    const late = Date.now() >= deadline
    const reason = interrupted
      ? '启动已中断'
      : late
        ? `窗口在 ${timeout / 1000} 秒内没有出现`
        : '应用提前退出'
    throw new Error(reason)
  } catch (error) {
    // The guard is our own child, so its PID cannot have been reused before it is reaped.
    if (guard && guard.exitCode === null && guard.signalCode === null) guard.kill('SIGTERM')
    const result = guardEnd
      ? await Promise.race([guardEnd, sleep(STOP_TIMEOUT + CLEANUP_TIMEOUT, 'timeout')])
      : 'failed'
    if (result === 'timeout') note(`应用没有退出，试用目录仍在：${trial.directory}`)
    else if (result === 'failed') await discardTrial(trial, options)
    else if (existsSync(trial.directory))
      note(
        keep
          ? `试用目录已保留：${trial.directory}`
          : `守护进程没有删除：${trial.directory}（原因见日志末尾）`
      )
    throw new Error(`${error.message}\n日志末尾：\n${logTail(log)}`, { cause: error })
  } finally {
    currentProcess.off('SIGINT', interrupt)
    currentProcess.off('SIGTERM', interrupt)
    closeSync(log)
  }
}

async function showStatus(directory) {
  const { record, process } = await inspectTrial(directory)
  const running = process === 'running'
  const window = running ? await findProcessWindow(record.pid) : null
  report({
    state: window ? 'window-visible' : running ? 'window-hidden' : process,
    running,
    visible: window !== null,
    pid: record.pid ?? null,
    windowId: window?.windowId ?? null,
    bounds: window?.bounds ?? null,
    directory,
    log: record.log
  })
  return window ? 0 : 1
}

async function waitUntil(condition, timeout) {
  const deadline = Date.now() + timeout
  while (!(await condition())) {
    if (Date.now() >= deadline) return false
    await sleep(100)
  }
  return true
}

async function stopTrial(directory) {
  const { record, process } = await inspectTrial(directory)
  if (process !== 'running') {
    note(process === 'exited' ? '应用已经退出，没有发送信号。' : '应用还没有启动，没有发送信号。')
    if (existsSync(directory)) note(`试用目录仍在：${directory}`)
    const problem = record.problem ?? (await sessionProblem(directory, record))
    if (problem) note(`核对失败：${problem}`)
    report({ state: process === 'exited' ? 'already-exited' : process, directory })
    return process === 'exited' && !problem ? 0 : 1
  }
  const reply = record.keep ? null : await requestResult(directory)
  try {
    return await stopApplication(record, reply)
  } finally {
    const problem = reply && (await removeReply(reply, record))
    if (problem) note(problem)
  }
}

/** The guard writes how the application of a kept trial ended. Returns the problem, or null. */
async function waitForEnd({ directory, id }) {
  let end = null
  await waitUntil(async () => {
    end = await readTrial(directory).catch(() => null)
    return end?.id === id && end.state === 'exited'
  }, CLEANUP_TIMEOUT)
  return end?.state === 'exited' ? (end.problem ?? null) : '守护进程没有给出结果'
}

async function stopApplication(checked, reply) {
  const { directory } = checked
  // The application compares the folder itself when it gets the signal. This is only the report.
  let problem = await sessionProblem(directory, checked)
  if (problem) note(`核对失败：${problem}。试用目录会保留。`)
  // Check again immediately before the signal: the process may have ended in the meantime.
  const { record, process } = await inspectTrial(directory, { expected: checked })
  if (process === 'running') kill(record.pid, 'SIGTERM')
  const command = record.command.join(' ')
  const gone = async () => (await processInfo(record.pid))?.command !== command
  if (!(await waitUntil(gone, STOP_TIMEOUT))) {
    note('应用在 10 秒内没有退出。没有强制结束，试用目录仍在。')
    report({ state: 'still-running', pid: record.pid, directory })
    return 1
  }
  // Only the guard knows what it deleted. The path does not show it: a folder can also be moved.
  let result = null
  if (reply)
    await waitUntil(
      async () => (result = await readResult(reply, record)) !== null,
      CLEANUP_TIMEOUT
    )
  else if (record.keep && record.sessionRecord) problem ??= await waitForEnd(record)
  if (!result?.removed) problem ??= await sessionProblem(directory, record)
  const removed = result?.removed === true && !problem
  report({ state: 'stopped', pid: record.pid, directory, removed })
  if (record.keep) note(`试用目录已保留：${directory}${problem ? `（核对失败：${problem}）` : ''}`)
  else if (removed) await reportReappeared(directory)
  else {
    const place = existsSync(directory) ? '这个位置仍有内容' : '这个位置现在没有内容'
    note(`应用已退出，但没有确认删除试用目录：${directory}`)
    note(result?.message ?? `守护进程没有给出结果，它可能来自旧版本的脚本。${place}。`)
  }
  return (record.keep && !problem) || removed ? 0 : 1
}

async function main(args) {
  if (platform !== 'darwin') {
    note('隔离试用只支持 macOS，因为它使用 macOS 的窗口列表和进程信息。')
    return 1
  }
  const parsed = parseArguments(args)
  if (parsed.command === 'status') return showStatus(parsed.directory)
  if (parsed.command === 'stop') return stopTrial(parsed.directory)
  if (parsed.command === 'guard') {
    const { error } = await superviseTrial(parsed.directory)
    if (error) note(error.message)
    return 0
  }
  await listLeftovers()
  await buildApplication(parsed.build)
  if (parsed.command === 'detach') {
    report(await detachTrial({ keep: parsed.keep }))
    return 0
  }
  const trial = await prepareTrial({ keep: parsed.keep })
  note(`试用目录：${trial.directory}\n日志：${trial.log}\n用 ⌘Q 或 Ctrl-C 结束试用。`)
  const ran = await superviseTrial(trial.directory).catch(async (error) => {
    await discardTrial(trial)
    throw error
  })
  if (ran.error) throw ran.error
  const { code, quitting, tail, problem } = ran
  if (!problem && (code === 0 || quitting)) return 0
  note(`应用异常退出，退出码 ${code}。日志末尾：\n${tail}`)
  return 1
}

if (argv[1] && realpathSync(argv[1]) === SCRIPT) {
  main(argv.slice(2)).then(
    (code) => exit(code),
    (error) => {
      note(error.message)
      exit(2)
    }
  )
}
