import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchDesktop, loadedWindow, withTemporaryDirectory } from './support/unifiedApp'
import { readDatabase } from './support/unifiedLibrary'
import { resizeTo, unified } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'

/** Step M4-2: the sources page of the settings, with a real database and simulated sources. */

const QUESTION = 'Structured pruning for semantic communication'
const ARTICLE = 'BAAI structured pruning research fixture'

async function withWindow(
  profile: string,
  run: (page: Page, application: ElectronApplication) => Promise<void>,
  extra: Readonly<Record<string, string>> = {}
): Promise<void> {
  const application = await launchDesktop(profile, 'unified', extra)
  try {
    await run(await loadedWindow(application), application)
  } finally {
    await application.close()
  }
}
const openPage = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click()
async function openSources(page: Page): Promise<void> {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '信息源', exact: true }).click()
  await expect(page.getByRole('switch')).toHaveCount(22)
}
const rowOf = (page: Page, name: string) =>
  page
    .locator('.tr-source')
    .filter({ has: page.getByRole('button', { name, exact: true }) })
    .first()
const toggle = (page: Page, name: string) =>
  page.getByRole('switch', { name: `${name}，新检索默认使用`, exact: true })
const chosen = (page: Page) => page.getByRole('button', { name: /个来源$/u })

/** Every table except the one with the default sources. */
const otherTables = (profile: string): string =>
  readDatabase(profile, (database) => {
    const names = database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%source_preference%' ORDER BY name"
      )
      .pluck()
      .all() as string[]
    return JSON.stringify(
      names.map((name) => [name, database.prepare(`SELECT * FROM "${name}"`).all()])
    )
  })

test('S1、S2：22 个来源、本机内容，关闭来源只改变新检索的默认选择，重新启动后保留', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    await withWindow(profile, async (page) => {
      const requests: string[] = []
      page.on('request', (request) => {
        if (/^https?:/u.test(request.url())) requests.push(request.url())
      })
      await test.step('一次检索并收藏一条结果，作为比较的内容', async () => {
        await openPage(page, '发现')
        await expect(chosen(page)).toHaveText('全部 22 个来源')
        const question = page.getByRole('textbox', { name: '研究问题' })
        await question.fill(QUESTION)
        await question.press('Enter')
        const result = page.locator('[data-result]').filter({ hasText: ARTICLE })
        await result.click()
        const { reader } = unified(page)
        await reader.getByRole('button', { name: '收藏', exact: true }).click()
        await expect(reader.getByRole('button', { name: /收藏$/u, pressed: true })).toBeVisible()
      })

      await test.step('五组共 22 行，状态来自最近一次检索', async () => {
        await openSources(page)
        for (const [name, count] of [
          ...[['论文与文献', 4] as const, ['代码与模型', 2] as const, ['研究机构', 2] as const],
          ...[['技术与社区', 11] as const, ['商业与政策', 3] as const]
        ]) {
          const group = page.getByRole('region', { name, exact: true })
          await expect(group.locator('.tr-source')).toHaveCount(count)
          await expect(group.getByText(`已启用 ${count} / ${count}`)).toBeVisible()
        }
        await expect(rowOf(page, '北京智源人工智能研究院')).toContainText('正常 · 最近一次检索')
        await expect(rowOf(page, 'OpenAI')).toContainText('最近一次检索没有匹配')
      })

      const before = otherTables(profile)
      await test.step('展开一行只读本机内容', async () => {
        const row = rowOf(page, '北京智源人工智能研究院')
        await row.getByRole('button', { name: '北京智源人工智能研究院', exact: true }).click()
        await expect(row.getByRole('heading', { name: ARTICLE })).toBeVisible()
        await expect(row.getByText(/connecting structured pruning/u)).toBeVisible()
        await expect(row.getByText(/^(?:发布|更新)于 /u)).toBeVisible()
        await expect(row.getByRole('link', { name: 'https://hub.baai.ac.cn' })).toBeVisible()
        await expect(row.getByText('大模型、基础模型与人工智能研究（Folo 1543目录）')).toBeVisible()
        await expect(row.getByText('模型压缩与边缘智能、智能体与行为')).toBeVisible()
        const github = rowOf(page, 'GitHub')
        await github.getByRole('button', { name: 'GitHub', exact: true }).click()
        await expect(github.getByText('GitHub 需要关键词，请在“发现”中检索')).toBeVisible()
        await expect(github.getByRole('button', { name: '刷新 GitHub' })).toHaveAttribute(
          'aria-disabled',
          'true'
        )
      })

      await test.step('连续关闭两个来源，其他数据不变', async () => {
        for (const name of ['OpenAI', 'CNBC']) {
          await toggle(page, name).click()
          await expect(toggle(page, name)).toHaveAttribute('aria-checked', 'false')
          await expect(toggle(page, name)).not.toHaveAttribute('aria-disabled', 'true')
        }
        expect(otherTables(profile)).toBe(before)
        await openPage(page, '发现')
        await expect(chosen(page)).toHaveText('20 / 22 个来源')
        await expect(page.locator('[data-result]').filter({ hasText: ARTICLE })).toBeVisible()
      })
      expect(requests).toEqual([])
    })

    await withWindow(profile, async (page) => {
      await openPage(page, '发现')
      await expect(chosen(page)).toHaveText('20 / 22 个来源')
      await openSources(page)
      await expect(toggle(page, 'OpenAI')).toHaveAttribute('aria-checked', 'false')
      await expect(toggle(page, 'CNBC')).toHaveAttribute('aria-checked', 'false')

      await test.step('最后一个来源不能关闭', async () => {
        await page.evaluate(() => window.therss!.saveDiscoverSourcePreference(['arxiv']))
        await page.reload()
        await openSources(page)
        await toggle(page, 'arXiv').click()
        await expect(rowOf(page, 'arXiv').getByText('至少保留一个信息源')).toBeVisible()
        await expect(toggle(page, 'arXiv')).toHaveAttribute('aria-checked', 'true')
        const { sources } = await page.evaluate(() => window.therss!.getDiscoverSourcePreference())
        expect(sources).toEqual(['arxiv'])
      })
    })
  })
})

test('S3：三个筛选可以组合使用，只用键盘也可以；窄窗口和 150% 时没有横向滚动', async () => {
  await withTemporaryDirectory((directory) =>
    withWindow(join(directory, 'profile'), async (page, application) => {
      await openSources(page)
      const names = page.locator('.tr-source-name')
      const find = page.getByRole('searchbox', { name: '查找信息源' })
      for (const text of ['Huggingface', 'hugging face']) {
        await find.fill(text)
        await expect(names).toHaveText(['Hugging Face'])
      }
      await page.getByRole('combobox', { name: '分组' }).selectOption({ label: '商业与政策' })
      await expect(page.getByText('没有符合的信息源')).toBeVisible()
      await page.getByRole('button', { name: '清除筛选' }).press('Enter')
      await expect(names).toHaveCount(22)
      await expect(find).toBeFocused()

      await page.getByRole('button', { name: 'arXiv', exact: true }).press('Enter')
      await expect(rowOf(page, 'arXiv').getByText('还没有保存的内容')).toBeVisible()
      await toggle(page, 'arXiv').press('Space')
      await expect(toggle(page, 'arXiv')).toHaveAttribute('aria-checked', 'false')
      await expect(toggle(page, 'arXiv')).toBeFocused()

      for (const [width, zoom] of [
        [1240, 1],
        [820, 1],
        [820, 1.5]
      ] as const) {
        await resizeTo(application, page, width, 720, zoom)
        const isWide = await page
          .locator('.tr-settings')
          .evaluate((element) => element.scrollWidth > element.clientWidth)
        expect(isWide, `${width} at ${zoom}`).toBe(false)
      }
    })
  )
})

test('信息源列表用键盘走到最后一项：只有列表的容器滚动，文档和外层不动', async () => {
  await withTemporaryDirectory((directory) =>
    withWindow(join(directory, 'profile'), async (page, application) => {
      await openSources(page)
      await resizeTo(application, page, 1240, 700)
      const list = page.locator('.tr-scroll.tr-settings')
      const last = page.getByRole('switch').last()
      await expect(last).not.toBeInViewport()
      expect(await list.evaluate(({ scrollTop }) => scrollTop)).toBe(0)
      // Every key moves the focus to the next control, and the last of them is the switch of a source.
      await page.getByRole('searchbox', { name: '查找信息源' }).focus()
      for (let key = 0; key < 80; key += 1) {
        if (await last.evaluate((element) => element === document.activeElement)) break
        await page.keyboard.press('Tab')
      }
      await expect(last).toBeFocused()
      await expect(last).toBeInViewport({ ratio: 1 })
      await expect(page.locator('.tr-source').last()).toBeInViewport({ ratio: 1 })
      const moved = await page.evaluate(() =>
        [document.scrollingElement!, ...document.querySelectorAll('*')]
          .filter((element) => element.scrollTop !== 0 || element.scrollLeft !== 0)
          .map((element) => element.className)
      )
      expect(moved).toEqual(['tr-scroll tr-settings'])
      // Nothing of the window itself left its place.
      await expect(page.getByRole('navigation', { name: '主导航' })).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('tab', { name: '信息源', exact: true })).toBeInViewport({
        ratio: 1
      })
    })
  )
})

test('S2：正在进行的检索不受影响；试用中不提供刷新', async () => {
  await withTrial(async ({ page, control }) => {
    await control('pause', 'plan')
    await openPage(page, '发现')
    await expect(chosen(page)).toBeEnabled()
    await page.getByRole('textbox', { name: '研究问题' }).fill('小设备上的结构化剪枝')
    await page.getByRole('textbox', { name: '研究问题' }).press('Enter')
    await expect(page.getByText('正在生成检索计划')).toBeVisible()

    await openSources(page)
    await toggle(page, 'arXiv').click()
    await expect(toggle(page, 'arXiv')).toHaveAttribute('aria-checked', 'false')
    const row = rowOf(page, '科学网')
    await row.getByRole('button', { name: '科学网', exact: true }).click()
    await expect(row.getByText('试用中不提供')).toBeVisible()

    await control('release', 'plan')
    await openPage(page, '发现')
    // The trial answers for one source after another, with a short wait for each.
    await expect(page.locator('[data-result]').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: /Sparse Memory Routing/u })).toBeVisible()
    const outcomes = await page.evaluate(
      async () => (await window.therss!.getLatestDiscover())!.sourceOutcomes
    )
    expect(outcomes.arxiv.status).not.toBe('not_searched')
    expect(Object.values(await control('blocked')).filter((count) => count > 0)).toEqual([])
  })
})

test('S5：单独刷新一个来源，成功和失败都不改变已收藏的内容，页面写明结果', async () => {
  const [SOURCE, NAME] = ['folo:302', '北京智源人工智能研究院']
  const TITLE = 'BAAI edge intelligence fixture'
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    const items = () =>
      readDatabase(profile, (database) => database.prepare('SELECT * FROM discovery_item').all())
    const open = async (page: Page) => {
      await openSources(page)
      const row = rowOf(page, NAME)
      await row.getByRole('button', { name: NAME, exact: true }).click()
      return { row, refresh: row.getByRole('button', { name: `刷新 ${NAME}` }) }
    }
    const requests: string[] = []
    const watch = (page: Page) =>
      page.on('request', (request) => {
        if (/^https?:/u.test(request.url())) requests.push(request.url())
      })

    await withWindow(profile, async (page) => {
      watch(page)
      const { row, refresh } = await open(page)
      await expect(row.getByText('还没有保存的内容')).toBeVisible()
      await refresh.click()
      await expect(row.getByText(/^正常 · 单独刷新，/u)).toBeVisible()
      await expect(row.getByRole('heading', { name: TITLE })).toBeVisible()
      expect(items()).toHaveLength(1)
      // Only this source was asked: the others keep the state from before.
      await expect(page.getByText('尚未检查', { exact: true })).toHaveCount(21)

      const empty = rowOf(page, '科学网')
      await empty.getByRole('button', { name: '科学网', exact: true }).click()
      await empty.getByRole('button', { name: '刷新 科学网' }).click()
      await expect(empty.getByText(/^这个来源没有内容，/u)).toBeVisible()
      await expect(empty.getByText('还没有保存的内容')).toBeVisible()

      // The source gives the same entry again, but this one is saved and has another text.
      const database = new Database(join(profile, 'therss.sqlite'))
      database.exec(`UPDATE discovery_item SET title = 'Kept title', summary = 'Kept summary',
        triage_state = 'saved', triage_updated_at = '2026-12-01T08:00:00.000Z'`)
      database.close()
      const saved = items()
      await refresh.click()
      await expect(row.getByRole('heading', { name: 'Kept title' })).toBeVisible()
      await expect(row.getByRole('heading', { name: TITLE })).toHaveCount(0)
      expect(items()).toEqual(saved)
    })

    const saved = items()
    await withWindow(
      profile,
      async (page) => {
        watch(page)
        const { row, refresh } = await open(page)
        await refresh.click()
        await expect(row.getByText('刷新失败，下面是上次的内容')).toBeVisible()
        await expect(row.getByText(/^失败：来源的服务暂时不可用 · 单独刷新，/u)).toBeVisible()
        await expect(row.getByRole('heading', { name: 'Kept title' })).toBeVisible()
        expect(items()).toEqual(saved)
        await page.getByRole('button', { name: '只看失败或部分失败' }).click()
        await expect(page.locator('.tr-source-name')).toHaveText([NAME])
      },
      { THERSS_E2E_FAILED_SOURCE: SOURCE }
    )
    expect(requests).toEqual([])
  })
})
