import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { beginIn, LANGUAGES, NAMES, openAppearance, openPage } from './support/unifiedLanguage'
import { addManyPapers } from './support/unifiedLanguageContent'
import { MORE, openPlace } from './support/unifiedLanguagePages'
import { arxivKey, changeLibrary, reportOrigin } from './support/unifiedLibrary'
import { resizeTo, withReading } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'

/**
 * LA11: the places where the English words are longer and need more room. The Chinese ones keep
 * theirs, also where a long one was cut before.
 */

const WIDTHS = [1080, 1360]

// 820 points are the smallest window. With a zoom of 150% a page has 547 of its own.
const SMALL = [
  [820, 1.5],
  [840, 1.5],
  [820, 1]
] as const

/** The choices whose text is wider than the field that shows it. */
const cutChoices = (scope: Locator) =>
  scope.locator('select').evaluateAll((fields) => {
    const context = document.createElement('canvas').getContext('2d')!
    return (fields as HTMLSelectElement[]).flatMap((field) => {
      const style = getComputedStyle(field)
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      // The computed width has parts of a point; `clientWidth` is rounded, also when it is zoomed.
      const room = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce(
        (left, name) => left - parseFloat(style[name as 'paddingLeft']),
        parseFloat(style.width)
      )
      return [...field.options]
        .map(({ text }) => ({ text, over: context.measureText(text).width - room }))
        .filter(({ over }) => over > 0.25)
        .map(({ text, over }) => `${text}: ${over.toFixed(2)}`)
    })
  })

/** The buttons that are not whole inside their line. */
const cutButtons = (line: Locator) =>
  line.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return [...element.querySelectorAll('button')]
      .filter((button) => {
        const { left, right } = button.getBoundingClientRect()
        return left < box.left - 0.5 || right > box.right + 0.5
      })
      .map(({ textContent }) => textContent)
  })
const topsOf = (parts: Locator) =>
  parts.evaluateAll((all) => [
    ...new Set(all.map((part) => Math.round(part.getBoundingClientRect().top)))
  ])
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

/** The filters of the discover page or of the library, whichever is open. */
const filtersOf = (scope: Locator) =>
  scope.locator('.tr-filters, .tr-work-filters').filter({ visible: true })

/** “In knowledge base” and “Not in it or not confirmed” are the longest choices of both pages. */
async function expectWholeChoices(application: ElectronApplication, page: Page, count: number) {
  const filters = filtersOf(page.getByRole('main'))
  const sizes = [...SMALL, ...[1040, 1080, 1360].map((width) => [width, 1] as const)]
  for (const [width, zoom] of sizes) {
    await resizeTo(application, page, width, 860, zoom)
    await expect(filters.locator('select')).toHaveCount(count)
    await expect(filters.locator('select').last()).toBeVisible()
    expect(
      await filters.locator('option').filter({ hasText: 'Not in it or not confirmed' }).count()
    ).toBe(1)
    expect(await cutChoices(filters), `${width} × ${zoom}`).toEqual([])
    expect(await noSidewaysScroll(page)).toBe(true)
  }
}

for (const language of LANGUAGES) {
  test(`LA11 打开检索结果时，每个筛选的选项都完整（${language}）`, async () => {
    const { discover } = NAMES[language]
    await withTrial(async ({ application, page }) => {
      await beginIn(page, language)
      await openPage(page, language, 'discover')
      const main = page.getByRole('main')
      const question = main.getByRole('textbox', { name: discover.question })
      await question.fill('edge intelligence')
      await question.press('Enter')
      const paper = main.getByRole('button', { name: '【模拟】Sparse Memory Routing', exact: true })
      await expect(paper).toBeVisible({ timeout: 15_000 })
      if (language === 'en') await expectWholeChoices(application, page, 4)
      await resizeTo(application, page, 1360, 860)
      await paper.click()
      const filters = page.locator('.tr-main--split .tr-filters')
      for (const width of WIDTHS) {
        await resizeTo(application, page, width, 860)
        await expect(filters.locator('select')).toHaveCount(4)
        if (language === 'en') expect(await cutChoices(filters), `${width}`).toEqual([])
        expect(await noSidewaysScroll(page)).toBe(true)
      }
      if (language === 'zh') expect(await topsOf(filters.locator('.tr-filter'))).toHaveLength(2)
    })
  })

  test(`LA11 打开论文时，日报的每个筛选按钮都完整（${language}）`, async () => {
    await withReading(
      async ({ application, page, rootA }) => {
        await addManyPapers(rootA)
        await beginIn(page, language)
        await page.getByRole('button', { name: NAMES[language].useFolder, exact: true }).click()
        await page
          .getByRole('button', { name: /^Paper 01/u })
          .first()
          .click()
        const line = page.locator('.tr-main--split .tr-list .tr-chips').first()
        for (const width of WIDTHS) {
          await resizeTo(application, page, width, 860)
          await expect(line.getByRole('button')).toHaveCount(4)
          if (language === 'en') expect(await cutButtons(line), `${width}`).toEqual([])
          expect(await noSidewaysScroll(page)).toBe(true)
        }
        if (language === 'zh') expect(await topsOf(line.getByRole('button'))).toHaveLength(1)
      },
      { confirm: false }
    )
  })

  test(`LA11 从资料库打开论文时，每个标签都在列表这一栏内（${language}）`, async () => {
    const { library, pages } = MORE[language]
    await withReading(
      async ({ application, page }) => {
        await beginIn(page, language)
        await page.getByRole('button', { name: NAMES[language].useFolder, exact: true }).click()
        const paper = page.getByRole('button', { name: 'Sparse Memory Routing' }).first()
        await expect(paper).toBeVisible()
        await changeLibrary(page, {
          ...{ kind: 'mark', mark: 'saved', by: 'user', value: true },
          key: arxivKey('2601.00001'),
          origin: await reportOrigin(page, '2601.00001')
        })
        await openPlace(page, language, pages.library)
        await page.getByRole('tab', { name: library.tabs.saved, exact: true }).click()
        if (language === 'en') await expectWholeChoices(application, page, 1)
        await resizeTo(application, page, 1360, 860)
        await paper.click()
        const filters = filtersOf(page.locator('.tr-main--split'))
        const tabs = page.locator('.tr-main--split .tr-library-header').getByRole('tablist')
        for (const width of WIDTHS) {
          await resizeTo(application, page, width, 860)
          await expect(tabs.getByRole('tab')).toHaveCount(4)
          expect(await cutButtons(tabs), `${width}`).toEqual([])
          if (language === 'en') expect(await cutChoices(filters), `${width}`).toEqual([])
        }
      },
      { confirm: false }
    )
  })
}

for (const language of LANGUAGES) {
  test(`LA11 最窄的窗口里，设置的每个标签都完整（${language}）`, async () => {
    await withTrial(async ({ application, page }) => {
      await beginIn(page, language)
      await openAppearance(page, language)
      const tabs = page.getByRole('main').getByRole('tablist')
      for (const [width, zoom] of SMALL) {
        await resizeTo(application, page, width, 700, zoom)
        await expect(tabs.getByRole('tab')).toHaveCount(5)
        expect(await cutButtons(tabs), `${width} × ${zoom}`).toEqual([])
        expect(await noSidewaysScroll(page)).toBe(true)
      }
      await resizeTo(application, page, 1360, 860)
    })
  })

  test(`LA11 帮助里每个页面的名称占一行（${language}）`, async () => {
    await withTrial(async ({ application, page }) => {
      await beginIn(page, language)
      await openAppearance(page, language)
      await page.getByRole('button', { name: NAMES[language].help, exact: true }).click()
      const names = page.getByRole('dialog').locator('dl[data-kind="names"] dt')
      for (const [width, zoom] of [...SMALL, [1360, 1]] as const) {
        await resizeTo(application, page, width, 700, zoom)
        await expect(names).toHaveCount(5)
        expect(await linesOf(names), `${width} × ${zoom}`).toEqual([1, 1, 1, 1, 1])
      }
    })
  })
}

/** The number of lines of each text. */
const linesOf = (parts: Locator) =>
  parts.evaluateAll((all) =>
    all.map((part) => {
      const range = document.createRange()
      range.selectNodeContents(part)
      return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size
    })
  )
