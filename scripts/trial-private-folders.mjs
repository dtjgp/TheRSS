import {
  lstat,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rmdir,
  unlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { getuid } from 'node:process'

/**
 * The private folders that the trial script makes next to a trial. Another folder can take such a
 * path while the script waits, so a folder is used only while it is still the one that was made,
 * and it is never deleted together with its content. The script says where a remaining folder is.
 */

const RESULT = 'result.json'
/** The random part comes from `mkdtemp`. */
const REPLY_NAME = /^therss-unified-trial-stop-[A-Za-z0-9]{6}$/u

/** Device and inode of a real folder of the current user. */
export async function folderIdentity(path) {
  const stat = await lstat(path, { bigint: true })
  if (!stat.isDirectory() || Number(stat.uid) !== getuid())
    throw new Error('核对失败：目录不属于当前用户')
  return `${stat.dev}:${stat.ino}`
}

async function checkFolder({ path, identity }) {
  if ((await folderIdentity(path)) !== identity) throw new Error('核对失败：目录已被替换')
}

export async function makeFolder(parent, prefix) {
  const path = await mkdtemp(join(await realpath(parent), prefix))
  return { path, identity: await folderIdentity(path) }
}

/** Deletes the folder only when it is empty. Returns what the user must know, or null. */
export async function removeFolder(folder) {
  try {
    await checkFolder(folder)
    await rmdir(folder.path)
    return null
  } catch (error) {
    const reasons = { ENOTEMPTY: '其中有其他内容', ENOENT: '它已不在这个位置' }
    return `临时目录没有删除：${folder.path}（${reasons[error.code] ?? error.message}）`
  }
}

/**
 * `--stop` asks for the result of the cleanup: it makes a private folder, and a file in the trial
 * that has the name and the identity of this folder. The guard writes the result to that folder.
 * Null when there can be no result; the application can always be stopped.
 */
export async function requestResult(directory) {
  try {
    const reply = await makeFolder(dirname(directory), 'therss-unified-trial-stop-')
    const request = join(directory, basename(reply.path))
    // Without the request there is no result, but the folder must still be removed.
    await writeFile(request, reply.identity, { flag: 'wx', mode: 0o600 }).catch(() => undefined)
    return reply
  } catch {
    return null
  }
}

/** The folders of all `--stop` commands that wait for the result of this trial. */
export async function readRequests(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const requests = entries.filter((entry) => entry.isFile() && REPLY_NAME.test(entry.name))
  return Promise.all(
    requests.map(async ({ name }) => ({
      path: join(dirname(directory), name),
      identity: await readFile(join(directory, name), 'utf8').catch(() => '')
    }))
  )
}

/** The ID and the inode bind the result to one trial and to one folder. */
export async function sendResult(replies, { id, inode }, { removed, message }) {
  for (const reply of replies)
    try {
      await checkFolder(reply)
      const result = JSON.stringify({ id, inode, removed, message })
      await writeFile(join(reply.path, RESULT), result, { flag: 'wx', mode: 0o600 })
    } catch {
      // That command has ended already, or its folder is not there any more.
    }
}

/** Null until there is a complete result for exactly this trial and this folder. */
export async function readResult(reply, { id, inode }) {
  try {
    await checkFolder(reply)
    const result = JSON.parse(await readFile(join(reply.path, RESULT), 'utf8'))
    const valid = typeof result.removed === 'boolean' && typeof result.message === 'string'
    return valid && result.id === id && result.inode === inode ? result : null
  } catch {
    return null
  }
}

/** Deletes the result for this trial, but no other file, and then the empty folder. */
export async function removeReply(reply, record) {
  if (await readResult(reply, record)) await unlink(join(reply.path, RESULT)).catch(() => undefined)
  return removeFolder(reply)
}
