import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { cwd, platform } from 'node:process'
import { promisify } from 'node:util'
import { test, type ElectronApplication, type Page } from '@playwright/test'

/**
 * Says where an application of a test stands still. On the build server a window once stopped to
 * answer, and the application did not end either. Only the processes of this very application are
 * read, by their numbers. The files are public with the report, so they have the names, the state
 * and the calls of the processes, and no command line and no environment.
 */

const run = promisify(execFile)
const ANSWER_MS = 2_000
const CLOSING = 'while-closing'
/** How long before the end of a test the record is made, when the test itself does not fail. */
const BEFORE_END_MS = 30_000

/** True when the answer, also an error, comes in time. */
async function answers(question: () => Promise<unknown>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<false>((done) => (timer = setTimeout(done, ANSWER_MS, false)))
  const answer = question().then(
    () => true,
    () => true
  )
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

interface Process {
  readonly pid: number
  readonly state: string
  readonly cpu: string
  readonly time: string
  readonly name: string
}

/** The application and its direct children. */
async function processesOf(main: number): Promise<readonly Process[]> {
  const { stdout } = await run('/bin/ps', ['-A', '-o', 'pid=,ppid=,stat=,%cpu=,time=,comm='], {
    timeout: 5_000
  })
  return stdout.split('\n').flatMap((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/u.exec(line)
    if (!found || (Number(found[1]) !== main && Number(found[2]) !== main)) return []
    const [, pid, , state, cpu, time, path] = found as unknown as string[]
    return [{ pid: Number(pid), state: state!, cpu: cpu!, time: time!, name: basename(path!) }]
  })
}

async function sample(folder: string, { pid, name }: Process): Promise<string> {
  const file = join(folder, `${name.replace(/[^A-Za-z]+/gu, '-')}-${pid}.txt`)
  try {
    await run('/usr/bin/sample', [String(pid), '2', '10', '-mayDie', '-file', file], {
      timeout: 15_000,
      killSignal: 'SIGKILL'
    })
    const text = await readFile(file, 'utf8')
    await writeFile(file, text.replaceAll(cwd(), '.').replaceAll(homedir(), '~'))
    return 'sampled'
  } catch (error) {
    // Not the message: it has the command.
    const { code, killed, signal } = error as { code?: unknown; killed?: boolean; signal?: unknown }
    await rm(file, { force: true })
    return `no sample: ${killed ? 'it took too long' : `code ${String(code)}, signal ${String(signal)}`}`
  }
}

async function record(application: ElectronApplication, page: Page, reason: string): Promise<void> {
  const main = application.process().pid
  if (main === undefined || platform !== 'darwin') return
  const [pageAnswers, mainAnswers] = await Promise.all([
    answers(() => page.evaluate(() => 1)),
    answers(() => application.evaluate(() => 1))
  ])
  // While it closes, every question fails at once, and that says nothing.
  const isClosing = reason === CLOSING
  if (pageAnswers && mainAnswers && !isClosing) return
  const folder = test.info().outputPath('stuck', reason)
  await mkdir(folder, { recursive: true })
  const processes = await processesOf(main)
  const samples = await Promise.all(processes.map((one) => sample(folder, one)))
  const after = await processesOf(main)
  const lines = processes.map((one, index) => {
    const later = after.find(({ pid }) => pid === one.pid)
    const end = later ? `${later.state} ${later.cpu}% ${later.time}` : 'ended'
    return `${one.pid} ${one.name}: ${one.state} ${one.cpu}% ${one.time} -> ${end}; ${samples[index]}`
  })
  const answer = (name: string, is: boolean) => `${name}: ${is ? 'answers' : 'no answer'}`
  const known = isClosing ? [] : [answer('page', pageAnswers), answer('main process', mainAnswers)]
  await writeFile(join(folder, 'processes.txt'), `${[...known, ...lines].join('\n')}\n`)
}

const quietly = (application: ElectronApplication, page: Page, reason: string): Promise<void> =>
  record(application, page, reason).catch((error: unknown) =>
    // Only the kind of the error, for the same reason as above.
    console.log(`The processes were not recorded: ${(error as Error).name}`)
  )

/** An ordinary end needs less than a second, and one without an answer of the page seven. */
const CLOSE_MS = 10_000

/** Closes the application, and records its processes when this takes too long. */
export async function closeRecorded(application: ElectronApplication, page: Page): Promise<void> {
  const timer = setTimeout(() => void quietly(application, page, CLOSING), CLOSE_MS)
  try {
    await application.close()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Runs a part of a test. When it fails, or still runs shortly before the time of the test is over,
 * and the application does not answer, its processes are recorded. The result stays the same.
 */
export async function recordingStuck(
  application: ElectronApplication,
  page: Page,
  part: () => Promise<void>
): Promise<void> {
  const { timeout } = test.info()
  const timer =
    timeout > BEFORE_END_MS
      ? setTimeout(() => void quietly(application, page, 'before-the-end'), timeout - BEFORE_END_MS)
      : undefined
  try {
    await part()
  } catch (error) {
    clearTimeout(timer)
    await quietly(application, page, 'after-a-failure')
    throw error
  } finally {
    clearTimeout(timer)
  }
}
