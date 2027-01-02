import { join } from 'node:path'
import { rename, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import type { LibraryListRequest, LibraryPage, WorkKey } from '../src/shared/library'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import { launchDesktop } from './support/unifiedApp'
import { arxivKey, changeLibrary, libraryMarks } from './support/unifiedLibrary'
import { callLibrary, valueOf } from './support/unifiedParity'
import { withParts } from './support/unifiedParts'
import { resizeTo, unified, withReading } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, changeDatabase, openMore, openPage } from './support/unifiedWiki'

/** The library page with the real main process and the synthetic library of a trial. */

type Tab = '待读' | '收藏' | '已分析' | '已忽略'

function libraryOf(page: Page) {
  const region = page.getByRole('region', { name: '资料库列表' })
  const row = (key: string) =>
    region.locator('.tr-row').filter({ has: page.locator(`[data-work="${key}"]`) })
  return {
    region,
    reader: unified(page).reader,
    rows: region.locator('.tr-row'),
    row,
    titleOf: (key: string) => region.locator(`[data-work="${key}"]`),
    end: region.locator('.tr-list-end'),
    more: button(region, '再显示 50 条'),
    scroller: region.locator('.tr-scroll'),
    heading: region.getByRole('heading', { level: 1, name: '资料库' }),
    tab: (name: Tab) => region.getByRole('tab', { name, exact: true }),
    wiki: region.getByRole('combobox', { name: '知识库' }),
    keys: () =>
      region
        .locator('[data-work]')
        .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.work!))
  }
}
type LibraryUi = ReturnType<typeof libraryOf>

const FACTS = { 收藏: TRIAL_LIBRARY.saved, 已忽略: 2 }

/** Opens one tab and checks how many works it starts with. */
async function openTab(page: Page, name: Tab, total: number): Promise<LibraryUi> {
  const ui = libraryOf(page)
  await openPage(page, '资料库')
  await ui.tab(name).click()
  await expect(ui.tab(name)).toHaveAttribute('aria-selected', 'true')
  await expectTotal(ui, total)
  return ui
}
async function expectTotal(ui: LibraryUi, total: number, shown = Math.min(50, total)) {
  if (shown < total) await expect(ui.end).toContainText(`已显示 ${shown} / ${total}`)
  else if (total > 0) await expect(ui.end).toHaveText(`共 ${total} 条`)
  else await expect(ui.region).toContainText('这里还没有内容')
  await expect(ui.rows).toHaveCount(shown)
}
const totalOf = async (page: Page, view: LibraryListRequest['view']) => {
  const request = { view, type: 'all', wiki: 'all', cursor: null } as const
  const list = valueOf(await callLibrary(page, 'list', request))
  if (list === 'expired') throw new Error('A new list cannot be out of date')
  return list.total
}
/** All keys of a list in its order, without the page. */
async function allKeys(page: Page, view: LibraryListRequest['view']): Promise<WorkKey[]> {
  const keys: WorkKey[] = []
  let cursor: string | null = null
  do {
    const request: LibraryListRequest = { view, type: 'all', wiki: 'all', cursor }
    const list: LibraryPage | 'expired' = valueOf(await callLibrary(page, 'list', request))
    if (list === 'expired') throw new Error('The list changed')
    keys.push(...list.entries.map(({ state }) => state.key))
    cursor = list.next
  } while (cursor)
  return keys
}
const mark = (page: Page, key: WorkKey, name: 'saved' | 'queued' | 'dismissed', value: boolean) =>
  changeLibrary(page, {
    kind: 'mark',
    key,
    origin: { kind: 'work' },
    mark: name,
    value,
    by: 'user'
  })
/** How far a row is from the top of the list, in the points of the page. */
const offsetOf = (ui: LibraryUi, key: string) =>
  ui.row(key).evaluate((row) => {
    const scroller = row.closest('.tr-scroll')!
    return Math.round(row.getBoundingClientRect().top - scroller.getBoundingClientRect().top)
  })
const focusedKey = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.work ?? null)
const undo = (page: Page) => page.getByRole('status').getByRole('button', { name: '撤销' })

const currentKey = (ui: LibraryUi) =>
  ui.region
    .locator('[data-work][aria-current="true"]')
    .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.work).join())
/** Another process saves papers, which come before all the others. */
function saveOutside(open: OpenTrial, first: number, count: number): void {
  const now = new Date().toISOString()
  changeDatabase(
    open,
    `WITH RECURSIVE number(i) AS (SELECT ${first} UNION ALL
       SELECT i + 1 FROM number WHERE i < ${first + count - 1})
     INSERT INTO library_work (work_key, kind, arxiv_id, added_at, saved_at)
     SELECT 'arxiv:2611.' || printf('%05d', i), 'paper', '2611.' || printf('%05d', i),
       '${now}', '${now}' FROM number`
  )
}

test.describe('L1', () => {
  test('150 条收藏都能翻到，没有重复', async () => {
    await withTrial(
      async ({ page }) => {
        const ui = await openTab(page, '收藏', FACTS.收藏)
        const first = await ui.keys()
        await ui.more.click()
        await expectTotal(ui, 150, 100)
        // The focus goes to the first new row, and the rows before stay as they were.
        const second = await ui.keys()
        expect(second.slice(0, 50)).toEqual(first)
        await expect.poll(() => focusedKey(page)).toBe(second[50])
        await ui.more.focus()
        await page.keyboard.press('Enter')
        await expectTotal(ui, 150, 150)
        await expect(ui.more).toHaveCount(0)
        const all = await ui.keys()
        expect(new Set(all).size).toBe(150)
        expect(all).toEqual(await allKeys(page, 'saved'))
      },
      { library: true }
    )
  })

  test('读完前 50 条后，取消一件没有加载的，其余 149 件都能翻到', async () => {
    await withTrial(
      async ({ page }) => {
        const ui = await openTab(page, '收藏', FACTS.收藏)
        const before = await allKeys(page, 'saved')
        // One in the middle of the works with the same time, and none of them is on screen yet.
        const removed = before[70]!
        expect(await ui.keys()).not.toContain(removed)
        await mark(page, removed, 'saved', false)
        await ui.more.click()
        await expectTotal(ui, 149, 100)
        await ui.more.click()
        await expectTotal(ui, 149, 149)
        expect(await ui.keys()).toEqual(before.filter((key) => key !== removed))
      },
      { library: true }
    )
  })
})

test('F1: 忽略的作品从待读、收藏、已分析和项目中消失，只在已忽略；数量同时减少，恢复后逐项相同', async () => {
  await withTrial(
    async ({ page, trial }) => {
      const key = arxivKey(TRIAL_LIBRARY.versions)
      await openPage(page, '资料库')
      await mark(page, key, 'queued', true)
      const project = valueOf(await callLibrary(page, 'projects')).find(
        ({ name }) => name === TRIAL_LIBRARY.project
      )!
      expect(project.count).toBe(4)
      const before = valueOf(await callLibrary(page, 'work', key))
      const analyzed = await totalOf(page, 'analyzed')
      expect(analyzed).toBeGreaterThan(0)
      const totals = () =>
        Promise.all([
          totalOf(page, 'queued'),
          totalOf(page, 'saved'),
          totalOf(page, 'analyzed'),
          totalOf(page, { projectId: project.id }),
          totalOf(page, 'dismissed')
        ])
      expect(await totals()).toEqual([1, 150, analyzed, 4, 2])

      const ui = await openTab(page, '收藏', 150)
      await ui.row(key).hover()
      await button(ui.row(key), '不感兴趣').click()
      await expectTotal(ui, 149, 49)
      await expect(ui.row(key)).toHaveCount(0)
      expect(await totals()).toEqual([0, 149, analyzed - 1, 3, 3])
      await openTab(page, '待读', 0)
      await openTab(page, '已分析', analyzed - 1)
      await expect(ui.row(key)).toHaveCount(0)
      await page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('button', { name: project.name })
        .click()
      await expect(page.locator('.tr-surface:not([hidden]) .tr-list-end')).toHaveText('共 3 条')
      await expect(page.locator(`.tr-surface:not([hidden]) [data-work="${key}"]`)).toHaveCount(0)

      await openTab(page, '已忽略', 3)
      await expect(ui.row(key).locator('.tr-row-actions').getByRole('button')).toHaveText(['恢复'])
      await button(ui.row(key), '恢复').click()
      await expectTotal(ui, 2)
      expect(await totals()).toEqual([1, 150, analyzed, 4, 2])
      expect(valueOf(await callLibrary(page, 'work', key))).toEqual(before)
      expect(libraryMarks(trial.profile, key)).toMatchObject({ saved: true, queued: true })
      await openTab(page, '收藏', 150)
      await expect(ui.row(key)).toBeVisible()
    },
    { library: true }
  )
})

test('F2: 行离开后，焦点到下一行，最后一行到上一行，没有行时到标题；撤销和回执不移动焦点', async () => {
  await withTrial(
    async ({ page }) => {
      const saved = await openTab(page, '收藏', 150)
      const [first, second, third] = (await saved.keys()) as [WorkKey, WorkKey, WorkKey]
      await button(saved.row(second), '取消收藏').focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => focusedKey(page)).toBe(third)
      await expectTotal(saved, 149, 49)
      await saved.titleOf(first).focus()
      await undo(page).click()
      await expectTotal(saved, 150)
      expect((await saved.keys()).slice(0, 3)).toEqual([first, second, third])
      // The message has gone together with its button, and no row has taken the focus.
      expect(await focusedKey(page)).toBeNull()

      const ui = await openTab(page, '已忽略', 2)
      const [upper, lower] = (await ui.keys()) as [WorkKey, WorkKey]
      await button(ui.row(lower), '恢复').focus()
      await page.keyboard.press('Space')
      await expect.poll(() => focusedKey(page)).toBe(upper)
      await button(ui.row(upper), '恢复').focus()
      await page.keyboard.press('Enter')
      await expect(ui.heading).toBeFocused()
      await expectTotal(ui, 0)
      await expect(ui.heading).toBeFocused()
    },
    { library: true }
  )
})

test('F3: 打开第 80 条，去今日收藏一篇后回来：标签、筛选、行、位置和阅读区不变，新的一篇出现', async () => {
  await withTrial(
    async ({ page }) => {
      const today = unified(page)
      await button(page, '使用这个文件夹').click()
      await expect(today.rows.first()).toBeVisible()
      const ui = await openTab(page, '收藏', 150)
      await button(ui.region, '论文').click()
      await expect(ui.end).toContainText('已显示 50 / 90')
      await ui.more.click()
      await expectTotal(ui, 90, 90)
      const keys = await ui.keys()
      const open = keys[79]!
      await ui.titleOf(open).click()
      const title = await ui.reader.getByRole('heading', { level: 1 }).textContent()
      await expect(ui.titleOf(open)).toHaveAttribute('aria-current', 'true')
      const top = keys[75]!
      const place = await offsetOf(ui, top)

      await openPage(page, '今日')
      await button(today.rows.first(), '收藏').click()
      await expect(page.getByRole('status').getByText('已收藏')).toBeVisible()
      // A work that is saved again moves to the top, and all the others stay in their order.
      const again = keys[40] as WorkKey
      await mark(page, again, 'saved', false)
      await mark(page, again, 'saved', true)

      await openPage(page, '资料库')
      await expectTotal(ui, 91, 91)
      await expect(ui.tab('收藏')).toHaveAttribute('aria-selected', 'true')
      await expect(button(ui.region, '论文')).toHaveAttribute('aria-pressed', 'true')
      const after = await ui.keys()
      expect(after[0]).toBe(again)
      expect(keys).not.toContain(after[1])
      expect(after.slice(2)).toEqual(keys.filter((key) => key !== again))
      expect(await offsetOf(ui, top)).toBe(place)
      await expect(ui.titleOf(open)).toHaveAttribute('aria-current', 'true')
      await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(title!)
      await button(ui.reader, '关闭').click()
      await expect.poll(() => focusedKey(page)).toBe(open)
    },
    { library: true }
  )
})

test('F4: 只加载 50 条时，总数、筛选数量、下一篇、重试和正在阅读的一条都正确', async () => {
  await withTrial(
    async ({ page }) => {
      await withParts(page)
      const ui = await openTab(page, '收藏', 150)
      for (const [name, total] of [
        ['论文', 90],
        ['代码与模型', 40],
        ['文章', 20],
        ['全部', 150]
      ] as const) {
        await button(ui.region, name).click()
        await expectTotal(ui, total)
        await expect(button(ui.region, name)).toBeFocused()
      }

      // The open one leaves the numbers at once, and its row only when the reader closes.
      const keys = await ui.keys()
      await ui.titleOf(keys[3]!).click()
      await button(ui.reader, '取消收藏').click()
      await expect(ui.end).toContainText('已显示 49 / 149')
      await expect(ui.rows).toHaveCount(50)
      await button(ui.reader, '下一篇').click()
      await expect(ui.titleOf(keys[4]!)).toHaveAttribute('aria-current', 'true')
      await expectTotal(ui, 149, 49)

      // From the last row the reader goes on with the next page.
      const last = keys[49]!
      await ui.titleOf(last).click()
      await page.evaluate(() => window.heldApi!.refuse('library.list'))
      await button(ui.reader, '下一篇').click()
      await expect(ui.end).toContainText('没有读取完。')
      await expect(ui.titleOf(last)).toHaveAttribute('aria-current', 'true')
      await expect(ui.rows).toHaveCount(49)
      await button(ui.reader, '下一篇').click()
      await expectTotal(ui, 149, 99)
      const more = await ui.keys()
      await expect(ui.titleOf(more[49]!)).toHaveAttribute('aria-current', 'true')

      await page.evaluate(() => window.heldApi!.refuse('library.list'))
      await button(ui.reader, '关闭').click()
      await ui.more.click()
      await expect(ui.end).toContainText('没有读取完。')
      await expect(button(ui.region, '重试')).toBeFocused()
      await page.keyboard.press('Enter')
      await expectTotal(ui, 149, 149)
      const all = await ui.keys()
      expect(new Set(all).size).toBe(149)
      expect(all).toEqual(await allKeys(page, 'saved'))
      await expect.poll(() => focusedKey(page)).toBe(all[99])
    },
    { library: true }
  )
})

test('F4: 移除几行后加载下一页，不漏行，也不重复', async () => {
  await withTrial(
    async ({ page }) => {
      const ui = await openTab(page, '收藏', 150)
      const before = await allKeys(page, 'saved')
      const removed = [before[0]!, before[20]!, before[49]!]
      for (const key of removed) await button(ui.row(key), '取消收藏').click()
      await expectTotal(ui, 147, 47)
      await ui.more.click()
      await expectTotal(ui, 147, 97)
      // The last one comes back, so the whole list is read again and has it at its place.
      await undo(page).click()
      await expectTotal(ui, 148, 100)
      await ui.more.click()
      await expectTotal(ui, 148, 148)
      expect(await ui.keys()).toEqual(before.filter((key) => !removed.slice(0, 2).includes(key)))
    },
    { library: true }
  )
})

test('迟到的列表、丢失的回执和换页后才到的回执，都不改变正确的内容和数量', async () => {
  await withTrial(
    async ({ page, trial }) => {
      await withParts(page)
      const hold = (name: string) => page.evaluate((call) => window.heldApi!.hold(call), name)
      const release = (name: string) => page.evaluate((call) => window.heldApi!.release(call), name)
      const arrived = (name: string) =>
        expect.poll(() => page.evaluate((call) => window.heldApi!.arrived(call), name)).toBe(true)
      const ui = await openTab(page, '已忽略', 2)
      const dismissed = await ui.keys()

      // The answer to the tab before comes after the one to the tab on screen.
      await hold('library.list')
      await ui.tab('收藏').click()
      await arrived('library.list')
      await ui.tab('已忽略').click()
      await expectTotal(ui, 2)
      await release('library.list')
      await openTab(page, '收藏', 150)
      await openTab(page, '已忽略', 2)
      expect(await ui.keys()).toEqual(dismissed)

      await openTab(page, '收藏', 150)
      const keys = (await ui.keys()) as WorkKey[]
      await page.evaluate(() => window.heldApi!.lose('library.change'))
      await button(ui.row(keys[0]!), '取消收藏').click()
      await expect.poll(() => libraryMarks(trial.profile, keys[0]!).saved).toBe(false)
      await expect(ui.end).toContainText(' / 149')
      await expect(ui.row(keys[0]!)).toHaveCount(0)

      // The receipt comes while another page is shown.
      await hold('library.change')
      await button(ui.row(keys[1]!), '取消收藏').click()
      await expect(ui.end).toContainText(' / 148')
      await openPage(page, '今日')
      await arrived('library.change')
      await release('library.change')
      await openPage(page, '资料库')
      await expectTotal(ui, 148)
      expect((await ui.keys())[0]).toBe(keys[2])
    },
    { library: true }
  )
})

test('F3: 离开后前面多出 260 条，回来时行和“下一篇”都对；最后一行的“下一篇”也对', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      const ui = await openTab(page, '收藏', 150)
      const keys = await ui.keys()
      await ui.titleOf(keys[39]!).click()
      await expect(ui.reader).toBeVisible()
      await openPage(page, '今日')
      saveOutside(open, 1, 260)
      await openPage(page, '资料库')
      await expectTotal(ui, 410, 300)
      expect(await currentKey(ui)).toBe(keys[39])
      expect((await ui.keys()).indexOf(keys[39]!)).toBe(260 + 39)
      await expect(ui.titleOf(keys[39]!)).toBeInViewport()
      await button(ui.reader, '下一篇').click()
      await expect.poll(() => currentKey(ui)).toBe(keys[40])
      const all = await allKeys(page, 'saved')
      expect(await ui.keys()).toEqual(all.slice(0, 350))

      // The open row is the last one, and others were saved when the next page is read.
      await ui.titleOf(all[349]!).click()
      await expect.poll(() => currentKey(ui)).toBe(all[349])
      saveOutside(open, 1001, 60)
      await button(ui.reader, '下一篇').click()
      await expect.poll(() => currentKey(ui)).toBe(all[350])
      expect(await ui.keys()).toEqual((await allKeys(page, 'saved')).slice(0, 450))
      await expectTotal(ui, 470, 450)
    },
    { library: true }
  )
})

test('F4: 更换筛选后，很靠后的一篇仍在阅读区；确认列表没有它才关闭', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      await openPage(page, '资料库')
      saveOutside(open, 1, 260)
      const ui = await openTab(page, '收藏', 410)
      for (let shown = 100; shown < 450; shown += 50) {
        await ui.more.click()
        await expectTotal(ui, 410, Math.min(shown, 410))
      }
      const key = arxivKey(TRIAL_LIBRARY.versions)
      expect((await ui.keys()).indexOf(key)).toBeGreaterThan(250)
      await ui.titleOf(key).click()
      await expect(ui.reader).toBeVisible()
      await button(ui.region, '论文').click()
      await expect(ui.end).toContainText(' / 350')
      await expect.poll(() => currentKey(ui)).toBe(key)
      await expect(ui.titleOf(key)).toBeInViewport()
      await expect(ui.reader).toBeVisible()
      const papers = await ui.keys()
      expect(papers.indexOf(key)).toBeGreaterThan(250)
      await button(ui.reader, '下一篇').click()
      await expect.poll(() => currentKey(ui)).toBe(papers[papers.indexOf(key) + 1])

      await button(ui.region, '代码与模型').click()
      await expectTotal(ui, 40)
      await expect(ui.reader).toHaveCount(0)
    },
    { library: true }
  )
})

test('F4: 更换筛选后还没有找到就移出，阅读区保留，不计数；撤销后找到原来的位置', async () => {
  await withTrial(
    async (open) => {
      const { page, trial } = open
      await withParts(page)
      const ui = await openTab(page, '收藏', 150)
      for (const shown of [100, 150]) {
        await ui.more.click()
        await expectTotal(ui, 150, shown)
      }
      const papers = (await ui.keys()).filter((key) => key.startsWith('arxiv:')) as WorkKey[]
      const key = papers.at(-1)!
      expect(papers).toHaveLength(90)
      await ui.titleOf(key).click()
      await expect(button(ui.reader, '取消收藏')).toBeVisible()
      await page.evaluate(() => window.heldApi!.hold('library.list'))
      await button(ui.region, '论文').click()
      await expect
        .poll(() => page.evaluate(() => window.heldApi!.arrived('library.list')))
        .toBe(true)
      await button(ui.reader, '取消收藏').click()
      await expect.poll(() => libraryMarks(trial.profile, key).saved).toBe(false)
      await page.evaluate(() => window.heldApi!.release('library.list'))
      await expectTotal(ui, 89)
      await expect(ui.reader).toBeVisible()
      await expect(button(ui.reader, '上一篇')).toBeDisabled()
      await expect(button(ui.reader, '下一篇')).toBeDisabled()

      await undo(page).click()
      await expectTotal(ui, 90, 90)
      expect(await currentKey(ui)).toBe(key)
      expect(await ui.keys()).toEqual(papers)
      await expect(button(ui.reader, '上一篇')).toBeEnabled()
    },
    { library: true }
  )
})

test('F4: 前面新增 50 条后按“再显示 50 条”，焦点到原来最后一行的下一条', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      const ui = await openTab(page, '收藏', 150)
      const all = await allKeys(page, 'saved')
      await ui.more.focus()
      saveOutside(open, 1, 50)
      await page.keyboard.press('Enter')
      await expect.poll(() => focusedKey(page)).toBe(all[50])
      await expectTotal(ui, 200, 150)
      await expect(ui.titleOf(all[50]!)).toBeInViewport()
      expect(await ui.keys()).toEqual((await allKeys(page, 'saved')).slice(0, 150))
    },
    { library: true }
  )
})

test('F4: 撤销已保存但回执未到时按“下一篇”，仍到正在读的一篇的下一条', async () => {
  await withTrial(
    async ({ page, trial }) => {
      await withParts(page)
      const ui = await openTab(page, '收藏', 150)
      const keys = await allKeys(page, 'saved')
      const key = keys[49]!
      await ui.titleOf(key).click()
      await button(ui.reader, '取消收藏').click()
      // The row of the open work stays on screen, and it is not counted.
      await expect(ui.end).toContainText('已显示 49 / 149')
      await page.evaluate(() => window.heldApi!.hold('library.undo'))
      await undo(page).click()
      await expect
        .poll(() => page.evaluate(() => window.heldApi!.arrived('library.undo')))
        .toBe(true)
      expect(libraryMarks(trial.profile, key).saved).toBe(true)
      expect(await currentKey(ui)).toBe(key)

      await button(ui.reader, '下一篇').click()
      await expect.poll(() => currentKey(ui)).toBe(keys[50])
      await page.evaluate(() => window.heldApi!.release('library.undo'))
      await expectTotal(ui, 150, 100)
      expect(await currentKey(ui)).toBe(keys[50])
      expect(await ui.keys()).toEqual(keys.slice(0, 100))
    },
    { library: true }
  )
})

test('F4: “下一篇”没有读取完时停在原来的一篇，撤销也不换篇；再按一次才到下一条', async () => {
  await withTrial(
    async ({ page }) => {
      await withParts(page)
      const ui = await openTab(page, '收藏', 150)
      const keys = await allKeys(page, 'saved')
      const key = keys[49]!
      await ui.titleOf(key).click()
      await button(ui.reader, '加入待读').click()
      await expect(undo(page)).toBeVisible()
      await page.evaluate(() => window.heldApi!.refuse('library.list'))
      await button(ui.reader, '下一篇').click()
      await expect(ui.end).toContainText('没有读取完。')
      expect(await currentKey(ui)).toBe(key)

      await page.evaluate(() => window.unifiedServices!.undo.run())
      await expect(button(ui.reader, '加入待读')).toBeVisible()
      await expect(ui.end).not.toContainText('没有读取完。')
      await expectTotal(ui, 150)
      expect(await currentKey(ui)).toBe(key)

      await button(ui.reader, '下一篇').click()
      await expect.poll(() => currentKey(ui)).toBe(keys[50])
      await expectTotal(ui, 150, 100)
    },
    { library: true }
  )
})

test('F6: 已保存但回执未到时读过列表，不写数字；重新读取失败时也不写，重试后正确', async () => {
  await withTrial(
    async ({ page, trial }) => {
      await withParts(page)
      const ui = await openTab(page, '收藏', 150)
      const keys = (await ui.keys()) as WorkKey[]
      await page.evaluate(() => window.heldApi!.hold('library.change'))
      await button(ui.row(keys[1]!), '取消收藏').click()
      await expect.poll(() => libraryMarks(trial.profile, keys[1]!).saved).toBe(false)
      await expectTotal(ui, 149, 49)
      await ui.more.click()
      await expect(ui.rows).toHaveCount(99)
      await expect(ui.end).toHaveText('再显示 50 条')
      await page.evaluate(() => {
        window.heldApi!.refuse('library.list')
        window.heldApi!.release('library.change')
      })
      await expect(ui.region).toContainText('列表可能已改变')
      await expect(ui.rows).toHaveCount(99)
      await expect(ui.end).toHaveText('再显示 50 条')
      await button(ui.region, '重试').click()
      await expectTotal(ui, 149, 100)
      await expect(ui.region).not.toContainText('列表可能已改变')
    },
    { library: true }
  )
})

test('F6: 列表可能已改变时，在任何滚动位置都看得见“重试”，也不说没有内容', async () => {
  await withTrial(
    async ({ page }) => {
      await withParts(page)
      const refuse = () => page.evaluate(() => window.heldApi!.refuse('library.list'))
      const ui = await openTab(page, '待读', 0)
      await openPage(page, '今日')
      await mark(page, arxivKey(TRIAL_LIBRARY.versions), 'queued', true)
      await refuse()
      await openPage(page, '资料库')
      await expect(ui.region).toContainText('列表可能已改变')
      await expect(ui.region).not.toContainText('这里还没有内容')
      await button(ui.region, '重试').click()
      await expectTotal(ui, 1)

      await openTab(page, '收藏', 150)
      await ui.more.click()
      await expectTotal(ui, 150, 100)
      const open = (await ui.keys())[79]!
      await ui.titleOf(open).click()
      await expect(ui.reader).toBeVisible()
      const top = await ui.scroller.evaluate((scroller) => scroller.scrollTop)
      expect(top).toBeGreaterThan(1000)
      await openPage(page, '今日')
      await refuse()
      await openPage(page, '资料库')
      await expect(button(ui.region, '重试')).toBeInViewport({ ratio: 1 })
      await expect(ui.titleOf(open)).toBeInViewport()
      await expect(ui.rows).toHaveCount(100)
      await expect(ui.end).toHaveText('再显示 50 条')
      await expect(ui.reader).toBeVisible()
      await button(ui.region, '重试').click()
      await expectTotal(ui, 150, 100)
      await expect(ui.titleOf(open)).toBeInViewport()
    },
    { library: true }
  )
})

test('F4: 知识库新收录一篇后，行上的状态不与筛选矛盾', async () => {
  await withTrial(
    async ({ page, trial }) => {
      const ui = await openTab(page, '收藏', 150)
      const id = TRIAL_LIBRARY.versions
      const meta = ui.row(arxivKey(id)).locator('.tr-row-meta')
      await expect(meta).not.toContainText('正在检查')
      await expect(meta).not.toContainText('已收录')
      await openPage(page, '今日')
      const record = join(trial.vault, 'raw/paper_records/new.md')
      await writeFile(record, `---\narxiv_id: ${id}\n---\n`)
      const status = await page.evaluate(async (arxivId) => {
        const request = { arxivIds: [arxivId], refresh: true }
        return (await window.therss!.getLlmWikiStatuses!(request)).statuses[arxivId]?.status
      }, id)
      expect(status).toBe('recorded')
      await openPage(page, '资料库')
      await ui.wiki.selectOption('已收录')
      await expect(meta).toContainText('已收录')
      await ui.wiki.selectOption('未收录或未确认')
      await expect(ui.end).toContainText(' / ')
      await expect(ui.row(arxivKey(id))).toHaveCount(0)
      await expect(ui.rows.filter({ hasText: '已收录' })).toHaveCount(0)
    },
    { library: true }
  )
})

test('W5: 在阅读区恢复后，行立即离开“已忽略”，阅读区保留，关闭后焦点到相邻的行', async () => {
  await withTrial(
    async ({ page }) => {
      const ui = await openTab(page, '已忽略', 2)
      const [first, second] = (await ui.keys()) as [string, string]
      await ui.titleOf(first).click()
      await button(ui.reader, '恢复').click()
      await expectTotal(ui, 1)
      await expect(ui.row(first)).toHaveCount(0)
      await expect(ui.reader).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(ui.reader).toHaveCount(0)
      await expect.poll(() => focusedKey(page)).toBe(second)
    },
    { library: true }
  )
})

test('F6: 四个标签为空、筛选为空和读取失败，文字各不相同', async () => {
  await withTrial(async ({ page }) => {
    await withParts(page)
    await openPage(page, '资料库')
    const ui = libraryOf(page)
    for (const [tab, text] of [
      ['待读', '在论文上点时钟图标，就会加入待读。'],
      ['收藏', '在论文上点星标，就会出现在这里。'],
      ['已分析', '打开论文，在“分析”里开始第一次分析。'],
      ['已忽略', '标记为不感兴趣的内容会放在这里，可以随时恢复。']
    ] as const) {
      await ui.tab(tab).click()
      await expect(ui.region.getByRole('heading', { name: '这里还没有内容' })).toBeVisible()
      await expect(ui.region.getByText(text)).toBeVisible()
    }
    await button(ui.region, '文章').click()
    await expect(ui.region.getByRole('heading', { name: '没有符合筛选的内容' })).toBeVisible()
    await expect(ui.region.getByText('这里还没有内容')).toHaveCount(0)
    await button(ui.region, '清除筛选').click()
    await expect(ui.region.getByRole('heading', { name: '这里还没有内容' })).toBeVisible()
    await expect(button(ui.region, '全部')).toBeFocused()

    await page.evaluate(() => window.heldApi!.refuse('library.list'))
    await ui.tab('收藏').click()
    await expect(ui.region.getByRole('heading', { name: '读不到资料库' })).toBeVisible()
    await expect(ui.region.getByText('这里还没有内容')).toHaveCount(0)
    await button(ui.region, '重试').click()
    await expect(ui.region.getByText('在论文上点星标，就会出现在这里。')).toBeVisible()
  })
})

test('F6: 读不到知识库时停用这项筛选，照常列出内容；重新检查后继续使用原来的选择', async () => {
  await withTrial(
    async ({ page, trial }) => {
      const ui = await openTab(page, '收藏', 150)
      await expect(ui.wiki).toBeEnabled()
      await ui.wiki.selectOption('未收录或未确认')
      await expect(ui.end).toContainText(' / ')
      const total = await ui.end.textContent()
      await ui.wiki.selectOption('已收录')
      await expect(ui.region.getByText('没有符合筛选的内容').or(ui.end)).toBeVisible()

      await rename(trial.vault, `${trial.vault}-away`)
      await ui.tab('已忽略').click()
      await expect(ui.region.getByText('读不到知识库', { exact: false }).first()).toBeVisible()
      await expect(ui.wiki).toBeDisabled()
      await expect(ui.wiki).toHaveValue('all')
      await expect(ui.region.getByText(/没有内容|没有符合/u)).toHaveCount(0)
      await expectTotal(ui, 2)
      await ui.tab('收藏').click()
      await expectTotal(ui, 150)

      await rename(`${trial.vault}-away`, trial.vault)
      await button(ui.region, '重新检查').click()
      await expect(ui.wiki).toBeEnabled()
      await expect(ui.wiki).toHaveValue('recorded')
      await expect(ui.wiki).toBeFocused()
      await ui.wiki.selectOption('未收录或未确认')
      await expect(ui.end).toHaveText(total!)
    },
    { library: true }
  )
})

test('F6: 资料库由更新的版本创建时，说明原因，没有“重试”，报告照常可读', async () => {
  await withReading(async ({ application, page, profile, rootA }) => {
    await openPage(page, '资料库')
    await expect(page.getByText('这里还没有内容')).toBeVisible()
    await application.close()
    const database = new Database(join(profile, 'therss.sqlite'))
    database.exec('UPDATE library_meta SET version = version + 1')
    database.close()
    const again = await launchDesktop(profile, 'unified', { THERSS_E2E_READER_ENV_PATH: rootA })
    try {
      const next = await again.firstWindow()
      await expect(unified(next).rows).toHaveCount(2)
      await openPage(next, '资料库')
      const ui = libraryOf(next)
      await expect(ui.region.getByRole('heading', { name: '资料库没有准备好' })).toBeVisible()
      await expect(ui.region).toContainText('资料库由更新版本的 TheRSS 创建，这个版本不能打开。')
      await expect(ui.region).toContainText('原来的数据没有改变。')
      await expect(next.getByRole('button', { name: '重试' })).toHaveCount(0)
      await expect(ui.wiki).toHaveCount(0)
      await openPage(next, '今日')
      await unified(next).rows.first().getByRole('button').first().click()
      await expect(unified(next).reader.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(next.getByRole('button', { name: '重试' })).toHaveCount(0)
    } finally {
      await again.close()
    }
  })
})

test('F12: 宽度 1360、1040、860 和 560 的布局；阅读区关闭后回到原来的位置', async () => {
  await withTrial(
    async ({ application, page }) => {
      const ui = await openTab(page, '收藏', 150)
      const key = (await ui.keys())[30]!
      for (const width of [1360, 1040, 860, 560]) {
        // The window is never narrower than 820 points, but the page is when it is enlarged.
        const zoom = width < 820 ? 1.5 : 1
        await resizeTo(application, page, width * zoom, 760, zoom)
        await ui.titleOf(key).scrollIntoViewIfNeeded()
        const place = await offsetOf(ui, key)
        const actions = ui.row(key).locator('.tr-marks > *')
        for (const [index, visible] of [true, width > 560, width > 560].entries())
          await expect(actions.nth(index)).toBeVisible({ visible })
        await ui.titleOf(key).click()
        await expect(ui.reader).toBeVisible()
        await expect(ui.region).toBeVisible({ visible: width > 860 })
        if (width > 860) {
          expect(await ui.region.evaluate((list) => list.getBoundingClientRect().width)).toBe(348)
          await expect(ui.titleOf(key)).toBeInViewport()
          for (const name of ['待读', '已忽略'] as const)
            await expect(ui.tab(name)).toBeInViewport({ ratio: 1 })
          await expect(ui.wiki).toBeInViewport({ ratio: 1 })
        }
        const isWide = await page.evaluate(() =>
          [
            document.scrollingElement!,
            ...document.querySelectorAll('.tr-surface:not([hidden]) .tr-scroll')
          ].some((element) => element.scrollWidth > element.clientWidth)
        )
        expect(isWide).toBe(false)
        await page.keyboard.press('Escape')
        await expect(ui.reader).toHaveCount(0)
        await expect(ui.titleOf(key)).toBeFocused()
        if (width <= 860) expect(await offsetOf(ui, key)).toBe(place)
        await expect(ui.titleOf(key)).toBeInViewport()
      }
    },
    { library: true }
  )
})

test('F13: 键盘可以完成全部操作，连按只执行一次，Esc 只关闭一层', async () => {
  await withTrial(
    async ({ page, trial }) => {
      const ui = await openTab(page, '收藏', 150)
      const keys = (await ui.keys()) as WorkKey[]
      await expect(ui.tab('收藏')).toBeFocused()
      const order = ['全部', '论文', '代码与模型', '文章']
      for (const name of order) {
        await page.keyboard.press('Tab')
        await expect(button(ui.region, name)).toBeFocused()
      }
      await page.keyboard.press('Tab')
      await expect(ui.wiki).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(ui.titleOf(keys[0]!)).toBeFocused()
      for (const name of ['取消收藏', '加入待读', '不感兴趣']) {
        await page.keyboard.press('Tab')
        await expect(button(ui.row(keys[0]!), name)).toBeFocused()
      }

      // Escape closes the menu of the row, then the reader, and nothing else.
      await ui.titleOf(keys[1]!).focus()
      await page.keyboard.press('Shift+F10')
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(ui.titleOf(keys[1]!)).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(ui.reader).toBeVisible()
      await openMore(page)
      await page.keyboard.press('Escape')
      await expect(ui.reader).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(ui.reader).toHaveCount(0)
      await expect(ui.titleOf(keys[1]!)).toBeFocused()

      // A double click and a key that stays down are for the row that was pressed.
      await button(ui.row(keys[2]!), '取消收藏').dblclick()
      await expectTotal(ui, 149, 49)
      expect(libraryMarks(trial.profile, keys[3]!).saved).toBe(true)
      await ui.row(keys[5]!).hover()
      await button(ui.row(keys[5]!), '不感兴趣').dblclick()
      await expectTotal(ui, 148, 48)
      await expect(ui.reader).toHaveCount(0)
      const dismissed = await openTab(page, '已忽略', 3)
      await button(dismissed.rows.first(), '恢复').focus()
      for (let press = 0; press < 5; press++) await page.keyboard.down('Enter')
      await page.keyboard.up('Enter')
      await expectTotal(dismissed, 2)
      await expect(ui.reader).toHaveCount(0)
    },
    { library: true }
  )
})

test('F15: 标题中的标签、控制字符和超长文字按纯文本显示，不撑宽页面', async () => {
  await withTrial(
    async (open: OpenTrial) => {
      const { page } = open
      const tricky = `<img src=x onerror="document.title='run'"> <b>bold</b> ${'长'.repeat(400)}${'x'.repeat(400)}`
      await openPage(page, '资料库')
      await expect(page.getByText('这里还没有内容')).toBeVisible()
      const id = `${TRIAL_LIBRARY.notes}v1`
      changeDatabase(
        open,
        `UPDATE discovery_item SET title = '${tricky.replaceAll("'", "''")}' || char(7) WHERE id = 'arxiv:${id}'`
      )
      const ui = libraryOf(page)
      await ui.tab('收藏').click()
      const row = ui.row(arxivKey(TRIAL_LIBRARY.notes))
      await expect(row).toContainText('<img src=x onerror=')
      await expect(ui.region.locator('img, b:not(.tr-row-meta b)')).toHaveCount(0)
      expect(await page.title()).not.toBe('run')
      for (const element of [ui.scroller, row])
        expect(await element.evaluate((part) => part.scrollWidth <= part.clientWidth)).toBe(true)
    },
    { library: true }
  )
})

test('F15: 标题未知的内容按标识区分，很长的标识全部显示，不撑宽列表', async () => {
  await withTrial(
    async (open: OpenTrial) => {
      const { page } = open
      const ui = await openTab(page, '收藏', 150)
      await button(ui.region, '代码与模型').click()
      await expectTotal(ui, 40)
      const [one, two] = (await ui.keys()) as [string, string]
      const long = `item:github:owner/${'long-name-'.repeat(24)}`
      await openPage(page, '今日')
      const ids = [one, two].map((key) => `'${key.replace('item:', '')}'`).join()
      changeDatabase(open, `UPDATE discovery_item SET title = '' WHERE id IN (${ids})`)
      // Only the last character of the two long keys differs.
      changeDatabase(
        open,
        `INSERT INTO library_work (work_key, kind, added_at, saved_at)
         SELECT '${long}' || value, 'repository', '2026-12-01', '2026-12-01T00:00:00.000Z'
         FROM json_each('[0, 1]')`
      )
      await openPage(page, '资料库')
      await expect(ui.end).toContainText(' 42')
      for (const key of [one, two, `${long}0`, `${long}1`]) {
        const row = ui.row(key)
        await expect(row.getByRole('button', { name: '标题未知' })).toHaveAccessibleDescription(
          new RegExp(key.replaceAll(/[/.+]/gu, '.'), 'u')
        )
        await expect(row.locator('.tr-row-meta')).toContainText(key)
      }
      await ui.titleOf(`${long}0`).click()
      await expect(ui.reader).toBeVisible()
      for (const element of [ui.scroller, ui.row(`${long}0`), ui.row(`${long}1`)])
        expect(await element.evaluate((part) => part.scrollWidth <= part.clientWidth)).toBe(true)
    },
    { library: true }
  )
})
