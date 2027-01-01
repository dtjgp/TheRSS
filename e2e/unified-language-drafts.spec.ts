import { expect, test, type Page } from '@playwright/test'
import {
  hasSecret,
  isBoxEmpty,
  newKey,
  placesInPage,
  protectKeys,
  recordOutput,
  typeKey
} from './support/unifiedKeys'
import {
  beginIn,
  LANGUAGES,
  languageChoice,
  NAMES,
  openAppearance,
  openPage,
  other,
  type Language
} from './support/unifiedLanguage'
import { addManyPapers } from './support/unifiedLanguageContent'
import { MORE, openPlace, openSettings } from './support/unifiedLanguagePages'
import { withReading } from './support/unifiedReading'

/** LA4: a change of the language loses nothing that the same way without the change keeps. */
protectKeys()

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** What a person left behind on the way to the language, read again after the way back. */
async function leaveAndReturn(language: Language, isSwitched: boolean): Promise<object> {
  let left: object = {}
  await withReading(
    async ({ application, page, rootA }) => {
      page.setDefaultTimeout(8_000)
      await addManyPapers(rootA)
      const output = recordOutput(application, page)
      const key = newKey(37)
      await beginIn(page, language)
      await button(page, NAMES[language].useFolder).click()
      const paper = page.getByRole('button', { name: /^Paper 20/u }).first()
      const list = page.locator('.tr-list .tr-scroll').first()
      const note = (of: Language) =>
        page.getByRole('textbox', { name: NAMES[of].notes.field, exact: true })
      const project = (of: Language) =>
        page.getByRole('textbox', { name: MORE[of].projects.name, exact: true })
      const field = (of: Language, name: 'name' | 'model') =>
        page.getByRole('textbox', { name: MORE[of].settings.fields[name], exact: true })

      // The form of a project, a place in the list, an open paper with a note, a service with a key.
      await openPlace(page, language, MORE[language].projects.create)
      await project(language).fill('0123 project')
      await paper.click()
      await page
        .getByRole('tab', { name: new RegExp(`^${NAMES[language].tabs.notes}`, 'u') })
        .click()
      await note(language).fill('0123 note')
      expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
      await openSettings(page, language, 'analysis')
      await field(language, 'name').fill('0123 service')
      await field(language, 'model').fill('0123 model')
      await typeKey(page, key)
      expect(await isBoxEmpty(page)).toBe(false)

      const now = isSwitched ? other(language) : language
      await openAppearance(page, language)
      await languageChoice(page).focus()
      if (isSwitched) {
        await languageChoice(page).selectOption(now)
        await expect(button(page, NAMES[now].help)).toBeVisible()
      }
      await expect(languageChoice(page)).toBeFocused()
      expect(await placesInPage(page, key)).toEqual([])

      await openSettings(page, now, 'analysis')
      const service = [
        await field(now, 'name').inputValue(),
        await field(now, 'model').inputValue(),
        await isBoxEmpty(page)
      ]
      await openPage(page, now, 'today')
      await expect(paper).toBeVisible()
      const top = await list.evaluate((element) => Math.round(element.scrollTop))
      const isOpen = (await page.locator('.tr-main--split').count()) > 0
      const name = (await project(now).count()) > 0 ? await project(now).inputValue() : null
      if (!isOpen) await paper.click()
      await page.getByRole('tab', { name: new RegExp(`^${NAMES[now].tabs.notes}`, 'u') }).click()
      left = { service, project: name, isOpen, top, note: await note(now).inputValue() }
      expect(hasSecret(output(), key)).toBe(false)
    },
    { confirm: false }
  )
  return left
}

for (const language of LANGUAGES)
  test(`LA4 从 ${language} 换语言后留下的内容和不换语言时相同，密钥都清空`, async () => {
    const [stayed, switched] = [
      await leaveAndReturn(language, false),
      await leaveAndReturn(language, true)
    ]
    expect(switched).toEqual(stayed)
    expect(switched).toMatchObject({
      ...{ service: ['0123 service', '0123 model', true], project: '0123 project' },
      note: '0123 note'
    })
  })
