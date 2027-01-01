import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { env, execPath, kill } from 'node:process'
import type { TrialRecord } from '../../scripts/trial-unified-ui.mjs'

export const REPOSITORY = resolve(import.meta.dirname, '../..')
const SCRIPT = join(REPOSITORY, 'scripts/trial-unified-ui.mjs')

/** Names that must never reach the build, the guard or the application. */
export const POLLUTED_NAMES = [
  'ELECTRON_RENDERER_URL',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_OVERRIDE_DIST_PATH',
  'NODE_OPTIONS',
  'GITHUB_TOKEN',
  'HF_TOKEN',
  'THERSS_GITHUB_TOKEN',
  'THERSS_DB_PATH',
  'THERSS_E2E_FIXTURES',
  'THERSS_E2E_READER_ENV_PATH'
] as const

export interface Sandbox {
  /** Real path of a private temporary directory, used as TMPDIR by the trial. */
  readonly temporary: string
  /** A folder with one marker file; nothing may read it as a vault or change it. */
  readonly marked: string
  readonly polluted: Record<string, string>
}

/** One digest over the relative path and bytes of every file. */
export async function treeDigest(root: string): Promise<string> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .sort()
  const hash = createHash('sha256')
  for (const file of files) {
    hash
      .update(`${file}\0`)
      .update(await readFile(join(root, file)))
      .update('\0')
  }
  return hash.digest('hex')
}

/** Runs a test with its own TMPDIR and a deliberately hostile environment. */
export async function withSandbox(run: (sandbox: Sandbox) => Promise<void>): Promise<void> {
  // Chromium puts a socket below TMPDIR and socket paths are short, so the name is short too.
  const base = await realpath(await mkdtemp(join(tmpdir(), 'trial-')))
  try {
    const temporary = join(base, 't')
    const marked = join(base, 'marked')
    const emptyDist = join(base, 'dist')
    for (const directory of [temporary, marked, emptyDist]) await mkdir(directory)
    await writeFile(join(marked, 'marker.txt'), 'must stay unchanged')
    const inherited = Object.entries(env).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
    await run({
      temporary,
      marked,
      polluted: {
        ...Object.fromEntries(inherited),
        TMPDIR: temporary,
        LC_TRIAL_TEST: 'kept',
        ELECTRON_RENDERER_URL: 'http://127.0.0.1:9/',
        ELECTRON_RUN_AS_NODE: '1',
        ELECTRON_OVERRIDE_DIST_PATH: emptyDist,
        NODE_OPTIONS: '--no-deprecation',
        GITHUB_TOKEN: 'fake-value',
        HF_TOKEN: 'fake-value',
        THERSS_GITHUB_TOKEN: 'fake-value',
        THERSS_DB_PATH: join(marked, 'other.sqlite'),
        THERSS_E2E_FIXTURES: '1',
        THERSS_E2E_READER_ENV_PATH: marked,
        THERSS_LLM_WIKI_PATH: marked
      }
    })
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

export interface CommandResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** Runs the real command line and waits until that process has ended. */
export function trialCommand(
  environment: Record<string, string>,
  ...args: readonly string[]
): Promise<CommandResult> {
  return new Promise((done) => {
    execFile(
      execPath,
      [SCRIPT, ...args],
      { env: environment, cwd: REPOSITORY, timeout: 60_000 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
        done({ code, stdout, stderr })
      }
    )
  })
}

export function processFields(pid: number, fields: string): Promise<string> {
  return new Promise((done) => {
    execFile('/bin/ps', ['-ww', '-o', fields, '-p', String(pid)], (_error, stdout) =>
      done(stdout.trim())
    )
  })
}

/** The command line followed by the environment of a process owned by the current user. */
export function processEnvironment(pid: number): Promise<string> {
  return new Promise((done, failed) => {
    execFile('/bin/ps', ['-Eww', '-o', 'command=', '-p', String(pid)], (error, stdout) =>
      error ? failed(new Error('ps failed')) : done(stdout)
    )
  })
}

export function isAlive(pid: number): boolean {
  try {
    kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function readRecord(directory: string): Promise<TrialRecord> {
  return JSON.parse(await readFile(join(directory, 'trial.json'), 'utf8')) as TrialRecord
}

/** Asks a trial that a failed test left open to quit. Only touches the recorded test process. */
export async function endTrial(sandbox: Sandbox, directory: string | undefined): Promise<void> {
  if (directory && existsSync(directory)) await trialCommand(sandbox.polluted, '--stop', directory)
}

/** A process owned by the test that ignores nothing and only waits. */
export async function idleProcess(...args: readonly string[]): Promise<ChildProcess> {
  const child = spawn(execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], {
    stdio: 'ignore'
  })
  await new Promise((done, failed) => child.once('spawn', done).once('error', failed))
  return child
}
