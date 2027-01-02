import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { env } from 'node:process'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { beginIn, NAMES, openAppearance, openPage } from './support/unifiedLanguage'
import { CONTENT, resultOf, writeReports } from './support/unifiedLanguageContent'
import {
  createProject,
  fillStatistics,
  MORE,
  openPlace,
  openSettings
} from './support/unifiedLanguagePages'
import { addNotes, arxivKey, changeLibrary, reportOrigin } from './support/unifiedLibrary'
import { capture, resizeTo, withReading } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'

/**
 * LA11: every page in English at four widths of the page, with a zoom of 100% and 150%, light and
 * dark. Nothing scrolls sideways, and no button or label is cut, broken inside a word or covered.
 * With `LA11_PICTURES=<folder>` each of them is also saved as a picture.
 */

const SIZES = [1360, 1040, 860, 560].flatMap((width) => [1, 1.5].map((zoom) => ({ width, zoom })))
const THEMES = { light: 'rgb(248, 250, 253)', dark: 'rgb(19, 19, 20)' } as const
type Theme = keyof typeof THEMES
const PICTURES = env['LA11_PICTURES']

const words = CONTENT.en
const names = NAMES.en
const { library, projects, statistics, settings, wiki, pages, helpTitle } = MORE.en

const setTheme = async (application: ElectronApplication, page: Page, theme: Theme) => {
  await application.evaluate(({ nativeTheme }, source) => {
    nativeTheme.themeSource = source
  }, theme)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe(THEMES[theme])
}

/** What is wrong with the layout now. Titles, names and texts of the user may be shortened. */
const problems = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() => {
    const found = new Set<string>()
    const nameOf = (element: Element) =>
      `${element.localName}.${element.classList[0] ?? ''} “${(element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 40)}”`
    const root = document.documentElement
    for (const element of [root, ...document.querySelectorAll('main, .tr-scroll, .tr-settings')])
      if (element.scrollWidth > element.clientWidth + 1)
        found.add(`scrolls sideways: ${element.localName}.${element.classList[0] ?? ''}`)

    const CONTENT = '.tr-row-title, .tr-title, .tr-project-name, [data-content]'
    const LABELS = 'button, select, input, summary, label, dt, th, h1, h2, h3, [role=tab]'
    const dialog = document.querySelector('[role=dialog]')
    const context = document.createElement('canvas').getContext('2d')!
    for (const element of (dialog ?? document).querySelectorAll<HTMLElement>(LABELS)) {
      const box = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      if (box.width <= 2 || box.height <= 2 || style.visibility === 'hidden') continue
      if (style.opacity === '0' || element.closest('.tr-hidden, [hidden], [inert]')) continue

      // Inside what clips it sideways, the window included.
      let [left, right] = [0, innerWidth]
      let [top, bottom] = [0, innerHeight]
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(parent)
        const area = parent.getBoundingClientRect()
        if (overflowX !== 'visible')
          [left, right] = [Math.max(left, area.left), Math.min(right, area.right)]
        if (overflowY !== 'visible')
          [top, bottom] = [Math.max(top, area.top), Math.min(bottom, area.bottom)]
      }
      if (box.left < left - 1 || box.right > right + 1) found.add(`cut: ${nameOf(element)}`)
      // Without a clip a control can stand in the next column. Its own column ends here.
      const column = element.closest('[role=tablist], section, [role=region], nav, main')
      const { left: from, right: to } = column?.getBoundingClientRect() ?? { left, right }
      if (box.left < from - 1 || box.right > to + 1) found.add(`outside: ${nameOf(element)}`)

      const isContent = element.matches(CONTENT) || element.querySelector(CONTENT) !== null
      if (element instanceof HTMLSelectElement) {
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        const room =
          element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        const text = element.selectedOptions[0]?.text ?? ''
        if (context.measureText(text).width > room + 1) found.add(`cut choice: ${text}`)
      } else if (
        !isContent &&
        !(element instanceof HTMLInputElement) &&
        style.overflowX !== 'visible' &&
        element.scrollWidth > element.clientWidth + 1
      )
        found.add(`cut text: ${nameOf(element)}`)

      // A word of the interface is never broken.
      if (!isContent) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode())
          for (const { 0: word, index } of (node as Text).data.matchAll(/[A-Za-z’]{3,20}/gu)) {
            const range = document.createRange()
            range.setStart(node, index)
            range.setEnd(node, index + word.length)
            const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)))
            if (lines.size > 1) found.add(`broken word: ${word} in ${nameOf(element)}`)
          }
      }

      // Nothing else lies over the middle of a control that can be seen.
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
      if (!element.matches('button, select, input, summary')) continue
      if (x < left || x > right || y < top || y > bottom) continue
      const above = document.elementFromPoint(x, y)
      if (above && !element.contains(above) && !above.contains(element))
        if (!above.closest('.tr-messages') && !element.closest('label')?.contains(above))
          found.add(`covered: ${nameOf(element)} by ${nameOf(above)}`)
    }
    return [...found]
  })

/** Looks at one state at every size and in both themes, and leaves the window as it was. */
function sizesOf(application: ElectronApplication, page: Page) {
  const found: string[] = []
  let last: Buffer | undefined
  return {
    look: async (name: string) => {
      for (const { width, zoom } of SIZES) {
        await resizeTo(application, page, width * zoom, 860, zoom)
        for (const theme of Object.keys(THEMES) as Theme[]) {
          await setTheme(application, page, theme)
          const state = `${name}-${width}-${zoom * 100}-${theme}`
          found.push(...(await problems(page)).map((problem) => `[${state}] ${problem}`))
          if (PICTURES)
            last = await capture(application, page, join(PICTURES, `${state}.png`), last)
        }
      }
      await resizeTo(application, page, 1360, 860)
      await setTheme(application, page, 'light')
    },
    finish: () => expect(found).toEqual([])
  }
}
/** The page itself has no limit. The window of a user is never smaller than 820 points. */
const allowSmall = (application: ElectronApplication) =>
  application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setMinimumSize(400, 400)
  )

test.beforeAll(async () => {
  if (PICTURES) await mkdir(PICTURES, { recursive: true })
})

test('LA11 今日、周报、详情、资料库、项目、统计、设置和帮助的英文版式', async () => {
  test.setTimeout(420_000)
  await withReading(
    async ({ application, page, profile, rootA }) => {
      page.setDefaultTimeout(8_000)
      await writeReports(rootA, 'en')
      fillStatistics(profile)
      await beginIn(page, 'en')
      await allowSmall(application)
      const { look, finish } = sizesOf(application, page)
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const reader = page.getByRole('region', { name: names.reader, exact: true })
      const first = page.getByRole('button', { name: new RegExp(`^${words.first}`, 'u') }).first()

      await look('setup')
      await button(names.useFolder).click()
      await expect(first).toBeVisible()
      await addNotes(page, '2601.00001', [words.note, `[方法] ${words.text}`])
      for (const mark of ['saved', 'queued'] as const)
        await changeLibrary(page, {
          ...{ kind: 'mark', mark, by: 'user', value: true, key: arxivKey('2601.00001') },
          origin: await reportOrigin(page, '2601.00001')
        })
      await page.reload()
      await createProject(page, 'en', words.project)
      await expect(button(words.project)).toBeVisible()
      await openPage(page, 'en', 'today')
      await expect(first).toBeVisible()
      await look('today')
      await first.click()
      for (const [name, tab] of Object.entries(names.tabs)) {
        await reader.getByRole('tab', { name: new RegExp(`^${tab}`, 'u') }).click()
        await look(`paper-${name}`)
      }
      await openPage(page, 'en', 'weekly')
      await expect(button(names.weekly.previous)).toBeVisible()
      await look('weekly')
      await openPlace(page, 'en', pages.library)
      await page.getByRole('tab', { name: library.tabs.saved, exact: true }).click()
      await expect(first).toBeVisible()
      await look('library')
      await first.click()
      await expect(reader).toBeVisible()
      await look('library-paper')
      await openPlace(page, 'en', words.project)
      await expect(page.getByText(projects.empty, { exact: true })).toBeVisible()
      await look('project')
      await openPlace(page, 'en', pages.statistics)
      await expect(page.getByRole('group', { name: statistics.chart })).toBeVisible()
      await look('statistics')

      await openSettings(page, 'en', 'sources')
      await page.locator('.tr-source-name').first().click()
      await expect(page.locator('.tr-source-content')).toBeVisible()
      await look('settings-sources')
      await openSettings(page, 'en', 'reading')
      await button(settings.advanced).click()
      await look('settings-reading')
      await openSettings(page, 'en', 'analysis')
      await expect(
        page.getByRole('textbox', { name: settings.fields.name, exact: true })
      ).toBeVisible()
      await look('settings-analysis')
      await openSettings(page, 'en', 'connections')
      await look('settings-integrations')
      await openAppearance(page, 'en')
      await look('settings-appearance')
      await button(names.help).click()
      await expect(page.getByRole('dialog', { name: helpTitle, exact: true })).toBeVisible()
      await look('help')
      finish()
    },
    { confirm: false }
  )
})

test('LA11 发现、检索结果和知识库对话框的英文版式', async () => {
  test.setTimeout(300_000)
  await withTrial(async ({ application, page, control }) => {
    page.setDefaultTimeout(8_000)
    await beginIn(page, 'en')
    await allowSmall(application)
    const { look, finish } = sizesOf(application, page)
    const { discover } = names
    const main = page.getByRole('main')
    await openPage(page, 'en', 'discover')
    await look('discover')
    await control('answer', 'source:arxiv', {
      value: [
        resultOf('en', '2601.00001v2', words.first),
        resultOf('en', '2601.00002v1', words.second)
      ]
    })
    const question = main.getByRole('textbox', { name: discover.question })
    await question.fill(words.question)
    await question.press('Enter')
    const first = main.getByRole('button', { name: words.first, exact: true })
    // All 22 sources answer in groups.
    await expect(first).toBeVisible({ timeout: 20_000 })
    await expect(main.getByText(discover.unfinished).first()).toBeVisible()
    await look('results')
    await main.locator('summary').first().click()
    await look('results-details')
    await first.click()
    const reader = page.getByRole('region', { name: names.reader, exact: true })
    await expect(reader).toBeVisible()
    await look('results-paper')
    await reader.getByRole('button', { name: names.more, exact: true }).click()
    await page.getByRole('menuitem', { name: wiki.entries.promotion }).click()
    const dialog = page.getByRole('dialog', { name: wiki.titles.promotion, exact: true })
    await dialog.getByRole('button', { name: wiki.prepare, exact: true }).click()
    await expect(dialog.getByRole('heading', { name: wiki.preview })).toBeVisible()
    await dialog.locator('summary').click()
    await look('knowledge-base-preview')
    finish()
  })
})
