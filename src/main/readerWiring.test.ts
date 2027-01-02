import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  CURRENT_NOTES,
  dailyFile,
  dailyJson,
  jsonPaper,
  l1Note,
  put
} from '../core/integrations/reportReader.fixtures'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { workKeyOf } from '../shared/library'
import type { UnifiedRuntimeOptions } from './unifiedRuntime'
import type { ApplicationServices } from './windowApplication'

type Step = 'diagnose' | 'preflight' | 'read' | 'handoff'

/**
 * Boots the real `index.ts` composition root on a temporary database. Only Electron, the window
 * layer and external programs are replaced, so removing the Wiki save wiring fails these tests.
 */
const harness = vi.hoisted(() => {
  interface Hold {
    readonly step: Step
    readonly error: Error | null
    readonly enter: () => void
    readonly released: Promise<void>
  }
  const { AsyncLocalStorage } = process.getBuiltinModule('node:async_hooks')
  /** The pause that belongs to one call of a test. What the call does and awaits sees it too. */
  const ownHold = new AsyncLocalStorage<{ hold: Hold | null }>()
  const createHold = (step: Step, error: Error | null) => {
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>((done) => (enter = done))
    const released = new Promise<void>((done) => (release = done))
    return { hold: { step, error, enter, released }, entered, release }
  }
  const state = {
    userData: '',
    isPackaged: false,
    services: null as unknown,
    /** What the unified interface gets: its page saves and reads the folder with this. */
    wiki: null as unknown,
    exit: vi.fn(),
    output: vi.fn(),
    waits: vi.fn(),
    openExternal: vi.fn(async (_url: string) => undefined),
    hold: null as Hold | null,
    /** Told about each step that begins, whoever asked for it. */
    onStep: null as ((step: Step) => void) | null
  }
  return {
    state,
    /**
     * Pause the next `step` once its real work is done; optionally make it fail on release. Only for
     * a step that nothing in the background does.
     */
    holdNext(step: Step, error: Error | null = null) {
      const { hold, entered, release } = createHold(step, error)
      state.hold = hold
      return { entered, release }
    },
    /**
     * Pause `step` of this one call. The index of the reports checks the folder and reads reports in
     * the background, with the same functions and at any time. It must not take the pause.
     */
    holdOwn<T>(step: Step, call: () => Promise<T>) {
      const { hold, entered, release } = createHold(step, null)
      return { entered, release, result: ownHold.run({ hold }, call) }
    },
    async pass<T>(step: Step, work: () => Promise<T> | T): Promise<T> {
      state.onStep?.(step)
      const place = [ownHold.getStore(), state].find((one) => one?.hold?.step === step)
      const held = place?.hold ?? null
      if (place) place.hold = null
      const result = await work()
      if (!held) return result
      held.enter()
      await held.released
      if (held.error) throw held.error
      return result
    }
  }
})

vi.mock('./macSystem', async (original) =>
  (await import('./macSystem.testSupport')).macSystemOr(original)
)
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  const writeSync = (target: number, text: string) =>
    target === 2 ? harness.state.output(text) : actual.writeSync(target, text)
  return { ...actual, writeSync, default: { ...actual, writeSync } }
})
vi.mock('electron', () => ({
  app: {
    whenReady: () => Promise.resolve(),
    get isPackaged() {
      return harness.state.isPackaged
    },
    getName: () => 'therss',
    getAppPath: () => harness.state.userData,
    getPath: (name: string) =>
      name === 'appData' ? dirname(harness.state.userData) : harness.state.userData,
    requestSingleInstanceLock: () => true,
    exit: harness.state.exit,
    on: vi.fn(),
    quit: vi.fn()
  },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
  clipboard: {},
  dialog: {},
  ipcMain: {},
  net: {},
  safeStorage: {},
  screen: { getAllDisplays: () => [] },
  session: { defaultSession: { webRequest: { onBeforeRequest: vi.fn() } } },
  shell: { openExternal: harness.state.openExternal },
  systemPreferences: { on: vi.fn() }
}))
vi.mock('./unifiedRuntime', () => ({
  UnifiedRuntime: class {
    readonly language = 'zh'
    readonly isQuitting = false
    readonly windowOptions = {}
    constructor({ wiki }: { wiki: unknown }) {
      harness.state.wiki = wiki
    }
    showMenu() {}
  }
}))
vi.mock('./windowApplicationRuntime', () => ({
  WindowApplicationRuntime: class {
    constructor(services: unknown) {
      harness.state.services = services
    }
    registerIpc() {}
  },
  electronSystemActions: {},
  isSafeExternalUrl: () => false
}))
// Startup stops here, after every service is wired and before a window would open.
vi.mock('./windowState', () => ({
  readWindowState: () => {
    harness.state.waits()
    return new Promise(() => undefined)
  },
  writeWindowState: vi.fn()
}))
vi.mock('../core/integrations/llmWikiDiagnostics', async (original) => {
  const actual = await original<typeof import('../core/integrations/llmWikiDiagnostics')>()
  return {
    ...actual,
    inspectLlmWikiVault: (options: Parameters<typeof actual.inspectLlmWikiVault>[0]) =>
      harness.pass('diagnose', () => actual.inspectLlmWikiVault(options))
  }
})
vi.mock('./llmWikiRuntimeWiring', async (original) => {
  const actual = await original<typeof import('./llmWikiRuntimeWiring')>()
  return {
    ...actual,
    buildFixtureWikiDiagnostics: (path: string | null) =>
      harness.pass('diagnose', () => actual.buildFixtureWikiDiagnostics(path))
  }
})
vi.mock('../core/integrations/reportReader', async (original) => {
  const actual = await original<typeof import('../core/integrations/reportReader')>()
  return {
    ...actual,
    confirmReportRootIdentity: (...args: Parameters<typeof actual.confirmReportRootIdentity>) =>
      harness.pass('preflight', () => actual.confirmReportRootIdentity(...args)),
    readReport: (...args: Parameters<typeof actual.readReport>) =>
      harness.pass('read', () => actual.readReport(...args)),
    openVerifiedReportTarget: (...args: Parameters<typeof actual.openVerifiedReportTarget>) =>
      harness.pass('handoff', () => actual.openVerifiedReportTarget(...args))
  }
})

const DATE = '2026-12-20'
const PAPER = '2601.00001'

describe.each(['production', 'fixture'] as const)('Wiki save wiring in %s startup', (mode) => {
  let services: ApplicationServices
  let wiki: UnifiedRuntimeOptions['wiki']
  let sandbox: string
  let rootA: string
  let rootB: string
  const reader = () => services.reader!
  const saveWiki = (path: string | null) => wiki.select(path)
  /** A desktop test reads only reports in its own folder. */
  const makeRoot = () => mkdtemp(join(sandbox, 'root-'))
  /** What the library says to a write from the report with this ticket. */
  const writeFrom = async (ticket: string | undefined) => {
    const { value } = await services.library!.call('change', [
      {
        ...{
          kind: 'mark',
          key: workKeyOf({ arxivId: PAPER })!,
          mark: 'queued',
          value: true,
          by: 'user'
        },
        origin: { kind: 'report', ticket: ticket!, arxivId: PAPER, report: 'daily', date: DATE }
      }
    ])
    return value
  }
  const roundTrip = async () => {
    await saveWiki(rootB)
    await saveWiki(rootA)
  }
  const handoff = async () => {
    const read = await reader().readReport({ kind: 'daily', date: DATE, arxivId: PAPER })
    return {
      kind: 'daily',
      date: DATE,
      arxivId: PAPER,
      format: 'json',
      expectedScope: read.sourceScope,
      expectedTarget: read.result!.noteToken
    }
  }

  beforeAll(async () => {
    sandbox = await realpath(await mkdtemp(join(tmpdir(), 'therss-unified-e2e-')))
    // The real services are those of the default package. Its folder is synthetic here.
    harness.state.isPackaged = mode === 'production'
    // A desktop test may not use the folder of the default package.
    harness.state.userData = join(sandbox, mode === 'production' ? 'therss' : 'profile')
    await mkdir(harness.state.userData)
    ;[rootA, rootB] = [await makeRoot(), await makeRoot()]
    for (const [root, title] of [
      [rootA, 'Source A'],
      [rootB, 'Source B']
    ] as const) {
      await put(
        root,
        dailyFile(DATE, 'json'),
        dailyJson(DATE, [jsonPaper(PAPER, { title, priority: 'direct', score: 9 })])
      )
      await put(root, `${CURRENT_NOTES}/Verified.md`, l1Note(PAPER))
    }
    // No default folder may resolve to a real vault, and no real override may leak in.
    vi.stubEnv('HOME', sandbox)
    vi.stubEnv('THERSS_LLM_WIKI_PATH', undefined)
    vi.stubEnv('THERSS_E2E_READER_ENV_PATH', undefined)
    vi.stubEnv('THERSS_E2E_FIXTURES', mode === 'fixture' ? '1' : undefined)
    vi.resetModules()
    harness.state.services = null
    if (mode === 'fixture') process.argv.push(`--user-data-dir=${harness.state.userData}`)
    try {
      await import('./index')
    } finally {
      if (mode === 'fixture') process.argv.pop()
    }
    await vi.waitFor(() => expect(harness.state.services).not.toBeNull())
    services = harness.state.services as ApplicationServices
    wiki = harness.state.wiki as UnifiedRuntimeOptions['wiki']
    // The start goes on until its window, without an error.
    await vi.waitFor(() => expect(harness.state.waits).toHaveBeenCalled())
    await new Promise((done) => setTimeout(done))
    expect([harness.state.exit.mock.calls, harness.state.output.mock.calls]).toEqual([[], []])
    expect(await saveWiki(rootA)).toMatchObject({ status: 'checked' })
    const config = await reader().saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      obsidian: true
    })
    expect(config).toMatchObject({ status: 'ready', origin: 'wiki-custom', effectiveRoot: rootA })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    harness.state.onStep = null
    await saveWiki(rootA)
    harness.state.openExternal.mockClear()
  })

  afterAll(() => {
    ;(services.repository as unknown as { close(): void }).close()
    vi.unstubAllEnvs()
    return rm(sandbox, { recursive: true, force: true })
  })

  it('commits before a hanging diagnosis, which may then fail, and ends the older tickets', async () => {
    const { ticket } = await reader().readReport({ kind: 'daily', date: DATE })
    expect(await writeFrom(ticket)).toMatchObject({ result: 'done' })
    const held = harness.holdNext('diagnose', new Error('diagnosis failed'))
    const saving = saveWiki(rootB)
    // In the turn of the request, before the diagnosis says anything.
    expect(services.repository.getLlmWikiVaultPath()).toBe(rootB)
    await held.entered
    expect(await writeFrom(ticket)).toMatchObject({ result: 'refused', reason: 'missing' })
    const read = await reader().readReport({ kind: 'daily', date: DATE })
    expect(read.result?.papers[0]?.title).toBe('Source B')
    expect(read.ticket).not.toBe(ticket)
    held.release()
    // Saved, but nothing is known about the folder: not the same as a folder that is not saved.
    expect(await saving).toEqual({ status: 'unchecked', path: rootB })
    expect(await reader().getConfig()).toMatchObject({ status: 'ready', effectiveRoot: rootB })
    expect(await wiki.state()).toMatchObject({
      status: 'checked',
      diagnostics: { customPath: rootB }
    })
  })

  it('does not disturb a running read when the save fails', async () => {
    const held = harness.holdOwn('read', () => reader().readReport({ kind: 'daily', date: DATE }))
    await held.entered
    expect(await saveWiki('relative/path')).toEqual({ status: 'not-saved' })
    vi.spyOn(services.repository, 'saveLlmWikiVaultPath').mockImplementationOnce(() => {
      throw new Error('SQLITE_READONLY')
    })
    expect(await saveWiki(rootB)).toEqual({ status: 'not-saved' })
    held.release()
    expect((await held.result).result?.papers[0]?.title).toBe('Source A')
    expect(services.repository.getLlmWikiVaultPath()).toBe(rootA)
  })

  it.each(['preflight', 'read'] as const)(
    'discards a read held in %s across A to B to A',
    async (step) => {
      const held = harness.holdOwn(step, () => reader().readReport({ kind: 'daily', date: DATE }))
      await held.entered
      await roundTrip()
      held.release()
      const late = await held.result
      expect(late).toMatchObject({ sourceScope: null, result: null })
      expect(late.detail).toMatch(/configuration changed/iu)
    }
  )

  it('discards a configuration check held across A to B to A', async () => {
    const held = harness.holdOwn('preflight', () => reader().getConfig())
    await held.entered
    await roundTrip()
    held.release()
    expect(await held.result).toMatchObject({ status: 'unavailable', sourceScope: null })
  })

  it('pauses the check of the test also when the index checks the folder first', async () => {
    // The index has nothing left to do, so the steps below are those of its next run.
    await vi.waitFor(async () =>
      expect(await services.library!.call('search', ['Source', 'daily'])).toMatchObject({
        value: { index: { state: 'done' } }
      })
    )
    const nextStep = (wanted: Step) =>
      new Promise<void>((done) => {
        harness.state.onStep = (step) => step === wanted && done()
      })
    const indexChecks = nextStep('preflight')
    const held = harness.holdOwn('preflight', async () => {
      await indexChecks
      const indexReads = nextStep('read')
      const checking = reader().getConfig()
      // The index goes on to its first read only when nothing pauses its own check.
      const first = Promise.race([indexReads.then(() => 'index'), checking.then(() => 'test')])
      return { first, checking }
    })
    reader().notifyExternalSourceChanged()
    const { first, checking } = await held.result
    expect(await first).toBe('index')
    await held.entered
    await roundTrip()
    held.release()
    expect(await checking).toMatchObject({ status: 'unavailable', sourceScope: null })
  })

  it('refuses a handoff whose preflight spans A to B to A', async () => {
    const request = await handoff()
    const held = harness.holdOwn('preflight', () => reader().openInObsidian(request))
    const outcome = expect(held.result).rejects.toThrow(/changed/iu)
    await held.entered
    await roundTrip()
    held.release()
    await outcome
    expect(harness.state.openExternal).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'] as const)(
    'reports a late handoff %s after A to B to A as a source change without paths',
    async (result) => {
      const request = await handoff()
      const error = result === 'failure' ? new Error(`cannot open ${rootA}/private.md`) : null
      const held = harness.holdNext('handoff', error)
      const opening = reader()
        .openInObsidian(request)
        .then(
          () => 'opened',
          (reason: Error) => reason.message
        )
      await held.entered
      await roundTrip()
      held.release()
      const message = await opening
      expect(message).toMatch(/source changed/iu)
      expect(message).not.toContain(rootA)
      expect(harness.state.openExternal).toHaveBeenCalledTimes(mode === 'production' ? 1 : 0)
    }
  )

  it('does not re-trust a replaced folder when the same Wiki path is saved again', async () => {
    const root = await makeRoot()
    const replacement = await makeRoot()
    await saveWiki(root)
    const trusted = await reader().getConfig()
    expect(trusted.status).toBe('ready')
    await rename(root, join(await makeRoot(), 'old'))
    await rename(replacement, root)
    await saveWiki(root)
    const refused = await reader().getConfig()
    expect(refused).toMatchObject({ status: 'unavailable', origin: 'wiki-custom' })
    const confirmed = await reader().confirmRoot(refused.rootConfirmationToken)
    expect(confirmed.status).toBe('ready')
    expect(confirmed.sourceScope).not.toBe(trusted.sourceScope)
  })
})
