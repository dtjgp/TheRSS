import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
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

/** The size of the first window, as in `src/main/index.ts`. */
const START = { width: 1360, height: 880 }

/**
 * Gives the first window the size of a start, also when the screen is smaller. The screen of a build
 * server has a width of 1024 points, and a window of that width has the narrow navigation, without
 * the names of the projects. A size that a test has stored stays.
 */
export async function giveStartSize(
  application: ElectronApplication,
  userDataDir?: string
): Promise<void> {
  if (userDataDir) {
    const text = await readFile(join(userDataDir, 'window-state.json'), 'utf8').catch(() => null)
    const stored = text === null ? null : (JSON.parse(text) as { bounds: { width: number } })
    if (stored && stored.bounds.width < START.width) return
  }
  await application.evaluate(({ app, BrowserWindow }, size) => {
    const enlarge = (window: Electron.BrowserWindow) => {
      const [width, height] = window.getSize() as [number, number]
      if (width < size.width || height < size.height) window.setSize(size.width, size.height)
    }
    const whenShown = (window: Electron.BrowserWindow) => {
      if (window.isVisible()) enlarge(window)
      else {
        // A test can choose a size before the window is shown. That one stays. A comparison of the
        // sizes does not tell this: on a small screen, macOS changes the size itself at this moment.
        let isChosen = false
        const names = ['setSize', 'setBounds'] as const
        for (const name of names) {
          const change = window[name].bind(window) as (...args: unknown[]) => void
          Object.assign(window, {
            [name]: (...args: unknown[]) => {
              isChosen = true
              change(...args)
            }
          })
        }
        window.once('show', () => {
          for (const name of names) Reflect.deleteProperty(window, name)
          if (!isChosen) enlarge(window)
        })
      }
    }
    const [window] = BrowserWindow.getAllWindows()
    if (window) whenShown(window)
    else app.once('browser-window-created', (_event, created) => whenShown(created))
  }, START)
}

/**
 * The clock of 24 hours, which the tests expect. The application follows the setting of macOS, and a
 * build server has a clock of 12 hours. `unified-checklist.spec.ts` tests both.
 */
export const CLOCK: readonly string[] =
  // Temporary, for the job `window-diagnosis`.
  env.THERSS_E2E_SYSTEM_CLOCK === '1' ? [] : ['-AppleICUForce24HourTime', 'YES']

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
  const application = await electron.launch({
    args: [`--user-data-dir=${userDataDir}`, '.', ...CLOCK],
    env: isolatedEnvironment(ui, extra),
    // The page follows the appearance of the application, not a fixed light one.
    colorScheme: null
  })
  await giveStartSize(application, userDataDir)
  return application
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
