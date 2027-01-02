import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import {
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  guardTrialLaunch,
  protectSessionFolder,
  verifyTrial,
  type LaunchedTrial,
  type QuittingApplication,
  type TrialLaunch
} from './guard'
import { createTrial } from '../../../scripts/trial-unified-ui.mjs'
import { createTrialFolder, type TrialFolder } from './trialFolder.testSupport'

vi.mock('../macSystem', async (original) =>
  (await import('../macSystem.testSupport')).macSystemOr(original)
)

type Identities = Readonly<Record<'profile' | 'vault' | 'stage', string>>

let trial: TrialFolder
beforeEach(async () => {
  trial = await createTrialFolder()
})
afterEach(async () => {
  await rm(trial.base, { recursive: true, force: true })
})

const withLaunch = (change: Partial<TrialLaunch>) => verifyTrial({ ...trial.launch, ...change })
const withEnv = (change: Record<string, string | undefined>) =>
  withLaunch({ env: { ...trial.launch.env, ...change } })

describe('launch of a trial', () => {
  it('is accepted when everything matches, also with the database of an earlier start', async () => {
    const guard = verifyTrial(trial.launch)!
    expect(guard).toMatchObject({
      id: trial.id,
      directory: trial.directory,
      profile: trial.profile,
      vault: trial.vault,
      stage: trial.stage
    })
    expect(guard.check()).toBe(trial.vault)
    for (const name of ['therss.sqlite', 'therss.sqlite-wal', 'therss.sqlite-shm'])
      await writeFile(join(trial.profile, name), '')
    expect(verifyTrial(trial.launch)!.checkBeforeDatabase()).toBe(trial.vault)
  })

  it('is no trial without a mark, and a packaged application ignores the marks', () => {
    const plain = { ...trial.launch, env: {}, argv: ['electron', '.'] }
    expect(verifyTrial(plain)).toBeNull()
    expect(withLaunch({ packaged: true })).toBeNull()
    expect(withLaunch({ packaged: true, userData: '/nowhere' })).toBeNull()
  })

  it.each(['', 'unified', 'appkit', 'web', 'other'])('ignores THERSS_UI "%s"', (value) => {
    expect(withEnv({ THERSS_UI: value })).toMatchObject({ id: trial.id })
  })

  it.each([
    ['only the variable', () => withLaunch({ argv: ['electron', '.'] })],
    ['only the identifier', () => withEnv({ THERSS_TRIAL_FIXTURES: undefined })],
    ['an empty variable', () => withEnv({ THERSS_TRIAL_FIXTURES: '' })],
    ['another value', () => withEnv({ THERSS_TRIAL_FIXTURES: 'true' })],
    ['an identifier without a value', () => withLaunch({ argv: ['--therss-trial-id', trial.id] })],
    ['an identifier that is no UUID', () => withLaunch({ argv: ['--therss-trial-id=1'] })],
    ['another identifier', () => withLaunch({ argv: [`--therss-trial-id=${randomUUID()}`] })],
    [
      'two identifiers',
      () => withLaunch({ argv: [`--therss-trial-id=${trial.id}`, `--therss-trial-id=${trial.id}`] })
    ],
    ['the fixtures of the desktop tests', () => withEnv({ THERSS_E2E_FIXTURES: '1' })],
    ['a development server', () => withEnv({ ELECTRON_RENDERER_URL: 'http://127.0.0.1:9' })],
    ['another temporary folder', () => withLaunch({ temporary: trial.directory })],
    ['a missing temporary folder', () => withLaunch({ temporary: join(trial.base, 'gone') })],
    ['another profile', () => withLaunch({ userData: trial.vault })],
    ['a path that is not normalized', () => withLaunch({ userData: `${trial.profile}/` })],
    ['another vault', () => withEnv({ THERSS_LLM_WIKI_PATH: trial.stage })],
    ['no vault', () => withEnv({ THERSS_LLM_WIKI_PATH: undefined })]
  ])('is refused with %s', (_name, start) => {
    expect(start).toThrow()
  })

  it('is refused in a folder with another name', async () => {
    const directory = join(trial.base, 'other-trial')
    await rename(trial.directory, directory)
    expect(() =>
      verifyTrial({
        ...trial.launch,
        env: { ...trial.launch.env, THERSS_LLM_WIKI_PATH: join(directory, 'vault') },
        userData: join(directory, 'profile')
      })
    ).toThrow('名称')
  })

  it('is refused when the trial folder is a link or a copy', async () => {
    const moved = join(trial.base, 'moved')
    await rename(trial.directory, moved)
    await symlink(moved, trial.directory)
    expect(() => verifyTrial(trial.launch)).toThrow()
    await rm(trial.directory)
    await mkdir(trial.directory)
    for (const name of ['profile', 'vault', 'stage', 'trial.json'])
      await rename(join(moved, name), join(trial.directory, name))
    expect(() => verifyTrial(trial.launch)).toThrow('已被替换')
  })

  it.each([
    ['is missing', undefined],
    ['is damaged', '{'],
    ['is no object', 'null'],
    ['has another version', '{"version":2}']
  ])('is refused when trial.json %s', async (_name, content) => {
    const path = join(trial.directory, 'trial.json')
    await rm(path)
    if (content !== undefined) await writeFile(path, content)
    expect(() => verifyTrial(trial.launch)).toThrow('trial.json')
  })

  it.each(['profile', 'vault', 'stage'] as const)(
    'is refused when %s is a link, a file or missing',
    async (name) => {
      const moved = join(trial.base, 'moved')
      await rename(trial[name], moved)
      expect(() => verifyTrial(trial.launch)).toThrow(name)
      await symlink(moved, trial[name])
      expect(() => verifyTrial(trial.launch)).toThrow(name)
      await rm(trial[name])
      await writeFile(trial[name], '')
      expect(() => verifyTrial(trial.launch)).toThrow(name)
    }
  )

  // Before the first check, so only the record of the script can tell the folders apart.
  it.each(['profile', 'vault', 'stage'] as const)(
    'is refused when %s is another real folder than the one of the script',
    async (name) => {
      await rename(trial[name], join(trial.base, 'moved'))
      await mkdir(trial[name], { mode: 0o700 })
      if (name === 'vault') await writeFile(join(trial.vault, '.therss-trial'), trial.id)
      expect(() => verifyTrial(trial.launch)).toThrow(`${name} 不是`)
      await rm(trial[name], { recursive: true })
      await rename(join(trial.base, 'moved'), trial[name])
      expect(verifyTrial(trial.launch)).not.toBeNull()
    }
  )

  it.each([
    ['no identities', () => undefined],
    ['identities that are no object', () => 'x'],
    ['no identity of the profile', ({ profile: _, ...rest }: Identities) => rest],
    ['no identity of the vault', ({ vault: _, ...rest }: Identities) => rest],
    ['no identity of the stage', ({ stage: _, ...rest }: Identities) => rest],
    ['a changed identity', (all: Identities) => ({ ...all, profile: `${all.profile}0` })],
    ['an identity that is no text', (all: Identities) => ({ ...all, stage: 1 })]
  ])('is refused when trial.json has %s', async (_name, change) => {
    const path = join(trial.directory, 'trial.json')
    const record = JSON.parse(await readFile(path, 'utf8')) as { folderIdentities: Identities }
    const folderIdentities = change(record.folderIdentities)
    await writeFile(path, JSON.stringify({ ...record, folderIdentities }))
    expect(() => verifyTrial(trial.launch)).toThrow('脚本')
  })

  it('is refused when the marker is missing, a link or of another trial', async () => {
    const marker = join(trial.vault, '.therss-trial')
    await writeFile(marker, randomUUID())
    expect(() => verifyTrial(trial.launch)).toThrow('标记')
    await writeFile(join(trial.base, 'copy'), trial.id)
    await rm(marker)
    expect(() => verifyTrial(trial.launch)).toThrow('标记')
    await symlink(join(trial.base, 'copy'), marker)
    expect(() => verifyTrial(trial.launch)).toThrow('标记')
  })

  it.each(['', '-wal', '-shm', '-journal'])(
    'is refused when therss.sqlite%s is a link, a hard link or a folder',
    async (suffix) => {
      const other = join(trial.base, 'other.sqlite')
      const path = join(trial.profile, `therss.sqlite${suffix}`)
      await writeFile(other, 'other data')
      await symlink(other, path)
      expect(() => verifyTrial(trial.launch)).toThrow('therss.sqlite')
      await rm(path)
      await link(other, path)
      expect(() => verifyTrial(trial.launch)).toThrow('therss.sqlite')
      await rm(path)
      await mkdir(path)
      expect(() => verifyTrial(trial.launch)).toThrow('therss.sqlite')
    }
  )
})

describe('check of a running trial', () => {
  it.each(['directory', 'vault', 'stage'] as const)(
    'fails after %s was replaced by a new folder or a link',
    async (name) => {
      const guard = verifyTrial(trial.launch)!
      const moved = join(trial.base, 'moved')
      await rename(trial[name], moved)
      expect(() => guard.check()).toThrow()
      await mkdir(trial[name])
      if (name === 'vault') await writeFile(join(trial.vault, '.therss-trial'), trial.id)
      expect(() => guard.check()).toThrow('已被替换')
      await rm(trial[name], { recursive: true })
      await symlink(moved, trial[name])
      expect(() => guard.check()).toThrow('已被替换')
      await rm(trial[name])
      await rename(moved, trial[name])
      expect(guard.check()).toBe(trial.vault)
    }
  )

  it.each(['', '-wal', '-shm', '-journal'])(
    'refuses to open the database when therss.sqlite%s became a link or a hard link',
    async (suffix) => {
      const guard = verifyTrial(trial.launch)!
      const other = join(trial.base, 'other.sqlite')
      const path = join(trial.profile, `therss.sqlite${suffix}`)
      const own = join(trial.base, 'own.sqlite')
      if (!suffix) await rename(path, own)
      await writeFile(other, 'other data')
      for (const replace of [symlink, link]) {
        await replace(other, path)
        expect(() => guard.checkBeforeDatabase()).toThrow(`therss.sqlite${suffix}`)
        await rm(path)
      }
      if (!suffix) await rename(own, path)
      expect(guard.checkBeforeDatabase()).toBe(trial.vault)
    }
  )

  it('makes the first database file itself, and only accepts the verified profile', async () => {
    const guard = verifyTrial(trial.launch)!
    expect(guard.checkBeforeDatabase()).toBe(trial.vault)
    expect((await lstat(join(trial.profile, 'therss.sqlite'))).size).toBe(0)
    const moved = join(trial.base, 'moved')
    await rename(trial.profile, moved)
    await symlink(moved, trial.profile)
    expect(() => guard.checkBeforeDatabase()).toThrow('profile')
    await rm(trial.profile)
    await rename(moved, trial.profile)
    expect(guard.checkBeforeDatabase()).toBe(trial.vault)
  })

  it('fails without the marker, and also checks the profile before the database is opened', async () => {
    const guard = verifyTrial(trial.launch)!
    await rename(join(trial.vault, '.therss-trial'), join(trial.base, 'marker'))
    expect(() => guard.check()).toThrow('标记')
    await rename(join(trial.base, 'marker'), join(trial.vault, '.therss-trial'))
    await rename(trial.profile, join(trial.base, 'profile'))
    await mkdir(trial.profile)
    expect(guard.check()).toBe(trial.vault)
    expect(() => guard.checkBeforeDatabase()).toThrow('profile')
  })
})

describe('refusal', () => {
  it('writes one line and ends with a failure', async () => {
    const write = vi.fn()
    const exit = vi.fn()
    const setSessionFolder = vi.fn()
    expect(
      guardTrialLaunch(
        { ...trial.launch, argv: ['electron', '.'] },
        { write, exit },
        setSessionFolder
      )
    ).toBe('refused')
    expect(setSessionFolder).not.toHaveBeenCalled()
    expect(await readdir(trial.directory)).toHaveLength(4)
    expect(write).toHaveBeenCalledOnce()
    expect(write.mock.calls[0]![0]).toMatch(/^试用没有启动：[^\n]+\n$/u)
    expect(exit).toHaveBeenCalledExactlyOnceWith(1)
  })
  it('refuses when Chromium cannot use the folder of the session', () => {
    const write = vi.fn()
    const exit = vi.fn()
    const setSessionFolder = () => {
      throw new Error('no folder')
    }
    expect(guardTrialLaunch(trial.launch, { write, exit }, setSessionFolder)).toBe('refused')
    expect(write).toHaveBeenCalledExactlyOnceWith('试用没有启动：no folder\n')
    expect(exit).toHaveBeenCalledExactlyOnceWith(1)
  })
  it('gives every start of an accepted trial a new private folder for Chromium', async () => {
    const setSessionFolder = vi.fn()
    const output = { write: vi.fn(), exit: vi.fn() }
    for (let start = 0; start < 2; start += 1)
      expect(guardTrialLaunch(trial.launch, output, setSessionFolder)).toMatchObject({
        id: trial.id
      })
    const folders = setSessionFolder.mock.calls.map(([folder]) => folder as string)
    expect(new Set(folders).size).toBe(2)
    for (const folder of folders) {
      expect(dirname(folder)).toBe(trial.directory)
      expect(basename(folder)).toMatch(/^session-[A-Za-z0-9]{6}$/u)
      const stat = await lstat(folder)
      expect(stat.isDirectory()).toBe(true)
      expect(stat.mode & 0o777).toBe(0o700)
    }
  })
  it('does nothing for an accepted trial or without a mark', () => {
    const write = vi.fn()
    const exit = vi.fn()
    const setSessionFolder = vi.fn()
    expect(guardTrialLaunch(trial.launch, { write, exit }, setSessionFolder)).toMatchObject({
      id: trial.id
    })
    setSessionFolder.mockClear()
    expect(
      guardTrialLaunch({ ...trial.launch, packaged: true }, { write, exit }, setSessionFolder)
    ).toBeNull()
    expect(setSessionFolder).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
  })
})

describe('the folder for the data of Chromium', () => {
  const launch = () => {
    let session = ''
    const launched = guardTrialLaunch(trial.launch, { write: vi.fn(), exit: vi.fn() }, (folder) => {
      session = folder
    }) as LaunchedTrial
    return { launched, session }
  }
  const replacements = {
    link: async (session: string, moved: string) => symlink(moved, session),
    'other folder': async (session: string) => mkdir(session),
    file: async (session: string) => writeFile(session, ''),
    nothing: async () => undefined
  }

  it('is recorded for the trial script at every start, without following a link', async () => {
    const record = join(trial.stage, 'session.json')
    const other = join(trial.base, 'other.json')
    await writeFile(other, 'must stay unchanged')
    await symlink(other, record)
    for (let start = 0; start < 2; start += 1) {
      const { session } = launch()
      const { dev, ino } = await lstat(session, { bigint: true })
      expect(JSON.parse(await readFile(record, 'utf8'))).toEqual({
        name: basename(session),
        identity: `${dev}:${ino}`
      })
    }
    expect(await readFile(other, 'utf8')).toBe('must stay unchanged')
  })

  it.each(Object.entries(replacements))('is not in place when %s took its path', async (_, put) => {
    const { launched, session } = launch()
    expect(launched.sessionInPlace()).toBe(true)
    const moved = join(trial.base, 'moved')
    await rename(session, moved)
    await put(session, moved)
    expect(launched.sessionInPlace()).toBe(false)
    await rm(session, { recursive: true, force: true })
    await rename(moved, session)
    expect(launched.sessionInPlace()).toBe(true)
  })

  it('is not in place when its path cannot be read', async () => {
    const { launched } = launch()
    await rename(trial.directory, `${trial.directory}-moved`)
    await writeFile(trial.directory, '')
    expect(launched.sessionInPlace()).toBe(false)
  })

  it('is checked before every quit and every closing window', async () => {
    const { launched, session } = launch()
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const on = (event: string, listener: (...args: never[]) => void) =>
      listeners.set(event, listener as (...args: unknown[]) => void)
    const write = vi.fn(() => {
      throw new Error('no log')
    })
    const kill = vi.fn()
    const check = protectSessionFolder({ on } as QuittingApplication, launched, { write, kill })
    listeners.get('browser-window-created')!({}, { on })
    const all = [
      check,
      ...['before-quit', 'will-quit', 'close'].map((name) => listeners.get(name)!)
    ]
    for (const run of all) run()
    expect(write).not.toHaveBeenCalled()
    expect(kill).not.toHaveBeenCalled()
    await rename(session, join(trial.base, 'moved'))
    // The process ends also when the message cannot be written.
    for (const run of all) expect(() => run()).toThrow('no log')
    expect(kill).toHaveBeenCalledTimes(4)
  })
})

describe('R1 the temporary folder of a trial', () => {
  /** A complete trial outside of the folder that the system gives the user. */
  let outside: string
  beforeEach(() => {
    outside = realpathSync(mkdtempSync(join(import.meta.dirname, '.therss-outside-')))
  })
  afterEach(() => rmSync(outside, { recursive: true, force: true }))

  it('refuses the application before it makes a folder', async () => {
    const trial = await createTrialFolder()
    try {
      const setSession = vi.fn()
      const start = (change: object) => {
        const output = { write: vi.fn(), exit: vi.fn() }
        const before = readdirSync(trial.directory)
        const guard = guardTrialLaunch({ ...trial.launch, ...change }, output, setSession)
        expect(guard).toBe('refused')
        expect(output.write.mock.calls.flat().join('')).toContain('临时目录')
        expect(readdirSync(trial.directory)).toEqual(before)
      }
      start({ temporary: outside })
      start({ env: { ...trial.launch.env, MAC_CHROMIUM_TMPDIR: outside } })
      expect(setSession).not.toHaveBeenCalled()
    } finally {
      rmSync(trial.base, { recursive: true, force: true })
    }
  })

  it('refuses the script before it makes a folder', async () => {
    await expect(createTrial({ temporary: outside })).rejects.toThrow('临时目录')
    expect(readdirSync(outside)).toEqual([])
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'therss-script-')))
    try {
      expect(dirname((await createTrial({ temporary: base })).directory)).toBe(base)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
