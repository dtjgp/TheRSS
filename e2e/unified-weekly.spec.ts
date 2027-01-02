import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { addNotes, reportOrigin } from './support/unifiedLibrary'
import {
  capture,
  resizeTo,
  storedMarks,
  unified,
  widthOf,
  withReading
} from './support/unifiedReading'

const WEEK = '2026-12-26'
const FIRST = '2601.00101'
const LONG_TITLE =
  'A Very Long Example Title That Describes Joint Pruning, Quantization and Scheduling of Transformer Blocks for Devices with Strict Memory, Latency and Energy Limits'

const weeklyPaper = (arxivId: string, extra: object = {}) => ({
  arxivId,
  title: `Weekly example ${arxivId}`,
  priority: 'direct',
  score: 8,
  reason: '示例理由：这段文字用于检查周报列表，不是真实论文的结论。',
  sourceDate: '2026-12-17',
  notePath: null,
  ...extra
})

/** Adds one invented weekly edition before the page reads the folder. */
const writeWeekly = (root: string, extra: object = {}) =>
  writeFile(
    join(root, `Literatures/Digests/ArXiv_Weekly/ArXiv_Weekly_${WEEK}.json`),
    JSON.stringify({
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: WEEK,
      coverageStart: '2026-12-20',
      coverageEnd: WEEK,
      executedAt: null,
      runStatus: 'completed',
      scanned: 214,
      selected: 1,
      papers: [weeklyPaper(FIRST)],
      ...extra
    })
  )

/** The 30 papers of the long daily edition; the first one has a complete note. */
const longWeek = () => {
  const priorities = ['direct', 'adjacent', 'weak', 'adjacent', 'direct', 'unclassified']
  const papers = Array.from({ length: 30 }, (_, index) =>
    weeklyPaper(`2601.001${String(index + 1).padStart(2, '0')}`, {
      priority: priorities[index % priorities.length],
      ...(index === 0 ? { notePath: 'Literatures/Notes/2601.00101_Example_Layer_Budgets.md' } : {}),
      ...(index === 4 ? { title: LONG_TITLE } : {})
    })
  )
  return { selected: papers.length, papers }
}

const openWeekly = (page: Page) =>
  unified(page).navigation.getByRole('button', { name: '周报' }).click()
const back = (page: Page) => page.getByRole('button', { name: '返回周报' })
const topOf = (locator: Locator) => locator.evaluate(({ scrollTop }) => scrollTop)
const selectedTab = (page: Page) =>
  unified(page).reader.getByRole('tab', { selected: true }).textContent()
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, document.body, ...document.querySelectorAll('.tr-scroll')].every(
      (element) => element.scrollWidth <= element.clientWidth
    )
  )

/** Holds back the replies for one kind of report until `release`. */
const holdReports = async (application: ElectronApplication, kind: 'daily' | 'weekly') => {
  await application.evaluate(({ ipcMain }, wanted) => {
    const shared = globalThis as unknown as { releaseReports: () => void; heldReports: number }
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, (...args: unknown[]) => unknown>
    }
    const read = handlers.get('reader:read-report')!
    const released = new Promise<void>((done) => (shared.releaseReports = done))
    shared.heldReports = 0
    ipcMain.removeHandler('reader:read-report')
    ipcMain.handle('reader:read-report', async (...args) => {
      if ((args[1] as { kind: string }).kind === wanted) {
        shared.heldReports += 1
        await released
      }
      return read(...args)
    })
  }, kind)
  return {
    count: () =>
      application.evaluate(() => (globalThis as unknown as { heldReports: number }).heldReports),
    release: () =>
      application.evaluate(() =>
        (globalThis as unknown as { releaseReports: () => void }).releaseReports()
      )
  }
}

test('B3 从周报打开来源日报，再回到原来的期次、论文、标签、位置和按钮', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      await writeWeekly(rootA, longWeek())
      const ui = unified(page)
      await resizeTo(application, page, 1360, 700)
      await openWeekly(page)
      await expect(ui.title).toHaveText('12月20日至26日')
      await expect(ui.list.getByText('推荐精读 30 篇，可追溯到对应日报')).toBeVisible()
      await expect(ui.rows).toHaveCount(30)

      const article = ui.reader.locator('.tr-scroll')
      const paper = ui.reader.getByRole('heading', { level: 1 })
      await ui.row(`Weekly example ${FIRST}`).click()
      await expect(ui.reader.getByRole('heading', { name: '待核对' })).toHaveCount(1)
      await ui.scroller.evaluate((element) => (element.scrollTop = 500))
      await article.evaluate((element) => (element.scrollTop = 640))
      const positions = { list: await topOf(ui.scroller), article: await topOf(article) }
      expect(positions.list).toBeGreaterThan(0)
      expect(positions.article).toBeGreaterThan(0)

      // From a row, which is not the open paper.
      const row = ui.rows.filter({ hasText: 'Weekly example 2601.00119' })
      const source = row.getByRole('button', { name: '来自 12月17日日报' })
      await expect(source).toBeInViewport()
      await source.click()
      await expect(ui.title).toHaveText('12月17日')
      await expect(ui.reader.getByText('arXiv 2601.00119', { exact: true })).toBeVisible()
      await expect(ui.row('Example 19')).toHaveAttribute('aria-current', 'true')
      await back(page).click()
      const unchanged = async () => {
        await expect(ui.title).toHaveText('12月20日至26日')
        await expect(paper).toHaveText(`Weekly example ${FIRST}`)
        expect(await selectedTab(page)).toBe('阅读')
        expect({ list: await topOf(ui.scroller), article: await topOf(article) }).toEqual(positions)
      }
      await unchanged()
      await expect(source).toBeFocused()
      await expect(back(page)).toHaveCount(0)

      // In a narrow window only the reader has the source, and the list is hidden.
      await resizeTo(application, page, 820, 600)
      await expect(ui.list).toHaveCount(0)
      await article.evaluate((element) => (element.scrollTop = 300))
      const narrow = await topOf(article)
      expect(narrow).toBeGreaterThan(0)
      const inReader = ui.reader.getByRole('button', { name: '来自 12月17日日报' })
      await inReader.evaluate((element: HTMLElement) => element.focus({ preventScroll: true }))
      await page.keyboard.press('Enter')
      await expect(paper).toContainText('Example 01')
      await expect(ui.reader.getByText(`arXiv ${FIRST}`, { exact: true })).toBeVisible()
      await back(page).click()
      await expect(paper).toHaveText(`Weekly example ${FIRST}`)
      expect(await selectedTab(page)).toBe('阅读')
      expect(await topOf(article)).toBe(narrow)
      await expect(inReader).toBeFocused()

      // Another tab stays as well, and closing the paper shows the list with its row.
      await ui.reader.getByRole('tab', { name: '关联' }).click()
      await inReader.click()
      await expect(paper).toContainText('Example 01')
      await back(page).click()
      await expect(paper).toHaveText(`Weekly example ${FIRST}`)
      expect(await selectedTab(page)).toBe('关联')
      await page.keyboard.press('Escape')
      await expect(ui.row(`Weekly example ${FIRST}`)).toBeFocused()
    },
    { longEdition: true }
  )
})

test('B3 从有摘记的“摘记”标签打开来源日报，再回到原来的标签、摘记、位置和按钮', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      await writeWeekly(rootA, longWeek())
      const stored = Array.from({ length: 12 }, (_, index) => `第 ${index + 1} 条摘记\n第二行`)
      await addNotes(page, FIRST, stored, await reportOrigin(page, FIRST, 'weekly'))
      await page.reload()
      const ui = unified(page)
      await resizeTo(application, page, 1360, 700)
      await openWeekly(page)
      await ui.row(`Weekly example ${FIRST}`).click()
      const paper = ui.reader.getByRole('heading', { level: 1 })
      const article = ui.reader.locator('.tr-scroll')
      const notes = ui.reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
      const draft = ui.reader.getByRole('textbox', { name: '摘记', exact: true })
      await ui.reader.getByRole('tab', { name: '摘记 12' }).click()
      await expect(notes).toHaveCount(12)
      await draft.fill('没有保存的草稿')

      const goAndReturn = async (source: Locator, title: string) => {
        const list = (await ui.list.count()) ? await topOf(ui.scroller) : null
        const before = { list, article: await topOf(article) }
        expect(before.article).toBeGreaterThan(0)
        if (list !== null) expect(list).toBeGreaterThan(0)
        await source.evaluate((element: HTMLElement) => element.focus({ preventScroll: true }))
        await page.keyboard.press('Enter')
        await expect(paper).toContainText(title)
        await back(page).click()
        await expect(paper).toHaveText(`Weekly example ${FIRST}`)
        expect(await selectedTab(page)).toBe('摘记 12')
        await expect(notes).toHaveCount(12)
        await expect(notes.first()).toContainText('第 12 条摘记')
        await expect(draft).toHaveValue('没有保存的草稿')
        const after = { list: list === null ? null : await topOf(ui.scroller) }
        expect({ ...after, article: await topOf(article) }).toEqual(before)
        await expect(source).toBeFocused()
      }
      await ui.scroller.evaluate((element) => (element.scrollTop = 500))
      await article.evaluate((element) => (element.scrollTop = 240))
      const row = ui.rows.filter({ hasText: 'Weekly example 2601.00119' })
      await goAndReturn(row.getByRole('button', { name: '来自 12月17日日报' }), 'Example 19')

      await resizeTo(application, page, 820, 600)
      await expect(ui.list).toHaveCount(0)
      await article.evaluate((element) => (element.scrollTop = 240))
      await goAndReturn(ui.reader.getByRole('button', { name: '来自 12月17日日报' }), 'Example 01')
    },
    { longEdition: true }
  )
})

test('点击来源日期后立即离开，迟到的日报不打开论文，也不写入已读', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      await writeWeekly(rootA)
      const ui = unified(page)
      await openWeekly(page)
      const source = ui.list.getByRole('button', { name: '来自 12月17日日报' })
      const daily = await holdReports(application, 'daily')
      await source.click()
      await expect(page.getByText('正在读取日报')).toBeVisible()
      await expect.poll(daily.count).toBe(1)
      await ui.navigation.getByRole('button', { name: '资料库' }).click()
      await daily.release()
      await ui.navigation.getByRole('button', { name: /^今日/u }).click()
      await expect(ui.rows.first()).toBeVisible()
      await expect(ui.reader).toHaveCount(0)
      await expect(back(page)).toHaveCount(0)
      // A later write proves that an earlier one would have been stored by now.
      await ui.rows.nth(1).getByRole('button', { name: '收藏' }).click()
      await expect
        .poll(async () => (await storedMarks(application)).map(({ read, saved }) => [read, saved]))
        .toEqual([[0, 1]])
    },
    { longEdition: true }
  )
})

test('点击来源日期后立即返回，周报不变，迟到的日报不写入已读', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      await writeWeekly(rootA)
      const ui = unified(page)
      await openWeekly(page)
      const source = ui.list.getByRole('button', { name: '来自 12月17日日报' })
      const daily = await holdReports(application, 'daily')
      await source.click()
      await back(page).click()
      await expect(source).toBeFocused()
      await daily.release()
      await ui.rows.first().getByRole('button', { name: '收藏' }).click()
      await expect
        .poll(() => storedMarks(application))
        .toEqual([{ arxivId: FIRST, read: 0, saved: 1 }])
      await ui.navigation.getByRole('button', { name: /^今日/u }).click()
      await expect(ui.title).toHaveText('12月20日')
      await expect(ui.reader).toHaveCount(0)
    },
    { longEdition: true }
  )
})

test('来源日报不存在，或其中没有这篇论文时，都能返回周报', async () => {
  await withReading(async ({ page, rootA }) => {
    await writeWeekly(rootA, {
      selected: 2,
      papers: [
        weeklyPaper('2601.00901', { sourceDate: '2026-12-11' }),
        weeklyPaper('2601.00902', { sourceDate: '2026-12-20' })
      ]
    })
    const ui = unified(page)
    await openWeekly(page)
    const missing = ui.list.getByRole('button', { name: '来自 12月11日日报' })
    await missing.click()
    await expect(ui.list.getByRole('heading', { name: '没有找到这一期日报' })).toBeVisible()
    await back(page).click()
    await expect(missing).toBeFocused()

    const other = ui.list.getByRole('button', { name: '来自 12月20日日报' })
    await other.click()
    await expect(ui.title).toHaveText('12月20日')
    await expect(page.getByRole('status').getByText('这篇论文已不在这一期中')).toBeVisible()
    await expect(ui.rows).toHaveCount(2)
    await back(page).click()
    await expect(ui.title).toHaveText('12月20日至26日')
    await expect(other).toBeFocused()
  })
})

test('同一天的日报更新后，点击来源日期打开新论文，只写入它的已读', async () => {
  await withReading(async ({ application, page, rootA }) => {
    const ui = unified(page)
    // Today shows this edition with its two papers before the file changes.
    await expect(ui.rows).toHaveCount(2)
    const added = '2601.00099'
    const file = join(rootA, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json')
    const daily = JSON.parse(await readFile(file, 'utf8')) as { papers: object[] }
    const papers = [...daily.papers, { ...daily.papers[1], arxivId: added, title: 'Added later' }]
    await writeFile(file, JSON.stringify({ ...daily, selected: papers.length, papers }))
    await writeWeekly(rootA, { papers: [weeklyPaper(added, { sourceDate: '2026-12-20' })] })

    await openWeekly(page)
    const source = ui.list.getByRole('button', { name: '来自 12月20日日报' })
    await source.click()
    await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText('Added later')
    await expect(ui.title).toHaveText('12月20日')
    await expect(ui.rows).toHaveCount(3)
    await expect(page.getByText('这篇论文已不在这一期中')).toHaveCount(0)
    await expect
      .poll(() => storedMarks(application))
      .toEqual([{ arxivId: added, read: 1, saved: 0 }])
    await back(page).click()
    await expect(ui.title).toHaveText('12月20日至26日')
    await expect(source).toBeFocused()
  })
})

test('C4 完整周报：覆盖日期、首尾两段、公式和关闭后的焦点', async () => {
  await withReading(
    async ({ page }) => {
      const ui = unified(page)
      await openWeekly(page)
      const open = ui.list.getByRole('button', { name: '查看完整报告' })
      await open.click()
      await expect(ui.report.getByRole('heading', { level: 1 })).toHaveText(
        '12月20日至26日 完整周报'
      )
      await expect(
        ui.report.getByText('这是一期示例周报，用于试用周报页面。', { exact: false })
      ).toBeVisible()
      const last = ui.report.getByText('比较两种路由方法的缓存占用。')
      await last.scrollIntoViewIfNeeded()
      await expect(last).toBeInViewport()
      await expect(ui.report.locator('.tr-formula math')).toHaveCount(2)
      await expect(ui.report.locator('.tr-formula--display math')).toHaveCount(1)
      await expect(ui.report.locator('.tr-formula-source')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(ui.report).toHaveCount(0)
      await expect(open).toBeFocused()
    },
    { weeklyHistory: true }
  )
})

test('期次按钮用键盘切换，两端停用；内容不完整时说明原因', async () => {
  await withReading(async ({ application, page, rootA }) => {
    await writeWeekly(rootA, {
      runStatus: 'partial',
      selected: 3,
      papers: [weeklyPaper(FIRST), weeklyPaper('2601.00102')]
    })
    const ui = unified(page)
    await openWeekly(page)
    const older = ui.list.getByRole('button', { name: '上一期' })
    const newer = ui.list.getByRole('button', { name: '下一期' })
    await expect(
      ui.list.getByText('报告记录推荐精读 3 篇，识别出 2 篇，其中 2 篇可追溯到对应日报')
    ).toBeVisible()
    await expect(ui.list.getByText('这一期周报的部分内容没有完整读取或对应。')).toBeVisible()
    await expect(newer).toBeDisabled()

    const reason = ui.list.locator('.tr-weekly-reason')
    const toggle = ui.list.getByRole('button', { name: '查看原因' })
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(reason).toBeVisible()
    expect((await reason.textContent())!.length).toBeGreaterThan(0)
    await page.keyboard.press('Enter')
    await expect(reason).toHaveCount(0)

    await older.focus()
    await page.keyboard.press('Enter')
    await expect(ui.title).toHaveText('11月10日至12月20日')
    await expect(ui.rows).toHaveCount(1)
    await expect(older).toBeDisabled()
    await expect(ui.title).toBeFocused()
    await newer.focus()
    await page.keyboard.press('Enter')
    await expect(ui.title).toHaveText('12月20日至26日')

    // The last of two quick choices is shown, also when both answers arrive together.
    const weekly = await holdReports(application, 'weekly')
    await older.click()
    await expect(page.getByText('正在读取周报')).toBeVisible()
    await newer.click()
    await expect.poll(weekly.count).toBe(2)
    await weekly.release()
    await expect(ui.rows).toHaveCount(2)
    await expect(ui.title).toHaveText('12月20日至26日')
  })
})

test('只有报告记录推荐数为 0 时，才写这一周没有推荐', async () => {
  await withReading(async ({ page, rootA }) => {
    const markdown = (date: string, fields: string) =>
      writeFile(
        join(rootA, `Literatures/Digests/ArXiv_Weekly/ArXiv_Weekly_${date}.md`),
        `---\ntype: weekly\nsource: arxiv\ndate: '${date}'\n${fields}---\n# 示例周报\n\n没有列出论文。\n`
      )
    await writeWeekly(rootA, { selected: 3, papers: [] })
    await markdown('2026-12-25', 'run_status: completed\nselected: 3\n')
    await markdown('2026-12-24', 'run_status: no-source\nselected: 0\n')
    await markdown('2026-12-23', 'run_status: completed\nselected: 0\n')
    await markdown('2026-12-22', 'run_status: completed\n')
    const ui = unified(page)
    const summary = ui.list.getByText('报告记录推荐精读 3 篇，没有识别出论文')
    const none = ui.list.getByText('这一周没有推荐精读的论文')
    const unknown = ui.list.getByRole('heading', { name: '没有识别出论文' })
    const older = ui.list.getByRole('button', { name: '上一期' })
    await openWeekly(page)
    for (const title of ['12月20日至26日', '12月25日周报']) {
      await expect(ui.title).toHaveText(title)
      await expect(summary).toBeVisible()
      await expect(unknown).toBeVisible()
      await expect(none).toHaveCount(0)
      await older.click()
    }
    await expect(ui.title).toHaveText('12月24日周报')
    await expect(ui.list.getByRole('heading', { name: '这一期没有取得资料来源' })).toBeVisible()
    await expect(none).toHaveCount(0)
    await older.click()
    await expect(ui.title).toHaveText('12月23日周报')
    await expect(ui.list.getByText('推荐精读 0 篇')).toBeVisible()
    await expect(none).toBeVisible()
    await expect(unknown).toHaveCount(0)
    await older.click()
    await expect(ui.title).toHaveText('12月22日周报')
    await expect(unknown).toBeVisible()
    await expect(ui.list.getByText('推荐精读')).toHaveCount(0)
  })
})

test('减少动态效果时，读取周报的进度条静止', async () => {
  await withReading(async ({ application, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const weekly = await holdReports(application, 'weekly')
    await openWeekly(page)
    const bar = page.getByRole('status').filter({ hasText: '正在读取周报' }).locator('.tr-progress')
    await expect(bar).toBeVisible()
    const moving = () => bar.evaluate((element) => element.getAnimations({ subtree: true }).length)
    expect(await moving()).toBe(0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await moving()).toBe(1)
    await weekly.release()
    await expect(unified(page).rows).toHaveCount(1)
  })
})

test('最小窗口、150% 缩放和很长的标题不出现横向滚动', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      await writeWeekly(rootA, {
        coverageStart: '2025-12-27',
        runStatus: 'partial',
        ...longWeek()
      })
      const ui = unified(page)
      await openWeekly(page)
      await expect(ui.title).toHaveText('2025年12月27日至2026年12月26日')
      await ui.list.getByRole('button', { name: '查看原因' }).click()

      for (const { width, height, zoom, navigation, beside } of [
        { width: 1360, height: 760, zoom: 1, navigation: 248, beside: true },
        { width: 820, height: 600, zoom: 1.5, navigation: 52, beside: false },
        { width: 820, height: 600, zoom: 1, navigation: 72, beside: false }
      ]) {
        await resizeTo(application, page, width, height, zoom)
        const steps = ui.list.getByRole('group', { name: '切换期次' })
        const inside = () =>
          steps.evaluate((element) => {
            const list = element.closest('.tr-list')!.getBoundingClientRect()
            const box = element.getBoundingClientRect()
            return box.width > 72 && box.right <= list.right && box.left >= list.left
          })
        await expect.poll(inside).toBe(true)
        expect(await noSidewaysScroll(page)).toBe(true)
        await ui.row('A Very Long Example Title').click()
        await expect(ui.reader).toBeVisible()
        await expect(ui.list).toBeVisible({ visible: beside })
        if (beside) {
          expect(await widthOf(ui.list)).toBeCloseTo(348, 0)
          expect(await inside()).toBe(true)
        }
        expect(await widthOf(ui.reader)).toBeCloseTo(
          width / zoom - navigation - (beside ? 348 : 0),
          0
        )
        expect(await noSidewaysScroll(page)).toBe(true)
        await page.keyboard.press('Escape')
        await expect(ui.row('A Very Long Example Title')).toBeFocused()
      }
    },
    { longEdition: true }
  )
})

test('周报的分组标题、期次按钮和提示与 Demo 的实际显示一致，浅色和深色', async () => {
  await withReading(async ({ application, page, rootA }) => {
    await writeWeekly(rootA, {
      runStatus: 'partial',
      selected: 3,
      papers: [
        weeklyPaper(FIRST),
        weeklyPaper('2601.00102'),
        weeklyPaper('2601.00103', { priority: 'adjacent' })
      ]
    })
    const ui = unified(page)
    await resizeTo(application, page, 1360, 760)
    await openWeekly(page)
    await expect(ui.rows).toHaveCount(3)
    let last: Buffer | undefined
    const shoot = async (name: string) => {
      last = await capture(application, page, test.info().outputPath(`${name}.png`), last)
    }
    for (const [theme, text, icon] of [
      ['light', 'rgb(68, 71, 70)', 'rgb(31, 31, 31)'],
      ['dark', 'rgb(196, 199, 197)', 'rgb(227, 227, 227)']
    ] as const) {
      await application.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source
      }, theme)
      const group = ui.list.getByRole('heading', { level: 2, name: '直接相关' })
      const look = () =>
        group.evaluate((element) => {
          const { color, fontSize, fontWeight, padding } = getComputedStyle(element)
          return `${color} ${fontSize} ${fontWeight} ${padding}`
        })
      await expect.poll(look).toBe(`${text} 13px 500 18px 24px 6px`)
      const borders = await ui.rows.evaluateAll((rows) =>
        rows.map((row) => getComputedStyle(row).borderTopWidth)
      )
      expect(borders).toEqual(['0px', '1px', '0px'])
      const older = ui.list.getByRole('button', { name: '上一期' })
      expect(await older.evaluate((element) => getComputedStyle(element).color)).toBe(icon)
      expect(await widthOf(older)).toBe(36)
      for (const width of [1360, 820]) {
        await resizeTo(application, page, width, 760)
        await page.mouse.move(0, 0)
        await shoot(`weekly-list-${width}-${theme}`)
        await ui.row(`Weekly example ${FIRST}`).click()
        await expect(ui.reader.getByRole('heading', { name: '速览' })).toBeVisible()
        await page.mouse.move(0, 0)
        if (width === 1360) {
          // Every text of the selected row has the color for the selection.
          const colors = await ui.list.locator('.tr-row--selected').evaluate((row) => {
            const texts = [row, ...row.querySelectorAll('.tr-row-title, .tr-row-meta, b, .tr-link')]
            return [...new Set(texts.map((element) => getComputedStyle(element).color))]
          })
          expect(colors).toEqual([theme === 'light' ? 'rgb(4, 30, 73)' : 'rgb(194, 231, 255)'])
        }
        await shoot(`weekly-reader-${width}-${theme}`)
        await page.keyboard.press('Escape')
      }
      await resizeTo(application, page, 1360, 760)
    }
  })
})
