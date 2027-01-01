/**
 * SW8 of docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md: the default package of this build opens
 * its interface from its own files, and the preload works. `THERSS_UI=appkit` and `THERSS_UI=web`,
 * which opened the old interfaces before version 0.7.0, change nothing. It saves no key, so it asks
 * for no encryption and does not touch the keychain. It starts with the mark of the tests, so it
 * does not prove a start without it.
 */
import './visible-tests-only.mjs'
import assert from 'node:assert/strict'
import { log } from 'node:console'
import { lstat, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { arch, platform } from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { timeLimit, withFolder, withPlaywright, withWindow } from './smoke-application.mjs'

if (platform !== 'darwin') {
  throw new Error('The packaged-app smoke check currently supports macOS only')
}

const contents = join(
  import.meta.dirname,
  '../release',
  arch === 'arm64' ? 'mac-arm64' : 'mac',
  'TheRSS.app/Contents'
)
const executablePath = join(contents, 'MacOS/TheRSS')
const executableStat = await lstat(executablePath)
if (!executableStat.isFile() || executableStat.isSymbolicLink()) {
  throw new Error(`Packaged TheRSS executable is invalid: ${executablePath}`)
}

for (const name of [
  'README.md',
  'GoogleSans-OFL.txt',
  'GoogleSans-TRADEMARKS.md',
  'MaterialSymbols-LICENSE.txt',
  'Temml-LICENSE.txt'
]) {
  const licenseStat = await lstat(join(contents, 'Resources/licenses', name)).catch(() => null)
  if (!licenseStat?.isFile() || licenseStat.size === 0) {
    throw new Error(`Packaged license file is missing or empty: ${name}`)
  }
}

const PAGE = pathToFileURL(join(contents, 'Resources/app.asar/out/renderer/unified.html')).href
/** Nothing, and the two values of the old interfaces. */
const VALUES = [undefined, 'appkit', 'web']

const limit = timeLimit(180_000)
const step = (run) => limit.within('A step of the check', run)
await withPlaywright(async ({ electron, temporary, environment }) => {
  for (const value of VALUES)
    // The names that `libraryAccess.ts` accepts for a desktop test.
    await withFolder(temporary, 'therss-unified-e2e-', async (folder) => {
      const profile = join(folder, 'profile')
      await mkdir(profile, { mode: 0o700 })
      const launch = (timeout) =>
        electron.launch({
          ...{
            executablePath,
            timeout,
            args: [`--user-data-dir=${profile}`, '--use-mock-keychain']
          },
          env: {
            ...{ ...environment, THERSS_E2E_FIXTURES: '1' },
            ...(value ? { THERSS_UI: value } : {})
          }
        })
      await withWindow(limit, launch, async (application) => {
        const page = await step((timeout) => application.firstWindow({ timeout }))
        const hasPreload = () => Boolean(globalThis.therss?.unified)
        await step((timeout) => page.waitForFunction(hasPreload, undefined, { timeout }))
        const navigation = page.getByRole('navigation', { name: '主导航' })
        await step((timeout) => navigation.waitFor({ timeout }))
        // A window is made hidden and shows itself later. The page alone does not prove that.
        const isOnScreen = () =>
          application.evaluate(({ BrowserWindow }) => {
            const windows = BrowserWindow.getAllWindows()
            return windows.length === 1 && windows[0].isVisible() && !windows[0].isMinimized()
          })
        await step(async (timeout) => {
          const end = Date.now() + timeout
          while (!(await isOnScreen())) {
            if (Date.now() >= end) throw new Error('There is not one visible window')
            await delay(100)
          }
        })
        // All windows, so that no other one is there behind it.
        const addresses = await step(() =>
          application.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((window) => window.webContents.getURL())
          )
        )
        assert.deepEqual(
          addresses.map((address) => address.replace(/[?#].*$/u, '')),
          [PAGE]
        )
        log(`The package opened its interface with THERSS_UI ${value ?? 'not set'}`)
      })
    })
})
// The last question before the result: is the total time over?
limit.left()
log(`Packaged app smoke passed: ${executablePath}`)
