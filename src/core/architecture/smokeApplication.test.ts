import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanEnvironment,
  closeAndRemove,
  closeApplication,
  hasKeychainEntry,
  runCommand,
  timeLimit,
  withFolder,
  withWindow
} from '../../../scripts/smoke-application.mjs'

const root = realpathSync(tmpdir())
const scripts = join(import.meta.dirname, '../../../scripts')
const children: ChildProcess[] = []
afterEach(() => children.splice(0).forEach((child) => child.kill('SIGKILL')))

/** A process that ends only with SIGKILL, or when the stand-in of the application closes it. */
async function application(close: 'ends' | 'hangs' | 'fails') {
  const program = "process.on('SIGTERM', () => 0); setInterval(() => 0, 1000); console.log('up')"
  const child = spawn(process.execPath, ['-e', program], { stdio: ['ignore', 'pipe', 'ignore'] })
  children.push(child)
  await new Promise((resolve) => child.stdout.once('data', resolve))
  return {
    process: () => child,
    close: async () => {
      if (close === 'hangs') await new Promise(() => undefined)
      if (close === 'fails') throw new Error('The connection is closed')
      child.kill('SIGKILL')
    }
  }
}
const hasEnded = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null

describe('the window of a check of a package', () => {
  it('closes and gives the result', async () => {
    const own = await application('ends')
    const run = async () => 'result'
    expect(await withWindow(timeLimit(9000), async () => own, run, 5000)).toBe('result')
    expect(hasEnded(own.process())).toBe(true)
  })

  it.each(['hangs', 'fails'] as const)(
    'ends its own process when closing %s, and removes the folder afterwards',
    async (close) => {
      const own = await application(close)
      const other = await application('ends')
      let folder = ''
      const check = withFolder(root, 'therss-smoke-test-', async (path) => {
        folder = path
        return withWindow(
          timeLimit(9000),
          async () => own,
          async () => 'result',
          200
        )
      })
      await expect(check).rejects.toThrow(close === 'hangs' ? 'did not finish' : 'connection')
      expect(hasEnded(own.process())).toBe(true)
      expect(hasEnded(other.process())).toBe(false)
      expect(existsSync(folder)).toBe(false)
    }
  )

  it('says whether the process had to be stopped, and answers again after its end', async () => {
    for (const [close, problem] of [
      ['ends', null],
      ['hangs', expect.objectContaining({ message: expect.stringContaining('did not finish') })]
    ] as const) {
      const own = await application(close)
      expect(await closeApplication(own, 200)).toEqual(problem)
      expect(hasEnded(own.process())).toBe(true)
    }
  })

  it('reports a closing that had to be forced, after the folder is removed', async () => {
    for (const close of ['ends', 'hangs'] as const) {
      const own = await application(close)
      const folder = mkdtempSync(join(root, 'therss-smoke-test-'))
      const closing = closeAndRemove(own, folder, 200)
      if (close === 'ends') await closing
      else await expect(closing).rejects.toThrow('did not finish')
      expect([hasEnded(own.process()), existsSync(folder)]).toEqual([true, false])
    }
  })

  it('reports the first problem and still closes', async () => {
    const own = await application('hangs')
    const run = async () => {
      throw new Error('The page is wrong')
    }
    const check = withWindow(timeLimit(9000), async () => own, run, 200)
    await expect(check).rejects.toThrow('The page is wrong')
    expect(hasEnded(own.process())).toBe(true)
  })

  it('stops a step that never answers, and starts nothing after the total time', async () => {
    const own = await application('ends')
    const limit = timeLimit(300)
    const run = () => limit.within('The question', () => new Promise(() => undefined))
    await expect(withWindow(limit, async () => own, run, 5000)).rejects.toThrow('The question')
    expect(hasEnded(own.process())).toBe(true)
    let isStarted = false
    const launch = async () => {
      isStarted = true
      return application('ends')
    }
    await expect(withWindow(limit, launch, async () => undefined)).rejects.toThrow('total time')
    expect(isStarted).toBe(false)
  })

  it('gives each step the time that is left, and does not start one after the end', async () => {
    vi.useFakeTimers()
    try {
      const limit = timeLimit(20_000)
      const step = vi.fn(async (time: number) => {
        vi.setSystemTime(Date.now() + 14_000)
        return time
      })
      expect(await limit.within('A step', step)).toBe(15_000)
      expect(await limit.within('A step', step)).toBe(6000)
      await expect(limit.within('A step', step)).rejects.toThrow('total time')
      expect(step).toHaveBeenCalledTimes(2)
      expect(() => limit.left()).toThrow('total time')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the surroundings of a check of a package', () => {
  it('makes a private folder and keeps nothing', async () => {
    const path = await withFolder(root, 'therss-smoke-test-', async (folder) => {
      expect(dirname(folder)).toBe(root)
      expect(statSync(folder).mode & 0o777).toBe(0o700)
      writeFileSync(join(folder, 'file'), '')
      return folder
    })
    expect(existsSync(path)).toBe(false)
  })

  // macOS only: the temporary folder of the user comes from a command of macOS.
  it.runIf(process.platform === 'darwin')(
    'gives Playwright and the application one new folder, whatever the variables said',
    () => {
      const own = realpathSync(mkdtempSync(join(tmpdir(), 'therss-inherited-')))
      const helper = join(scripts, 'smoke-application.mjs')
      // Playwright makes its folder before it starts the program, which does not exist here.
      const program = `
        import fs from 'node:fs'
        const made = []
        const { mkdtemp } = fs.promises
        const { withPlaywright } = await import(${JSON.stringify(helper)})
        let result
        await withPlaywright(async ({ electron, temporary, environment }) => {
          fs.promises.mkdtemp = (prefix) => (made.push(prefix), mkdtemp(prefix))
          const executablePath = temporary + '/absent'
          const error = await electron.launch({ executablePath }).catch(() => 'not started')
          result = { temporary, variable: environment.TMPDIR, error, made }
        })
        const isRemoved = !fs.existsSync(result.temporary)
        console.log(JSON.stringify({ ...result, isRemoved }))`
      try {
        const answer = execFileSync(process.execPath, ['--input-type=module', '-e', program], {
          cwd: join(scripts, '..'),
          encoding: 'utf8',
          env: { PATH: process.env.PATH, TMPDIR: own, MAC_CHROMIUM_TMPDIR: own }
        })
        const { temporary, variable, error, made, isRemoved } = JSON.parse(answer)
        expect(dirname(temporary)).not.toBe(own)
        expect([variable, error, isRemoved]).toEqual([temporary, 'not started', true])
        expect(made.length).toBeGreaterThan(0)
        for (const prefix of made) expect(dirname(prefix)).toBe(temporary)
        expect(readdirSync(own)).toEqual([])
      } finally {
        rmSync(own, { recursive: true, force: true })
      }
    }
  )

  it.each(['smoke-test-package.mjs', 'smoke-packaged-app.mjs'])(
    'lets %s get Playwright only from there',
    (name) => {
      const text = readFileSync(join(scripts, name), 'utf8')
      expect(text).toContain('withPlaywright(')
      expect(text).not.toContain('@playwright/test')
    }
  )

  /** The real script beside stand-ins: no window opens, and the last folder may stay. */
  function runScript(mode: string, problem: string) {
    const own = realpathSync(mkdtempSync(join(tmpdir(), 'therss-smoke-script-')))
    const folder = process.arch === 'arm64' ? 'mac-arm64' : 'mac'
    const program = join(own, 'release/unified-test', folder, 'TheRSS Test.app/Contents/MacOS')
    const data = join(own, 'Library/Application Support/therss-unified-test')
    const launches = join(own, 'launches')
    const standIn = `
      import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
      const problem = ${JSON.stringify(problem)}
      let isRemoved = false
      export const timeLimit = () => ({
        left: () => {
          if (problem === 'late' && isRemoved) throw new Error('The total time is over')
        }
      })
      export const hasKeychainEntry = () => true
      export const runCommand = () => undefined
      export const withFolder = (_parent, _prefix, run) => run(${JSON.stringify(own)})
      const launch = ({ args }) => appendFileSync(${JSON.stringify(launches)}, args.join(' ') + '\\n')
      export const withWindow = async (_limit, start) => {
        await start(1)
        mkdirSync(${JSON.stringify(data)}, { recursive: true })
        writeFileSync(${JSON.stringify(join(data, 'therss.sqlite'))}, '')
      }
      export const withPlaywright = async (run) => {
        const result = await run({ electron: { launch } })
        if (problem === 'stays') throw new Error('EBUSY')
        isRemoved = true
        return result
      }`
    try {
      for (const path of [join(own, 'scripts'), program]) mkdirSync(path, { recursive: true })
      writeFileSync(join(program, 'TheRSS Test'), '')
      const script = join(own, 'scripts/smoke-test-package.mjs')
      copyFileSync(join(scripts, 'smoke-test-package.mjs'), script)
      writeFileSync(join(own, 'scripts/visible-tests-only.mjs'), '')
      writeFileSync(join(own, 'scripts/smoke-application.mjs'), standIn)
      const options = { encoding: 'utf8', env: { HOME: own } } as const
      const ended = spawnSync(process.execPath, [script, mode], options)
      return { ...ended, launches: readFileSync(launches, 'utf8').trimEnd().split('\n') }
    } finally {
      rmSync(own, { recursive: true, force: true })
    }
  }

  it.each([
    ['profile', 'P5 passed', 1],
    ['keychain', 'was already there', 2],
    ['normal', 'P6 passed', 2]
  ])('says that %s passed only after its folder is removed in time', (mode, text, lines) => {
    const good = runScript(mode, '')
    expect(good).toMatchObject({ status: 0, stderr: '' })
    expect(good.stdout).toContain(text)
    expect(good.stdout.trimEnd().split('\n')).toHaveLength(lines)
    // Only the check that needs no encryption gets the stand-in of the keychain.
    for (const args of good.launches)
      expect(args.includes('--use-mock-keychain')).toBe(mode === 'profile')
    for (const [problem, reason] of [
      ['stays', 'EBUSY'],
      ['late', 'total time']
    ] as const) {
      const bad = runScript(mode, problem)
      expect(bad).toMatchObject({ status: 1, stdout: '' })
      expect(bad.stderr).toContain(reason)
    }
  })

  it('passes only the variables that a program needs', () => {
    const env = {
      ...{ HOME: '/home', PATH: '/bin', LANG: 'C', TMPDIR: '/data', MAC_CHROMIUM_TMPDIR: '/data' },
      ...{
        THERSS_E2E_FIXTURES: '1',
        ELECTRON_LOG_FILE: '/data/log',
        NODE_OPTIONS: '-r x',
        KEY: 'secret'
      }
    }
    expect(cleanEnvironment(env, '/tmp/own')).toEqual({
      ...{ HOME: '/home', PATH: '/bin', LANG: 'C', TMPDIR: '/tmp/own' }
    })
  })

  it('stops a command that does not end', () => {
    const limit = timeLimit(300)
    expect(() => runCommand(limit, process.execPath, ['-e', 'setInterval(() => 0, 1000)'])).toThrow(
      'did not finish'
    )
    const { status, stdout } = runCommand(timeLimit(9000), process.execPath, [
      ...['-e', 'console.log("text"); process.exit(3)']
    ])
    expect([status, stdout]).toEqual([3, 'text\n'])
  })

  it('tells a missing keychain entry from a question that failed', () => {
    const asked: string[][] = []
    const answer = (status: number) => (tool: string, args: readonly string[]) => {
      asked.push([tool, ...args])
      return { status, stdout: '', stderr: '' }
    }
    expect(hasKeychainEntry('name', answer(0))).toBe(true)
    expect(hasKeychainEntry('name', answer(44))).toBe(false)
    expect(() => hasKeychainEntry('name', answer(36))).toThrow('36')
    // Without -g and -w the tool never reads the secret.
    expect(asked[0]).toEqual([
      ...['/usr/bin/security', 'find-generic-password'],
      ...['-s', 'name Safe Storage', '-a', 'name Key']
    ])
  })
})
