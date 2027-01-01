import { execFileSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { guardStart } from './defaultStart'
import { decideLibraryAccess, TEST_FOLDER_PREFIXES } from './libraryAccess'
import {
  checkTestPackage,
  guardTestPackage,
  holdSingleInstance,
  type TestPackageStart
} from './testPackage'
import { guardTrialLaunch, verifyTrial } from './trial/guard'

vi.mock('./macSystem', async (original) =>
  (await import('./macSystem.testSupport')).macSystemOr(original)
)

const start: TestPackageStart = {
  ...{ packaged: true, env: {}, argv: [], name: 'therss', appPath: '/app', executable: '/exe' },
  ...{ appData: '/data', userData: '/data/therss', sessionData: '/data/therss', temporary: '/tmp' }
}
const output = () => ({ write: vi.fn(), exit: vi.fn() })

describe('the start of the test package', () => {
  it('is no test package without a sign', () => {
    const out = output()
    expect(checkTestPackage(start)).toBeNull()
    expect(guardTestPackage(start, out)).toBeNull()
    expect(out.exit).not.toHaveBeenCalled()
  })

  it('ends a refused start with one line and never goes on as another application', () => {
    const out = output()
    const refuse = () => {
      throw new Error('The name\nis wrong')
    }
    expect(guardTestPackage(start, out, refuse)).toBe('refused')
    expect(out.write).toHaveBeenCalledExactlyOnceWith('测试包没有启动：The name is wrong\n')
    expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('runs once: the second start ends and the first one shows its window', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-once-')))
    vi.stubEnv('TMPDIR', base)
    const listeners = new Map<string, () => void>()
    const setPath = vi.fn()
    const application = (isFirst: boolean) => ({
      requestSingleInstanceLock: () => isFirst,
      setPath,
      on: (event: string, listener: () => void) => listeners.set(event, listener)
    })
    const show = vi.fn()
    const first = output()
    expect(holdSingleInstance(application(true), first, show)).toBe(true)
    expect(first.exit).not.toHaveBeenCalled()
    const second = output()
    expect(holdSingleInstance(application(false), second, vi.fn())).toBe(false)
    expect(second.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(show).not.toHaveBeenCalled()
    listeners.get('second-instance')!()
    expect(show).toHaveBeenCalledOnce()

    // Only the first start has a folder for the local agent. It is new, private and removed.
    expect(setPath).toHaveBeenCalledExactlyOnceWith('temp', expect.any(String))
    const folder = setPath.mock.calls[0]![1] as string
    // Here, and not only at the end: the application removes it in `quit`.
    expect(dirname(folder)).toBe(base)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(readdirSync(folder)).toEqual([])
    listeners.get('quit')!()
    expect(existsSync(folder)).toBe(false)
    expect(readdirSync(base)).toEqual([])
    vi.unstubAllEnvs()
    rmdirSync(base)
  })
})

const NAME = 'therss-unified-test'
const IDENTIFIER = 'dev.dtjgp.therss.unified-test'
const DATABASE_FILES = ['', '-wal', '-shm', '-journal'].map((end) => `therss.sqlite${end}`)

interface Bundle {
  readonly manifest: object | null
  readonly identifier: string | null
}
const testBundle: Bundle = {
  manifest: { name: NAME, therssPackage: 'unified-test' },
  identifier: IDENTIFIER
}
const defaultBundle: Bundle = { manifest: { name: 'therss' }, identifier: 'dev.dtjgp.therss' }

describe('P4 the checks of the test package', () => {
  let base: string
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-package-')))
    vi.stubEnv('TMPDIR', base)
    mkdirSync(join(base, 'data/therss'), { recursive: true })
    writeFileSync(join(base, 'data/therss/therss.sqlite'), 'the real data')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    // No start of this file may touch the folder of the installed application.
    expect(readdirSync(join(base, 'data/therss'))).toEqual(['therss.sqlite'])
    expect(readFileSync(join(base, 'data/therss/therss.sqlite'), 'utf8')).toBe('the real data')
    rmSync(base, { recursive: true, force: true })
  })

  /** A bundle on the disk and the start that Electron would report for it. */
  function packaged(
    { manifest, identifier }: Bundle,
    change: Partial<TestPackageStart> = {}
  ): TestPackageStart {
    const contents = mkdtempSync(join(base, 'bundle-'))
    const appPath = join(contents, 'Resources/app.asar')
    mkdirSync(appPath, { recursive: true })
    if (manifest) writeFileSync(join(appPath, 'package.json'), JSON.stringify(manifest))
    if (identifier)
      writeFileSync(
        join(contents, 'Info.plist'),
        `<plist><dict><key>CFBundleName</key><string>TheRSS</string>
    <key>CFBundleIdentifier</key>
    <string>${identifier}</string></dict></plist>`
      )
    const { name } = (manifest ?? { name: 'Electron' }) as { name: string }
    const userData = join(base, 'data', change.name ?? name)
    return {
      ...{ packaged: true, env: {}, argv: ['/exe'], name, appPath, appData: join(base, 'data') },
      ...{ executable: join(contents, 'MacOS/TheRSS'), userData, sessionData: userData },
      temporary: base,
      ...change
    }
  }

  /** The start of a desktop test, in a disposable folder. */
  function temporary(bundle = testBundle, change: Partial<TestPackageStart> = {}) {
    const parent = mkdtempSync(join(base, TEST_FOLDER_PREFIXES[1]))
    const profile = join(parent, 'profile')
    mkdirSync(profile)
    return packaged(bundle, {
      env: { THERSS_E2E_FIXTURES: '1' },
      argv: ['/exe', '--inspect=0', `--user-data-dir=${profile}`],
      ...{ userData: profile, sessionData: profile },
      ...change
    })
  }

  const files = () => readdirSync(base, { recursive: true }).map(String).sort()

  /** Refused before anything is written, and never continued as another application. */
  function expectRefusal(refused: TestPackageStart, reason: string): void {
    const before = files()
    const out = output()
    expect(guardTestPackage(refused, out)).toBe('refused')
    expect(out.write).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(reason))
    expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(files()).toEqual(before)
  }

  it('accepts a normal start and makes its folder, but no database before the lock', () => {
    const normal = packaged(testBundle)
    expect(existsSync(normal.userData)).toBe(false)
    const testPackage = checkTestPackage(normal)
    expect(testPackage).toEqual({ userData: join(base, 'data', NAME) })
    expect(statSync(normal.userData).mode & 0o777).toBe(0o700)
    expect(readdirSync(normal.userData)).toEqual([])

    const access = decideLibraryAccess({ ...normal, testPackage }, null)
    expect(access.kind).toBe('open')
    expect(readdirSync(normal.userData)).toEqual([])
    access.checkBeforeOpen()
    const database = statSync(join(normal.userData, 'therss.sqlite'))
    expect([database.size, database.mode & 0o777]).toEqual([0, 0o600])
    access.check()
    // A second start finds its own files.
    for (const name of [...DATABASE_FILES, 'unified-ui.json', 'window-state.json'])
      writeFileSync(join(normal.userData, name), 'x')
    expect(checkTestPackage(normal)).toEqual(testPackage)
  })

  it('accepts a desktop test in a disposable folder, and keeps its rules', () => {
    const test = temporary()
    const testPackage = checkTestPackage(test)
    expect(testPackage).toEqual({ userData: test.userData })
    const access = decideLibraryAccess({ ...test, testPackage }, null)
    expect(readdirSync(test.userData)).toEqual([])
    expect(() => access.checkSource(join(base, 'data'))).toThrow('报告目录')
    access.checkBeforeOpen()
    expect(readdirSync(test.userData)).toEqual(['therss.sqlite'])
  })

  const unmarked = { name: NAME }
  it.each<[string, Bundle, string | undefined, string]>([
    ['no mark', { ...testBundle, manifest: unmarked }, undefined, '标记'],
    ...['other', '', null, true].map((mark): [string, Bundle, undefined, string] => [
      `the mark ${JSON.stringify(mark)}`,
      { ...testBundle, manifest: { ...unmarked, therssPackage: mark } },
      undefined,
      '标记'
    ]),
    [
      'another name in the package',
      { ...testBundle, manifest: { name: 'therss', therssPackage: 'unified-test' } },
      NAME,
      '包内的名称'
    ],
    ['another name of the application', testBundle, 'TheRSS Test', '应用的名称'],
    ['the default identifier', { ...testBundle, identifier: 'dev.dtjgp.therss' }, NAME, '标识'],
    ['no readable identifier', { ...testBundle, identifier: null }, NAME, '标识'],
    // Each sign alone, with everything else as in the default package.
    ['only the identifier', { ...defaultBundle, identifier: IDENTIFIER }, undefined, '标记'],
    ['only the identifier and no manifest', { manifest: null, identifier: IDENTIFIER }, 'x', ''],
    ['only the name in the package', { ...defaultBundle, manifest: unmarked }, 'therss', '标记'],
    ['only the name of the application', defaultBundle, NAME, '标记'],
    [
      'only an unknown mark',
      { ...defaultBundle, manifest: { name: 'therss', therssPackage: null } },
      undefined,
      '标记'
    ],
    [
      'only the right mark',
      { ...defaultBundle, manifest: { name: 'therss', therssPackage: 'unified-test' } },
      undefined,
      '名称'
    ]
  ])('refuses %s, also in a disposable folder', (_name, bundle, name, reason) => {
    const change = name === undefined ? {} : { name }
    expectRefusal(packaged(bundle, change), reason)
    expectRefusal(temporary(bundle, change), reason)
  })

  // macOS only: `plutil` makes the two formats.
  it.runIf(process.platform === 'darwin').each(['xml1', 'binary1'])(
    'reads the identifier also from %s, as a check and as the only sign',
    (format) => {
      const convert = (own: TestPackageStart) => {
        const information = join(dirname(dirname(own.executable)), 'Info.plist')
        execFileSync('/usr/bin/plutil', ['-convert', format, information])
        return own
      }
      expect(checkTestPackage(convert(temporary()))).not.toBeNull()
      const onlyIdentifier = { ...defaultBundle, identifier: IDENTIFIER }
      expectRefusal(convert(packaged(onlyIdentifier)), '标记')
      expect(checkTestPackage(convert(packaged(defaultBundle)))).toBeNull()
    }
  )

  it('refuses a temporary folder outside the one that the system gives the user', () => {
    const outside = realpathSync(import.meta.dirname)
    const link = join(base, 'link')
    symlinkSync(outside, link)
    for (const folder of [outside, link, join(base, 'absent')]) {
      expectRefusal(packaged(testBundle, { temporary: folder }), '临时目录')
      const env = { MAC_CHROMIUM_TMPDIR: folder }
      expectRefusal(packaged(testBundle, { env }), '临时目录')
      expectRefusal(
        temporary(testBundle, { env: { ...env, THERSS_E2E_FIXTURES: '1' } }),
        '临时目录'
      )
      // The default package keeps its behavior.
      expect(checkTestPackage(packaged(defaultBundle, { temporary: folder, env }))).toBeNull()
    }
    const env = { MAC_CHROMIUM_TMPDIR: base }
    expect(checkTestPackage(packaged(testBundle, { env }))).not.toBeNull()
  })

  it('refuses a development address and the marks of an isolated trial', () => {
    const page = { ELECTRON_RENDERER_URL: 'http://127.0.0.1:9' }
    expectRefusal(packaged(testBundle, { env: page }), '页面')
    expectRefusal(temporary(testBundle, { env: { ...page, THERSS_E2E_FIXTURES: '1' } }), '页面')
    const mark = { THERSS_TRIAL_FIXTURES: '1' }
    const id = ['--therss-trial-id=1']
    expectRefusal(packaged(testBundle, { env: mark }), '试用')
    expectRefusal(packaged(testBundle, { argv: id }), '试用')
    // The same marks as in the check of the trial, which does not export them.
    const source = { ...packaged(testBundle), packaged: false }
    expect(() => verifyTrial({ ...source, env: mark })).toThrow()
    expect(() => verifyTrial({ ...source, argv: id })).toThrow()
  })

  it('ignores the other variables', () => {
    const env = { THERSS_UI: 'web', THERSS_LLM_WIKI_PATH: '/elsewhere' }
    expect(checkTestPackage(packaged(testBundle, { env }))).not.toBeNull()
  })

  it('refuses another folder, and never mixes the two kinds of start', () => {
    const own = join(base, 'data', NAME)
    const other = join(base, 'data/therss')
    expectRefusal(packaged(testBundle, { userData: other, sessionData: other }), '用户数据目录')
    expectRefusal(packaged(testBundle, { argv: [`--user-data-dir=${own}`] }), '--user-data-dir')
    expectRefusal(packaged(testBundle, { argv: ['-user-data-dir'] }), '--user-data-dir')
    expectRefusal(packaged(testBundle, { env: { THERSS_E2E_FIXTURES: '0' } }), 'FIXTURES')
    expectRefusal(packaged(testBundle, { env: { THERSS_E2E_FIXTURES: '1' } }), '测试目录')
    expectRefusal(packaged(testBundle, { sessionData: base }), '会话目录')

    expectRefusal(temporary(testBundle, { env: {} }), '--user-data-dir')
    expectRefusal(temporary(testBundle, { argv: ['/exe'] }), '--user-data-dir')
    expectRefusal(temporary(testBundle, { sessionData: base }), '会话目录')
    const elsewhere = temporary()
    const moved = dirname(elsewhere.userData).replace(TEST_FOLDER_PREFIXES[1], 'other-')
    renameSync(dirname(elsewhere.userData), moved)
    const profile = join(moved, 'profile')
    expectRefusal(
      {
        ...{ ...elsewhere, userData: profile, sessionData: profile },
        argv: [`--user-data-dir=${profile}`]
      },
      '名称不符'
    )
  })

  describe.each([
    ['a normal start', () => packaged(testBundle)],
    ['a disposable folder', () => temporary()]
  ])('with the files of %s', (_name, make) => {
    let own: TestPackageStart
    beforeEach(() => {
      own = make()
      mkdirSync(own.userData, { recursive: true })
    })

    it('refuses a folder that is a link or a file', () => {
      const real = join(base, 'real')
      renameSync(own.userData, real)
      symlinkSync(real, own.userData)
      expectRefusal(own, '真实文件夹')
      rmSync(own.userData)
      writeFileSync(own.userData, '')
      expectRefusal(own, '真实文件夹')
    })

    it.each([...DATABASE_FILES, 'unified-ui.json', 'window-state.json'])(
      'refuses %s when it is a link, a second name or a folder',
      (name) => {
        const path = join(own.userData, name)
        const real = join(base, 'data/therss/therss.sqlite')
        symlinkSync(real, path)
        expectRefusal(own, name)
        rmSync(path)
        const copy = join(base, 'copy')
        writeFileSync(copy, '')
        linkSync(copy, path)
        expectRefusal(own, name)
        rmSync(path)
        mkdirSync(path)
        expectRefusal(own, name)
      }
    )

    it('refuses every link at the top of its folders, except the lock of Chromium', () => {
      const session = join(own.userData, 'session')
      mkdirSync(session)
      const start = { ...own, sessionData: session }
      for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket'])
        symlinkSync('nowhere', join(own.userData, name))
      expect(checkTestPackage(start)).not.toBeNull()
      for (const folder of [own.userData, session])
        for (const name of ['Local Storage', 'Crashpad', 'SingletonOther']) {
          symlinkSync(join(base, 'data/therss'), join(folder, name))
          expectRefusal(start, name)
          rmSync(join(folder, name))
        }
      // Only the top is checked.
      symlinkSync(join(base, 'data/therss'), join(session, 'SingletonLock'))
      expect(checkTestPackage(start)).not.toBeNull()
    })

    it('stops when the folder or the database changes after the check', () => {
      const testPackage = checkTestPackage(own)
      const launch = { ...own, testPackage }
      const late = decideLibraryAccess(launch, null)
      writeFileSync(join(own.userData, 'therss.sqlite'), 'from another program')
      expect(() => late.checkBeforeOpen()).toThrow()
      expect(readFileSync(join(own.userData, 'therss.sqlite'), 'utf8')).toBe('from another program')
      const replaced = decideLibraryAccess(launch, null)
      renameSync(own.userData, join(base, 'moved'))
      mkdirSync(own.userData)
      expect(() => replaced.checkBeforeOpen()).toThrow('已被替换')
      expect(readdirSync(own.userData)).toEqual([])
    })
  })

  it('ends the second start in one folder and accepts another folder', () => {
    const locks = new Set<string>()
    const open = (own: TestPackageStart) => {
      const testPackage = checkTestPackage(own)!
      const out = output()
      const application = {
        requestSingleInstanceLock: () =>
          !locks.has(testPackage.userData) && Boolean(locks.add(testPackage.userData)),
        setPath: (_name: string, folder: string) => expect(dirname(folder)).toBe(base),
        on: vi.fn()
      }
      const isFirst = holdSingleInstance(application, out, vi.fn())
      expect(out.exit).toHaveBeenCalledTimes(isFirst ? 0 : 1)
      return isFirst
    }
    const normal = packaged(testBundle)
    const test = temporary()
    expect([open(normal), open(normal), open(test), open(test)]).toEqual([true, false, true, false])
    // The refused start left no database.
    expect(readdirSync(normal.userData)).toEqual([])
  })

  it('leaves the default package to its own check, with any argument or variable', () => {
    const other = '--user-data-dir=/x'
    // The variables, the arguments, and the access: M5_CONTRACT.md, section 7.
    const starts = [
      [{}, [], 'open'],
      [{ THERSS_UI: 'unified' }, [], 'open'],
      [{ THERSS_UI: 'appkit' }, [], 'open'],
      [{ THERSS_UI: 'web' }, [], 'open'],
      [{}, [other], null],
      [{ THERSS_UI: 'web' }, [other], null],
      [{ THERSS_E2E_FIXTURES: '1' }, [], null],
      [{ THERSS_E2E_FIXTURES: '1' }, [other], null],
      [{ THERSS_TRIAL_FIXTURES: '1' }, [], null],
      [{}, ['--therss-trial-id=1'], null],
      [{ ELECTRON_RENDERER_URL: 'x' }, [], null]
    ] as const
    for (const bundle of [defaultBundle, { ...defaultBundle, identifier: null }])
      for (const [env, extra, kind] of starts) {
        const normal = packaged(bundle, { env, argv: ['/exe', ...extra] })
        const before = files()
        const out = { ...output(), showError: vi.fn() }
        expect(guardTestPackage(normal, out)).toBeNull()
        const launch = { ...normal, testPackage: null }
        const setFolder = vi.fn()
        expect(guardTrialLaunch(launch, out, setFolder)).toBeNull()
        const access = guardStart(launch, null, out, setFolder)
        expect(access === 'refused' ? null : access.kind).toBe(kind)
        expect(out.exit).toHaveBeenCalledTimes(kind ? 0 : 1)
        expect(setFolder).not.toHaveBeenCalled()
        expect(files()).toEqual(before)
      }
  })

  it('is never a start from the source, also with every sign', () => {
    const source = { ...packaged(testBundle), packaged: false }
    expect(checkTestPackage(source)).toBeNull()
    expect(basename(source.userData)).toBe(NAME)
    expect(existsSync(source.userData)).toBe(false)
  })
})
