/**
 * TEMPORARY, for pull request 121; it is removed before the merge. Writes the results of the window
 * tests also as notices of GitHub, which are read without the storage server of the artifacts.
 * A notice is public: it has names of tests, processes and functions, but no path, environment or
 * command line.
 */
import console from 'node:console'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** The test that stopped twice. Its result is always written. */
const TARGET = 'unified-m4-flow.spec.ts:159'
// GitHub keeps ten notices of a step, and cuts a message after about 4,096 characters. Two of them
// are the result of the target and the summary.
const TEST_NOTICES = 8
const LONGEST = 3_500
// Calls of the main thread: of the main process, and of the others.
const FRAMES = [45, 12]
/** A thread that ends here waits for work. The main thread is written in every case. */
const IDLE =
  /^(mach_msg2_trap|kevent|kevent64|__psynch_cvwait|__workq_kernreturn|semaphore_wait_trap|semaphore_timedwait_trap|read|poll|__select|start_wqthread|thread_start)$/

/** The wrappers below each wait for a message; the call above them says what waits. */
const WRAPPER = /^(mach_msg\w*|__CFRunLoopServiceMachPort) /

const withoutPaths = (text) => text.replaceAll(/(?:~|\.)?(?:\/[^\s/:)]+){2,}/g, '…')
const escaped = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

export function notice(title, text) {
  const clean = withoutPaths(text)
  const short = clean.length > LONGEST ? `${clean.slice(0, LONGEST)}\n(cut)` : clean
  const name = escaped(withoutPaths(title)).replaceAll(':', '%3A').replaceAll(',', '%2C')
  // On a line of its own: the line before can be without an end.
  console.log(`\n::notice title=${name}::${escaped(short)}`)
}

/** The heaviest way through each thread: [{ name, isMain, frames }]. */
function threadsOf(sample) {
  const start = sample.indexOf('Call graph:')
  const graph = sample.slice(start, sample.indexOf('Total number in stack', start))
  const base = /^\s*(0x[0-9a-f]+) -\s+0x[0-9a-f]+ \+?com\.github\.Electron\.framework /m.exec(
    sample
  )?.[1]
  const threads = []
  let depth = 0
  for (const line of graph.split('\n')) {
    const { before, text } = /^(?<before>[ +!:|]*)\d+ (?<text>.+)$/.exec(line)?.groups ?? {}
    if (text === undefined) continue
    if (/^Thread_/.test(text)) {
      const isMain = text.includes('com.apple.main-thread')
      const name = isMain ? 'main thread' : (/: (.+)$/.exec(text)?.[1] ?? 'without a name')
      threads.push({ name, isMain, frames: [] })
      depth = 0
      continue
    }
    // `sample` writes the heaviest branch first; the lines of the others are not deeper.
    if (before.length <= depth) {
      depth = Infinity
      continue
    }
    depth = before.length
    const { symbol, library } = /^(?<symbol>.+?) {2}\(in (?<library>.+?)\)(?= |$)/.exec(text)
      ?.groups ?? {
      symbol: text.split('  ')[0],
      library: '?'
    }
    const address = /\[(0x[0-9a-f]+)/.exec(text)?.[1]
    // The names of Electron are only the nearest public ones. Its offset can be looked up.
    const isElectron = library === 'Electron Framework' && base && address
    threads
      .at(-1)
      ?.frames.push(
        isElectron
          ? `E+0x${(Number(address) - Number(base)).toString(16)}`
          : `${symbol} (${library})`
      )
  }
  return threads
}

/**
 * What one folder of a record says: which process answers, and where each of them is. The last call
 * is the first one in the text. `E+0x…` is a place in the framework of Electron.
 */
function recordText(folder) {
  const lines = readFileSync(join(folder, 'processes.txt'), 'utf8').trim().split('\n')
  const files = readdirSync(folder)
  const parts = [`[${basename(folder)}]`]
  for (const line of lines) {
    const [, pid, rest] = /^(\d+) (.+)$/.exec(line) ?? []
    if (!pid) {
      parts.push(line)
      continue
    }
    parts.push(rest)
    const file = files.find((name) => name.endsWith(`-${pid}.txt`))
    if (!file) continue
    for (const { name, isMain, frames } of threadsOf(readFileSync(join(folder, file), 'utf8'))) {
      const isIdle = IDLE.test((frames.at(-1) ?? '').replace(/ \(.*$/, ''))
      if (!isMain && (isIdle || frames.length === 0)) continue
      const longest = isMain ? FRAMES[/^Electron:/.test(rest) ? 0 : 1] : 4
      const last = frames
        .filter((frame, index) => index === frames.length - 1 || !WRAPPER.test(frame))
        .slice(-longest)
        .reverse()
      parts.push(`  ${name}: ${last.join(' < ')}`)
    }
  }
  return parts.join('\n')
}

/** Every record below a folder, the one that was made first at the front. */
export function recordsIn(folder) {
  if (!existsSync(folder)) return []
  const order = ['before-the-end', 'after-a-failure', 'while-closing']
  return readdirSync(folder, { recursive: true })
    .filter((name) => basename(name) === 'processes.txt')
    .map((name) => join(folder, dirname(name)))
    .sort((a, b) => order.indexOf(basename(a)) - order.indexOf(basename(b)))
    .map((one) => {
      try {
        return recordText(one)
      } catch (error) {
        return `[${basename(one)}] not read: ${error.name}`
      }
    })
}

/** A reporter of Playwright. */
export default class Notices {
  failed = []
  written = 0
  target = `${TARGET}: did not run`
  output = undefined
  counts = { passed: 0, failed: 0, skipped: 0 }

  printsToStdio() {
    return false
  }

  onBegin(config) {
    this.output = config.projects[0]?.outputDir
  }

  onTestEnd(test, result) {
    const place = `${basename(test.location.file)}:${test.location.line}`
    if (place === TARGET) {
      this.target = `${TARGET}: ${result.status} after ${Math.round(result.duration / 1000)} s`
      notice('The test that stopped', this.target)
    }
    if (result.status === 'skipped') {
      this.counts.skipped += 1
      return
    }
    if (result.status === test.expectedStatus) {
      this.counts.passed += 1
      return
    }
    this.counts.failed += 1
    const line = result.error?.location?.line
    const at = line === undefined ? '' : `, stopped at line ${line}`
    const name = `${place} ${test.title} (${result.status}${at}, ${Math.round(result.duration / 1000)} s)`
    this.failed.push(name)
    const folder = test.parent.project()?.outputDir
    // The folder of this test is known only from its attachments; a stuck one always has some.
    const own = result.attachments.map(({ path }) => path && dirname(path)).find(Boolean)
    const records = own && own !== folder ? recordsIn(own) : []
    for (const record of records.length > 0 ? records : ['no record of its processes']) {
      if (this.written === TEST_NOTICES) return
      this.written += 1
      notice(`Window test ${this.failed.length}`, `${name}\n${record}`)
    }
  }

  onEnd(result) {
    const { passed, failed, skipped } = this.counts
    notice(
      'Window tests',
      [
        `${result.status} after ${Math.round(result.duration / 60_000)} minutes: ${passed} passed, ${failed} failed, ${skipped} skipped`,
        this.target,
        `records of a stop: ${this.output ? recordsIn(this.output).length : 0}`,
        ...this.failed
      ].join('\n')
    )
  }
}
