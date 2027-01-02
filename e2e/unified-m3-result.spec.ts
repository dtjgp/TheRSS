import { expect, test, type Page } from '@playwright/test'
import { itemKey } from '../src/renderer/src/unified/app/fakeLibrary.testSupport'
import type { WorkKey } from '../src/shared/library'
import { arxivKey, libraryMarks, libraryNotes, readDatabase } from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { unified } from './support/unifiedReading'
import { focusWindow, storeRow } from './support/unifiedRows'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import {
  button,
  entryOf,
  gateOf,
  openMore,
  openPage,
  PAPER,
  REPOSITORY,
  search,
  snackbar
} from './support/unifiedWiki'

/**
 * When a paper of a list becomes read, and where the page of a search result writes when the result
 * cannot be read again. Each test uses the real page and reads the database file.
 * Contract: M3_CONTRACT.md, section 8.
 */

const ONE = { id: '2601.00001', title: 'Sparse Memory Routing' }
const PAPER_KEY = arxivKey(ONE.id)
const CODE_KEY = itemKey(REPOSITORY.id)
const WORK = { kind: 'work' } as const
const MARKS = ['收藏', '加入待读', '加入项目']

const readerOf = (page: Page) => unified(page).reader
const heading = (page: Page) => readerOf(page).getByRole('heading', { level: 1 })
const tab = (page: Page, name: string) =>
  readerOf(page).getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
const result = (page: Page, title: string) =>
  page.locator('[data-result]').filter({ hasText: title })

const ROWS = [
  { from: '今日', row: (page: Page) => unified(page).row(ONE.title), title: ONE.title },
  { from: '周报', row: (page: Page) => unified(page).row(ONE.title), title: ONE.title },
  { from: '发现', row: (page: Page) => result(page, PAPER.title), title: PAPER.title }
] as const

for (const { from, row, title } of ROWS)
  test(`${from}的行直接执行“分析”不算已读，转到“阅读”后只写一次`, async () => {
    await withTrial(async (open) => {
      const { page, trial, application } = open
      await button(page, '使用这个文件夹').click()
      await expect(unified(page).title).toHaveText('12月20日')
      if (from === '发现') await search(open)
      else await openPage(page, from)
      const change = await gateOf(open, 'library.change')
      const read = () => libraryMarks(trial.profile, PAPER_KEY).read
      await row(page).focus()
      await menuCommand(application, '分析')
      await expect(tab(page, '分析')).toHaveAttribute('aria-selected', 'true')
      await expect(heading(page)).toHaveText(title)
      await expect(button(readerOf(page), '收藏')).toBeEnabled()
      await page.waitForTimeout(500)
      expect(await change.calls()).toEqual([])
      expect(read()).toBe(false)

      await tab(page, '阅读').click()
      await expect.poll(read).toBe(true)
      await entryOf(await openMore(page), '标为未读').click()
      await expect.poll(read).toBe(false)
      await tab(page, '分析').click()
      await tab(page, '阅读').click()
      await focusWindow(page)
      await page.waitForTimeout(500)
      expect(read()).toBe(false)
      expect(await change.calls()).toMatchObject([
        [{ mark: 'read', value: true, by: 'opening' }],
        [{ mark: 'read', value: false, by: 'user' }]
      ])
    })
  })

const texts = ({ trial }: OpenTrial, key: WorkKey) =>
  libraryNotes(trial.profile, key).map(({ text }) => text)
const rowsOf = ({ trial }: OpenTrial) =>
  readDatabase(trial.profile, (database) =>
    database.prepare('SELECT * FROM discovery_item ORDER BY id').all()
  )
for (const { name, title, key, origin, before } of [
  { name: '资料库已有的论文', title: PAPER.title, key: PAPER_KEY, origin: WORK, before: 1 },
  {
    ...{ name: '资料库没有的代码', title: REPOSITORY.title, key: CODE_KEY, before: 0 },
    origin: { kind: 'session', itemId: REPOSITORY.id }
  }
])
  test(`检索结果重读失败，${name}：标记停用，摘记写到 ${origin.kind}，只有一条`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      await search(open)
      const change = await gateOf(open, 'library.change')
      const work = await gateOf(open, 'library.work')
      await result(page, title).click()
      const reader = readerOf(page)
      await expect(heading(page)).toHaveText(title)
      await expect(button(reader, '收藏')).toBeEnabled()
      await expect.poll(async () => (await change.calls()).length).toBe(before)
      const isOff = async () => {
        for (const mark of MARKS) await expect(button(reader, mark)).toBeDisabled()
        await menuCommand(open.application, '收藏或取消收藏')
      }

      await work.set('refuse')
      storeRow(open, 'github:other/code', 'other/code')
      await focusWindow(page)
      await expect(reader).toContainText('内容可能已改变')
      await isOff()

      await tab(page, '摘记').click()
      const panel = reader.getByRole('tabpanel')
      await panel.getByRole('textbox').fill('After the failure')
      await button(panel, '保存').click()
      await expect.poll(() => texts(open, key)).toEqual(['After the failure'])
      expect((await change.calls()).slice(before)).toMatchObject([
        [{ kind: 'add-note', key, origin }]
      ])

      await work.set('hold')
      await tab(page, '阅读').click()
      await button(reader, '重试').click()
      await isOff()
      await page.waitForTimeout(300)
      expect(await change.calls()).toHaveLength(before + 1)
      await work.set('open')
      for (const mark of MARKS) await expect(button(reader, mark)).toBeEnabled()
      await tab(page, '摘记').click()
      await expect(panel.getByRole('listitem')).toHaveCount(1)
      expect(texts(open, key)).toEqual(['After the failure'])
    })
  })

test('检索结果的本机行已是另一篇：收藏和摘记都不写到另一篇，草稿保留并说明原因', async () => {
  await withTrial(async (open) => {
    const { page, trial, application } = open
    await search(open)
    // Only its analysis is shown, so the library does not have the paper yet.
    await result(page, PAPER.title).focus()
    await menuCommand(application, '分析')
    const reader = readerOf(page)
    await expect(heading(page)).toHaveText(PAPER.title)
    await expect(button(reader, '收藏')).toBeEnabled()
    const other = '2601.00777'
    storeRow(open, PAPER.id, `${other}v1`, { source: 'arxiv', kind: 'paper', triage: 'saved' })
    const before = rowsOf(open)
    await focusWindow(page)
    await tab(page, '阅读').click()
    await expect(reader).toContainText('这条记录已经不存在或无法读取')
    await button(reader, '收藏').click()
    await expect(snackbar(page, '这条记录已经不存在或无法读取，没有保存。')).toBeVisible()

    await tab(page, '摘记').click()
    const panel = reader.getByRole('tabpanel')
    const field = panel.getByRole('textbox')
    await field.fill('About the opened paper')
    await button(panel, '保存').click()
    await expect(
      page.getByRole('status').getByText('如果编号对应另一篇论文，仍无法保存。')
    ).toBeVisible()
    await expect(field).toHaveValue('About the opened paper')
    for (const id of [ONE.id, other]) expect(texts(open, arxivKey(id))).toEqual([])
    expect(libraryMarks(trial.profile, PAPER_KEY).saved).toBe(false)
    expect(libraryMarks(trial.profile, arxivKey(other)).saved).toBe(true)
    expect(rowsOf(open)).toEqual(before)
  })
})
