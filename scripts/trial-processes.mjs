import { execFile } from 'node:child_process'
import { dirname } from 'node:path'
import { performance } from 'node:perf_hooks'
import { getuid } from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

/** What the trial script asks the system about processes. It never signals one from here. */

const HELPER_TIMEOUT = 5_000
const PAUSE = 100
const run = promisify(execFile)

/**
 * Processes of the current user that were started with exactly this profile: the application and
 * all of its helpers. The folder that the application makes for the data of Chromium counts too, if
 * a helper names it instead. Used only to wait; none of these processes is ever signalled.
 */
export async function profileProcesses(profile, timeout) {
  const { stdout: output } = await run(
    '/bin/ps',
    ['-ww', '-U', String(getuid()), '-o', 'command='],
    { env: { LC_ALL: 'en_US.UTF-8' }, maxBuffer: 64 * 1024 * 1024, timeout }
  ).catch((error) => {
    throw new Error('核对失败：无法读取进程列表', { cause: error })
  })
  const folder = ` --user-data-dir=${dirname(profile)}/`
  return output.split('\n').filter((line) =>
    `${line} `
      .split(folder)
      .slice(1)
      .some((rest) => /^(?:profile|session-[A-Za-z0-9]{6}) /u.test(rest))
  )
}

/** Owner and complete command line of one PID, or null when that process has ended. */
export async function processInfo(pid) {
  let output
  try {
    output = await run('/bin/ps', ['-ww', '-o', 'uid=,stat=,command=', '-p', String(pid)], {
      env: { LC_ALL: 'en_US.UTF-8' }
    })
  } catch (error) {
    // Without a message the process has ended; with one the query itself was refused.
    if (error.code === 1 && !error.stdout.trim() && !error.stderr.trim()) return null
    throw new Error('核对失败：无法读取进程信息', { cause: error })
  }
  const fields = /^\s*(\d+)\s+(\S+)\s+(.*)$/su.exec(output.stdout.replace(/\n$/u, ''))
  if (!fields) throw new Error('核对失败：无法读取进程信息')
  if (fields[2].startsWith('Z')) return null
  return { uid: Number(fields[1]), command: fields[3] }
}

/**
 * Waits until the processes of the trial have ended. One time limit covers all queries: an answer
 * that comes after it does not count, because a slow query describes an earlier moment. A query that
 * the limit has ended says nothing about the list of processes, so only the limit is reported.
 */
export async function waitForHelpers(profile, findHelpers) {
  // Unlike the time of day, this clock is not changed by the system.
  const deadline = performance.now() + HELPER_TIMEOUT
  const remaining = () => deadline - performance.now()
  for (;;) {
    const left = remaining()
    const helpers = await Promise.race([
      findHelpers(profile, Math.ceil(left)).catch((error) => {
        if (error.cause?.killed || remaining() <= 0) return null
        throw error
      }),
      // A timer can end a part of a millisecond early, and that is no time for another query.
      sleep(left, null, { ref: false })
    ])
    const rest = remaining()
    if (helpers === null || rest <= 0) break
    if (helpers.length === 0) return
    await sleep(Math.min(PAUSE, rest))
    if (rest <= PAUSE) break
  }
  throw new Error(`${HELPER_TIMEOUT / 1000} 秒内没有确认应用的辅助进程已经结束`)
}
