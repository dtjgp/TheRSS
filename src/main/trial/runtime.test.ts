import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResearchRepository } from '../../core/storage/researchRepository'
import type { ReaderSettings } from '../../shared/readerWorkspace'
import type { ReaderWiring } from '../readerWiring'
import type { TrialControl } from './control'
import { verifyTrial } from './guard'
import { createTrialFolder, type TrialFolder } from './trialFolder.testSupport'

const f = vi.hoisted(() => ({
  windows: [] as unknown[],
  message: vi.fn(async () => ({ response: 0 })),
  real: vi.fn(),
  listener: undefined as unknown
}))
vi.mock('electron', () => ({
  BrowserWindow: {
    getFocusedWindow: () => null,
    getAllWindows: () => f.windows,
    fromWebContents: () => null
  },
  dialog: { showMessageBox: f.message },
  net: { request: f.real, fetch: f.real },
  safeStorage: { encryptString: f.real, decryptString: f.real },
  session: {
    defaultSession: {
      webRequest: { onBeforeRequest: (listener: unknown) => (f.listener = listener) }
    }
  },
  shell: { openExternal: f.real, openPath: f.real },
  ShareMenu: class {
    popup() {
      f.real()
    }
  },
  utilityProcess: { fork: f.real },
  clipboard: {},
  ipcMain: {},
  Menu: {}
}))
// Only the call that restores the named imports of this test process is left out.
vi.mock('node:module', () => ({ syncBuiltinESMExports: () => undefined }))
vi.mock('node:http', () => ({ default: { request: f.real, get: f.real } }))
vi.mock('node:https', () => ({ default: { request: f.real, get: f.real } }))
vi.mock('node:child_process', () => ({ default: { spawn: f.real }, spawn: f.real }))
import { TRIAL_CONTROL_NAME, startTrial } from './runtime'

// This file replaces the processes that macOS would answer with.
vi.mock('../macSystem', async () => {
  const [{ realpathSync }, { tmpdir }] = [await import('node:fs'), await import('node:os')]
  return { userTemporaryFolder: () => realpathSync(tmpdir()) }
})

const DEFAULTS: ReaderSettings = {
  enabled: true,
  root: null,
  daily: true,
  weekly: true,
  dailyDir: 'Daily',
  weeklyDir: 'Weekly',
  notesDir: 'Notes',
  format: 'auto',
  linkNotes: true,
  obsidian: false
}
let folder: TrialFolder
const realFetch = globalThis.fetch
beforeEach(async () => {
  folder = await createTrialFolder()
  f.windows = []
  vi.clearAllMocks()
})
afterEach(async () => {
  globalThis.fetch = realFetch
  Reflect.deleteProperty(globalThis, TRIAL_CONTROL_NAME)
  await rm(folder.base, { recursive: true, force: true })
})
const cipher = {
  isAvailable: async () => true,
  encrypt: async () => f.real(),
  decrypt: async () => f.real()
}
const start = () => {
  const trial = startTrial(verifyTrial(folder.launch)!, cipher as never)
  const control = (globalThis as Record<string, unknown>)[TRIAL_CONTROL_NAME] as TrialControl
  return { trial, control }
}

describe('services of a trial', () => {
  it('records external addresses and links, and tells where they would go', async () => {
    const { trial, control } = start()
    await trial.system.openExternal('https://user.example.org/a?b=c')
    await trial.system.openExternal('obsidian://open?path=x')
    expect(control.opened()).toEqual([
      { type: 'https', host: 'user.example.org' },
      { type: 'obsidian', host: 'open' }
    ])
    expect(f.message).toHaveBeenCalledWith(
      expect.objectContaining({
        message: '试用中不打开外部内容',
        detail: 'https://user.example.org/a?b=c'
      })
    )
    f.windows = [{}]
    const link = { title: 'Paper', url: 'https://example.org/' }
    expect(trial.system.shareLink({} as never, link)).toBe(true)
    expect(control.shared()).toEqual([link])
    expect(f.message).toHaveBeenLastCalledWith(f.windows[0], expect.anything())
    expect(await trial.system.chooseFolder({} as never, 'x')).toEqual({
      canceled: true,
      path: null
    })
    expect(f.real).not.toHaveBeenCalled()
  })

  it('records the question before a window closes, and leaves unless a test answers', async () => {
    const { trial, control } = start()
    const shown = { notes: true, settings: false, saving: false }
    const ask = () =>
      trial.system.confirmLeave({} as never, 'close', { requestId: '1', ...shown }, 'zh')
    expect(await ask()).toBe(true)
    control.answer('leave', { value: false })
    expect(await ask()).toBe(false)
    expect(control.leaves()).toEqual([
      { kind: 'close', ...shown },
      { kind: 'close', ...shown }
    ])
    expect(f.message).not.toHaveBeenCalled()
  })

  it('refuses the connection test and shows that this is a trial', async () => {
    const { trial } = start()
    await expect(trial.testProvider()).rejects.toThrow('试用中不提供')
    expect(trial.windowTitle).toBe('TheRSS 试用')
    expect(trial.pageOptions).toEqual({ query: { trial: '1' } })
  })

  it('turns Obsidian on once, also when the first start was interrupted', () => {
    const database = new Database(':memory:')
    const save = vi.fn(() => {
      throw new Error('interrupted')
    })
    const repository = new ResearchRepository(database)
    vi.spyOn(repository, 'getReaderSettings').mockReturnValue(DEFAULTS)
    vi.spyOn(repository, 'saveReaderSettings').mockImplementation(save)
    const { trial } = start()
    expect(() => trial.createServices(repository, database)).toThrow('interrupted')
    save.mockImplementation(() => undefined as never)
    for (let count = 0; count < 2; count++) trial.createServices(repository, database)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULTS, obsidian: true })
    database.close()
  })

  it('answers with its own vault, and with no other path after a replacement', async () => {
    const { trial } = start()
    expect(trial.vaultPath()).toBe(folder.vault)
    await rm(join(folder.vault, '.therss-trial'))
    expect(trial.vaultPath()).not.toMatch(/^\//u)
  })

  it('accepts only its own vault as a saved folder', async () => {
    const saveSettings = vi.fn(async () => 'saved')
    const select = vi.fn(async () => 'selected')
    const state = vi.fn(async () => 'state')
    const { trial } = start()
    const guarded = trial.guardReader({
      reader: { saveSettings },
      wikiSettings: { select, state }
    } as unknown as ReaderWiring)
    const settings = (root: string | null) => ({ ...DEFAULTS, root })
    await expect(guarded.reader.saveSettings(settings('/elsewhere'))).rejects.toThrow('试用')
    expect(saveSettings).not.toHaveBeenCalled()
    expect(await guarded.wikiSettings.select('/elsewhere')).toEqual({ status: 'not-saved' })
    expect(select).not.toHaveBeenCalled()
    for (const path of [folder.vault, null]) {
      await guarded.reader.saveSettings(settings(path))
      expect(await guarded.wikiSettings.select(path)).toBe('selected')
    }
    expect(await guarded.wikiSettings.state()).toBe('state')
    expect([saveSettings, select].map(({ mock }) => mock.calls.length)).toEqual([2, 2])
  })

  it('keeps the state of the window in memory', async () => {
    const { windowState } = start().trial
    const fallback = { x: 80, y: 60, width: 1360, height: 880 }
    const areas = [{ x: 0, y: 0, width: 1728, height: 1080 }]
    const file = join(folder.profile, 'window-state.json')
    const saved = { bounds: { x: 10, y: 20, width: 900, height: 700 }, maximized: true }
    await writeFile(file, JSON.stringify(saved))
    expect(windowState.read(fallback, areas)).toEqual({ bounds: fallback, maximized: false })
    const next = { ...saved, bounds: { ...saved.bounds, width: 1000 } }
    windowState.write(next)
    expect(windowState.read(fallback, areas)).toEqual(next)
    expect(await readdir(folder.profile)).toEqual(['therss.sqlite', 'window-state.json'])
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(saved)
  })

  it('does not start when a folder was replaced after the first check', async () => {
    const guard = verifyTrial(folder.launch)!
    await rm(folder.stage, { recursive: true })
    expect(() => startTrial(guard, cipher as never)).toThrow('stage')
    expect(TRIAL_CONTROL_NAME in globalThis).toBe(false)
  })
})
