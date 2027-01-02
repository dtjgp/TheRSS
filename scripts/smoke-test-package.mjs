/**
 * The checks of the test package that show its window. P5 and P6 of
 * docs/audits/2026-12-27-unified-ui/M4_CONTRACT.md, section 12. Only at a time that the user agreed to:
 *
 *   THERSS_TEST_WINDOWS=visible npm run smoke:test-package -- profile    P5, disposable folder
 *   THERSS_TEST_WINDOWS=visible npm run smoke:test-package -- keychain   P5, real encryption
 *   THERSS_TEST_WINDOWS=visible npm run smoke:test-package -- normal     P6, its own real folder
 *
 * `profile` leaves nothing behind. `keychain` makes the keychain entry of the test package when it
 * is absent, and `normal` makes its folder; it does not start when the folder is already there. The
 * script never reads a keychain entry and deletes neither of them. Each mode has a total time, and
 * then the script ends the process that it started.
 */
import './visible-tests-only.mjs'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { arch, argv, stdout } from 'node:process'
import { URL } from 'node:url'
import {
  hasKeychainEntry,
  runCommand,
  timeLimit,
  withFolder,
  withPlaywright,
  withWindow
} from './smoke-application.mjs'

const NAME = 'therss-unified-test'
const NOTICE = '测试版：使用单独的数据，不影响已安装的 TheRSS。'
const TOTAL = 120_000
const executablePath = join(
  import.meta.dirname,
  '../release/unified-test',
  arch === 'arm64' ? 'mac-arm64' : 'mac',
  'TheRSS Test.app/Contents/MacOS/TheRSS Test'
)
const support = join(homedir(), 'Library/Application Support')

const limit = timeLimit(TOTAL)
/** What `withPlaywright` gives this run. */
let given
const run = (tool, args, variables) => runCommand(limit, tool, args, variables)

/** Each wait for the application gets the time that is left now. */
const step = (run) => limit.within('A step of the check', run)

/** Shows the window of one start and closes it again. */
function withApplication({ args, extra = {} }, check) {
  const launch = (timeout) =>
    given.electron.launch({
      ...{ executablePath, args, timeout, colorScheme: null },
      env: { ...given.environment, ...extra }
    })
  return withWindow(limit, launch, async (application) => {
    const page = await step((timeout) => application.firstWindow({ timeout }))
    await step((timeout) => page.getByText(NOTICE).waitFor({ timeout }))
    assert.match(new URL(page.url()).pathname, /\/unified\.html$/u)
    const ask = (question) => step(() => application.evaluate(question))
    assert.equal(await ask(({ app }) => app.getName()), NAME)
    return check(page, ask, application.process().pid)
  })
}

/**
 * A folder that the start check accepts for a desktop test. It is removed afterwards. `options` are
 * for each start with this folder.
 */
const withProfile = (check, options = []) =>
  withFolder(given.temporary, 'therss-unified-e2e-', async (parent) => {
    const profile = join(parent, 'profile')
    await mkdir(profile, { mode: 0o700 })
    const extra = { THERSS_E2E_FIXTURES: '1' }
    return check(profile, { args: [`--user-data-dir=${profile}`, ...options], extra })
  })

/** The files that the application and its helpers hold open. Only a supplement to the checks. */
function assertInstalledDataClosed(root) {
  const children = run('/bin/ps', ['-axo', 'pid=,ppid='])
    .stdout.trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/u).map(Number))
    .filter(([, parent]) => parent === root)
    .map(([pid]) => pid)
  // lsof answers 1 when one of the processes has already ended.
  const { stdout: files } = run('/usr/sbin/lsof', ['-Fn', '-p', [root, ...children].join(',')])
  assert.match(files, /TheRSS Test\.app/u, 'lsof did not list the application')
  assert.ok(!files.includes(`${join(support, 'therss')}/`), 'The installed data is open')
}

const describeEntry = (existed) =>
  existed ? 'was already there, so this run does not show that it was made' : 'is new'

/** `profile` needs no encryption, so none of its starts may reach the real keychain. */
const withMockKeychain = (check) => withProfile(check, ['--use-mock-keychain'])

async function profileCheck() {
  await withMockKeychain(async (profile, start) => {
    const openAppearance = async (page) => {
      const settings = page.getByRole('button', { name: '设置', exact: true })
      await step((timeout) => settings.click({ timeout }))
      const appearance = page.getByRole('tab', { name: '外观', exact: true })
      await step((timeout) => appearance.click({ timeout }))
      return page.getByRole('combobox', { name: '主题' })
    }
    const savedTheme = () => {
      const file = join(profile, 'unified-ui.json')
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).theme : null
    }
    await withApplication(start, async (page, _ask, root) => {
      const theme = await openAppearance(page)
      await step((timeout) => theme.selectOption('dark', { timeout }))
      for (let wait = 0; savedTheme() !== 'dark' && wait < 50; wait++)
        await step(() => page.waitForTimeout(100))
      assert.equal(savedTheme(), 'dark')
      assertInstalledDataClosed(root)

      const second = run(executablePath, start.args, { ...given.environment, ...start.extra })
      assert.equal(second.status, 1)
      assert.match(second.stderr, /测试包已经打开/u)
      await withMockKeychain((_profile, other) => withApplication(other, async () => undefined))
    })
    await withApplication(start, async (page) => {
      const theme = await openAppearance(page)
      assert.equal(await step((timeout) => theme.inputValue({ timeout })), 'dark')
    })
  })
  return ['P5 passed: the page, the preference after a new start, one window for each folder']
}

async function keychainCheck() {
  const existed = hasKeychainEntry(NAME, run)
  await withProfile((_profile, start) =>
    withApplication(start, async (_page, ask) => {
      const result = await ask(async ({ safeStorage }) => {
        const { Buffer } = globalThis.process.getBuiltinModule('node:buffer')
        const sample = ['TheRSS', 'test', 'package'].join('-')
        const isAvailable = await safeStorage.isAsyncEncryptionAvailable()
        const secret = await safeStorage.encryptStringAsync(sample)
        const { result: text } = await safeStorage.decryptStringAsync(secret)
        return {
          isAvailable,
          hidesText: !secret.includes(Buffer.from(sample)),
          comesBack: text === sample
        }
      })
      assert.deepEqual(result, { isAvailable: true, hidesText: true, comesBack: true })
    })
  )
  assert.ok(hasKeychainEntry(NAME, run), 'The keychain has no entry of the test package')
  return [
    'P5 passed: real encryption hides the text and returns it',
    `The keychain entry of the test package ${describeEntry(existed)}`
  ]
}

async function normalCheck() {
  const folder = join(support, NAME)
  // Its database may name reports that the user selected, and a second first start proves nothing.
  assert.ok(
    !existsSync(folder),
    `P6 did not start: ${folder} already exists. Ask the user before it is used again; do not delete it.`
  )
  assert.ok(hasKeychainEntry(NAME, run), 'P6 did not start: run `keychain` first')
  await withApplication({ args: [] }, async (_page, ask, root) => {
    assert.equal(await ask(({ app }) => app.getPath('userData')), folder)
    assertInstalledDataClosed(root)
  })
  assert.ok(readdirSync(folder).includes('therss.sqlite'))
  return [
    'P6 passed: the folder of the test package is new',
    'Its keychain entry was there before this run; `keychain` reports whether it was new'
  ]
}

const checks = { profile: profileCheck, keychain: keychainCheck, normal: normalCheck }
const check = Object.hasOwn(checks, argv[2] ?? '') ? checks[argv[2]] : null
assert.ok(check && argv.length === 3, 'Choose one: profile, keychain or normal')
assert.ok(existsSync(executablePath), 'Make the test package first: npm run package:test')
/** Each check returns its result. It is shown only after the folder is removed, and in time. */
const result = await withPlaywright((tools) => {
  given = tools
  return check()
})
limit.left()
stdout.write(`${result.join('\n')}\n`)
