import { constants } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { getuid } from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { folderIdentity } from './trial-private-folders.mjs'

/**
 * The folder that the application makes in a trial for the data of Chromium. The application writes
 * its name and identity to `stage/session.json`. That file can change while the trial runs, so the
 * guard reads it once at the start and compares with this first answer at the end. Whatever cannot
 * be verified is a problem, and a trial with a problem is not deleted.
 */

const SESSION_NAME = /^session-[A-Za-z0-9]{6}$/u
const MAX_BYTES = 4_096n
export const STAGE_PROBLEM = 'stage 已被替换或移走'

/** Opens without following a link, and reads the very file that was checked. */
async function readOwnFile(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat({ bigint: true })
    const own = stat.isFile() && Number(stat.uid) === getuid() && stat.nlink === 1n
    if (!own || stat.size > MAX_BYTES) throw new Error('not an own regular file')
    return await file.readFile('utf8')
  } finally {
    await file.close()
  }
}

/** `{ session }`, which is null when there is no record, or `{ problem }`. */
async function readSession(directory, { inode, folderIdentities }) {
  const identityOf = (path) => folderIdentity(path).catch(() => null)
  if (!(await identityOf(directory))?.endsWith(`:${inode}`)) return { problem: '试用目录已被替换' }
  // A trial of an early script has no stage, so it has no record either.
  if (!folderIdentities?.stage) return { session: null }
  const stage = join(directory, 'stage')
  if ((await identityOf(stage)) !== folderIdentities.stage) return { problem: STAGE_PROBLEM }
  let content
  try {
    content = await readOwnFile(join(stage, 'session.json'))
  } catch (error) {
    return error.code === 'ENOENT' ? { session: null } : { problem: 'session 的记录无法读取' }
  }
  try {
    const { name, identity } = JSON.parse(content)
    if (SESSION_NAME.test(name) && typeof identity === 'string')
      return { session: { name, identity } }
  } catch {
    // Reported below.
  }
  return { problem: 'session 的记录已损坏' }
}

/**
 * Says what is wrong with the folder for Chromium, or null. `known` is what the guard read at the
 * start: null when it got no answer, and undefined when there is no guard to ask.
 */
export async function sessionProblem(directory, record, known) {
  const { problem, session } = await readSession(directory, record)
  const inPlace = async ({ name, identity }) =>
    (await folderIdentity(join(directory, name)).catch(() => null)) === identity
  if (known && !(await inPlace(known))) return 'session 已被替换或移走'
  if (problem) return problem
  if (!session) {
    if (known) return 'session 的记录不见了'
    // Only an application of an earlier script makes the folder without a record.
    if (!record.sessionRecord) return null
    const names = await readdir(directory).catch(() => null)
    if (names === null) return '试用目录无法读取'
    return names.some((name) => SESSION_NAME.test(name)) ? 'session 没有记录' : null
  }
  if (known && (known.name !== session.name || known.identity !== session.identity))
    return 'session 的记录已改变'
  if (!(await inPlace(session))) return 'session 已被替换或移走'
  if (known === null && record.sessionRecord) return '守护进程没有取得 session 的身份'
  return null
}

/** Reads the record once, as soon as the application has written it. */
export function watchSession(directory, record) {
  const watch = { session: null, stop: () => (stopped = true) }
  let stopped = false
  void (async () => {
    while (!stopped) {
      const { session } = await readSession(directory, record)
      if (session && !(await sessionProblem(directory, record)) && !stopped) {
        watch.session = session
        return
      }
      await sleep(25)
    }
  })()
  return watch
}
