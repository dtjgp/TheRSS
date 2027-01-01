import { expect, test, type Page } from '@playwright/test'
import {
  beginIn,
  FOLDER_PATH,
  LANGUAGES,
  NAMES,
  openPage,
  other,
  scanOf,
  spokenIn,
  switchLanguage
} from './support/unifiedLanguage'
import { CONTENT, writeReports } from './support/unifiedLanguageContent'
import {
  createProject,
  fillStatistics,
  MORE,
  openPlace,
  openSettings
} from './support/unifiedLanguagePages'
import { arxivKey, libraryNotes, oldNotes } from './support/unifiedLibrary'
import { withReading } from './support/unifiedReading'
import { gateOf } from './support/unifiedWiki'

/**
 * LA8 and LA10 over every page: all of them were open before the change, and none is loaded again.
 * The content has the language of after the change, so each text of the other one was left behind.
 */

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const exact = (page: Page, text: string) => page.getByText(text, { exact: true })

for (const language of LANGUAGES)
  test(`LA8 从 ${language} 换语言，不重启走完全部页面：打开过的内容、草稿和迟到的失败都是新语言`, async () => {
    test.setTimeout(120_000)
    const next = other(language)
    await withReading(
      async ({ application, page, profile, rootA }) => {
        page.setDefaultTimeout(8_000)
        const [before, after] = [NAMES[language], NAMES[next]]
        const [mine, theirs] = [MORE[language], MORE[next]]
        const words = CONTENT[next]
        await writeReports(rootA, next)
        fillStatistics(profile)
        await beginIn(page, language)
        await button(page, before.useFolder).click()
        const isLoaded = await page.evaluateHandle(() => ({ document }))

        // Every page once, with a filter, a choice or a draft that stays.
        await openPage(page, language, 'weekly')
        await expect(button(page, before.weekly.previous)).toBeVisible()
        await openPlace(page, language, mine.pages.library)
        await page.getByRole('tab', { name: mine.library.tabs.saved, exact: true }).click()
        await button(page, mine.library.code).click()
        await expect(exact(page, mine.library.noMatch)).toBeVisible()
        await openPlace(page, language, mine.pages.statistics)
        await button(page, mine.statistics.showTable).click()
        await openSettings(page, language, 'sources')
        await page.locator('.tr-source-name').first().click()
        await openSettings(page, language, 'reading')
        await button(page, mine.settings.advanced).click()
        await page
          .getByRole('textbox', { name: mine.settings.dailyFolder, exact: true })
          .fill('../outside')
        await page.keyboard.press('Enter')
        await expect(exact(page, mine.settings.invalidFolder)).toBeVisible()
        await openSettings(page, language, 'analysis')
        const field = (names: typeof mine) =>
          page.getByRole('textbox', { name: names.settings.fields.name, exact: true })
        await field(mine).fill('0123')
        await openSettings(page, language, 'connections')

        // A project that has no answer yet.
        await createProject(page, language, words.project)
        await expect(button(page, words.project)).toBeVisible()
        await openPlace(page, language, words.project)
        const changes = await gateOf({ application }, 'library.change')
        await page.getByRole('main').getByRole('button', { name: before.more, exact: true }).click()
        await page.getByRole('menuitem', { name: mine.projects.rename }).click()
        const rename = page.getByRole('main').getByRole('textbox')
        await rename.fill(`${words.project} 2`)
        await changes.set('hold')
        await rename.press('Enter')
        await expect.poll(async () => (await changes.calls()).length).toBe(1)

        // Only what was read aloud before the change is content. A message of the change is not.
        const spoken = await spokenIn(page)
        await switchLanguage(page, next)
        const { look, finish } = scanOf(page, next, [
          spoken,
          { at: '.tr-path, .tr-setting-path', is: [FOLDER_PATH] },
          { at: '.tr-setting-input', is: ['../outside'] }
        ])
        await look('settings: appearance')
        for (const tab of ['sources', 'reading', 'analysis', 'connections'] as const) {
          await openSettings(page, next, tab)
          await expect(page.getByRole('tabpanel')).not.toBeEmpty()
          await look(`settings: ${tab}`)
          if (tab === 'reading')
            await expect(
              page.getByRole('textbox', {
                name: new RegExp(`^${theirs.settings.dailyFolder}`, 'u')
              })
            ).toHaveValue('../outside')
          if (tab === 'analysis') await expect(field(theirs)).toHaveValue('0123')
        }

        // The refusal comes only now, and it has the words of now.
        await changes.set('refuse')
        await openPlace(page, next, words.project)
        await expect(page.getByText(REFUSED[next]).first()).toBeVisible()
        await changes.set('open')
        await look('project: late failure')
        await openPlace(page, next, theirs.pages.statistics)
        await expect(page.getByRole('table').first()).toBeVisible()
        await look('statistics')
        await openPlace(page, next, theirs.pages.library)
        await expect(exact(page, theirs.library.noMatch)).toBeVisible()
        await look('library')
        await openPage(page, next, 'weekly')
        await look('weekly')
        await openPage(page, next, 'discover')
        await look('discover')
        await openPage(page, next, 'today')
        await expect(page.getByRole('button', { name: words.first }).first()).toBeVisible()
        await look('today')
        await button(page, after.pages.settings).click()
        await page.getByRole('tab').last().click()
        await button(page, after.help).click()
        await expect(page.getByRole('dialog', { name: theirs.helpTitle })).toBeVisible()
        await look('help')
        finish()
        // It is still the same document.
        expect(await isLoaded.evaluate((held) => held.document === document)).toBe(true)
      },
      { confirm: false }
    )
  })

/** What the project page says when nobody knows whether the new name was stored. */
const REFUSED = {
  zh: /^(?:没有保存|不能确认|无法确认)/u,
  en: /^(?:Not saved|Can’t confirm that this was saved)/u
}

test('LA10 英文写的“Method”摘记保存为中文前缀，换语言后类别名随之改变，旧表中的记录相同', async () => {
  await withReading(
    async ({ page, profile, rootA }) => {
      page.setDefaultTimeout(8_000)
      await writeReports(rootA, 'en')
      await beginIn(page, 'en')
      await button(page, NAMES.en.useFolder).click()
      const open = async (language: 'zh' | 'en') => {
        await page.getByRole('button', { name: new RegExp(`^${CONTENT.en.first}`, 'u') }).click()
        const reader = page.getByRole('region', { name: NAMES[language].reader, exact: true })
        await reader
          .getByRole('tab', { name: new RegExp(`^${NAMES[language].tabs.notes}`, 'u') })
          .click()
        return reader
      }
      const reader = await open('en')
      await reader.getByRole('button', { name: NAMES.en.notes.category, exact: true }).click()
      await reader
        .getByRole('textbox', { name: NAMES.en.notes.field, exact: true })
        .fill('A synthetic step.')
      await reader.getByRole('button', { name: NAMES.en.notes.save, exact: true }).last().click()
      const texts = () => libraryNotes(profile, arxivKey('2601.00001')).map(({ text }) => text)
      await expect.poll(texts).toEqual(['[方法] A synthetic step.'])
      const line = (language: 'zh' | 'en') =>
        page
          .getByRole('region', { name: NAMES[language].reader, exact: true })
          .getByRole('listitem')
          .filter({ hasText: 'A synthetic step.' })
      await expect(line('en').locator('small')).toHaveText(NAMES.en.notes.category)
      await switchLanguage(page, 'zh')
      await openPage(page, 'zh', 'today')
      await open('zh')
      await expect(line('zh').locator('small')).toHaveText('方法')
      await expect(line('zh')).toContainText('A synthetic step.')
      expect(texts()).toEqual(['[方法] A synthetic step.'])
      // The place of the old interface has the same record.
      expect(oldNotes(profile, '2601.00001')).toEqual(['[方法] A synthetic step.'])
    },
    { confirm: false }
  )
})
