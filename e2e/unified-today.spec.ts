import { cp, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchDesktop } from './support/unifiedApp'
import { readDatabase } from './support/unifiedLibrary'
import { resizeTo, storedMarks, unified, withReading } from './support/unifiedReading'
import { listing, openPage } from './support/unifiedWiki'

const DAILY = 'Literatures/Digests/ArXiv_Daily'

test('A1: 显示 2026-12-20 一期', async () => {
  await withReading(async ({ page }) => {
    const ui = unified(page)
    await expect(ui.title).toHaveText('12月20日')
    await expect(ui.list.getByText('扫描 18 篇，入选 2 篇')).toBeVisible()
    await expect(ui.rows).toHaveCount(2)
    await expect(ui.rows.nth(0)).toContainText('Sparse Memory Routing')
    await expect(ui.rows.nth(1)).toContainText('Quantized Attention')
    await expect(ui.rows.nth(0)).toContainText('直接相关 · arXiv 2601.00001 · 12月20日')
    await expect(ui.navigation.getByRole('button', { name: /^今日/u })).toContainText('2')
  })
})

test('A2: 右侧打开论文，列表保留，Esc 关闭后焦点和位置不变', async () => {
  await withReading(
    async ({ application, page }) => {
      const ui = unified(page)
      await resizeTo(application, page, 1360, 700)
      await ui.row('Sparse Memory Routing').click()
      await expect(ui.reader).toBeVisible()
      await expect(ui.reader.getByRole('heading', { level: 1 })).toBeFocused()
      await expect(ui.rows).toHaveCount(2)
      await expect(ui.rows.nth(0)).toBeVisible()
      await expect(ui.rows.nth(1)).toBeVisible()
      await expect(ui.reader.getByRole('cell', { name: '4-bit' })).toBeVisible()
      const formula = ui.reader.locator('.tr-formula--display math')
      await expect(formula).toBeVisible()
      await expect(formula).toHaveText('Δ=∑iwixi')
      await expect(formula.locator('msub')).toHaveCount(2)
      await expect(ui.reader.locator('[data-tex="\\\\Delta = \\\\sum_i w_i x_i"]')).toHaveCount(1)
      await expect(ui.reader.getByText('<script>window.__readerXss = true</script>')).toBeVisible()
      expect(
        await page.evaluate(() => (window as unknown as { __readerXss?: boolean }).__readerXss)
      ).toBeUndefined()
      await expect(ui.reader.locator('a[href*="evil.example"]')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(ui.reader).toHaveCount(0)
      await expect(ui.row('Sparse Memory Routing')).toBeFocused()

      await ui.day('2026年12月17日').click()
      await expect(ui.rows).toHaveCount(30)
      const target = ui.row('Example 20')
      await target.scrollIntoViewIfNeeded()
      const before = await ui.scroller.evaluate((element) => element.scrollTop)
      expect(before).toBeGreaterThan(0)
      await target.click()
      await expect(ui.reader).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(ui.reader).toHaveCount(0)
      await expect(target).toBeFocused()
      expect(await ui.scroller.evaluate((element) => element.scrollTop)).toBe(before)
    },
    { longEdition: true }
  )
})

test('A3: 按相关度筛选', async () => {
  await withReading(async ({ page }) => {
    const ui = unified(page)
    await expect(ui.filter('全部')).toHaveText('全部 2')
    await expect(ui.filter('全部')).toHaveAttribute('aria-pressed', 'true')
    await expect(ui.filter('直接相关')).toHaveText('直接相关 1')
    await ui.filter('直接相关').click()
    await expect(ui.filter('直接相关')).toHaveAttribute('aria-pressed', 'true')
    await expect(ui.filter('全部')).toHaveAttribute('aria-pressed', 'false')
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.rows).toContainText('Sparse Memory Routing')
    await expect(ui.filter('相邻')).toHaveText('相邻 1')
    await ui.filter('相邻').click()
    await expect(ui.filter('相邻')).toHaveAttribute('aria-pressed', 'true')
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.rows).toContainText('Quantized Attention')
  })
})

test('A4: 损坏的一期不显示其他日期，修复后可以重新读取', async () => {
  await withReading(async ({ page, rootA }) => {
    const ui = unified(page)
    await ui.row('Sparse Memory Routing').click()
    await expect(ui.reader).toBeVisible()
    await ui.day('2026年12月19日').click()
    await expect(page.getByRole('heading', { name: '文件读取失败' })).toBeVisible()
    await expect(ui.title).toHaveText('12月19日')
    await expect(ui.rows).toHaveCount(0)
    await expect(ui.reader).toHaveCount(0)
    await expect(page.getByText('Explicit Markdown Recovery Paper')).toHaveCount(0)
    await expect(page.getByText('Sparse Memory Routing')).toHaveCount(0)
    await writeFile(
      join(rootA, DAILY, 'ArXiv_Daily_2026-12-19.json'),
      JSON.stringify({
        schemaVersion: 1,
        source: 'arxiv',
        date: '2026-12-19',
        runStatus: 'completed',
        scanned: 12,
        selected: 1,
        papers: [
          {
            arxivId: '2601.00005',
            title: 'Repaired Edition Paper',
            priority: 'direct',
            score: 8,
            reason: 'Synthetic paper of the repaired file.',
            notePath: null
          }
        ]
      })
    )
    await page.getByRole('button', { name: '重新读取' }).click()
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.rows).toContainText('Repaired Edition Paper')
    await expect(ui.title).toHaveText('12月19日')
  })
})

test('A4: 损坏的一期可以改用 Markdown 读取；改回自动后仍显示失败，文件不变', async () => {
  await withReading(async ({ page, rootA }) => {
    const ui = unified(page)
    const files = await listing(rootA)
    const failed = page.getByRole('heading', { name: '文件读取失败' })
    const choose = async (label: string) => {
      await page.getByRole('button', { name: '设置', exact: true }).click()
      await page.getByRole('tab', { name: '阅读资料', exact: true }).click()
      await page.getByRole('combobox', { name: '报告格式' }).selectOption({ label })
      await openPage(page, '今日')
      await ui.day('2026年12月19日').click()
      await expect(ui.title).toHaveText('12月19日')
    }
    await ui.day('2026年12月19日').click()
    await expect(failed).toBeVisible()
    await choose('只用 Markdown')
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.rows).toContainText('Explicit Markdown Recovery Paper')
    await expect(failed).toHaveCount(0)
    await choose('自动')
    await expect(failed).toBeVisible()
    await expect(ui.rows).toHaveCount(0)
    expect(await listing(rootA)).toEqual(files)
  })
})

test('A5: 没有 JSON 时读取 Markdown', async () => {
  await withReading(async ({ page }) => {
    const ui = unified(page)
    await ui.day('2026年12月18日').click()
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.rows).toContainText('Auto Markdown Fallback Paper')
    await expect(ui.rows).toContainText('相邻 · arXiv 2601.00004')
  })
})

test('A6: 查看完整报告，没有正文时说明', async () => {
  await withReading(async ({ page }) => {
    const ui = unified(page)
    const open = ui.list.getByRole('button', { name: '查看完整报告' })
    await open.click()
    await expect(ui.report.getByRole('heading', { level: 1 })).toHaveText('12月20日 完整报告')
    await expect(
      ui.report.getByText('这一期没有报告正文。论文列表来自结构化数据文件。')
    ).toBeVisible()
    await expect(ui.report.getByRole('tab')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(ui.report).toHaveCount(0)
    await expect(open).toBeFocused()
    await ui.day('2026年12月18日').click()
    await expect(ui.rows).toHaveCount(1)
    await open.click()
    await expect(ui.report.getByRole('heading', { level: 1 })).toHaveText('12月18日 完整报告')
    await expect(ui.report).toContainText('Synthetic daily 2026-12-18')
    await expect(ui.report).toContainText('Auto mode falls back to Markdown')
  })
})

test('已读和收藏在重新启动后保留，旧表中的值相同，供 0.6.0 读取', async () => {
  await withReading(async ({ application, page, profile, rootA }) => {
    const ui = unified(page)
    await ui.row('Sparse Memory Routing').click()
    await ui.reader.getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('menuitem', { name: '标为未读' }).click()
    await ui.reader.getByRole('button', { name: '收藏', exact: true }).click()
    await expect
      .poll(() => storedMarks(application))
      .toEqual([{ arxivId: '2601.00001', read: 0, saved: 1 }])
    await application.close()

    const again = await launchDesktop(profile, 'unified', { THERSS_E2E_READER_ENV_PATH: rootA })
    try {
      const next = unified(await again.firstWindow())
      await expect(next.rows).toHaveCount(2)
      await expect(next.row('Sparse Memory Routing')).toHaveAccessibleName(/未读/u)
      await expect(next.rows.nth(0).getByRole('button', { name: '取消收藏' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(next.rows.nth(1).getByRole('button', { name: '收藏' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
    } finally {
      await again.close()
    }

    const old = readDatabase(profile, (database) =>
      database.prepare('SELECT arxiv_id, is_read, bookmarked FROM reader_paper_state').all()
    )
    expect(old).toEqual([{ arxiv_id: '2601.00001', is_read: 0, bookmarked: 1 }])
  })
})

test('更多日期列出接口返回的全部日期', async () => {
  await withReading(
    async ({ page }) => {
      const ui = unified(page)
      await ui.list.getByRole('button', { name: '更多日期' }).click()
      const items = page.getByRole('menu').getByRole('menuitemradio')
      await expect(items).toHaveCount(8)
      await expect(items.first()).toHaveText(/2026年12月20日/u)
      await expect(items.last()).toHaveText(/2026年11月10日/u)
      await items.last().click()
      await expect(ui.title).toHaveText('11月10日')
      await expect(ui.rows).toHaveCount(1)
      await ui.list.getByRole('button', { name: '更多日期' }).click()
      await page.getByRole('menuitemradio', { name: '2026年12月14日' }).click()
      await expect(page.getByRole('heading', { name: '这一天没有取得论文公告' })).toBeVisible()
    },
    { longEdition: true, runStates: true }
  )
})

test('停用的收藏星标不打开论文，也不写入已读', async () => {
  await withReading(
    async ({ application, page }) => {
      // The editions arrive first; the marks wait until the test releases them.
      await application.evaluate(({ ipcMain }) => {
        const shared = globalThis as unknown as { releaseState: () => void }
        const { _invokeHandlers: handlers } = ipcMain as unknown as {
          _invokeHandlers: Map<string, (...args: unknown[]) => unknown>
        }
        const read = handlers.get('library:states')!
        const released = new Promise<void>((done) => (shared.releaseState = done))
        ipcMain.removeHandler('library:states')
        ipcMain.handle('library:states', async (...args) => {
          await released
          return read(...args)
        })
      })
      const ui = unified(page)
      await page.getByRole('button', { name: '使用这个文件夹' }).click()
      const star = (index: number) => ui.rows.nth(index).getByRole('button', { name: '收藏' })
      await expect(star(0)).toBeDisabled()
      const box = (await star(0).boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(ui.reader).toHaveCount(0)
      await application.evaluate(() =>
        (globalThis as unknown as { releaseState: () => void }).releaseState()
      )
      // Writes are sent one after another, so an earlier one would be stored before this one.
      await star(1).click()
      await expect
        .poll(() => storedMarks(application))
        .toContainEqual({ arxivId: '2601.00002', read: 0, saved: 1 })
      expect(await storedMarks(application)).toHaveLength(1)
      await expect(ui.reader).toHaveCount(0)
    },
    { confirm: false }
  )
})

test('从专注阅读直接关闭后，焦点和位置都回到原处', async () => {
  await withReading(
    async ({ application, page }) => {
      const ui = unified(page)
      await resizeTo(application, page, 1360, 700)
      const closeFromFocus = async (region: typeof ui.reader, key?: 'Enter') => {
        await region.getByRole('button', { name: '专注阅读' }).click()
        await expect(ui.list).toBeHidden()
        const close = region.getByRole('button', { name: '关闭' })
        if (key) await close.press(key)
        else await close.click()
        await expect(region).toHaveCount(0)
      }
      await ui.day('2026年12月17日').click()
      await expect(ui.rows).toHaveCount(30)
      const target = ui.row('Example 20')
      await target.scrollIntoViewIfNeeded()
      const before = await ui.scroller.evaluate((element) => element.scrollTop)
      expect(before).toBeGreaterThan(0)
      for (const key of [undefined, 'Enter'] as const) {
        await target.click()
        await closeFromFocus(ui.reader, key)
        await expect(target).toBeFocused()
        expect(await ui.scroller.evaluate((element) => element.scrollTop)).toBe(before)
      }

      const report = ui.list.getByRole('button', { name: '查看完整报告' })
      await report.click()
      await closeFromFocus(ui.report)
      await expect(report).toBeFocused()

      // The paper is read now and leaves the unread list, so the next row gets the focus.
      await ui.filter('未读').click()
      const names = await ui.rows
        .locator('[data-paper]')
        .evaluateAll((titles) => titles.map((title) => title.firstChild!.textContent!))
      const following = names[names.findIndex((name) => name.startsWith('Example 21')) + 1]!
      await ui.row('Example 21').click()
      await expect(ui.filter('未读')).toHaveText('未读 28')
      await closeFromFocus(ui.reader)
      await expect(ui.row('Example 21')).toHaveCount(0)
      await expect(ui.row(following)).toBeFocused()
    },
    { longEdition: true }
  )
})

test('来源改变后，不沿用旧来源的筛选和完整报告', async () => {
  await withReading(async ({ page, rootA, rootB }) => {
    const ui = unified(page)
    await ui.filter('相邻').click()
    await ui.list.getByRole('button', { name: '查看完整报告' }).click()
    await expect(ui.report).toBeVisible()
    await rename(rootA, `${rootA}-moved`)
    await cp(rootB, rootA, { recursive: true })
    await ui.row('Quantized Attention').click()
    await expect(page.getByRole('heading', { name: '报告文件夹已被替换' })).toBeVisible()
    await page.getByRole('button', { name: '使用当前文件夹' }).click()
    await expect(ui.filter('全部')).toHaveAttribute('aria-pressed', 'true')
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.report).toHaveCount(0)
  })
})

test('重新读取后相关度改变时，列表改为全部并保留论文', async () => {
  await withReading(async ({ page, rootA }) => {
    const ui = unified(page)
    await ui.filter('直接相关').click()
    const path = join(rootA, DAILY, 'ArXiv_Daily_2026-12-20.json')
    const daily = JSON.parse(await readFile(path, 'utf8')) as { papers: { priority: string }[] }
    daily.papers[0]!.priority = 'adjacent'
    await writeFile(path, JSON.stringify(daily))
    await ui.row('Sparse Memory Routing').click()
    await ui.reader.getByRole('button', { name: '重新读取' }).click()
    await expect(ui.reader.getByRole('cell', { name: '4-bit' })).toBeVisible()
    await expect(ui.filter('全部')).toHaveAttribute('aria-pressed', 'true')
    await expect(ui.row('Sparse Memory Routing')).toHaveAttribute('aria-current', 'true')
    await page.keyboard.press('Escape')
    await expect(ui.row('Sparse Memory Routing')).toBeFocused()
  })
})
