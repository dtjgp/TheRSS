/**
 * The checks of the packages that show windows, in one run. It is only for a time that the user has
 * agreed to, after both packages were made from the final commit, and from any folder:
 *
 *   /usr/bin/env -u NODE_DEBUG -u NODE_DEBUG_NATIVE THERSS_TEST_WINDOWS=visible node scripts/run-visible-checks.mjs --expect=<fingerprint>
 *
 * It takes the shared lock, or stops. A failed required check ends the run and gives the run its
 * exit code. A failed recommended check is only reported. No check should lead to a question of the
 * system: when one appears, do not answer it, and press Ctrl-C.
 */
import { spawn } from 'node:child_process'
import { lstat, mkdir, rmdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process, { arch, argv, env, execPath } from 'node:process'
import { userTemporaryFolder } from '../src/main/macSystem.ts'
import { withUnchangedPackage } from './checked-package.mjs'

const project = resolve(import.meta.dirname, '..')
const LOCK = '/private/tmp/therss-m2-e2e.lock'

/** With these, this Node itself can print the variables that it passes on. It reads them at its start. */
const DEBUGGING = ['NODE_DEBUG', 'NODE_DEBUG_NATIVE']

/** An inherited setting could choose another program, folder or keychain, or show other windows. */
const INHERITED =
  /^(?:THERSS_|ELECTRON_|PLAYWRIGHT_|PW_|PWDEBUG|PWTEST|NODE_|DYLD_|npm_config_|MAC_CHROMIUM_|(?:TMPDIR|TMP|TEMP)$)/iu

/**
 * The variables for the checks, and the names of those that were removed. The checks make their
 * folders only in the temporary folder that the system names. Without its answer nothing starts.
 */
export function checkEnvironment(variables, askTemporary = userTemporaryFolder) {
  const temporary = askTemporary()
  const removed = Object.keys(variables).filter(
    (name) => INHERITED.test(name) && name !== 'THERSS_TEST_WINDOWS'
  )
  const kept = Object.entries(variables).filter(([name]) => !removed.includes(name))
  return {
    variables: { ...Object.fromEntries(kept), TMPDIR: temporary },
    removed: removed.sort()
  }
}

/** In this order. The first two are required before an installation. */
export function visibleChecks({ bundle, expected }) {
  const script = (name) => join(project, 'scripts', name)
  return [
    { name: 'smoke:package', required: true, args: [script('smoke-packaged-app.mjs')] },
    {
      name: 'fsat',
      required: true,
      args: [script('smoke-reader-fsat-package.mjs'), `--package=${bundle}`, `--expect=${expected}`]
    },
    {
      name: 'smoke:test-package profile',
      required: false,
      args: [script('smoke-test-package.mjs'), 'profile']
    }
  ]
}

/** Runs one check to its end. A check that a signal ended has failed. */
export function runCheck({ args, signal }, variables) {
  return new Promise((done, fail) => {
    signal?.throwIfAborted()
    const child = spawn(execPath, args, { cwd: project, env: variables, stdio: 'inherit' })
    const stop = () => child.kill('SIGTERM')
    signal?.addEventListener('abort', stop, { once: true })
    child.once('error', fail)
    child.once('exit', (code) => {
      signal?.removeEventListener('abort', stop)
      done(code ?? 1)
    })
  })
}

/** Takes the lock or starts nothing, and returns only the lock that it took itself. */
export async function withLock(lock, run) {
  try {
    await mkdir(lock)
  } catch (error) {
    throw new Error(`The shared lock was not taken, and nothing was started: ${lock}`, {
      cause: error
    })
  }
  const look = () => lstat(lock, { bigint: true })
  const own = await look()
  const release = async () => {
    const now = await look().catch(() => null)
    if (now?.dev !== own.dev || now.ino !== own.ino)
      throw new Error(`The shared lock is not the one of this run any more, and stays: ${lock}`)
    await rmdir(lock)
  }
  let result
  try {
    result = await run()
  } catch (error) {
    await release().catch((problem) => {
      throw new AggregateError([error, problem], `${error.message}\n${problem.message}`)
    })
    throw error
  }
  await release()
  return result
}

/** The exit code of the run: the one of the required check that failed, 130 after a stop, or 0. */
export async function runVisibleChecks(given) {
  const { lock, bundle, expected, checks, report, run, signal } = given
  const runAll = async () => {
    for (const check of checks) {
      if (signal.aborted) return 130
      const code = await run(check)
      report(`exit ${code}  ${check.name} (${check.required ? 'required' : 'recommended'})`)
      if (code !== 0 && check.required) return code
    }
    return 0
  }
  const code = await withLock(lock, () => withUnchangedPackage({ bundle, expected }, runAll))
  // The user can also stop the run while the package is looked at for the last time.
  if (!signal.aborted) return code
  report('Stopped by the user')
  return 130
}

async function main() {
  await import('./visible-tests-only.mjs')
  // Before the first child process, which already would print them.
  const debugging = DEBUGGING.filter((name) => Object.hasOwn(env, name))
  if (debugging.length > 0) {
    const names = debugging.join(', ')
    process.stderr.write(`Nothing was started. Remove these variables first: ${names}\n`)
    process.exitCode = 1
    return
  }
  const expected = /^--expect=([0-9a-f]{64})$/u.exec(argv[2] ?? '')?.[1]
  if (!expected || argv.length !== 3) throw new Error('Use --expect=<fingerprint> and nothing else')
  const report = (line) => process.stdout.write(`${line}\n`)
  const { variables, removed } = checkEnvironment(env)
  if (removed.length > 0) report(`Not passed on: ${removed.join(', ')}`)
  const bundle = join(...[project, 'release', arch === 'arm64' ? 'mac-arm64' : 'mac', 'TheRSS.app'])

  // After a signal this process still waits for the check, and then returns the lock.
  const stopping = new globalThis.AbortController()
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => stopping.abort())
  const { signal } = stopping
  const checks = visibleChecks({ bundle, expected })
  const run = ({ args }) => runCheck({ args, signal }, variables)
  const code = await runVisibleChecks({
    ...{ lock: LOCK, bundle, expected, checks, report, run, signal }
  })
  report(`exit ${code}  the run`)
  process.exitCode = code
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await main()
