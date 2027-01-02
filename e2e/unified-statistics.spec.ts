import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { launchDesktop, withTemporaryDirectory } from './support/unifiedApp'
import { capture, resizeTo } from './support/unifiedReading'

/** T1 to T3 in the real window: what the database file has is what the page shows. */

const DAY = 86_400_000
/** Noon of a day of this computer, so that the time zone does not matter. */
const noon = (daysAgo: number): Date => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12)
}
const nameOf = (daysAgo: number) => `${noon(daysAgo).getMonth() + 1}月${noon(daysAgo).getDate()}日`
/** The searches of these days ago with the number of their results. */
const SEARCHES: readonly (readonly [daysAgo: number, results: number])[] = [
  ...([
    [0, 38],
    [1, 56],
    [2, 17],
    [3, 41],
    [4, 30],
    [4, 8],
    [6, 24]
  ] as const),
  ...([
    [12, 21],
    [20, 60],
    [60, 15]
  ] as const)
]
const SOURCES = ['arxiv', 'arxiv', 'arxiv', 'github', 'github', 'folo:64', 'folo:302', 'folo:77']

function fill(profile: string): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  const session = database.prepare(
    "INSERT INTO discover_session VALUES (?, 'Synthetic', 'codex', 'completed', '{}', '{}', ?)"
  )
  const result = database.prepare(
    `INSERT INTO discover_result VALUES (?, ?, ?, 'paper', ?, 'Synthetic', '', 'https://example.test',
       ?, ?, '[]', '[]', '[]', NULL, NULL, 1, '[]', ?)`
  )
  database.transaction(() => {
    SEARCHES.forEach(([daysAgo, results], index) => {
      const at = noon(daysAgo).toISOString()
      session.run(`s${index}`, at)
      for (let rank = 0; rank < results; rank++) {
        const id = `item-${rank}`
        result.run(`s${index}`, id, SOURCES[rank % SOURCES.length], id, at, at, rank)
      }
    })
  })()
  database.close()
}
function fillLegacy(profile: string): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  const add = database.prepare(
    `INSERT INTO source_search_event(source, status, completed_at, result_count)
     VALUES ('arxiv', 'healthy', ?, ?)`
  )
  add.run(noon(1).toISOString(), 12)
  add.run(new Date(noon(0).getTime() - 400 * DAY).toISOString(), 40)
  database.close()
}

async function withWindow(
  run: (open: {
    readonly page: Page
    readonly application: ElectronApplication
    readonly profile: string
  }) => Promise<void>
): Promise<void> {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    const application = await launchDesktop(profile, 'unified')
    try {
      const page = await application.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      await run({ page, application, profile })
    } finally {
      await application.close()
    }
  })
}
const goTo = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
const setTheme = async (application: ElectronApplication, page: Page, theme: 'light' | 'dark') => {
  await application.evaluate(({ nativeTheme }, source) => {
    nativeTheme.themeSource = source
  }, theme)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe(theme === 'light' ? 'rgb(248, 250, 253)' : 'rgb(19, 19, 20)')
}
const picture = (name: string) => test.info().outputPath(`${name}.png`)

test('T1–T3 统计页的数字、图表、表格和来源与数据库一致，每次进入都重新读取', async () => {
  await withWindow(async ({ page, application, profile }) => {
    const chart = page.getByRole('group', { name: '每日返回记录' })
    const table = (name: string) => page.getByRole('table', { name })
    const numbers = page.locator('.tr-numbers > div')
    await setTheme(application, page, 'light')
    await resizeTo(application, page, 1360, 860)

    await goTo(page, '统计')
    await expect(page.getByText('这段时间没有检索或分析')).toBeVisible()
    await expect(numbers).toHaveText(['检索0', '返回记录0', '分析0'])
    await expect(chart).toHaveCount(0)
    await expect(page.getByText('历史数据')).toHaveCount(0)
    let last = await capture(application, page, picture('empty'))

    fill(profile)
    await goTo(page, '发现')
    await goTo(page, '统计')
    await expect(numbers).toHaveText(['检索7', '返回记录214', '分析0'])
    await expect(page.getByText('历史数据')).toHaveCount(0)
    const names = await chart
      .getByRole('img')
      .evaluateAll((bars) => bars.map((bar) => bar.getAttribute('aria-label')))
    expect(names).toHaveLength(7)
    expect(names[2]).toBe(`${nameOf(4)}，返回记录 38，检索 2`)
    await expect(table('返回记录的来源').getByRole('row')).toHaveCount(5)

    fillLegacy(profile)
    await goTo(page, '发现')
    await goTo(page, '统计')
    // The old records change none of the numbers.
    await expect(page.getByRole('region', { name: '历史数据' })).toContainText(
      '所选范围内 12，全部时间 52'
    )
    await expect(numbers).toHaveText(['检索7', '返回记录214', '分析0'])
    last = await capture(application, page, picture('light'), last)

    await page.getByRole('button', { name: '看表格' }).click()
    const rows = table('每日返回记录').getByRole('row')
    await expect(rows).toHaveCount(8)
    await expect(rows.nth(0)).toHaveText('日期检索返回记录分析历史数据')
    await expect(rows.nth(6)).toHaveText(`${nameOf(1)}156012`)
    await page.getByRole('button', { name: '看图表' }).click()

    await setTheme(application, page, 'dark')
    await capture(application, page, picture('dark'), last)

    await page.getByRole('combobox', { name: '时间范围' }).selectOption('90')
    await expect(chart.getByRole('img')).toHaveCount(90)
    await expect(numbers).toHaveText(['检索10', '返回记录310', '分析0'])
    await goTo(page, '发现')
    await goTo(page, '统计')
    await expect(chart.getByRole('img')).toHaveCount(7)
  })
})

test('T3 只用键盘走完图表，任何宽度都没有横向滚动', async () => {
  await withWindow(async ({ page, application, profile }) => {
    fill(profile)
    fillLegacy(profile)
    await setTheme(application, page, 'light')
    await goTo(page, '统计')
    const bars = page.getByRole('group', { name: '每日返回记录' }).getByRole('img')
    await page.getByRole('button', { name: '看表格' }).focus()
    await page.keyboard.press('Tab')
    await expect(bars.nth(6)).toBeFocused()
    for (let index = 5; index >= 0; index--) {
      await page.keyboard.press('ArrowLeft')
      await expect(bars.nth(index)).toBeFocused()
    }
    await page.keyboard.press('End')
    await expect(bars.nth(6)).toBeFocused()
    await expect(page.locator('.tr-chart-tip')).toHaveText(`${nameOf(0)}，返回记录 38，检索 1`)
    await page.keyboard.press('Home')
    await expect(bars.nth(0)).toBeFocused()

    // Text of the chart never gets smaller with the window, and nothing leaves it at its ends.
    const overflow = () =>
      page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('.tr-scroll')].map(
          (element) => element.scrollWidth - element.clientWidth
        )
      )
    for (const [width, zoom] of [
      ...([
        [1360, 1],
        [1040, 1],
        [860, 1]
      ] as const),
      ...([
        [840, 1.5],
        [820, 1.5]
      ] as const)
    ]) {
      await resizeTo(application, page, width, 760, zoom)
      for (const range of ['7', '30', '90']) {
        await page.getByRole('combobox', { name: '时间范围' }).selectOption(range)
        await expect(bars).toHaveCount(Number(range))
        for (const key of ['Home', 'End']) {
          await bars.first().focus()
          await page.keyboard.press(key)
          await expect(page.locator('.tr-chart-tip')).toBeVisible()
          expect(Math.max(...(await overflow())), `${width} ${range} ${key}`).toBeLessThanOrEqual(0)
        }
      }
    }
    await page.getByRole('combobox', { name: '时间范围' }).selectOption('7')
    await expect(bars).toHaveCount(7)
    await page.getByRole('heading', { level: 1 }).focus()
    await page
      .locator('.tr-scroll')
      .evaluateAll((areas) => areas.forEach((area) => area.scrollTo(0, 0)))
    await capture(application, page, picture('narrow'))
    await page.getByRole('button', { name: '看表格' }).click()
    expect(Math.max(...(await overflow()))).toBeLessThanOrEqual(0)
  })
})
