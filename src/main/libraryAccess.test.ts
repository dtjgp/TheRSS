import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { dailyFile, dailyJson, jsonPaper, put } from '../core/integrations/reportReader.fixtures'
import { Lab } from '../core/storage/library/lab.testSupport'
import { ResearchRepository } from '../core/storage/researchRepository'
import { createSyntheticReaderSources } from '../../scripts/synthetic-reader-reports.mjs'
import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../shared/readerState'
import {
  TEST_FOLDER_PREFIXES,
  acceptSavedSources,
  decideLibraryAccess,
  type LibraryAccess
} from './libraryAccess'
import { decideStart, guardStart, type StartLaunch } from './defaultStart'
import { createLibraryService } from './libraryService'
import { createReaderWiring, type ReaderWiring } from './readerWiring'
import { verifyTrial, type TrialLaunch } from './trial/guard'
import { createTrialFolder } from './trial/trialFolder.testSupport'

const system = vi.hoisted(() => ({ temporary: '' }))
vi.mock('./macSystem', async (original) => ({
  ...(await (await import('./macSystem.testSupport')).macSystemOr(original)),
  userTemporaryFolder: () => system.temporary
}))

interface Start {
  readonly temporary: string
  readonly profile: string
  readonly launch: TrialLaunch
  readonly open: (change?: Partial<TrialLaunch>) => LibraryAccess
}

const P = '2612.00001'
const DATE = '2026-12-20'
let base: string
let sentinel: string
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'therss-access-')))
  system.temporary = base
  sentinel = join(base, 'sentinel')
  await mkdir(sentinel)
  await writeFile(join(sentinel, 'therss.sqlite'), 'the real data')
})
afterEach(async () => {
  expect(await readdir(sentinel)).toEqual(['therss.sqlite'])
  expect(await readFile(join(sentinel, 'therss.sqlite'), 'utf8')).toBe('the real data')
  expect((await lstat(join(sentinel, 'therss.sqlite'))).nlink).toBe(1)
  await rm(base, { recursive: true, force: true })
})

async function testStart(): Promise<Start> {
  const parent = await mkdtemp(join(base, TEST_FOLDER_PREFIXES[1]))
  const profile = join(parent, 'profile')
  await mkdir(profile)
  const launch: TrialLaunch = {
    packaged: false,
    env: { THERSS_E2E_FIXTURES: '1' },
    argv: ['electron', `--user-data-dir=${profile}`, '.'],
    userData: profile,
    sessionData: profile,
    appData: join(base, 'Application Support'),
    temporary: base
  }
  const open = (change: Partial<TrialLaunch> = {}) =>
    decideLibraryAccess({ ...launch, ...change }, null)
  return { temporary: base, profile, launch, open }
}

async function trialStart(): Promise<Start> {
  const folder = await createTrialFolder()
  // Inside the folder of this test, which removes it.
  const temporary = join(base, 'trial')
  await rename(folder.base, temporary)
  const place = (path: string) => path.replace(folder.base, temporary)
  const record = join(place(folder.directory), 'trial.json')
  await writeFile(record, (await readFile(record, 'utf8')).replaceAll(folder.base, temporary))
  const profile = place(folder.profile)
  const launch: TrialLaunch = {
    ...folder.launch,
    env: { ...folder.launch.env, THERSS_LLM_WIKI_PATH: place(folder.vault) },
    argv: folder.launch.argv.map(place),
    userData: profile,
    sessionData: profile,
    temporary
  }
  const open = (change: Partial<TrialLaunch> = {}) => {
    const changed = { ...launch, ...change }
    return decideLibraryAccess(changed, verifyTrial(changed))
  }
  return { temporary, profile, launch, open }
}

describe('D17 conditions of every library start', () => {
  for (const [kind, prepare] of [
    ['desktop test', testStart],
    ['isolated trial', trialStart]
  ] as const)
    describe(kind, () => {
      let start: Start
      beforeEach(async () => {
        start = await prepare()
      })

      it('creates an absent database exclusively and accepts the next start', async () => {
        const access = start.open()
        expect(access.kind).toBe('open')
        const database = join(start.profile, 'therss.sqlite')
        // A trial has no lock. Every other start waits until it has the one of its folder (R3).
        const early = kind === 'isolated trial' ? ['therss.sqlite'] : []
        expect(await readdir(start.profile)).toEqual(early)
        access.checkBeforeOpen()
        const stat = await lstat(database)
        expect([stat.size, stat.mode & 0o777, stat.nlink]).toEqual([0, 0o600, 1])
        access.check()
        await writeFile(database, 'later content')
        await writeFile(`${database}-wal`, '')
        await writeFile(`${database}-shm`, '')
        access.check()
        expect(start.open().kind).toBe('open')
        expect(await readFile(database, 'utf8')).toBe('later content')
      })

      it.each([
        ['no argument', () => []],
        ['two arguments', (own: string) => [own, own]],
        ['a second argument for another folder', (own: string) => [own, '--user-data-dir=/x']],
        ['a second argument with one dash', (own: string) => [own, '-user-data-dir=/x']],
        ['an argument without a value', () => ['--user-data-dir', '/x']],
        ['a relative path', () => ['--user-data-dir=profile']],
        ['another folder', () => [`--user-data-dir=${sentinel}`]],
        ['a path with a link step', (own: string) => [`${own}/../profile`]]
      ])('refuses %s', (_name, folders) => {
        const rest = start.launch.argv.filter((argument) => !argument.startsWith('--user-data'))
        const argv = [...rest, ...folders(`--user-data-dir=${start.profile}`)]
        expect(() => start.open({ argv })).toThrow('--user-data-dir')
      })

      it('refuses when Electron uses another folder than the argument', () => {
        expect(() => start.open({ userData: sentinel })).toThrow()
      })

      it('refuses a development address', () => {
        const env = { ...start.launch.env, ELECTRON_RENDERER_URL: 'http://127.0.0.1:9' }
        expect(() => start.open({ env })).toThrow('构建后的页面')
      })

      it.each(['', '-wal', '-shm', '-journal'])(
        'refuses therss.sqlite%s as a link, a hard link or a folder',
        async (suffix) => {
          const path = join(start.profile, `therss.sqlite${suffix}`)
          const other = join(sentinel, 'therss.sqlite')
          for (const make of [() => symlink(other, path), () => link(other, path)]) {
            await make()
            expect(() => start.open()).toThrow('独立普通文件')
            await rm(path)
          }
          await mkdir(path)
          expect(() => start.open()).toThrow('独立普通文件')
          await rm(path, { recursive: true })
        }
      )

      it.each(['-wal', '-shm', '-journal'])(
        'refuses another therss.sqlite%s than at the check, until SQLite owns the files',
        async (suffix) => {
          const path = join(start.profile, `therss.sqlite${suffix}`)
          await writeFile(path, 'own')
          const access = start.open()
          access.checkBeforeOpen()
          await rename(path, join(base, 'own'))
          expect(() => access.checkBeforeOpen()).toThrow(suffix)
          await writeFile(path, 'other')
          expect(() => access.checkBeforeOpen()).toThrow(suffix)
          access.check()
          await rm(path)
          await rename(join(base, 'own'), path)
          access.checkBeforeOpen()
          expect(await readFile(path, 'utf8')).toBe('own')
        }
      )

      it('accepts an auxiliary file that did not exist at the check', async () => {
        const access = start.open()
        await writeFile(join(start.profile, 'therss.sqlite-wal'), '')
        access.checkBeforeOpen()
      })

      it('stops when the database, an auxiliary file or the folder was replaced', async () => {
        const access = start.open()
        access.checkBeforeOpen()
        const path = join(start.profile, 'therss.sqlite')
        const own = join(base, 'own')
        await rename(path, own)
        expect(() => access.check()).toThrow('therss.sqlite')
        await writeFile(path, '')
        expect(() => access.check()).toThrow('已被替换')
        await rm(path)
        await rename(own, path)
        access.check()
        await symlink(join(sentinel, 'therss.sqlite'), `${path}-wal`)
        expect(() => access.check()).toThrow('-wal')
        await rm(`${path}-wal`)
        await rename(start.profile, own)
        await symlink(sentinel, start.profile)
        expect(() => access.check()).toThrow('profile')
        await rm(start.profile)
        await mkdir(start.profile)
        await rename(join(own, 'therss.sqlite'), path)
        expect(() => access.check()).toThrow('profile')
      })
    })
})

describe('D17 conditions of a desktop test', () => {
  let start: Start
  beforeEach(async () => {
    start = await testStart()
  })
  const parent = () => join(start.profile, '..')
  const inFolder = (folder: string) => {
    const profile = join(folder, 'profile')
    return { userData: profile, argv: [`--user-data-dir=${profile}`] }
  }

  it('uses the prefixes that the synthetic reports also use', async () => {
    const { baseDir } = await createSyntheticReaderSources()
    await rm(baseDir, { recursive: true, force: true })
    expect(TEST_FOLDER_PREFIXES.some((prefix) => basename(baseDir).startsWith(prefix))).toBe(true)
    expect(basename(baseDir)).toMatch(new RegExp(`^${TEST_FOLDER_PREFIXES[0]}`, 'u'))
  })

  it.each(['packaged-app', 'reader-fsat-package', 'safe-storage'])(
    'SW8 is the rule for the folder of smoke-%s, which opens the new interface by default',
    async (name) => {
      const path = join(import.meta.dirname, `../../scripts/smoke-${name}.mjs`)
      const text = await readFile(path, 'utf8')
      expect(text).toContain(`'${TEST_FOLDER_PREFIXES[1]}'`)
      expect(text).toMatch(/join\(folder, 'profile'\)/u)
      // Playwright adds this only to the Electron of the repository. This one checks the real one.
      if (name !== 'safe-storage') expect(text).toContain("'--use-mock-keychain'")
    }
  )

  it('accepts the temporary folder of macOS through its link', async () => {
    const link = join(base, 'link')
    await symlink(base, link)
    expect(start.open({ temporary: link }).kind).toBe('open')
  })

  it('refuses another name, another place and a missing or linked folder', async () => {
    const other = join(base, 'other-name')
    await mkdir(join(other, 'profile'), { recursive: true })
    expect(() => start.open(inFolder(other))).toThrow('名称')
    const nested = join(parent(), `${TEST_FOLDER_PREFIXES[1]}nested`)
    await mkdir(join(nested, 'profile'), { recursive: true })
    expect(() => start.open(inFolder(nested))).toThrow('系统临时目录')
    const missing = join(base, `${TEST_FOLDER_PREFIXES[1]}missing`)
    expect(() => start.open(inFolder(missing))).toThrow()
    await mkdir(missing)
    expect(() => start.open(inFolder(missing))).toThrow('profile')
    await symlink(sentinel, join(missing, 'profile'))
    expect(() => start.open(inFolder(missing))).toThrow('profile')
    const linked = join(base, `${TEST_FOLDER_PREFIXES[1]}linked`)
    await symlink(parent(), linked)
    expect(() => start.open(inFolder(linked))).toThrow('测试目录')
  })

  it('refuses a folder of the system, which belongs to another user', () => {
    // The launch claims that `/` is the temporary folder and `/usr` the folder of the test.
    expect(() => start.open({ temporary: '/', ...inFolder('/usr') })).toThrow()
  })

  it('stops when the folder of the test was replaced', async () => {
    const access = start.open()
    access.checkBeforeOpen()
    const moved = join(base, 'moved')
    const place = parent()
    await rename(place, moved)
    await mkdir(place)
    await rename(join(moved, 'profile'), start.profile)
    expect(() => access.check()).toThrow('测试目录')
  })

  it('accepts reports only inside its own folder', async () => {
    const inside = join(parent(), 'reports')
    const withReports = (path: string) =>
      start.open({ env: { ...start.launch.env, THERSS_E2E_READER_ENV_PATH: path } })
    expect(withReports(inside).kind).toBe('open')
    await mkdir(inside)
    expect(withReports(inside).kind).toBe('open')
    for (const path of [sentinel, `${inside}/../../sentinel`, 'reports', '', parent()])
      expect(() => withReports(path)).toThrow('报告目录')
    await rm(inside, { recursive: true })
    await symlink(sentinel, inside)
    expect(() => withReports(inside)).toThrow('报告目录')
    // The last folder does not exist, and the link before it leads outside.
    expect(() => withReports(join(inside, 'new', 'reports'))).toThrow('报告目录')
  })

  it('checks a report folder that is chosen later', async () => {
    const saveSettings = vi.fn(async () => 'saved')
    const select = vi.fn(async () => 'selected')
    const state = vi.fn(async () => 'state')
    const guarded = start.open().guardReader({
      reader: { saveSettings },
      wikiSettings: { select, state }
    } as unknown as ReaderWiring)
    const settings = (root: string | null): ReaderSettings => ({
      root,
      daily: true,
      weekly: true,
      linkNotes: true,
      obsidian: false,
      format: 'auto',
      dailyDir: null,
      weeklyDir: null,
      notesDir: null,
      enabled: true
    })
    await expect(guarded.reader.saveSettings(settings(sentinel))).rejects.toThrow('报告目录')
    expect(saveSettings).not.toHaveBeenCalled()
    await expect(guarded.wikiSettings.select(sentinel)).resolves.toEqual({ status: 'not-saved' })
    expect(select).not.toHaveBeenCalled()
    const inside = join(parent(), 'reports')
    for (const path of [null, inside]) {
      await expect(guarded.reader.saveSettings(settings(path))).resolves.toBe('saved')
      await expect(guarded.wikiSettings.select(path)).resolves.toBe('selected')
    }
    await expect(guarded.wikiSettings.state()).resolves.toBe('state')
  })
})

describe('D17 the folders that a desktop test reads (R03)', () => {
  const OUTSIDE = 'Outside report'
  let start: Start
  let outside: string
  let lab: Lab
  beforeEach(async () => {
    start = await testStart()
    outside = join(base, 'outside')
    await put(outside, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(P, { title: OUTSIDE })]))
    lab = new Lab()
  })
  const settings = (root: string | null): ReaderSettings => ({
    ...DEFAULT_READER_SETTINGS,
    enabled: true,
    root
  })
  const wire = (access: LibraryAccess, env?: string) => {
    const wiring = createReaderWiring({
      repository: lab.repository,
      getEnvPath: () => env,
      openExternal: () => undefined,
      diagnoseWiki: vi.fn(),
      withTickets: true,
      checkSource: access.checkSource
    })
    return { ...wiring, reader: access.guardReader(wiring).reader }
  }
  const read = (reader: ReaderWiring['reader']) => reader.readReport({ kind: 'daily', date: DATE })

  it.each([
    ['saved', () => lab.repository.saveReaderSettings(settings(outside))],
    [
      'inherited from the wiki',
      () => {
        lab.repository.saveReaderSettings(settings(null))
        lab.repository.saveLlmWikiVaultPath(outside)
      }
    ],
    [
      'saved behind a link',
      async () => {
        await symlink(base, join(start.profile, '..', 'link'))
        const path = join(start.profile, '..', 'link', 'outside')
        lab.repository.saveReaderSettings(settings(path))
      }
    ]
  ])('ends the start for a folder that was %s, before the library opens', async (_name, save) => {
    await save()
    const access = start.open()
    const output = { write: vi.fn(), exit: vi.fn() }
    expect(acceptSavedSources(access, lab.repository, output)).toBe(false)
    expect(output.write).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('报告目录'))
    expect(output.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(() => wire(access)).toThrow('报告目录')
  })

  it('refuses a folder that another connection saves later, in the reader and the library', async () => {
    const inside = join(start.profile, '..', 'reports')
    await put(inside, dailyFile(DATE, 'json'), dailyJson(DATE, [jsonPaper(P, { title: 'Inside' })]))
    lab.repository.saveReaderSettings(settings(inside))
    const access = start.open()
    const output = { write: vi.fn(), exit: vi.fn() }
    expect(acceptSavedSources(access, lab.repository, output)).toBe(true)
    access.checkBeforeOpen()
    const { reader, editions } = wire(access)
    const envelope = await read(reader)
    expect(envelope.result?.papers[0]?.title).toBe('Inside')
    const service = createLibraryService(access, editions, {
      ...{ database: lab.database, repository: lab.repository, userData: lab.userData },
      recordedIds: async () => null
    })
    const other = new Database(lab.path)
    new ResearchRepository(other).saveReaderSettings(settings(outside))
    other.close()
    await expect(read(reader)).rejects.toThrow('报告目录')
    await expect(reader.getConfig()).rejects.toThrow('报告目录')
    const origin = {
      kind: 'report',
      ticket: envelope.ticket!,
      arxivId: P,
      report: 'daily',
      date: DATE
    } as const
    await expect(editions!.verify(origin)).rejects.toThrow('报告目录')
    expect((await service!.call('open', [false])).status).toMatchObject({ phase: 'failed' })
    expect(lab.hasLibrary()).toBe(false)
  })

  it('refuses the folder of the environment at the place where it is used', () => {
    expect(() => wire(start.open(), outside)).toThrow('报告目录')
  })
})

describe('D9 starts without a library', () => {
  const launch = (change: Partial<StartLaunch>): StartLaunch => ({
    packaged: false,
    env: {},
    argv: ['electron', '.'],
    appData: base,
    userData: sentinel,
    sessionData: sentinel,
    temporary: base,
    ...change
  })
  /** The default package with its own folder, which holds the real data. */
  const packaged = async () => {
    const userData = join(base, 'therss')
    await mkdir(userData)
    return launch({ packaged: true, userData })
  }

  it('checks the folder of the default package and limits no report', async () => {
    const access = decideStart(await packaged(), null)
    expect(access).toMatchObject({ kind: 'open', checkAtStart: null })
    access.checkSource(sentinel)
    const wiring = {} as ReaderWiring
    expect(access.guardReader(wiring)).toBe(wiring)
    access.checkBeforeOpen()
    access.check()
    await rename(join(base, 'therss'), join(base, 'moved'))
    expect(() => access.check()).toThrow('已被替换')
  })

  it('does not read a saved folder for the notice page, also when it is invalid (F03)', () => {
    const access = decideStart(launch({}), null)
    const output = { write: vi.fn(), exit: vi.fn() }
    const unread = vi.fn(() => {
      throw new Error('Read')
    })
    const saved = { getReaderSettings: unread, getLlmWikiVaultPath: unread }
    expect(acceptSavedSources(access, saved, output)).toBe(true)
    expect(unread).not.toHaveBeenCalled()

    const lab = new Lab()
    lab.repository.saveReaderSettings(DEFAULT_READER_SETTINGS)
    lab.sql("UPDATE reader_settings SET root = 'relative'")
    expect(acceptSavedSources(access, lab.repository, output)).toBe(true)
    // The reader is only built. It reads a setting when a page asks for something.
    createReaderWiring({
      repository: { ...lab.repository, ...saved } as unknown as ResearchRepository,
      getEnvPath: unread,
      openExternal: () => undefined,
      diagnoseWiki: vi.fn(),
      withTickets: access.kind === 'open',
      checkSource: access.checkSource
    })
    expect(unread).not.toHaveBeenCalled()
    expect(output.exit).not.toHaveBeenCalled()
    expect(output.write).not.toHaveBeenCalled()
  })

  it('reads no saved folder before the library of the default package', async () => {
    const access = decideStart(await packaged(), null)
    expect(access).toMatchObject({ kind: 'open', checkAtStart: null })
    const unread = vi.fn()
    const output = { write: vi.fn(), exit: vi.fn() }
    const saved = { getReaderSettings: unread, getLlmWikiVaultPath: unread }
    expect(acceptSavedSources(access, saved, output)).toBe(true)
    expect([unread, output.exit].flatMap((spy) => spy.mock.calls)).toEqual([])
  })

  it.each([
    ['root of the reader', "UPDATE reader_settings SET root = 'relative'"],
    ['folder of the daily reports', "UPDATE reader_settings SET daily_dir = '../other'"],
    ['folder of the wiki', "UPDATE llm_wiki_settings SET vault_path = 'relative'"]
  ])(
    'R5 opens the default package with an invalid saved %s, and offers none',
    async (name, sql) => {
      const lab = new Lab()
      const isWiki = name === 'folder of the wiki'
      const inherited = join(base, 'inherited')
      await mkdir(inherited)
      lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true })
      lab.repository.saveLlmWikiVaultPath(inherited)
      lab.sql(sql)
      const stored = () =>
        ['reader_settings', 'llm_wiki_settings'].map((table) =>
          lab.database.prepare(`SELECT * FROM ${table}`).all()
        )
      const before = stored()
      const access = decideStart(await packaged(), null)
      access.checkBeforeOpen()
      const output = { write: vi.fn(), exit: vi.fn() }
      expect(acceptSavedSources(access, lab.repository, output)).toBe(true)
      const { reader, editions, index } = createReaderWiring({
        repository: lab.repository,
        getEnvPath: () => undefined,
        openExternal: () => undefined,
        diagnoseWiki: vi.fn(),
        withTickets: true,
        checkSource: access.checkSource
      })
      const service = createLibraryService(access, editions, {
        ...{ database: lab.database, repository: lab.repository, userData: lab.userData, index },
        recordedIds: async () => null
      })
      expect((await service!.call('open', [false])).status).toMatchObject({ phase: 'ready' })
      expect(lab.hasLibrary()).toBe(true)
      // Not the inherited folder either, which the user did not choose for the reader.
      expect(await reader.getConfig()).toMatchObject({
        status: isWiki ? 'unconfigured' : 'disabled',
        effectiveRoot: null,
        sourceScope: null
      })
      expect(await reader.readReport({ kind: 'daily', date: DATE })).toMatchObject({
        sourceScope: null
      })
      expect(stored()).toEqual(before)
      const chosen = join(base, 'chosen')
      await put(
        chosen,
        dailyFile(DATE, 'json'),
        dailyJson(DATE, [jsonPaper(P, { title: 'Chosen' })])
      )
      const { settings } = await reader.getConfig()
      await reader.saveSettings({ ...settings, enabled: true, root: chosen })
      const { result } = await reader.readReport({ kind: 'daily', date: DATE })
      expect(result?.papers[0]?.title).toBe('Chosen')
      expect([output.write, output.exit].flatMap((spy) => spy.mock.calls)).toEqual([])
    }
  )

  it('R5 hides no other error of the database behind missing settings', () => {
    const lab = new Lab()
    const failing = () => {
      throw new Error('database is locked')
    }
    const wire = () =>
      createReaderWiring({
        repository: {
          ...lab.repository,
          getReaderSettings: failing
        } as unknown as ResearchRepository,
        getEnvPath: () => undefined,
        openExternal: () => undefined,
        diagnoseWiki: vi.fn(),
        withTickets: true
      })
    expect(wire).toThrow('database is locked')
  })

  it('R5 still refuses invalid saved settings in a desktop test', async () => {
    const lab = new Lab()
    lab.repository.saveReaderSettings(DEFAULT_READER_SETTINGS)
    lab.sql("UPDATE reader_settings SET root = 'relative'")
    const output = { write: vi.fn(), exit: vi.fn() }
    const access = (await testStart()).open()
    expect(acceptSavedSources(access, lab.repository, output)).toBe(false)
    expect(output.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('never takes an unmarked start for a desktop test', async () => {
    const start = await testStart()
    expect(() => start.open({ env: {} })).toThrow('THERSS_E2E_FIXTURES')
  })

  it('ends with the reason when a mark was left, and keeps the notice out of the profile', async () => {
    const output = { write: vi.fn(), exit: vi.fn(), showError: vi.fn() }
    const left = launch({ env: { THERSS_E2E_FIXTURES: '1' } })
    const setSession = vi.fn()
    expect(guardStart(left, null, output, setSession)).toBe('refused')
    expect(output.write).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^新界面没有启动：.+\n$/u)
    )
    expect(output.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(guardStart(left, 'refused', output, setSession)).toBe('refused')
    expect(output.exit).toHaveBeenCalledOnce()
    guardStart(await packaged(), null, output, setSession)
    expect(setSession).not.toHaveBeenCalled()
    expect(guardStart(launch({}), null, output, setSession)).toMatchObject({ kind: 'closed' })
    const folder = setSession.mock.calls[0]![0] as string
    expect(folder.startsWith(join(base, 'therss-notice-'))).toBe(true)
    expect((await lstat(folder)).mode & 0o777).toBe(0o700)
    expect(output.showError).not.toHaveBeenCalled()
  })

  it('does not continue when the folder cannot be written', async () => {
    const start = await testStart()
    await chmod(start.profile, 0o500)
    try {
      expect(() => start.open().checkBeforeOpen()).toThrow()
    } finally {
      await chmod(start.profile, 0o700)
    }
  })
})
