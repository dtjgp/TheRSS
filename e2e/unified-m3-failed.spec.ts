import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  arxivKey,
  changeLibrary,
  libraryMarks,
  libraryNotes,
  readDatabase
} from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { storedMarks, unified, withReading } from './support/unifiedReading'
import { addVersions, focusWindow, storeRow } from './support/unifiedRows'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import {
  button,
  changeDatabase,
  entryOf,
  gateOf,
  openMore,
  openPage,
  PAPER,
  REPOSITORY,
  search
} from './support/unifiedWiki'

/**
 * An open paper that cannot be read again, and what counts as reading it. The reader, the row, its
 * menu and the commands have one state. Each test uses the real page and reads the database file.
 * Contract: M3_CONTRACT.md, section 8.
 */

const ONE = { id: '2601.00001', title: 'Sparse Memory Routing' }
const TWO = { id: '2601.00002', title: 'Quantized Attention' }
const KEY = arxivKey(ONE.id)
const WORK = { kind: 'work' } as const
/** The time in which a write that should not happen would be on its way. */
const QUIET = 400

const readerOf = (page: Page) => unified(page).reader
const heading = (page: Page) => readerOf(page).getByRole('heading', { level: 1 })
const openTab = (page: Page, name: string) =>
  readerOf(page)
    .getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
    .click()
const result = (page: Page, title: string) =>
  page.locator('[data-result]').filter({ hasText: title })
const workRow = (page: Page, id: string) =>
  page.locator('.tr-surface:not([hidden])').locator(`[data-work="${arxivKey(id)}"]`)
const isRead = ({ trial }: OpenTrial, id: string) => libraryMarks(trial.profile, arxivKey(id)).read
const savedVersions = ({ trial }: OpenTrial, id: string) =>
  readDatabase(trial.profile, (database) =>
    database
      .prepare(
        `SELECT external_id FROM discovery_item
         WHERE external_id LIKE ? AND triage_state = 'saved' ORDER BY external_id`
      )
      .pluck()
      .all(`${id}%`)
  )

async function chooseReports(page: Page): Promise<void> {
  await button(page, '使用这个文件夹').click()
  await expect(unified(page).title).toHaveText('12月20日')
}

/** The list “待读” of the library with these papers, which have only stored versions. */
async function openQueue(open: OpenTrial, ids: readonly string[]): Promise<void> {
  const { page } = open
  for (const id of ids) {
    const mark = { key: arxivKey(id), mark: 'queued', by: 'user', value: true } as const
    await changeLibrary(page, { kind: 'mark', ...mark, origin: WORK })
  }
  await page.reload()
  await openPage(page, '资料库')
  await page.getByRole('tab', { name: '待读', exact: true }).click()
}

const PLACES = [
  {
    from: '检索结果，作品读取失败',
    method: 'library.work',
    prepare: search,
    rows: (page: Page): [Locator, Locator] => [
      result(page, PAPER.title),
      result(page, REPOSITORY.title)
    ]
  },
  {
    from: '检索结果，本机记录读取失败',
    method: 'getLocalResearch',
    prepare: search,
    rows: (page: Page): [Locator, Locator] => [
      result(page, PAPER.title),
      result(page, REPOSITORY.title)
    ]
  },
  {
    from: '资料库，作品读取失败',
    method: 'library.work',
    prepare: async (open: OpenTrial) => {
      await chooseReports(open.page)
      for (const { id, title } of [ONE, TWO]) addVersions(open, id, title, ['v1'])
      await openQueue(open, [ONE.id, TWO.id])
    },
    rows: (page: Page): [Locator, Locator] => [workRow(page, ONE.id), workRow(page, TWO.id)]
  }
] as const

for (const { from, method, prepare, rows } of PLACES)
  test(`${from}：当前行、菜单、命令和阅读区都停用，重试成功后只写一次已读`, async () => {
    await withTrial(async (open) => {
      const { page, application } = open
      await prepare(open)
      const [row, other] = rows(page)
      // A row shows its buttons only under the pointer or with the focus.
      const star = (title: Locator) =>
        title
          .locator('xpath=ancestor::li[1]')
          .getByRole('button', { name: '收藏', exact: true, includeHidden: true })
      // Only the analysis is shown, so the paper is not read by its opening.
      await row.focus()
      await menuCommand(application, '分析')
      const reader = readerOf(page)
      await expect(button(reader, '收藏')).toBeEnabled()
      await expect(star(row)).toBeEnabled()
      const gate = await gateOf(open, method)
      const change = await gateOf(open, 'library.change')

      await gate.set('refuse')
      storeRow(open, 'github:other/code', 'other/code')
      await focusWindow(page)
      const isOff = async () => {
        await expect(button(reader, '收藏')).toBeDisabled()
        await expect(star(row)).toBeDisabled()
        await menuCommand(application, '收藏或取消收藏')
        await row.click({ button: 'right' })
        for (const name of ['收藏', '不感兴趣'])
          await expect(page.getByRole('menuitem', { name, exact: true })).toBeDisabled()
        await page.waitForTimeout(QUIET)
        await expect(page.getByRole('menuitem', { name: '收藏', exact: true })).toBeDisabled()
        await page.keyboard.press('Escape')
        expect(await change.calls()).toEqual([])
      }
      await isOff()
      await expect(star(other)).toBeEnabled()
      await openTab(page, '阅读')
      await expect(reader).toContainText('内容可能已改变')
      await isOff()

      await gate.set('hold')
      await button(reader, '重试').click()
      await isOff()
      expect(isRead(open, ONE.id)).toBe(false)

      await gate.set('open')
      await expect.poll(() => isRead(open, ONE.id)).toBe(true)
      await expect(button(reader, '收藏')).toBeEnabled()
      await expect(star(row)).toBeEnabled()
      await page.waitForTimeout(QUIET)
      expect(await change.calls()).toMatchObject([[{ mark: 'read', value: true, by: 'opening' }]])
    })
  })

for (const { how, gate } of [
  { how: '读取失败', gate: 'refuse' },
  { how: '还没有读到', gate: 'hold' }
] as const)
  test(`切换到${how}的另一篇再切回，算新的一次打开，另一篇仍是未读`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      await chooseReports(page)
      for (const { id, title } of [ONE, TWO]) addVersions(open, id, title, ['v1'])
      await openQueue(open, [ONE.id, TWO.id])
      await workRow(page, ONE.id).click()
      await expect.poll(() => isRead(open, ONE.id)).toBe(true)
      await entryOf(await openMore(page), '标为未读').click()
      await expect.poll(() => isRead(open, ONE.id)).toBe(false)

      const work = await gateOf(open, 'library.work')
      await work.set(gate)
      await workRow(page, TWO.id).click()
      await expect(workRow(page, TWO.id)).toHaveAttribute('aria-current', 'true')
      if (gate === 'refuse') await expect(readerOf(page)).toContainText('记录读取失败')
      await workRow(page, ONE.id).click()
      await work.set('open')
      // A reading that failed before is shown again, and the user asks for another one.
      const retry = button(readerOf(page), '重试')
      await expect(heading(page)).toContainText(ONE.title)
      if (gate === 'refuse' && (await retry.isVisible())) await retry.click()
      await expect.poll(() => isRead(open, ONE.id)).toBe(true)
      expect(isRead(open, TWO.id)).toBe(false)
    })
  })

const BLANK = ' '
for (const { from, show } of [
  {
    from: '资料库',
    show: async (open: OpenTrial) => {
      await chooseReports(open.page)
      // No daily report has this paper.
      const id = '2612.00678'
      addVersions(open, id, 'No text', ['v1'], BLANK)
      await openQueue(open, [id])
      await workRow(open.page, id).click()
      return id
    }
  },
  {
    from: '检索结果',
    show: async (open: OpenTrial) => {
      await search(open)
      const row = { source: 'arxiv', kind: 'paper', triage: 'saved', summary: BLANK }
      storeRow(open, PAPER.id, `${ONE.id}v2`, row)
      await result(open.page, PAPER.title).click()
      return ONE.id
    }
  }
])
  test(`${from}：摘要空白的论文打开后仍是未读，手动标为已读有效`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      const change = await gateOf(open, 'library.change')
      const id = await show(open)
      await expect(readerOf(page)).toContainText('来源没有提供文字')
      await expect(button(readerOf(page), '加入项目')).toBeEnabled()
      await page.waitForTimeout(QUIET)
      const reads = async () =>
        (await change.calls()).filter(([call]) => (call as { mark?: string }).mark === 'read')
      expect(await reads()).toEqual([])
      expect(isRead(open, id)).toBe(false)
      await entryOf(await openMore(page), '标为已读').click()
      await expect.poll(() => isRead(open, id)).toBe(true)
      expect(await reads()).toMatchObject([[{ by: 'user' }]])
    })
  })

/** This paper of a daily report has neither a reason nor a note. */
const PLAIN = { id: '2601.00121', title: 'Example 21' }
const inLongEdition = (run: Parameters<typeof withReading>[0]) =>
  withReading(
    async (open) => {
      const ui = unified(open.page)
      await ui.day('2026年12月17日').click()
      await expect(ui.rows).toHaveCount(30)
      await expect(ui.filter('未读')).toHaveText('未读 30')
      await run(open)
    },
    { longEdition: true }
  )

test('没有速览的日报论文打开后即已读，未读数减一', async () => {
  await inLongEdition(async ({ application, page }) => {
    const ui = unified(page)
    await ui.row(PLAIN.title).click()
    await expect(ui.reader).toContainText('这一期没有提供速览')
    await expect(ui.filter('未读')).toHaveText('未读 29')
    await expect
      .poll(() => storedMarks(application))
      .toEqual([{ arxivId: PLAIN.id, read: 1, saved: 0 }])
  })
})

test('日报内容读取失败时论文保持未读，重试成功后才已读', async () => {
  await inLongEdition(async (open) => {
    const { application, page } = open
    const ui = unified(page)
    const report = await gateOf(open, 'readReaderReport')
    await report.set('refuse')
    await ui.row(PLAIN.title).click()
    await expect(ui.reader).toContainText('这篇论文读取失败')
    await page.waitForTimeout(QUIET)
    await expect(ui.filter('未读')).toHaveText('未读 30')
    expect(await storedMarks(application)).toEqual([])
    await report.set('open')
    await button(ui.reader, '重试').click()
    await expect(ui.reader).toContainText('这一期没有提供速览')
    await expect(ui.filter('未读')).toHaveText('未读 29')
  })
})

test('日报命中的条目在本次读取确认之前按作品写：收藏保存新加入的 v3', async () => {
  await withTrial(async (open) => {
    const { page } = open
    await chooseReports(page)
    addVersions(open, TWO.id, TWO.title, ['v1'])
    const hit = () =>
      page.evaluate(async (words) => {
        const { value } = await window.therss!.library!.search(words, 'daily')
        const first = value?.groups[0]?.hits[0]
        return first && 'origin' in first ? first.origin?.kind : undefined
      }, TWO.title)
    await expect.poll(hit).toBe('item')
    const work = await gateOf(open, 'library.work')
    const change = await gateOf(open, 'library.change')
    await work.set('hold')
    await page.keyboard.press('Meta+k')
    await page.keyboard.type(TWO.title)
    await button(page.getByRole('group', { name: '搜索范围' }), '日报论文').click()
    await expect(page.locator('[role="option"][aria-selected="true"]')).toContainText(TWO.title)
    await page.keyboard.press('Enter')
    const save = button(readerOf(page), '收藏')
    await expect(save).toBeEnabled()
    addVersions(open, TWO.id, TWO.title, ['v3'])
    await save.click()
    await expect.poll(() => savedVersions(open, TWO.id)).toEqual([`${TWO.id}v3`])
    expect(await change.calls()).toMatchObject([[{ mark: 'saved', origin: WORK }]])
    await work.set('open')
  })
})

test('摘记被真实拒绝后草稿保留；记录改正并重新读取后，同一草稿只保存一条', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    await search(open)
    await result(page, PAPER.title).click()
    const reader = readerOf(page)
    await button(reader, '收藏').click()
    await expect(button(reader, '取消收藏')).toBeEnabled()
    await expect.poll(() => savedVersions(open, ONE.id)).toEqual([`${ONE.id}v2`])
    await openTab(page, '摘记')
    const panel = reader.getByRole('tabpanel')
    const field = panel.getByRole('textbox')
    await field.fill('Keep this draft')
    const other = '2601.00777'
    const renumber = (number: string, title: string) =>
      changeDatabase(
        open,
        `UPDATE discovery_item SET external_id = '${number}', title = '${title}'
         WHERE id = '${PAPER.id}'`
      )
    const notes = (id: string) => libraryNotes(trial.profile, arxivKey(id)).map(({ text }) => text)

    renumber(`${other}v1`, 'Another paper')
    await button(panel, '保存').click()
    await expect(
      page
        .getByRole('status')
        .getByText(
          '没有保存。文字已保留。请重新读取并核对记录。如果编号对应另一篇论文，仍无法保存。'
        )
    ).toBeVisible()
    await expect(field).toHaveValue('Keep this draft')
    expect(notes(ONE.id)).toEqual([])

    renumber(`${ONE.id}v2`, 'Corrected Paper')
    await focusWindow(page)
    await expect(heading(page)).toHaveText('Corrected Paper')
    await expect(field).toHaveValue('Keep this draft')
    await button(panel, '保存').click()
    await expect.poll(() => notes(ONE.id)).toEqual(['Keep this draft'])
    await expect(field).toHaveValue('')
    expect(notes(other)).toEqual([])
    expect(libraryMarks(trial.profile, KEY).saved).toBe(true)
  })
})
