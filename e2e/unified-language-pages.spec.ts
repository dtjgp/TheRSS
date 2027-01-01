import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { IPC_CHANNELS, UNIFIED_CHANNELS } from '../src/shared/ipc'
import type { LibraryChange } from '../src/shared/library'
import { launchDesktop, loadedWindow, withTemporaryDirectory } from './support/unifiedApp'
import { newKey, protectKeys, typeKey } from './support/unifiedKeys'
import {
  beginIn,
  FOLDER_PATH,
  LANGUAGES,
  NAMES,
  openAppearance,
  openPage,
  scanOf,
  type Language
} from './support/unifiedLanguage'
import { CONTENT, resultOf, TRIAL_OWN, writeReports } from './support/unifiedLanguageContent'
import {
  createProject,
  fillStatistics,
  MORE,
  openAllSources,
  openPlace,
  openSettings
} from './support/unifiedLanguagePages'
import { addNotes, arxivKey, changeLibrary, reportOrigin } from './support/unifiedLibrary'
import { withReading } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { gateOf, receipts } from './support/unifiedWiki'

/**
 * LA6 to LA8, second part: the library, the projects, the statistics, the settings, the help and
 * the knowledge base. The first part is in `unified-language.spec.ts`.
 */
protectKeys()

const [FIRST, SECOND] = ['2601.00001', '2601.00002']
/** What a source of the test application returns, and where the reports were looked for. */
const ITEM_TITLE = 'BAAI edge intelligence fixture'
const ITEM_SUMMARY = 'A configured-source fixture for the unified daily stream.'
const DAILY_FOLDERS = 'Literatures/Digests/ArXiv_Daily、Literature/Digests/ArXiv_Daily'
const exact = (page: Page, text: string) => page.getByText(text, { exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const dialogOf = (page: Page) => page.getByRole('dialog')
const mark = async (page: Page, arxivId: string, name: 'saved' | 'queued' | 'dismissed') =>
  changeLibrary(page, {
    ...{ kind: 'mark', mark: name, by: 'user', value: true },
    key: arxivKey(arxivId),
    origin: await reportOrigin(page, arxivId)
  } as LibraryChange)

/** Answers one method of `window.therss.unified` in the main process, or loses its answer. */
const replaceUnified = (
  application: ElectronApplication,
  name: keyof typeof UNIFIED_CHANNELS,
  mode: 'refuse' | 'lose' | 'open'
) =>
  application.evaluate(
    ({ ipcMain }, { channel, mode }) => {
      type Handler = (...args: unknown[]) => unknown
      const { _invokeHandlers: handlers } = ipcMain as unknown as {
        _invokeHandlers: Map<string, Handler>
      }
      const scope = globalThis as { therssReal?: Map<string, Handler> }
      const reals = (scope.therssReal ??= new Map())
      const real = reals.get(channel) ?? handlers.get(channel)!
      reals.set(channel, real)
      handlers.set(channel, async (...args) => {
        if (mode === 'refuse') throw new Error('Refused by the test')
        const answer = await real(...args)
        if (mode === 'lose') throw new Error('The answer was lost by the test')
        return answer
      })
    },
    { channel: UNIFIED_CHANNELS[name], mode }
  )

/** The page learns from the main process that this system has a clock with 12 hours. */
const with12Hours = (application: ElectronApplication) =>
  application.evaluate(({ ipcMain }, channel) => {
    type Handler = (...args: unknown[]) => Promise<object>
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
    }
    const real = handlers.get(channel)!
    handlers.set(channel, async (...args) => ({ ...(await real(...args)), locale: 'en-US' }))
  }, UNIFIED_CHANNELS.getEnvironment)

/** Every later refresh of one source says that some of its content was not used. */
const refreshInPart = (application: ElectronApplication) =>
  application.evaluate(({ ipcMain }, channel) => {
    type Handler = (...args: unknown[]) => Promise<object>
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
    }
    const real = handlers.get(channel)!
    handlers.set(channel, async (...args) => ({ ...(await real(...args)), status: 'partial' }))
  }, IPC_CHANNELS.refreshSourceContent)

/** A draft that is left at the end, also after a failure, is discarded without a system dialog. */
const discardOnClose = (application: ElectronApplication) =>
  application.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({
      ...{ response: 1, checkboxChecked: false }
    })) as typeof dialog.showMessageBox
  })

/** Every check of the knowledge base fails, as in a folder without the files. The test has no real one. */
const failWikiChecks = (application: ElectronApplication) =>
  application.evaluate(
    ({ ipcMain }, channels) => {
      type Answer = { diagnostics?: { checks: readonly object[] } }
      type Handler = (...args: unknown[]) => Promise<Answer>
      const { _invokeHandlers: handlers } = ipcMain as unknown as {
        _invokeHandlers: Map<string, Handler>
      }
      for (const channel of channels) {
        const real = handlers.get(channel)!
        handlers.set(channel, async (...args) => {
          const answer = await real(...args)
          if (!answer.diagnostics) return answer
          const checks = answer.diagnostics.checks.map((check) => ({ ...check, status: 'error' }))
          return {
            ...answer,
            diagnostics: { ...answer.diagnostics, status: 'incomplete', checks }
          }
        })
      }
    },
    [UNIFIED_CHANNELS.getWiki, UNIFIED_CHANNELS.saveWikiPath]
  )

/** The folder dialog of the system answers with this folder, and nobody sees it. */
const answerFolder = (application: ElectronApplication, path: string) =>
  application.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      ...{ canceled: false, filePaths: [folder] }
    })) as typeof dialog.showOpenDialog
  }, path)

for (const language of LANGUAGES) {
  const words = CONTENT[language]
  const names = NAMES[language]
  const { library, projects, statistics, settings, wiki, pages, helpTitle } = MORE[language]
  const code = language === 'en' ? 'LA6' : 'LA7'

  test(`${code} 资料库、项目和统计的各种状态只有一种语言的文字（${language}）`, async () => {
    test.setTimeout(120_000)
    await withReading(
      async ({ application, page, profile, rootA }) => {
        page.setDefaultTimeout(8_000)
        await writeReports(rootA, language)
        await beginIn(page, language)
        const { look, finish } = scanOf(page, language, [{ at: '.tr-path', is: [FOLDER_PATH] }])
        const list = page.getByRole('region', { name: library.list, exact: true })
        const main = page.getByRole('main')

        // Nothing is stored yet.
        await openPlace(page, language, pages.statistics)
        await expect(exact(page, statistics.empty)).toBeVisible()
        await look('statistics: empty')
        await openPlace(page, language, pages.library)
        for (const [state, name] of Object.entries(library.tabs)) {
          await tab(page, name).click()
          await expect(exact(page, library.empty)).toBeVisible()
          await look(`library: ${state}, empty`)
        }

        // Some papers, and a project from the navigation.
        await openPage(page, language, 'today')
        await button(page, names.useFolder).click()
        await expect(page.getByRole('button', { name: words.first }).first()).toBeVisible()
        for (const name of ['saved', 'queued'] as const) await mark(page, FIRST, name)
        await mark(page, SECOND, 'dismissed')
        await addNotes(page, FIRST, [words.note])
        await page.reload()
        await createProject(page, language, '')
        await expect(exact(page, projects.blank)).toBeVisible()
        await look('projects: no name')
        await createProject(page, language, words.project)
        await expect(button(page, words.project)).toBeVisible()
        await look('projects: created')
        await createProject(page, language, words.project)
        await expect(exact(page, projects.duplicate)).toBeVisible()
        await look('projects: name is taken')

        // The library with content, with a filter without a match, and not readable.
        await openPlace(page, language, pages.library)
        await tab(page, library.tabs.saved).click()
        await expect(list.getByRole('button', { name: words.first }).first()).toBeVisible()
        await look('library: saved')
        await tab(page, library.tabs.dismissed).click()
        await expect(list.getByRole('button', { name: words.second }).first()).toBeVisible()
        await look('library: dismissed')
        await tab(page, library.tabs.saved).click()
        await list.getByRole('button', { name: library.code, exact: true }).click()
        await expect(exact(page, library.noMatch)).toBeVisible()
        await look('library: no match')
        await button(page, library.clearFilters).click()
        const lists = await gateOf({ application }, 'library.list')
        await lists.set('hold')
        await tab(page, library.tabs.queued).click()
        await look('library: waiting')
        await lists.set('refuse')
        await expect(exact(page, library.failed)).toBeVisible()
        await look('library: failed')
        await lists.set('open')
        await button(page, names.retry).click()
        await list.getByRole('button', { name: words.first }).first().click()
        await expect(page.getByRole('region', { name: names.reader, exact: true })).toBeVisible()
        await look('library: a paper is open')

        // The project: empty, its menu, a new name and the question before it is deleted.
        await openPlace(page, language, words.project)
        await expect(exact(page, projects.empty)).toBeVisible()
        await look('project: empty')
        await main.getByRole('button', { name: names.more, exact: true }).click()
        await look('project: menu')
        await page.getByRole('menuitem', { name: projects.rename }).click()
        await look('project: rename')
        await page.keyboard.press('Escape')
        await main.getByRole('button', { name: names.more, exact: true }).click()
        await page.getByRole('menuitem', { name: projects.remove }).click()
        await expect(dialogOf(page)).toBeVisible()
        await look('project: question')
        await dialogOf(page).getByRole('button', { name: projects.removeNow, exact: true }).click()
        await expect(button(page, names.undo)).toBeVisible()
        await look('project: deleted')
        await button(page, names.undo).click()
        await expect(button(page, words.project)).toBeVisible()
        await look('project: restored')

        // The statistics with numbers, as a table, and not readable.
        fillStatistics(profile)
        await openPlace(page, language, pages.statistics)
        await expect(page.getByRole('group', { name: statistics.chart })).toBeVisible()
        await expect(exact(page, statistics.legacy).first()).toBeVisible()
        await look('statistics')
        await button(page, statistics.showTable).click()
        await expect(page.getByRole('table', { name: statistics.chart })).toBeVisible()
        for (const details of await main.locator('details').all())
          await details.locator('summary').click()
        await look('statistics: table')
        await openPage(page, language, 'today')
        await replaceUnified(application, 'getStatistics', 'refuse')
        await page.reload()
        await openPlace(page, language, pages.statistics)
        await expect(exact(page, statistics.failed)).toBeVisible()
        await look('statistics: failed')
        finish()
      },
      { confirm: false }
    )
  })

  test(`${code} 设置的五个标签和帮助的各种状态只有一种语言的文字（${language}）`, async () => {
    test.setTimeout(120_000)
    await withTemporaryDirectory(async (directory) => {
      const profile = join(directory, 'profile')
      const application = await launchDesktop(profile, 'unified', {
        THERSS_E2E_NATIVE_DIALOGS: '1',
        THERSS_E2E_FAILED_SOURCE: 'folo:611'
      })
      try {
        const page = await loadedWindow(application)
        page.setDefaultTimeout(8_000)
        await with12Hours(application)
        await discardOnClose(application)
        await beginIn(page, language)
        const { look, finish } = scanOf(page, language, [
          { at: '.tr-source-facts dd', is: ['A', 'B', 'C'] },
          // The item that a source of the test returns: its title, the same in its link, its summary.
          { at: '.tr-source-items h4, .tr-source-items a .tr-hidden', is: [ITEM_TITLE] },
          { at: '.tr-source-items li > .tr-formula-text', is: [ITEM_SUMMARY] },
          { at: '.tr-setting-path', is: [FOLDER_PATH] },
          { at: '.tr-state p', is: [`查找过的位置：${DAILY_FOLDERS}`] },
          // What this test types.
          { at: '.tr-setting-input', is: ['../outside'] },
          { at: '.tr-model-input', is: ['Service', 'ftp://service.example', 'small-model'] }
        ])

        await openSettings(page, language, 'sources')
        await expect(page.locator('[data-source]')).toHaveCount(22)
        await look('sources: not checked')
        await page.evaluate(() =>
          window.therss!.searchDiscover(
            { intent: 'edge intelligence', sources: ['arxiv'], runner: 'codex' },
            '6f1c1b5e-7a35-4e0e-9f1d-000000000081'
          )
        )
        await page.reload()
        await openSettings(page, language, 'sources')
        await openAllSources(page)
        const refused = page.locator('[data-source="folo:611"]')
        await refused.locator('.tr-source-refresh button').click()
        await expect(refused.locator('.tr-source-text [data-problem]')).toBeVisible()
        await look('sources: all rows open')
        await refreshInPart(application)
        const part = page.locator('[data-source="folo:302"]')
        await part.locator('.tr-source-refresh button').click()
        await expect(part.getByText(settings.refreshedInPart, { exact: true })).toBeVisible()
        await look('sources: refreshed in part')
        const status = page.locator('[data-source="arxiv"] .tr-source-text p')
        await expect(status).toContainText(
          language === 'en' ? /, \d{1,2}:\d\d [AP]M$/u : / (?:上午|下午)\d{1,2}:\d\d$/u
        )

        const find = page.getByRole('searchbox', { name: settings.find, exact: true })
        const shown = () =>
          page
            .locator('[data-source]')
            .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-source')))
        // These words stand only in the description of their own language.
        const searches =
          language === 'en'
            ? {
                telecom: ['folo:523'],
                'working papers': ['folo:444'],
                'hardware media': ['folo:1104']
              }
            : { 通信行业媒体: ['folo:523'], 工作论文: ['folo:444'], 硬件媒体: ['folo:1104'] }
        for (const [text, ids] of Object.entries(searches)) {
          await find.fill(text)
          expect(await shown(), text).toEqual(ids)
        }
        await find.fill(language === 'en' ? '工作论文' : 'working papers')
        await expect(exact(page, settings.nothingFound)).toBeVisible()
        await find.fill('none of them')
        await expect(exact(page, settings.nothingFound)).toBeVisible()
        if (language === 'en') await look('sources: nothing found')
        await button(page, settings.clearFilters).click()
        await button(page, settings.onlyProblems).click()
        expect(await shown()).toEqual(['folo:611'])
        await look('sources: only problems')

        // The report folder: none, chosen, and the question before it is no longer used.
        const root = join(directory, 'Reports')
        await mkdir(root)
        await openSettings(page, language, 'reading')
        await look('reading: no folder')
        await answerFolder(application, root)
        await button(page, settings.choose).first().click()
        await expect(button(page, settings.stop)).toBeVisible()
        await button(page, settings.advanced).click()
        await page
          .getByRole('textbox', { name: settings.dailyFolder, exact: true })
          .fill('../outside')
        await page.keyboard.press('Enter')
        await expect(exact(page, settings.invalidFolder)).toBeVisible()
        await look('reading: a wrong subfolder')
        await button(page, settings.stop).click()
        await expect(dialogOf(page)).toBeVisible()
        await look('reading: question')
        await dialogOf(page).getByRole('button', { name: settings.cancel, exact: true }).click()

        // The research background cannot be read at first.
        const background = await gateOf({ application }, 'getDiscoverPersonalizationSettings')
        await background.set('refuse')
        await openSettings(page, language, 'analysis')
        await expect(page.getByText(settings.backgroundUnread, { exact: true })).toBeVisible()
        await look('analysis: no background')
        await background.set('open')
        await button(page, settings.reload).click()

        // The model service: empty, refused, saved, tested, and the question before a clear.
        const field = (name: keyof typeof settings.fields) =>
          page.getByRole('textbox', { name: settings.fields[name], exact: true })
        await expect(field('name')).toBeVisible()
        await look('analysis: no service')
        await field('name').fill('Service')
        await field('address').fill('ftp://service.example')
        await field('model').fill('small-model')
        const save = button(page, settings.save)
        await save.click()
        await expect(page.getByText(settings.invalidAddress)).toBeVisible()
        await look('analysis: refused')
        await field('address').fill('https://service.example/v1')
        await typeKey(page, newKey(37))
        await save.click()
        await expect(button(page, settings.clearKey)).not.toHaveAttribute('aria-disabled', 'true')
        await look('analysis: saved')
        await button(page, settings.test).click()
        await expect(page.getByText(settings.connected)).toBeVisible()
        await look('analysis: tested')
        await button(page, settings.clearKey).click()
        await expect(dialogOf(page)).toBeVisible()
        await look('analysis: question')
        await dialogOf(page).getByRole('button', { name: settings.cancel, exact: true }).click()
        await page
          .getByRole('textbox', { name: settings.background, exact: true })
          .fill(words.reason.repeat(1_500))
        await look('analysis: a long background')

        // The knowledge base: a complete folder, and one with a remedy for every check.
        const vault = join(directory, 'Vault')
        await mkdir(vault)
        await openSettings(page, language, 'connections')
        await look('integrations: first')
        await answerFolder(application, vault)
        await button(page, settings.choose).first().click()
        await expect(page.getByText(vault)).toBeVisible()
        await look('integrations: complete')
        await failWikiChecks(application)
        await button(page, settings.recheck).click()
        await expect(page.getByText(settings.remedy).first()).toBeVisible()
        await look('integrations: incomplete')

        // A save without an answer, and the help.
        await openAppearance(page, language)
        await look('appearance')
        await replaceUnified(application, 'savePreference', 'lose')
        await page.getByRole('combobox', { name: settings.theme, exact: true }).selectOption('dark')
        await expect(exact(page, settings.unknown)).toBeVisible()
        await look('appearance: not known')
        await button(page, names.help).click()
        await expect(page.getByRole('dialog', { name: helpTitle, exact: true })).toBeVisible()
        await look('help')
        finish()
      } finally {
        await application.close()
      }
    })
  })

  test(`${code} 知识库对话框的各种状态只有一种语言的文字（${language}）`, async () => {
    test.setTimeout(120_000)
    await withTrial(async (open) => {
      const { application, page, control } = open
      page.setDefaultTimeout(8_000)
      await beginIn(page, language)
      const { look, finish } = scanOf(page, language, [
        ...TRIAL_OWN[language],
        // A sentence of the main process stays as it is.
        { at: '.tr-wiki-facts li', is: ['Codex CLI was not found'] }
      ])
      await searchIn(open, language)
      const dialog = dialogOf(page)
      const inDialog = (name: string) => dialog.getByRole('button', { name, exact: true })
      const heading = (name: string) => dialog.getByRole('heading', { level: 3, name, exact: true })
      const start = async (kind: 'promotion' | 'inbox') => {
        await button(page, names.more).last().click()
        await look(`menu: ${kind}`)
        await page.getByRole('menuitem', { name: wiki.entries[kind] }).click()
        await expect(
          page.getByRole('dialog', { name: wiki.titles[kind], exact: true })
        ).toBeVisible()
      }
      const main = page.getByRole('main')

      await main.getByRole('button', { name: words.first }).first().click()
      await start('promotion')
      await look('promotion: costs')
      await control('answer', 'codex-available', { value: false })
      await inDialog(wiki.prepare).click()
      await expect(heading(wiki.blocked)).toBeVisible()
      await look('promotion: blocked')
      await inDialog(wiki.close).last().click()

      await start('promotion')
      await control('pause', 'codex')
      await inDialog(wiki.prepare).click()
      await expect(dialog.getByText(wiki.preparing)).toBeVisible()
      await look('promotion: preparing')
      await control('release', 'codex')
      await expect(heading(wiki.preview)).toBeVisible()
      await dialog.locator('details summary').click()
      await look('promotion: preview')
      await inDialog(wiki.confirm.promotion).click()
      await expect(heading(wiki.canceled)).toBeVisible()
      await look('promotion: canceled')
      await inDialog(wiki.close).last().click()

      await open.answerDialogs(1)
      await start('promotion')
      await inDialog(wiki.prepare).click()
      await inDialog(wiki.confirm.promotion).click()
      await expect(heading(wiki.added.promotion)).toBeVisible()
      await look('promotion: done')
      const written = () => [receipts(open, 'promotion'), receipts(open, 'inbox')]
      const statuses = () => written().map((all) => all.map(({ status }) => status))
      expect(statuses()).toEqual([['skipped', 'completed'], []])
      await inDialog(wiki.close).last().click()
      await start('promotion')
      await expect(heading(wiki.last)).toBeVisible()
      await look('promotion: last result')
      await page.keyboard.press('Escape')

      await main.getByRole('button', { name: words.second }).first().click()
      await start('inbox')
      await expect(heading(wiki.preview)).toBeVisible()
      await look('inbox: preview')
      const confirms = await gateOf({ application }, 'confirmLlmWikiInboxCapture')
      await confirms.set('refuse')
      await inDialog(wiki.confirm.inbox).click()
      await expect(heading(wiki.noAnswer)).toBeVisible()
      await look('inbox: no answer')
      await inDialog(wiki.close).last().click()

      // A capture has its own button and receipt, and writes to the Inbox only.
      await confirms.set('open')
      await start('inbox')
      await expect(heading(wiki.preview)).toBeVisible()
      await inDialog(wiki.confirm.inbox).click()
      await expect(heading(wiki.added.inbox)).toBeVisible()
      await look('inbox: done')
      expect(statuses()).toEqual([['skipped', 'completed'], ['completed']])
      expect(receipts(open, 'inbox')[0]!.created.some((path) => path.startsWith('Inbox/'))).toBe(
        true
      )
      await inDialog(wiki.close).last().click()
      await start('inbox')
      await expect(heading(wiki.last)).toBeVisible()
      await expect(heading(wiki.added.inbox)).toBeVisible()
      await look('inbox: last result')
      finish()
    })
  })
}

/** One paper and one repository with content of this language. */
async function searchIn(open: OpenTrial, language: Language): Promise<void> {
  const words = CONTENT[language]
  await open.control('answer', 'source:github', {
    value: [resultOf(language, 'trial-example/edge-routing', words.second, 'github')]
  })
  await open.control('answer', 'source:arxiv', {
    value: [resultOf(language, '2601.00001v2', words.first)]
  })
  await open.page.evaluate(
    (intent) =>
      window.therss!.searchDiscover(
        { intent, sources: ['arxiv', 'github'], runner: 'model-provider' },
        '6f1c1b5e-7a35-4e0e-9f1d-000000000082'
      ),
    words.question
  )
  await openPage(open.page, language, 'discover')
}
