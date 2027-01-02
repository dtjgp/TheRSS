import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { isolatedEnvironment, withTemporaryDirectory } from './support/unifiedApp'
import { unified } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'
import { button, expectNothingBlocked } from './support/unifiedWiki'

/**
 * Entries of the checklist before the change of the default interface that no other window test
 * operates. Contract: M4_CONTRACT.md, “切换前核对表”. The report names the tests of all entries.
 */

test('打开原文和来源网站把正确的地址交给系统', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const { reader, row } = unified(page)
    await button(page, '使用这个文件夹').click()
    await row('Sparse Memory Routing').click()
    // The addresses are those of the synthetic paper and of the catalog. The stand-in of the system
    // records only the kind and the host, so no real address is kept.
    const original = reader.getByRole('link', { name: '打开原文' }).first()
    await expect(original).toHaveAttribute('href', 'https://arxiv.org/abs/2601.00001')
    await original.click()
    const first = { type: 'https', host: 'arxiv.org' }
    await expect.poll(() => control('opened')).toEqual([first])
    await button(page, '设置').click()
    await button(page, 'arXiv').click()
    const website = page.getByRole('link', { name: /^https:\/\/(?:[a-z]+\.)?arxiv\.org/u })
    await expect(website).toHaveAttribute('href', 'https://info.arxiv.org/help/api/index.html')
    await website.click()
    const second = { type: 'https', host: 'info.arxiv.org' }
    await expect.poll(() => control('opened')).toEqual([first, second])
    await expectNothingBlocked(open)
  })
})

// Both values are given, so the choice of the person at this computer does not matter.
for (const [locale, is24Hours, clock] of [
  ['en_US', 'NO', /(?:上午|下午)\d{1,2}:\d{2}$/u],
  ['de_DE', 'NO', / \d{2}:\d{2}$/u],
  ['en_US', 'YES', / \d{2}:\d{2}$/u]
] as const)
  test(`日期总是中文，时间按系统显示：区域 ${locale}，强制 24 小时 ${is24Hours}`, async () => {
    test.skip(process.platform !== 'darwin', 'The region is given in the way of macOS.')
    await withTemporaryDirectory(async (directory) => {
      const profile = join(directory, 'profile')
      const application = await electron.launch({
        args: [
          ...[`--user-data-dir=${profile}`, '.', '-AppleLocale', locale],
          ...['-AppleICUForce24HourTime', is24Hours]
        ],
        env: isolatedEnvironment('unified'),
        colorScheme: null
      })
      try {
        const page = await application.firstWindow()
        await button(page, '设置').click()
        const name = '北京智源人工智能研究院'
        const source = page.locator('.tr-source').filter({ has: button(page, name) })
        await button(page, name).click()
        await source.getByRole('button', { name: `刷新 ${name}` }).click()
        const status = source.getByText(/^正常 · 单独刷新，/u)
        await expect(status).toHaveText(clock)
        await expect(status).toHaveText(/，\d{1,2}月\d{1,2}日 /u)
      } finally {
        await application.close()
      }
    })
  })
