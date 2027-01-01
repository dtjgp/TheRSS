import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createSyntheticReaderSources } from '../scripts/synthetic-reader-reports.mjs'
import { launchDesktop, withTemporaryDirectory } from './support/unifiedApp'
import { arxivKey, libraryMarks } from './support/unifiedLibrary'
import { resizeTo, unified, withReading } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'
import {
  PAPER,
  button,
  dialogOf,
  entryOf,
  expectNothingBlocked,
  heading,
  listing,
  openItem,
  openMore,
  openPage,
  openPreview,
  search
} from './support/unifiedWiki'

/** Step M4-2: the pages for the reports and for the connections, with the real reader service. */

type Desktop = { readonly page: Page; readonly application: ElectronApplication }

async function withWindow(
  profile: string,
  run: (desktop: Desktop) => Promise<void>,
  extra: Readonly<Record<string, string>> = {}
): Promise<void> {
  const application = await launchDesktop(profile, 'unified', {
    THERSS_E2E_NATIVE_DIALOGS: '1',
    ...extra
  })
  try {
    await run({ application, page: await application.firstWindow() })
  } finally {
    await application.close()
  }
}
/** The folder dialog of the system answers with this folder, and nobody sees it. */
const answerFolder = ({ application }: Desktop, path: string | null) =>
  application.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: folder === null,
      filePaths: folder === null ? [] : [folder]
    })) as typeof dialog.showOpenDialog
  }, path)
async function openTab(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name, exact: true }).click()
}
const rowOf = (page: Page, name: string) =>
  page
    .locator('.tr-setting')
    .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
const toggle = (page: Page, name: string) => page.getByRole('switch', { name, exact: true })
const readerSettings = (page: Page) =>
  page.evaluate(async () => (await window.therss!.getReaderConfig!()).settings)

test('R1：选择、更改、关闭日报、停止和重新启用，今日页一起更新，收藏和文件夹不变', async () => {
  const { baseDir, rootA, rootB } = await createSyntheticReaderSources()
  const profile = join(baseDir, 'profile')
  try {
    const files = [await listing(rootA), await listing(rootB)]
    await withWindow(profile, async (desktop) => {
      const { page } = desktop
      const ui = unified(page)
      const folder = rowOf(page, '报告文件夹')

      await test.step('从设置中选择第一个文件夹', async () => {
        await openTab(page, '阅读资料')
        await expect(folder).toContainText('还没有选择文件夹')
        await answerFolder(desktop, null)
        await button(folder, '选择').click()
        await expect(folder).toContainText('还没有选择文件夹')
        await answerFolder(desktop, rootA)
        await button(folder, '选择').click()
        await expect(folder).toContainText(`${rootA}可用 · 来自单独选择的文件夹`)
        await openPage(page, '今日')
        await expect(ui.title).toHaveText('12月20日')
        await ui.row('Sparse Memory Routing').click()
        await button(ui.reader, '收藏').click()
        await expect
          .poll(() => libraryMarks(profile, arxivKey('2601.00001')).saved, { timeout: 10_000 })
          .toBe(true)
      })

      await test.step('关闭日报，再打开', async () => {
        await openTab(page, '阅读资料')
        await toggle(page, '日报').click()
        await expect(toggle(page, '日报')).toHaveAttribute('aria-checked', 'false')
        await openPage(page, '今日')
        await expect(page.getByRole('heading', { name: '日报已关闭' })).toBeVisible()
        await openTab(page, '阅读资料')
        await toggle(page, '日报').click()
        await openPage(page, '今日')
        await expect(ui.title).toHaveText('12月20日')
      })

      await test.step('停止使用前先说明，停止后可以用原文件夹重新启用', async () => {
        await openTab(page, '阅读资料')
        await button(folder, '停止使用').click()
        await expect(dialogOf(page)).toContainText('收藏、摘记和项目不会删除，报告文件夹不会改变')
        await button(dialogOf(page), '停止使用').click()
        await expect(folder).toContainText(`${rootA}没有使用`)
        expect(await readerSettings(page)).toMatchObject({ enabled: false, root: rootA })
        expect(libraryMarks(profile, arxivKey('2601.00001')).saved).toBe(true)
        await openPage(page, '今日')
        await expect(ui.rows).toHaveCount(0)
        await openPage(page, '资料库')
        await page.getByRole('tab', { name: '收藏', exact: true }).click()
        await expect(page.getByRole('button', { name: /^Sparse Memory Routing/u })).toBeVisible()
        await openTab(page, '阅读资料')
        await button(folder, '重新启用').click()
        await expect(folder).toContainText(`${rootA}可用`)
      })

      await test.step('报告格式和子文件夹', async () => {
        await page.getByRole('combobox', { name: '报告格式' }).selectOption({ label: '只用 JSON' })
        await expect.poll(async () => (await readerSettings(page)).format).toBe('json')
        await page.getByRole('button', { name: '高级：子文件夹', exact: true }).click()
        const daily = page.getByRole('textbox', { name: '日报子文件夹' })
        await daily.fill('../outside')
        await daily.press('Enter')
        await expect(page.getByText('请填写报告文件夹内的相对路径', { exact: true })).toBeVisible()
        expect((await readerSettings(page)).dailyDir).toBeNull()
        await page.getByRole('tab', { name: '外观', exact: true }).click()
        await page.getByRole('tab', { name: '阅读资料', exact: true }).click()
        await expect(daily).toHaveValue('../outside')
        await daily.fill('Missing Folder')
        await daily.press('Enter')
        await expect(page.getByText('已保存', { exact: true })).toBeVisible()
        expect((await readerSettings(page)).dailyDir).toBe('Missing Folder')
        await daily.fill('')
        await daily.press('Enter')
        await expect.poll(async () => (await readerSettings(page)).dailyDir).toBeNull()
      })

      await test.step('更改文件夹', async () => {
        await answerFolder(desktop, rootB)
        await button(folder, '更改').click()
        await expect(folder).toContainText(`${rootB}可用`)
      })
    })
    await withWindow(profile, async ({ page }) => {
      await openTab(page, '阅读资料')
      await expect(rowOf(page, '报告文件夹')).toContainText(`${rootB}可用`)
      await expect(page.getByRole('combobox', { name: '报告格式' })).toHaveValue('json')
      await rm(rootB, { recursive: true })
      await button(rowOf(page, '报告文件夹'), '重新检查').click()
      await expect(rowOf(page, '报告文件夹')).toContainText('不可用')
      await mkdir(rootB)
      await button(rowOf(page, '报告文件夹'), '重新检查').click()
      await expect(rowOf(page, '报告文件夹')).toContainText('同一位置现在是另一个文件夹')
      await button(rowOf(page, '报告文件夹'), '使用当前文件夹').click()
      await expect(rowOf(page, '报告文件夹')).toContainText(`${rootB}可用`)
    })
    expect(await listing(rootA)).toEqual(files[0])
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
})

test('R1：环境变量指定文件夹时说明更改没有效果', async () => {
  await withReading(async ({ page, rootA }) => {
    await openTab(page, '阅读资料')
    const folder = rowOf(page, '报告文件夹')
    await expect(folder).toContainText(`${rootA}可用正在使用环境变量 THERSS_LLM_WIKI_PATH`)
    await expect(folder.getByText(/THERSS_LLM_WIKI_PATH/u)).toHaveCount(1)
    await expect(folder).toContainText('在这里更改文件夹，现在没有效果。')
  })
})

test('N1：选择知识库后报告来源一起更新，可以恢复默认位置；窄窗口没有横向滚动', async () => {
  await withTemporaryDirectory(async (directory) => {
    const [first, second] = [join(directory, 'wiki-one'), join(directory, 'wiki-two')]
    await Promise.all([mkdir(first), mkdir(second)])
    await withWindow(join(directory, 'profile'), async (desktop) => {
      const { page, application } = desktop
      const wiki = rowOf(page, '知识库文件夹')
      await openTab(page, '连接')
      await expect(wiki).toContainText('可用 · 来自默认位置')
      await expect(wiki).not.toContainText(/Fixture|present/u)
      await expect(button(wiki, '恢复默认位置')).toBeDisabled()
      await answerFolder(desktop, first)
      await button(wiki, '选择').click()
      await expect(wiki).toContainText(`${first}可用 · 来自自己选择的文件夹`)

      await openTab(page, '阅读资料')
      const folder = rowOf(page, '报告文件夹')
      await expect(folder).toContainText(first)
      await button(folder, '重新启用').click()
      await expect(folder).toContainText(`${first}可用 · 来自知识库文件夹`)
      await expect(rowOf(page, '使用知识库文件夹')).toContainText('现在使用的就是')

      await openTab(page, '连接')
      await answerFolder(desktop, second)
      await button(wiki, '选择').click()
      await expect(wiki).toContainText(second)
      await openTab(page, '阅读资料')
      await expect(folder).toContainText(`${second}可用`)

      await openTab(page, '连接')
      await button(wiki, '恢复默认位置').click()
      await expect(wiki).toContainText('来自默认位置')
      await openTab(page, '阅读资料')
      // The default folder of the wiki is not inherited.
      await expect(folder).toContainText('还没有选择文件夹')
      await expect(rowOf(page, '使用知识库文件夹')).toContainText('还没有选择知识库')

      for (const tab of ['阅读资料', '连接'])
        for (const zoom of [1, 1.5]) {
          await openTab(page, tab)
          await resizeTo(application, page, 820, 720, zoom)
          const isWide = await page
            .locator('.tr-settings')
            .evaluate((element) => element.scrollWidth > element.clientWidth)
          expect(isWide, `${tab} at ${zoom}`).toBe(false)
        }
    })
  })
})

test('N1：关闭 Obsidian 跳转只影响报告论文；环境变量指定知识库时不能更改', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    const ui = unified(page)
    await search(open)
    await open.answerDialogs(1)
    await openItem(page, PAPER.title)
    const dialog = await openPreview(page, 'promotion')
    await button(dialog, '写入知识库…').click()
    await expect(heading(page, '已写入知识库')).toBeVisible()
    await button(dialog, '关闭').last().click()
    await openPage(page, '今日')
    await button(page, '使用这个文件夹').click()
    await expect(ui.title).toHaveText('12月20日')

    await openTab(page, '连接')
    const wiki = rowOf(page, '知识库文件夹')
    await expect(wiki).toContainText(trial.vault)
    await expect(wiki).toContainText('来自环境变量 THERSS_LLM_WIKI_PATH')
    await expect(button(wiki, '选择')).toBeDisabled()
    await expect(button(wiki, '恢复默认位置')).toBeDisabled()
    await toggle(page, '允许从阅读报告跳转到 Obsidian').click()
    await expect(toggle(page, '允许从阅读报告跳转到 Obsidian')).toHaveAttribute(
      'aria-checked',
      'false'
    )
    await expect(rowOf(page, '本机工具查询（MCP）').getByRole('listitem')).toHaveText([
      ...['list_today_items', 'get_item', 'get_analysis_context']
    ])

    await openPage(page, '今日')
    await ui.row('Sparse Memory Routing').click()
    const report = entryOf(await openMore(page), '在 Obsidian 中打开')
    await expect(report).toBeDisabled()
    await expect(report).toContainText('请在“设置”的“连接”中打开。')
    await page.keyboard.press('Escape')

    await openPage(page, '发现')
    await openItem(page, PAPER.title)
    await expect(entryOf(await openMore(page), '在 Obsidian 中打开')).toBeEnabled()
    await expectNothingBlocked(open)
  })
})
