import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync } from 'node:fs'
import { readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readTables, writeOldDatabase } from '../core/storage/library/oldDatabases.testSupport'
import {
  decideStart,
  guardStart,
  holdLock,
  openResearch,
  failStart,
  refuseStart,
  reportWindow,
  runStart,
  writeLine,
  type StartLaunch
} from './defaultStart'
import { StartRefusal } from './libraryAccess'

const system = vi.hoisted(() => ({ temporary: '' }))
/** The answer of macOS, which no variable of the environment changes. */
vi.mock('./macSystem', async (original) => ({
  ...(await (await import('./macSystem.testSupport')).macSystemOr(original)),
  userTemporaryFolder: () => system.temporary
}))

/** M5_CONTRACT.md, section 7. Every folder is synthetic, also the one of the application data. */
const DATABASE = 'therss.sqlite'
const HAN = /\p{Script=Han}/u
let base: string
let appData: string
let userData: string
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-start-')))
  appData = join(base, 'Application Support')
  userData = join(appData, 'therss')
  mkdirSync(appData)
  system.temporary = base
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const output = () => ({ write: vi.fn(), exit: vi.fn(), showError: vi.fn() })
type Environment = Readonly<Record<string, string>>

/** The start as `index.ts` describes it. */
function launchOf(change: Partial<StartLaunch> = {}): StartLaunch {
  return {
    ...{ packaged: true, env: {}, argv: ['/exe'], testPackage: null },
    ...{ appData, userData, sessionData: change.userData ?? userData, temporary: base },
    ...change
  }
}
/** What `THERSS_UI` can say. None of it has an effect, and an empty value is a value. */
const VALUES = [undefined, '', 'unified', 'appkit', 'web', 'other'] as const
const ui = (name: string | undefined): Environment =>
  name === undefined ? {} : { THERSS_UI: name }
/** The files, the folders, their rights and their content. */
const listing = (folder: string): readonly string[] =>
  (readdirSync(folder, { recursive: true }) as string[]).sort().map((name) => {
    const path = join(folder, name)
    const stat = lstatSync(path)
    return `${name} ${stat.mode} ${stat.isFile() ? readFileSync(path, 'utf8') : ''}`
  })
function writeSentinel(folder = userData): void {
  mkdirSync(folder, { recursive: true, mode: 0o755 })
  writeFileSync(join(folder, DATABASE), 'the data', { mode: 0o644 })
}

describe('SW1 the table of the starts', () => {
  const testFolder = () => {
    const profile = join(base, 'therss-unified-e2e-1', 'profile')
    mkdirSync(profile, { recursive: true })
    return { userData: profile, argv: ['/exe', `--user-data-dir=${profile}`] }
  }

  describe.each([true, false])('packaged: %s', (packaged) => {
    it.each(['', '0', 'true', ' 1'])('refuses the mark of the tests "%s"', (mark) => {
      writeSentinel()
      const before = listing(base)
      for (const name of VALUES) {
        const launch = launchOf({ packaged, env: { ...ui(name), THERSS_E2E_FIXTURES: mark } })
        const out = output()
        const setFolder = vi.fn()
        expect(guardStart(launch, null, out, setFolder)).toBe('refused')
        expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
        expect(setFolder).not.toHaveBeenCalled()
      }
      expect(listing(base)).toEqual(before)
    })

    it('refuses a mark of the trial, with and without the mark of the tests', () => {
      writeSentinel()
      const before = listing(base)
      const id = '--therss-trial-id=1'
      for (const env of [{}, { THERSS_E2E_FIXTURES: '1' }] as Environment[])
        for (const change of [
          { env: { ...env, THERSS_TRIAL_FIXTURES: '1' } },
          { env: { ...env, THERSS_TRIAL_FIXTURES: '' } },
          { env, argv: ['/exe', id] },
          { env, argv: ['/exe', '--therss-trial-id'] }
        ])
          expect(() => decideStart(launchOf({ packaged, ...change }), null)).toThrow('试用')
      expect(listing(base)).toEqual(before)
    })

    it.each(VALUES)('refuses the desktop test of %s with a development server', (name) => {
      for (const address of ['http://127.0.0.1:9/', '']) {
        const env = { ...ui(name), THERSS_E2E_FIXTURES: '1', ELECTRON_RENDERER_URL: address }
        const out = output()
        const launch = launchOf({ packaged, ...testFolder(), env })
        expect(guardStart(launch, null, out, vi.fn())).toBe('refused')
        expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
        expect(() => decideStart(launch, null)).toThrow('构建后的页面')
      }
    })

    it.each(VALUES)('opens the library of a desktop test in its own folder with "%s"', (name) => {
      const env = { ...ui(name), THERSS_E2E_FIXTURES: '1' }
      expect(decideStart(launchOf({ packaged, ...testFolder(), env }), null).kind).toBe('open')
    })
  })

  it.each(['http://127.0.0.1:9/', ''])('refuses the default package with "%s"', (address) => {
    writeSentinel()
    const before = listing(base)
    for (const name of VALUES) {
      const env = { ...ui(name), ELECTRON_RENDERER_URL: address }
      expect(() => decideStart(launchOf({ env }), null)).toThrow('构建后的页面')
    }
    expect(listing(base)).toEqual(before)
  })

  it('SW3 shows only the notice from the source, whatever the variables say', () => {
    writeSentinel()
    const before = listing(userData)
    for (const name of VALUES)
      for (const address of [{}, { ELECTRON_RENDERER_URL: 'http://127.0.0.1:9/' }] as Environment[])
        for (const argv of [
          ['electron', '.'],
          ['electron', `--user-data-dir=${userData}`]
        ]) {
          const launch = launchOf({ packaged: false, argv, env: { ...ui(name), ...address } })
          const setFolder = vi.fn()
          const out = output()
          expect(guardStart(launch, null, out, setFolder)).toMatchObject({ kind: 'closed' })
          expect(setFolder).toHaveBeenCalledExactlyOnceWith(
            expect.stringContaining(join(base, 'therss-notice-'))
          )
          expect(out.exit).not.toHaveBeenCalled()
        }
    expect(listing(userData)).toEqual(before)
  })

  it.each(VALUES)('opens the library of the default package with "%s"', (name) => {
    writeSentinel()
    expect(decideStart(launchOf({ env: ui(name) }), null).kind).toBe('open')
  })
})

describe('the folders of a start that is not the default package', () => {
  const testOf = (name: string | undefined, folder: string, change: Partial<StartLaunch> = {}) =>
    launchOf({
      ...{ packaged: false, env: { ...ui(name), THERSS_E2E_FIXTURES: '1' } },
      ...{ userData: folder, argv: ['/exe', `--user-data-dir=${folder}`], ...change }
    })
  let profile: string
  let temporary: string
  beforeEach(() => {
    temporary = system.temporary = join(base, 'T')
    profile = join(temporary, 'therss-unified-e2e-1', 'profile')
    mkdirSync(profile, { recursive: true })
    writeSentinel()
  })

  it.each(VALUES)('R1 refuses the variables that call the real data temporary in %s', (name) => {
    const before = listing(base)
    // A folder with every right name and right, but below the folder of the application data.
    const below = join(userData, 'therss-unified-e2e-1', 'profile')
    for (const [folder, place] of [
      [userData, appData],
      [userData, userData],
      [below, userData]
    ] as const)
      expect(() => decideStart(testOf(name, folder, { temporary: place }), null)).toThrow(
        '临时目录'
      )
    const env = { ...ui(name), THERSS_E2E_FIXTURES: '1', MAC_CHROMIUM_TMPDIR: appData }
    expect(() => decideStart(testOf(name, profile, { temporary, env }), null)).toThrow('临时目录')
    expect(listing(base)).toEqual(before)
  })

  it.each(VALUES)('R1 refuses a folder that overlaps the real one in %s', (name) => {
    // Only a synthetic home folder can be in the temporary folder of the system.
    const home = join(temporary, 'home')
    const data = join(home, 'therss')
    const inside = join(data, 'therss-unified-e2e-2', 'profile')
    mkdirSync(inside, { recursive: true })
    const before = listing(base)
    for (const [folder, place] of [
      [data, temporary],
      [inside, temporary],
      [inside, data],
      [home, temporary]
    ] as const)
      expect(() =>
        decideStart(testOf(name, folder, { temporary: place, appData: home }), null)
      ).toThrow()
    expect(listing(base)).toEqual(before)
  })

  it('R1 accepts a folder in the temporary one of the system, and leaves the default package', () => {
    const own = join(temporary, 'check')
    const folder = join(own, 'therss-unified-e2e-3', 'profile')
    mkdirSync(folder, { recursive: true })
    for (const name of VALUES)
      expect(decideStart(testOf(name, folder, { temporary: own }), null).kind).toBe('open')
    expect(decideStart(launchOf({ temporary: '/absent' }), null).kind).toBe('open')
  })

  it('R1 gives the notice a session in the folder of the system, or refuses it', () => {
    const before = listing(appData)
    const own = join(temporary, 'own')
    mkdirSync(own)
    const start = (place: string, env = {}) => {
      const [out, setFolder] = [output(), vi.fn()]
      const access = guardStart(
        launchOf({ packaged: false, env, temporary: place }),
        ...([null, out, setFolder] as const)
      )
      return { access, exits: out.exit.mock.calls, folders: setFolder.mock.calls.flat() }
    }
    const accepted = start(own)
    expect(accepted.folders).toEqual([expect.stringContaining(join(temporary, 'therss-notice-'))])
    for (const refused of [
      start(userData),
      start(appData),
      start(own, { MAC_CHROMIUM_TMPDIR: userData })
    ])
      expect(refused).toEqual({ access: 'refused', exits: [[1]], folders: [] })
    expect(listing(appData)).toEqual(before)
  })

  it.each(VALUES)('R2 refuses links to files outside of the test in %s', (name) => {
    const other = join(userData, 'window-state.json')
    writeFileSync(other, '{}')
    for (const [file, make] of [
      ['window-state.json', symlinkSync],
      ['window-state.json', linkSync],
      ['unified-ui.json', symlinkSync],
      ['native-ui.json', symlinkSync],
      ['native-ui.json', linkSync],
      ['Local Storage', symlinkSync]
    ] as const) {
      make(other, join(profile, file))
      expect(() => decideStart(testOf(name, profile, { temporary }), null)).toThrow(file)
      rmSync(join(profile, file))
    }
    expect(readFileSync(other, 'utf8')).toBe('{}')
    // Chromium makes these itself, and they lead nowhere.
    for (const file of ['SingletonLock', 'SingletonCookie', 'SingletonSocket'])
      symlinkSync('nowhere', join(profile, file))
    expect(decideStart(testOf(name, profile, { temporary }), null).kind).toBe('open')
  })

  it.each(VALUES)('R2 refuses a session outside of the folder in %s', (name) => {
    const start = (sessionData: string) =>
      decideStart(testOf(name, profile, { temporary, sessionData }), null)
    expect(() => start(userData)).toThrow('会话目录')
    symlinkSync(userData, join(profile, 'SingletonLock'))
    expect(() => start(join(profile, 'SingletonLock'))).toThrow('会话目录')
    expect(start(join(profile, 'session')).kind).toBe('open')
  })

  it.each([
    ['appkit', undefined],
    [undefined, 'web'],
    [undefined, undefined]
  ])('R3 leaves no database when %s has the lock and %s starts', (first, second) => {
    const lock = (isFirst: boolean) =>
      holdLock(
        { requestSingleInstanceLock: () => isFirst, on: vi.fn() },
        ...([output(), 'TheRSS 已经打开。', vi.fn()] as const)
      )
    const access = decideStart(testOf(first, profile, { temporary }), null)
    expect(lock(true)).toBe(true)
    decideStart(testOf(second, profile, { temporary }), null)
    expect(readdirSync(profile)).toEqual([])
    expect(lock(false)).toBe(false)
    expect(readdirSync(profile)).toEqual([])
    access.checkBeforeOpen()
    access.check()
    expect(readdirSync(profile)).toEqual([DATABASE])
  })
})

describe.each(VALUES)('SW2 the default package in %s', (name) => {
  const start = (change: Partial<StartLaunch> = {}) =>
    decideStart(launchOf({ env: ui(name), ...change }), null)
  /** Refused with both languages in the window, and nothing in the folder changes. */
  function expectRefused(change: Partial<StartLaunch> = {}): string {
    const before = listing(base)
    const out = output()
    const launch = launchOf({ env: ui(name), ...change })
    expect(guardStart(launch, null, out, vi.fn())).toBe('refused')
    expect(listing(base)).toEqual(before)
    expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
    const [title, text] = out.showError.mock.calls[0]! as [string, string]
    const [chinese, english, ...rest] = text.split('\n\n')
    expect(rest).toEqual([])
    expect(title).toMatch(/没有启动.+did not start/u)
    expect(chinese).toMatch(/你的数据没有改变。$/u)
    expect(english).toMatch(/Your data has not changed\.$/u)
    expect(english).not.toMatch(HAN)
    // The words of `refuse` for a reason that has no English text of its own.
    expect(english).not.toContain('This start is not complete.')
    expect(text).not.toMatch(/ENOENT|EACCES|undefined/u)
    return text
  }

  it('accepts the folder and the files of version 0.5.0 and changes nothing', () => {
    writeSentinel()
    for (const suffix of ['-wal', '-shm']) writeFileSync(join(userData, DATABASE + suffix), '')
    const before = listing(base)
    const access = start()
    access.checkBeforeOpen()
    access.check()
    expect(listing(base)).toEqual(before)
  })

  it('makes an absent folder with the mode 0700, and the database only before it opens', () => {
    const access = start()
    expect(lstatSync(userData).mode & 0o777).toBe(0o700)
    expect(readdirSync(userData)).toEqual([])
    access.checkBeforeOpen()
    expect(readdirSync(userData)).toEqual([DATABASE])
  })

  it('makes no folder when the folder of the application data is a link or is absent', () => {
    const moved = join(base, 'moved')
    renameSync(appData, moved)
    expectRefused()
    symlinkSync(moved, appData)
    expectRefused()
    expect(readdirSync(moved)).toEqual([])
  })

  it('refuses the argument, another folder and a linked folder', () => {
    writeSentinel()
    for (const argument of [`--user-data-dir=${userData}`, '-user-data-dir=/x', '--user-data-dir'])
      expect(expectRefused({ argv: ['/exe', argument] })).toContain('--user-data-dir')
    const other = join(appData, 'other')
    mkdirSync(other)
    expectRefused({ userData: other })
    renameSync(userData, join(base, 'moved'))
    symlinkSync(join(base, 'moved'), userData)
    expectRefused()
  })

  it.each(['', '-wal', '-shm', '-journal'])('refuses %s as a link or hard link', (suffix) => {
    writeSentinel()
    const other = join(base, 'other')
    writeFileSync(other, 'other')
    const path = join(userData, DATABASE + suffix)
    for (const make of [symlinkSync, linkSync]) {
      rmSync(path, { force: true })
      make(other, path)
      expect(expectRefused()).toContain(DATABASE + suffix)
    }
  })

  it.each(['-wal', '-shm', '-journal'])('refuses %s without a database', (suffix) => {
    mkdirSync(userData)
    writeFileSync(join(userData, DATABASE + suffix), 'left')
    expect(expectRefused()).toContain(DATABASE)
  })

  it('refuses the files of another user', () => {
    writeSentinel()
    const uid = vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1)
    try {
      expectRefused()
    } finally {
      uid.mockRestore()
    }
  })

  it('stops when the folder, the database or its other files change before they open', () => {
    writeSentinel()
    const replaced = start()
    renameSync(userData, join(base, 'moved'))
    writeSentinel()
    expect(() => replaced.checkBeforeOpen()).toThrow('已被替换')
    const database = start()
    renameSync(join(userData, DATABASE), join(base, 'old'))
    writeFileSync(join(userData, DATABASE), 'the data')
    expect(() => database.checkBeforeOpen()).toThrow('已被替换')
    rmSync(join(userData, DATABASE))
    const fresh = start()
    writeFileSync(join(userData, `${DATABASE}-wal`), 'late')
    expect(() => fresh.checkBeforeOpen()).toThrow(DATABASE)
    expect(existsSync(join(userData, DATABASE))).toBe(false)
  })
})

describe('the words of a refused start', () => {
  it('hides the reason of the system and ends also when the window fails', () => {
    const out = output()
    const error = new Error(`EACCES: permission denied, lstat '${userData}'`)
    refuseStart(error, launchOf(), out)
    const said = [...out.write.mock.calls, ...out.showError.mock.calls].flat().join('')
    expect(said).not.toMatch(/EACCES|lstat/u)
    expect(said).not.toContain(userData)
    out.showError.mockImplementation(() => {
      throw new Error('No window')
    })
    refuseStart(error, launchOf(), out)
    expect(out.exit).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['from the source', { packaged: false }],
    ['of a desktop test', { env: { THERSS_E2E_FIXTURES: '1' } }]
  ])('shows no window in a start %s', (_name, change) => {
    const out = output()
    refuseStart(new StartRefusal('原因', 'The reason.'), launchOf(change), out)
    expect(out.showError).not.toHaveBeenCalled()
    expect(out.write).toHaveBeenCalledExactlyOnceWith('新界面没有启动：原因\n')
    expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
  })
})

describe('R9 a start whose output is closed', () => {
  const closed = () => {
    const out = output()
    out.write.mockImplementation(() => {
      throw new Error('EPIPE')
    })
    return out
  }

  it('still tells the user and ends', () => {
    const [refused, failed, second] = [closed(), closed(), closed()]
    refuseStart(new StartRefusal('原因', 'The reason.'), launchOf(), refused)
    failStart('open', new Error('failed'), launchOf(), failed)
    for (const out of [refused, failed]) {
      expect(out.showError).toHaveBeenCalledOnce()
      expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
    }
    const application = { requestSingleInstanceLock: () => false, on: vi.fn() }
    expect(holdLock(application, second, 'TheRSS 已经打开。', vi.fn())).toBe(false)
    expect(second.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('writes a line of the start itself without an error', () => {
    // No process has this descriptor.
    expect(() => writeLine('text\n', 1_000_000)).not.toThrow()
  })
})

describe('R4 a window that could not be made again', () => {
  it('says in both languages how to try again, and the application goes on', () => {
    for (const write of [
      vi.fn(),
      vi.fn(() => {
        throw new Error('EPIPE')
      })
    ]) {
      const out = { ...output(), write }
      reportWindow(new Error('ERR_FAILED /path'), launchOf(), out)
      expect(out.exit).not.toHaveBeenCalled()
      const [title, text] = out.showError.mock.calls[0]! as [string, string]
      expect(title).toMatch(/没有打开窗口.+did not open its window/u)
      const [chinese, english] = text.split('\n\n')
      expect(chinese).toContain('Dock')
      expect(english).toContain('Dock')
      expect(english).not.toMatch(HAN)
      expect(text + write.mock.calls.join('')).not.toContain('ERR_FAILED')
    }
  })

  it('writes only a line in a test, and an error of the message ends nothing', () => {
    const out = output()
    reportWindow(new Error('ERR_FAILED'), launchOf({ env: { THERSS_E2E_FIXTURES: '1' } }), out)
    expect(out.showError).not.toHaveBeenCalled()
    expect(out.write).toHaveBeenCalledExactlyOnceWith('TheRSS 没有打开窗口：ERR_FAILED\n')
    out.showError.mockImplementation(() => {
      throw new Error('No window')
    })
    expect(() => reportWindow(new Error('ERR_FAILED'), launchOf(), out)).not.toThrow()
  })
})

describe('SW4 one start for each folder', () => {
  it('ends without the lock, and else shows the window of the first start', () => {
    const show = vi.fn()
    for (const isFirst of [true, false]) {
      const out = output()
      const application = { requestSingleInstanceLock: () => isFirst, on: vi.fn() }
      expect(holdLock(application, out, 'TheRSS 已经打开。', show)).toBe(isFirst)
      if (isFirst) expect(application.on).toHaveBeenCalledExactlyOnceWith('second-instance', show)
      else {
        expect(application.on).not.toHaveBeenCalled()
        expect(out.write).toHaveBeenCalledExactlyOnceWith('TheRSS 已经打开。\n')
        expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
      }
    }
  })
})

describe('the second stage: the database, its structure and the end of the start', () => {
  const open = (out = output(), launch = launchOf()) => openResearch(launch, () => true, out)
  const rows = (sql: string, path = join(userData, DATABASE)) => {
    const database = new Database(path, { readonly: true })
    try {
      return database.prepare(sql).raw().all() as string[][]
    } finally {
      database.close()
    }
  }
  beforeEach(() => mkdirSync(userData))

  /** Both languages name the step and the places, and promise nothing about the data. */
  function expectExplained(out: ReturnType<typeof output>, chinese: string, english: string) {
    expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
    const [title, text] = out.showError.mock.calls[0]! as [string, string]
    expect(title).toMatch(/没有完成打开.+did not finish opening/u)
    const parts = text.split('\n\n')
    expect(parts).toHaveLength(2)
    for (const part of parts) {
      expect(part).toContain(join(userData, DATABASE))
      expect(part).toContain(join(userData, 'backups'))
    }
    expect(parts[0]).toContain(chinese)
    expect(parts[1]).toContain(english)
    expect(parts[1]).not.toMatch(HAN)
    expect(text).not.toMatch(/没有改变|not changed|SQLITE_|foreign|not a database/u)
    expect(out.write.mock.calls.flat().join('')).not.toMatch(/SQLITE_|foreign|not a database/u)
  }

  it('SW5d finishes the open receipts once', () => {
    const path = writeOldDatabase('f2e891e', userData)
    const promotions = 'SELECT id, status FROM llm_wiki_promotion_receipt ORDER BY sequence'
    const inbox = 'SELECT id, status FROM llm_wiki_inbox_receipt ORDER BY id'
    const [before, inboxBefore] = [rows(promotions, path), rows(inbox, path)]
    expect(before.map(([, status]) => status)).toContain('running')
    expect(inboxBefore.map(([, status]) => status)).toContain('running')
    const after: unknown[] = []
    for (let start = 0; start < 2; start += 1) {
      const opened = open()!
      opened.database.close()
      after.push([rows(promotions), rows(inbox)])
    }
    const [first, second] = after as [[string[][], string[][]], unknown]
    expect(second).toEqual(first)
    expect(first[0].slice(0, before.length)).toEqual(before)
    const added = first[0].slice(before.length)
    expect(added.length).toBeGreaterThan(0)
    for (const [id, status] of added) {
      expect(status).toBe('partial')
      expect(id).toMatch(/^interrupted:/u)
    }
    const expected = inboxBefore.map(([id, status]) => [
      id,
      status === 'running' ? 'partial' : status
    ])
    expect(first[1]).toEqual(expected)
  })

  it('does not finish a receipt when the saved folders are refused', () => {
    writeOldDatabase('f2e891e', userData)
    const out = output()
    expect(openResearch(launchOf(), () => false, out)).toBeNull()
    expect(
      rows("SELECT COUNT(*) FROM llm_wiki_inbox_receipt WHERE status = 'running'")
    ).not.toEqual([[0]])
    expect(out.showError).not.toHaveBeenCalled()
  })

  it('SW6 says that the database did not open', () => {
    writeFileSync(join(userData, DATABASE), 'this is no database, and long enough to be read')
    const out = output()
    expect(open(out)).toBeNull()
    expectExplained(out, '打开数据库', 'opening the database')
  })

  it('SW6 rolls back when the basic migration fails inside its transaction', () => {
    const path = writeOldDatabase('v0.5.0', userData)
    const database = new Database(path)
    // The first of the new tables is made, and then the name of the second one is taken.
    database.exec('CREATE INDEX reader_settings ON source_run(source)')
    const before = readTables(database)
    const structure = 'SELECT name FROM sqlite_master ORDER BY name'
    const names = database.prepare(structure).raw().all()
    database.close()
    const out = output()
    expect(open(out)).toBeNull()
    expectExplained(out, '更新数据库', 'updating the database')
    expect(rows(structure)).toEqual(names)
    const after = new Database(path)
    expect(readTables(after)).toEqual(before)
    after.close()
  })

  it('SW6 keeps the old rows when the check after the migration fails', () => {
    const path = writeOldDatabase('v0.5.0', userData)
    const database = new Database(path)
    database.pragma('foreign_keys = OFF')
    database.exec(`UPDATE analysis_artifact SET item_id = 'absent'
      WHERE id = (SELECT MIN(id) FROM analysis_artifact)`)
    const before = readTables(database)
    database.close()
    const out = output()
    expect(open(out)).toBeNull()
    expectExplained(out, '更新数据库', 'updating the database')
    // These changes were already saved: two new, empty tables.
    expect(rows("SELECT name FROM sqlite_master WHERE name LIKE 'reader_%'")).toHaveLength(2)
    const after = new Database(path)
    expect(readTables(after)).toMatchObject(before)
    after.close()
  })

  it('SW6 says that the end of the start failed', () => {
    const path = writeOldDatabase('f2e891e', userData)
    const database = new Database(path)
    database.exec("UPDATE llm_wiki_inbox_receipt SET payload_json = '{}' WHERE status = 'running'")
    database.close()
    const out = output()
    expect(open(out)).toBeNull()
    expectExplained(out, '整理没有完成的记录', 'finishing the open records')
  })

  it.each([false, true])(
    'ends a start that fails, unless the quit is decided: %s',
    async (quits) => {
      const out = output()
      let isQuitting = false
      const failing = vi.fn(async () => {
        isQuitting = quits
        throw new Error(`Cannot read ${userData}/reader`)
      })
      runStart({ whenReady: async () => undefined }, failing, () => isQuitting, launchOf(), out)
      await new Promise((done) => setTimeout(done))
      expect(failing).toHaveBeenCalledOnce()
      if (quits) expect(out.exit).not.toHaveBeenCalled()
      else expectExplained(out, '启动界面', 'starting the interface')
    }
  )

  it('shows no window in a desktop test, and closes the database', () => {
    writeFileSync(join(userData, DATABASE), 'this is no database, and long enough to be read')
    const out = output()
    expect(open(out, launchOf({ env: { THERSS_E2E_FIXTURES: '1' } }))).toBeNull()
    expect(out.showError).not.toHaveBeenCalled()
    expect(out.write).toHaveBeenCalledExactlyOnceWith(
      'TheRSS 没有完成打开：打开数据库：file is not a database\n'
    )
    expect(out.exit).toHaveBeenCalledExactlyOnceWith(1)
  })
})
