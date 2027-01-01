import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type ElectronApplication, type Locator } from '@playwright/test'
import { launchDesktop, loadedWindow, withTemporaryDirectory } from './support/unifiedApp'
import { protectKeys, recordOutput } from './support/unifiedKeys'
import { beginIn, LANGUAGES, NAMES, openPage, type Language } from './support/unifiedLanguage'
import { MORE, openSettings } from './support/unifiedLanguagePages'
import { readDatabase } from './support/unifiedLibrary'
import { unified } from './support/unifiedReading'

/**
 * SW10: the stored key is there, but the system does not give it back. The stand-in for the
 * keychain refuses every ciphertext that it did not make itself, so this goes the whole way from
 * the cipher of the main process to the page, for a search, for an analysis and for the test of the
 * connection. There is no real key, and also no synthetic one.
 */
protectKeys()

const TITLE = 'Semantic expansion search for edge intelligence'
const CIPHERTEXT = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255, 0, 17])
/** The error of the cipher itself. Nothing may have it, neither the page nor the output. */
const CAUSE = /Not a ciphertext/u
/** The page has its own words also for the fixed text. Electron writes that one into the output. */
const RAW = /Not a ciphertext|could not be read|ProviderKeyUnreadable|remote method/u

/** The first start makes the database and one result, with a local program and without a key. */
async function prepare(profile: string): Promise<void> {
  const application = await launchDesktop(profile, 'unified')
  try {
    const page = await application.firstWindow()
    await page.evaluate(() =>
      window.therss!.searchDiscover(
        { intent: 'edge intelligence', sources: ['arxiv'], runner: 'codex' },
        '6f1c1b5e-7a35-4e0e-9f1d-000000000071'
      )
    )
  } finally {
    await application.close()
  }
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    database
      .prepare(
        `INSERT INTO model_provider
           (id, name, protocol, base_url, model, secret_ciphertext, updated_at)
         VALUES ('default', 'Service', 'openai-compatible', 'https://service.example/v1',
           'small-model', ?, '2026-12-01T00:00:00.000Z')`
      )
      .run(CIPHERTEXT)
  } finally {
    database.close()
  }
}

/** Everything that a request with this key could have changed. */
const stored = (profile: string) =>
  readDatabase(profile, (database) => {
    const count = (table: string) =>
      database.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number
    const service = database.prepare('SELECT * FROM model_provider').get() as {
      secret_ciphertext: Buffer
    }
    return {
      service: { ...service, secret_ciphertext: service.secret_ciphertext.toString('hex') },
      searches: count('discover_session'),
      analyses: count('analysis_artifact')
    }
  })

/** Counts every request of the main process. The tests refuse each one, and this counts it too. */
async function countRequests(application: ElectronApplication): Promise<() => Promise<number>> {
  await application.evaluate(({ net }) => {
    const state = globalThis as { therssRequests?: number }
    state.therssRequests = 0
    const watch = (target: object, names: readonly string[]) => {
      const members = target as Record<string, (...args: unknown[]) => unknown>
      for (const name of names) {
        const refuse = members[name]!
        members[name] = (...args) => {
          state.therssRequests! += 1
          return refuse(...args)
        }
      }
    }
    watch(net, ['fetch', 'request'])
    watch(globalThis, ['fetch'])
    for (const name of ['node:http', 'node:https'] as const)
      watch(process.getBuiltinModule(name), ['request', 'get'])
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
  const read = () =>
    application.evaluate(() => (globalThis as { therssRequests?: number }).therssRequests!)
  // The counter works: this one is refused and counted.
  await application.evaluate(({ net }) => net.fetch('https://service.example/').catch(() => null))
  expect(await read()).toBe(1)
  await application.evaluate(() => {
    ;(globalThis as { therssRequests?: number }).therssRequests = 0
  })
  return read
}

/** The text that is seen. The button “try again” can stand in the same line. */
const noticeIn = (place: Locator, language: Language) =>
  place.getByRole('status').filter({ hasText: NAMES[language].keyUnreadable })

for (const language of LANGUAGES)
  test(`SW10 系统拒绝给出密钥时，检索、分析和测试连接都显示专门提示，密文不变，没有请求（${language}）`, async () => {
    const { discover, analysis, tabs, reader } = NAMES[language]
    await withTemporaryDirectory(async (directory) => {
      const profile = join(directory, 'profile')
      await prepare(profile)
      const before = stored(profile)
      expect(before).toMatchObject({ searches: 1, analyses: 0 })

      const application = await launchDesktop(profile, 'unified')
      try {
        const page = await loadedWindow(application)
        const output = recordOutput(application, page)
        await beginIn(page, language)
        const requests = await countRequests(application)
        const pageText = () => page.evaluate(() => document.documentElement.outerHTML)

        await openPage(page, language, 'discover')
        const main = page.getByRole('main')
        await expect(main.getByRole('button', { name: TITLE, exact: true })).toBeVisible()
        await main.getByRole('button', { name: discover.runner }).click()
        await page
          .getByRole('menu', { name: discover.runnerMenu })
          .getByRole('menuitemradio', { name: discover.provider })
          .click()
        const question = main.getByRole('textbox', { name: discover.question })
        await question.fill('structured pruning')
        await main.getByRole('button', { name: discover.search, exact: true }).click()
        await expect(noticeIn(main, language)).toBeVisible()
        // The question and the earlier results are still there.
        await expect(question).toHaveValue('structured pruning')
        await expect(main.getByRole('button', { name: TITLE, exact: true })).toBeVisible()
        expect(await pageText()).not.toMatch(RAW)
        expect(stored(profile)).toEqual(before)

        await main.getByRole('button', { name: TITLE, exact: true }).click()
        const pane = page.getByRole('region', { name: reader })
        await pane.getByRole('tab', { name: tabs.analysis, exact: true }).click()
        await pane.getByRole('combobox', { name: analysis.runner }).selectOption('model-provider')
        await pane.getByRole('button', { name: analysis.start, exact: true }).click()
        await expect(noticeIn(pane, language)).toBeVisible()
        expect(await pageText()).not.toMatch(RAW)

        // The settings say that there is a key, and only the press on the test reads it.
        const { settings } = MORE[language]
        await openSettings(page, language, 'analysis')
        const test = page.getByRole('button', { name: settings.test, exact: true })
        await expect(test).not.toHaveAttribute('aria-disabled', 'true')
        await expect(noticeIn(page.getByRole('tabpanel'), language)).toHaveCount(0)
        await test.click()
        await expect(noticeIn(page.getByRole('tabpanel'), language)).toBeVisible()
        expect(await pageText()).not.toMatch(RAW)

        expect(stored(profile)).toEqual(before)
        expect(await requests()).toBe(0)
        expect(output()).toContain('ProviderKeyUnreadableError')
        expect(output()).not.toMatch(CAUSE)
      } finally {
        await application.close()
      }
      expect(stored(profile)).toEqual(before)
      expect(before.service.secret_ciphertext).toBe(CIPHERTEXT.toString('hex'))
    })
  })

test('SW10 同一个假加密器给出它自己的密文时，检索照常完成', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    await prepare(profile)
    const database = new Database(join(profile, 'therss.sqlite'))
    // An empty text, written as the stand-in writes it.
    database
      .prepare('UPDATE model_provider SET secret_ciphertext = ?')
      .run(Buffer.from('therss-fixture-cipher:'))
    database.close()
    const application = await launchDesktop(profile, 'unified')
    try {
      const page = await application.firstWindow()
      await openPage(page, 'zh', 'discover')
      await expect(unified(page).navigation).toBeVisible()
      const answer = await page.evaluate(() =>
        window.therss!.searchDiscover(
          { intent: 'edge intelligence', sources: ['arxiv'], runner: 'model-provider' },
          '6f1c1b5e-7a35-4e0e-9f1d-000000000072'
        )
      )
      expect(answer.items.map(({ title }) => title)).toEqual([TITLE])
    } finally {
      await application.close()
    }
  })
})
