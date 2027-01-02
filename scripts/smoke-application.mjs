/**
 * What the checks of a packaged application share. Each step has a time limit, and so has the whole
 * check. At the end only the process that the check started itself is stopped. All temporary files
 * are in one new folder, and only this folder is removed, after the process has ended.
 */
import { spawnSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { env, stderr } from 'node:process'
import { userTemporaryFolder } from '../src/main/macSystem.ts'
import { withDeadline } from './native-smoke-step.mjs'

const STEP = 15_000
const LAUNCH = 30_000
const CLOSE = 10_000
const PASSED_ON = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'PATH', 'LANG']

/** No setting of the developer, no secret and no other folder reaches the application. */
export const cleanEnvironment = (variables, temporary) => ({
  ...Object.fromEntries(Object.entries(variables).filter(([name]) => PASSED_ON.includes(name))),
  TMPDIR: temporary
})

/**
 * `left` is the time that a step may still use. It throws when the total time is over. `within`
 * gives this time to the step, and does not start the step after the end.
 */
export function timeLimit(total) {
  const end = Date.now() + total
  const left = (step = STEP) => {
    const rest = end - Date.now()
    if (rest <= 0) throw new Error(`The total time of ${total} ms is over`)
    return Math.min(step, rest)
  }
  const within = async (label, run) => {
    const time = left()
    return withDeadline(run(time), time, label)
  }
  return { left, within }
}

/** The process may still use its folder, so the folder stays. */
export class StillRunning extends Error {}

/** Returns only after the process has ended. Gives the problem when it did not end by itself. */
export async function closeApplication(application, closeTime = CLOSE) {
  const child = application.process()
  const hasEnded = () => child.exitCode !== null || child.signalCode !== null
  const ended = new Promise((resolve) => (hasEnded() ? resolve() : child.once('exit', resolve)))
  try {
    const closing = application.close().then(() => ended)
    await withDeadline(closing, closeTime, 'Closing the application')
    return null
  } catch (error) {
    if (!hasEnded()) child.kill('SIGKILL')
    await withDeadline(ended, CLOSE, 'The end of the process').catch((cause) => {
      throw new StillRunning(`Process ${child.pid} did not end`, { cause })
    })
    return error
  }
}

/** Closes the application, then removes its folder, and only then reports how the closing failed. */
export async function closeAndRemove(application, folder, closeTime = CLOSE) {
  const problem = await closeApplication(application, closeTime).catch((error) => {
    stderr.write(`Kept, because a process may still use it: ${folder}\n`)
    throw error
  })
  await rm(folder, { recursive: true, force: true })
  if (problem) throw problem
}

/** After a failed start: throws the first problem, and keeps the sign that the process may run. */
export async function closeAfterFailure(problem, close) {
  const closing = await close().catch((error) => error)
  if (closing instanceof StillRunning)
    throw new StillRunning(`${problem.message ?? problem}. ${closing.message}`, { cause: problem })
  throw problem
}

/** Opens the application with `launch(timeout)`, and closes it also after a problem. */
export async function withWindow(limit, launch, run, closeTime = CLOSE) {
  const application = await launch(limit.left(LAUNCH))
  const problems = []
  let result
  try {
    result = await run(application)
  } catch (error) {
    problems.push(error)
  }
  const closing = await closeApplication(application, closeTime)
  if (closing) problems.push(closing)
  if (problems.length > 0) throw problems[0]
  return result
}

/** A new private folder for one check. */
export async function withFolder(parent, prefix, run) {
  const folder = await realpath(await mkdtemp(join(parent, prefix)))
  let isInUse = false
  try {
    return await run(folder)
  } catch (error) {
    isInUse = error instanceof StillRunning
    throw error
  } finally {
    if (isInUse) stderr.write(`Kept, because a process may still use it: ${folder}\n`)
    else await rm(folder, { recursive: true, force: true })
  }
}

/**
 * Gives one check a new folder in the temporary folder of the system, and Playwright. Playwright
 * finds its temporary folder when it is loaded, so it is loaded after the variables have changed.
 */
export const withPlaywright = (run) =>
  withFolder(userTemporaryFolder(), 'therss-check-', async (temporary) => {
    env.TMPDIR = temporary
    delete env.MAC_CHROMIUM_TMPDIR
    const { _electron: electron } = await import('@playwright/test')
    return run({ electron, temporary, environment: cleanEnvironment(env, temporary) })
  })

/** Runs a tool to its end. */
export function runCommand(limit, tool, args, variables = {}) {
  const { error, status, stdout, stderr } = spawnSync(tool, args, {
    encoding: 'utf8',
    env: variables,
    timeout: limit.left(),
    killSignal: 'SIGKILL'
  })
  if (error?.code === 'ETIMEDOUT') throw new Error(`${tool} did not finish in time`)
  if (error) throw error
  return { status, stdout, stderr }
}

/**
 * Asks for the service and the account together, as the application does. macOS compares both names
 * completely, so the entry of another application never matches. Electron adds ` Key` to the
 * account; seen on 2026-12-31. Without -g and -w the tool does not read the secret. It answers 44
 * when there is no entry.
 */
export function hasKeychainEntry(name, run) {
  const { status } = run('/usr/bin/security', [
    ...['find-generic-password', '-s', `${name} Safe Storage`, '-a', `${name} Key`]
  ])
  if (status !== 0 && status !== 44) throw new Error(`The keychain gave no answer: ${status}`)
  return status === 0
}
