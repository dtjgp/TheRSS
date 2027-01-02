import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'node:process'
import Database from 'better-sqlite3'
import type { MessageBoxOptions } from 'electron'
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import {
  createTrial,
  electronExecutable,
  fillTrial,
  startProcess,
  type SpawnFunction,
  type Trial
} from '../../scripts/trial-unified-ui.mjs'
import {
  READER_STATE_TABLES,
  readReaderSettings,
  saveReaderSettings
} from '../../src/core/storage/readerStateStore'
import type { TrialControl } from '../../src/main/trial/control'
import { seedOnce } from '../../src/main/trial/seed'
import { closeRecorded, recordingStuck } from './stuck'
import { CLOCK, giveStartSize, loadedWindow, readyForKeys } from './unifiedApp'

/** Starts the unified interface with the simulated services of an isolated trial. */

export interface PreparedTrial extends Trial {
  /** Only for this test: the temporary folder and the home folder are in it. */
  readonly base: string
  readonly temporary: string
  readonly env: Record<string, string>
  readonly args: readonly string[]
}

/** Creates a complete trial. The caller removes `base`. */
export async function prepareTrial(): Promise<PreparedTrial> {
  // Chromium puts a socket below TMPDIR and socket paths are short, so the name is short too.
  const base = await realpath(await mkdtemp(join(tmpdir(), 'trial-')))
  const temporary = join(base, 't')
  const home = join(base, 'h')
  await mkdir(temporary)
  await mkdir(home)
  const trial = await createTrial({ temporary })
  await fillTrial(trial, { temporary })
  // Exactly the command and the variables of the trial script; only the home folder is another one.
  let start: { args: readonly string[]; env: Record<string, string> } | undefined
  startProcess('application', trial, {
    source: { ...env, HOME: home, TMPDIR: temporary },
    spawn: (_command, args, options) => {
      start = { args, env: options.env }
      return {} as ReturnType<SpawnFunction>
    }
  })
  return { ...trial, ...start!, base, temporary }
}

/** All options of a system message, as the application gave them. */
export type RecordedDialog = Readonly<MessageBoxOptions>

export interface OpenTrial {
  readonly trial: PreparedTrial
  readonly application: ElectronApplication
  readonly page: Page
  /** Calls the control object in the main process. */
  control<Name extends ControlMethod>(
    name: Name,
    ...args: Parameters<TrialControl[Name]>
  ): Promise<Awaited<ReturnType<TrialControl[Name]>>>
  /** Runs the real function of the application that ends in an intercepted call. */
  realCall(name: string): Promise<string>
  /** The button that every following system message returns. The first answer is 0 (cancel). */
  answerDialogs(response: number): Promise<void>
  dialogs(): Promise<readonly RecordedDialog[]>
}
type ControlMethod =
  'pause' | 'release' | 'answer' | 'calls' | 'waiting' | 'blocked' | 'opened' | 'shared'

interface MainProcess {
  therssTrial?: TrialControl
  therssDialogs?: { response: number; options: RecordedDialog[] }
}

export async function startTrial(trial: PreparedTrial): Promise<OpenTrial> {
  const application = await electron.launch({
    executablePath: electronExecutable(),
    args: [...trial.args, ...CLOCK],
    env: trial.env,
    colorScheme: null
  })
  try {
    await giveStartSize(application)
    const page = await loadedWindow(application)
    // Nothing is done before the simulated services and this very trial are confirmed.
    const id = await application.evaluate(() => (globalThis as MainProcess).therssTrial?.id)
    if (id !== trial.id) throw new Error('The simulated services of this trial are not active')
    await application.evaluate(({ dialog }) => {
      const state = { response: 0, options: [] as RecordedDialog[] }
      ;(globalThis as MainProcess).therssDialogs = state
      const record = async (...args: unknown[]) => {
        state.options.push({ ...(args.at(-1) as RecordedDialog) })
        return { response: state.response, checkboxChecked: false }
      }
      dialog.showMessageBox = record as typeof dialog.showMessageBox
      dialog.showOpenDialog = (async (...args: unknown[]) => {
        await record({ message: 'open-dialog', ...(args.at(-1) as object) })
        return { canceled: true, filePaths: [] }
      }) as typeof dialog.showOpenDialog
    })
    await readyForKeys(page)
    return {
      trial,
      application,
      page,
      control: (name, ...args) =>
        application.evaluate(
          (_electron, call) => {
            const control = (globalThis as MainProcess).therssTrial!
            return (control[call.name] as (...values: unknown[]) => never)(...call.args)
          },
          { name, args: args as unknown[] }
        ),
      realCall: (name) =>
        application.evaluate(async (_electron, call) => {
          try {
            await (globalThis as MainProcess).therssTrial!.realCalls[call]!()
            return 'not blocked'
          } catch (error) {
            return String(error)
          }
        }, name),
      answerDialogs: (response) =>
        application.evaluate((_electron, value) => {
          ;(globalThis as MainProcess).therssDialogs!.response = value
        }, response),
      dialogs: () => application.evaluate(() => (globalThis as MainProcess).therssDialogs!.options)
    }
  } catch (error) {
    await application.close()
    throw error
  }
}

/** The first data of a trial without the synthetic library, only with the settings of a trial. */
function leaveLibraryEmpty({ profile }: PreparedTrial): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    // The application adds the other tables when it starts.
    database.exec(READER_STATE_TABLES)
    seedOnce(database, () =>
      saveReaderSettings(database, { ...readReaderSettings(database), obsidian: true })
    )
  } finally {
    database.close()
  }
}

/**
 * Runs a test in a new trial and removes the trial afterwards. These tests make their own records
 * and count them, so the library starts empty. `startTrial` alone gives the trial of the user,
 * with its synthetic library.
 */
export async function withTrial(
  run: (open: OpenTrial) => Promise<void>,
  { library = false }: { readonly library?: boolean } = {}
): Promise<void> {
  const trial = await prepareTrial()
  try {
    if (!library) leaveLibraryEmpty(trial)
    const open = await startTrial(trial)
    try {
      await recordingStuck(open.application, open.page, () => run(open))
    } finally {
      await closeRecorded(open.application, open.page)
    }
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

export interface HeldTrial extends OpenTrial {
  /** From now on every call of the library is answered, also those that wait. */
  readonly releaseLibrary: () => Promise<void>
}

/**
 * The window opens the library with its first call. Here every such call waits before it reaches the
 * application, so a test sees the profile as it was before.
 */
export async function withHeldLibrary(run: (open: HeldTrial) => Promise<void>): Promise<void> {
  await withPrepared(async (trial) => {
    const script = join(trial.base, 'hold.cjs')
    await writeFile(
      script,
      `const { ipcMain } = require('electron')
const { handle } = ipcMain
const held = new Promise((release) => (globalThis.releaseLibrary = release))
ipcMain.handle = function (channel, listener) {
  if (!channel.startsWith('library:')) return handle.call(this, channel, listener)
  return handle.call(this, channel, async (...args) => {
    await held
    return listener(...args)
  })
}
`
    )
    const open = await startTrial({ ...trial, args: ['-r', script, ...trial.args] })
    const releaseLibrary = () =>
      open.application.evaluate(() =>
        (globalThis as unknown as { releaseLibrary: () => void }).releaseLibrary()
      )
    try {
      await run({ ...open, releaseLibrary })
    } finally {
      await open.application.close()
    }
  })
}

/** Every path below a folder with its kind and the digest of its content. */
export async function listing(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const lines = entries.map(async (entry) => {
    const path = join(entry.parentPath, entry.name)
    const digest = entry.isFile()
      ? createHash('sha256')
          .update(await readFile(path))
          .digest('hex')
      : ''
    return `${path.slice(root.length)} ${entry.isDirectory() ? 'folder' : 'file'} ${digest}`
  })
  return (await Promise.all(lines)).sort()
}

export interface Refusal {
  readonly code: number | null
  readonly stderr: string
}

/** Starts the application without a debugger and waits until it has ended by itself. */
export function startAndWait(
  trial: PreparedTrial,
  {
    env = {},
    args = trial.args
  }: { env?: Record<string, string | undefined>; args?: readonly string[] } = {}
): Promise<Refusal> {
  const environment = Object.fromEntries(
    Object.entries({ ...trial.env, ...env }).filter(([, value]) => value !== undefined)
  ) as Record<string, string>
  return new Promise((done, failed) => {
    const child = spawn(electronExecutable(), args, {
      env: environment,
      stdio: ['ignore', 'ignore', 'pipe']
    })
    let stderr = ''
    // Only this child is ended, and only when it did not refuse the start.
    const timer = setTimeout(() => {
      child.kill()
      failed(new Error(`The application did not end: ${stderr}`))
    }, 20_000)
    child.stderr.on('data', (data: Buffer) => (stderr += data.toString()))
    child.once('error', failed)
    child.once('close', (code) => {
      clearTimeout(timer)
      done({ code, stderr })
    })
  })
}

export function expectRefused({ code, stderr }: Refusal): void {
  expect(code).toBe(1)
  expect(stderr.match(/^试用没有启动：.+$/gmu)).toHaveLength(1)
}

export async function withPrepared(run: (trial: PreparedTrial) => Promise<void>): Promise<void> {
  const trial = await prepareTrial()
  try {
    await run(trial)
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
