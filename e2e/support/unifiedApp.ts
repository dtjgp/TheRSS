import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cwd, env } from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { TEST_FOLDER_PREFIXES } from '../../src/main/libraryAccess'
import { StillRunning } from './endApplications'

/** The value of `THERSS_UI`, which changes nothing. Also an empty one is in the environment. */
export type RequestedInterface = string | undefined

/**
 * The environment of a disposable launch. Every THERSS_* value and the development server address
 * are dropped, so a developer's own settings and folders cannot reach the application under test.
 */
export function isolatedEnvironment(
  ui: RequestedInterface,
  extra: Readonly<Record<string, string>> = {}
): Record<string, string> {
  const inherited = Object.entries(env).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === 'string' &&
      !entry[0].startsWith('THERSS_') &&
      !entry[0].startsWith('ELECTRON_')
  )
  return {
    ...Object.fromEntries(inherited),
    THERSS_E2E_FIXTURES: '1',
    ...(ui === undefined ? {} : { THERSS_UI: ui }),
    ...extra
  }
}

/**
 * Starts the built application on a disposable profile. The profile exists before the start, because
 * the unified interface refuses a folder that it did not verify.
 */
export async function launchDesktop(
  userDataDir: string,
  ui: RequestedInterface,
  extra: Readonly<Record<string, string>> = {}
): Promise<ElectronApplication> {
  await mkdir(userDataDir, { recursive: true, mode: 0o700 })
  return electron.launch({
    args: [`--user-data-dir=${userDataDir}`, '.'],
    env: isolatedEnvironment(ui, extra),
    // The page follows the appearance of the application, not a fixed light one.
    colorScheme: null
  })
}

/**
 * The first window after its start is complete. A test that loads the page again earlier would
 * disturb the start, and the application would answer with a load of its own.
 */
export async function loadedWindow(application: ElectronApplication): Promise<Page> {
  const page = await application.firstWindow()
  await expect
    .poll(() =>
      application.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map(({ webContents }) => [
          webContents.getURL() !== '',
          webContents.isLoadingMainFrame()
        ])
      )
    )
    .toEqual([[true, false]])
  return page
}

/** Every window of the application has the built page of its interface, and nothing else. */
export async function expectOnlyUnified(application: ElectronApplication): Promise<void> {
  const addresses = await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map(({ webContents }) => webContents.getURL())
  )
  const page = pathToFileURL(join(cwd(), 'out/renderer/unified.html')).href
  expect(addresses.map((address) => address.replace(/[?#].*$/u, ''))).toEqual([page])
  // What the page draws: the old pages have no such part.
  for (const window of application.windows())
    await expect(window.getByRole('navigation', { name: '主导航' })).toBeVisible()
}

/**
 * After a start or a new load, before the first key. React shows the search field and registers the
 * shortcuts of the page in a later task, so a key between the two is lost. Usually this takes less
 * than two milliseconds, but more on a busy computer. A quiet window can stay without an idle time
 * or a frame, so the listeners themselves are the sign.
 */
export async function readyForKeys(page: Page): Promise<void> {
  await expect(page.getByRole('combobox', { name: /^(?:搜索|Search)$/u })).toBeVisible()
  const client = await page.context().newCDPSession(page)
  try {
    await expect
      .poll(async () => {
        const { result } = await client.send('Runtime.evaluate', { expression: 'document' })
        const { listeners } = await client.send('DOMDebugger.getEventListeners', {
          objectId: result.objectId!
        })
        return listeners.some(({ type }) => type === 'keydown')
      })
      .toBe(true)
  } finally {
    await client.detach()
  }
}

/**
 * Runs a test with one real temporary directory and removes it afterwards. The directory stays when
 * a process of the test may still use it.
 */
export async function withTemporaryDirectory<T>(
  run: (directory: string) => Promise<T>
): Promise<T> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), TEST_FOLDER_PREFIXES[1])))
  let isUsed = false
  try {
    return await run(directory)
  } catch (error) {
    isUsed = error instanceof StillRunning
    throw error
  } finally {
    if (!isUsed) await rm(directory, { recursive: true, force: true })
  }
}
