import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { createSyntheticReaderSources } from '../scripts/synthetic-reader-reports.mjs'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import { launchDesktop } from './support/unifiedApp'
import {
  arxivKey,
  changeLibrary,
  libraryMarks,
  libraryNotes,
  readDatabase
} from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { createOldDatabase } from './support/unifiedOldData'
import { withParts } from './support/unifiedParts'
import { resizeTo, unified, withReading } from './support/unifiedReading'
import { startTrial, withPrepared, withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, dialogOf, entryOf, expectNothingBlocked, openPage } from './support/unifiedWiki'

/**
 * The six examples of milestone 3 (L1 to L6) as one user meets them: one after another, across the
 * pages, with a new start in between. The parts have their own tests with every single case.
 */

const FIRST = { id: '2601.00001', title: 'Sparse Memory Routing' }
const SECOND = { id: '2601.00002', title: 'Quantized Attention' }
const NONE = { saved: false, queued: false, read: false, dismissed: false }
const LOOKED_UP = `【模拟】Looked-Up Paper ${TRIAL_LIBRARY.untitled}`
type Tab = '待读' | '收藏' | '已分析' | '已忽略'

const libraryList = (page: Page) => page.getByRole('region', { name: '资料库列表' })
const rowOf = (page: Page, id: string) =>
  libraryList(page)
    .locator('.tr-row')
    .filter({ has: page.locator(`[data-work="${arxivKey(id)}"]`) })
const shownTitle = (page: Page) =>
  page.locator('.tr-surface:not([hidden])').getByRole('heading', { level: 1 }).first()
const readerTitle = (page: Page) => unified(page).reader.getByRole('heading', { level: 1 })
const message = (page: Page, text: string) =>
  page.getByRole('status').getByText(text, { exact: true })
const undoButton = (page: Page) => button(page.getByRole('status'), '撤销')
const inNav = (page: Page, name: string) => button(unified(page).navigation, name)

async function openTab(page: Page, name: Tab, total: number): Promise<void> {
  await openPage(page, '资料库')
  await libraryList(page).getByRole('tab', { name, exact: true }).click()
  await expectTotal(page, total)
}
async function expectTotal(page: Page, total: number): Promise<void> {
  const list = libraryList(page)
  if (total === 0) await expect(list).toContainText('这里还没有内容')
  else if (total > 50) await expect(list.locator('.tr-list-end')).toContainText(`50 / ${total}`)
  else await expect(list.locator('.tr-list-end')).toHaveText(`共 ${total} 条`)
}
async function openTitle(page: Page, title: string, place: Locator): Promise<Locator> {
  const { reader } = unified(page)
  await place.click()
  await expect(readerTitle(page)).toHaveText(title)
  return reader
}
/** What the library has of one work, with its projects and notes. */
const factsOf = ({ trial: { profile } }: OpenTrial, id: string) => ({
  marks: libraryMarks(profile, arxivKey(id)),
  notes: libraryNotes(profile, arxivKey(id)).map(({ text }) => text),
  projects: readDatabase(profile, (database) =>
    database
      .prepare(
        `SELECT p.name FROM library_project p JOIN library_project_work w ON w.project_id = p.id
         WHERE w.work_key = ? ORDER BY p.name`
      )
      .pluck()
      .all(arxivKey(id))
  )
})

test('L1 至 L5：从迁移后的资料库开始，翻页、合并、取得信息、忽略、恢复和待读，重新启动后相同', async () => {
  test.setTimeout(120_000)
  await withPrepared(async (trial) => {
    let open = await startTrial(trial)
    let kept: ReturnType<typeof factsOf>
    try {
      const { page, control } = open
      const { reader, rows } = unified(page)
      await button(page, '使用这个文件夹').click()
      await expect(rows).toHaveCount(2)

      // L5: the unread papers of the reports and the saved ones are not in “待读”.
      await expect(
        unified(page).navigation.getByRole('button', { name: /^今日.*2 篇未读/u })
      ).toBeVisible()
      await openTab(page, '待读', 0)

      // L1: every saved work can be reached, and none is there twice.
      await openTab(page, '收藏', TRIAL_LIBRARY.saved)
      const works = libraryList(page).locator('[data-work]')
      const more = button(libraryList(page), '再显示 50 条')
      for (const shown of [100, 150]) {
        await more.click()
        await expect(works).toHaveCount(shown)
      }
      await expect(more).toHaveCount(0)
      const keys = await works.evaluateAll((all) =>
        all.map((work) => (work as HTMLElement).dataset.work)
      )
      expect(new Set(keys).size).toBe(TRIAL_LIBRARY.saved)

      // L2: the saved version and the record of the reader are one work, with all of both.
      await expect(rowOf(page, TRIAL_LIBRARY.versions)).toHaveCount(1)
      await openTitle(
        page,
        '【模拟】Two Versions of One Paper',
        rowOf(page, TRIAL_LIBRARY.versions).locator('[data-work]')
      )
      await reader.getByRole('tab', { name: /^摘记/u }).click()
      await expect(reader.getByText('在 Reader 中写的摘记。')).toBeVisible()
      await reader.getByRole('tab', { name: '分析' }).click()
      await expect(reader.getByText(/初步评估 · v1 · /u)).toBeVisible()
      await button(reader, '关闭').click()

      // L3: without a title there is the number, and only the user asks for more, also again.
      await rowOf(page, TRIAL_LIBRARY.untitled).locator('[data-work]').click()
      await expect(readerTitle(page)).toHaveText('标题未知')
      await reader.getByRole('tab', { name: '阅读' }).click()
      await button(reader, '取得论文信息').click()
      await expect(reader.getByText(/^没有从 arXiv 取得这篇论文的信息/u)).toBeVisible()
      await button(reader, '重试').click()
      await expect(readerTitle(page)).toHaveText(LOOKED_UP)
      expect((await control('calls'))['paper-info']).toBe(2)
      await expect(rowOf(page, TRIAL_LIBRARY.untitled)).toContainText(LOOKED_UP)
      await button(reader, '关闭').click()

      // A paper of today gets everything that the user can give it.
      await openPage(page, '今日')
      await openTitle(page, FIRST.title, unified(page).row(FIRST.title))
      await button(reader, '收藏').click()
      await button(reader, '加入待读').click()
      await button(reader, '加入项目').click()
      await page
        .getByRole('menu')
        .getByRole('menuitemcheckbox', { name: TRIAL_LIBRARY.project, exact: true })
        .click()
      await page.keyboard.press('Escape')
      await reader.getByRole('tab', { name: /^摘记/u }).click()
      await reader.getByRole('textbox', { name: '摘记', exact: true }).fill('流程中的摘记')
      await button(reader, '保存').click()
      const all = {
        marks: { saved: true, queued: true, read: true, dismissed: false },
        notes: ['流程中的摘记'],
        projects: [TRIAL_LIBRARY.project]
      }
      await expect.poll(() => factsOf(open, FIRST.id)).toEqual(all)
      await button(reader, '关闭').click()

      // L4: dismissed and taken back in place.
      const dismiss = async () => {
        await unified(page).row(FIRST.title).click({ button: 'right' })
        await entryOf(page.getByRole('menu'), '不感兴趣').click()
        await expect(rows).toHaveCount(1)
      }
      await dismiss()
      await undoButton(page).click()
      await expect(rows).toHaveCount(2)
      await expect(rows.first()).toContainText(FIRST.title)
      expect(factsOf(open, FIRST.id)).toEqual(all)
      // Then it is in no list but “已忽略”, and it comes back with everything.
      await dismiss()
      await openTab(page, '待读', 0)
      await openTab(page, '收藏', TRIAL_LIBRARY.saved)
      await openTab(page, '已忽略', 3)
      await button(rowOf(page, FIRST.id), '恢复').click()
      await expectTotal(page, 2)
      expect(factsOf(open, FIRST.id)).toEqual(all)

      // L5: the one paper that the user has put there stays, although it is read.
      await openTab(page, '待读', 1)
      await expect(rowOf(page, FIRST.id)).toBeVisible()
      await openTab(page, '收藏', TRIAL_LIBRARY.saved + 1)
      await expectNothingBlocked(open)
      kept = factsOf(open, FIRST.id)
    } finally {
      await open.application.close()
    }

    open = await startTrial(trial)
    try {
      const { page, control } = open
      await openTab(page, '待读', 1)
      expect(factsOf(open, FIRST.id)).toEqual(kept)
      await openTab(page, '收藏', TRIAL_LIBRARY.saved + 1)
      await expect(rowOf(page, TRIAL_LIBRARY.untitled)).toContainText(LOOKED_UP)
      await openTab(page, '已忽略', 2)
      await inNav(page, TRIAL_LIBRARY.project).click()
      await expect(page.locator('.tr-project-count')).toHaveText(/^5 /u)
      expect(await control('calls')).not.toHaveProperty('paper-info')
    } finally {
      await open.application.close()
    }
  })
})

test('L6 和 L5：迁移失败时说明原因，原来的数据不变；修好后重试，收藏都在，待读为空', async () => {
  const { baseDir, rootA } = await createSyntheticReaderSources()
  const profile = join(baseDir, 'profile')
  try {
    await createOldDatabase(profile)
    const edit = (sql: string) => {
      const database = new Database(join(profile, 'therss.sqlite'))
      try {
        database.exec(sql)
      } finally {
        database.close()
      }
    }
    const old = () =>
      readDatabase(profile, (database) => ({
        rows: database.prepare('SELECT * FROM reader_paper_state ORDER BY arxiv_id').all(),
        tables: database.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%library%'").all()
      }))
    edit(`INSERT INTO reader_paper_state VALUES
      ('scope-a', '${FIRST.id}', 1, 0, '["Edge"]', '["Kept"]', '2026-12-20T00:00:00.000Z'),
      ('scope-a', '${SECOND.id}', 1, 0, '[]', '["Damaged', '2026-12-20T00:00:00.000Z')`)
    const before = old()
    expect(before.tables).toEqual([])
    const application = await launchDesktop(profile, 'unified', {
      THERSS_E2E_READER_ENV_PATH: rootA
    })
    try {
      const page = await application.firstWindow()
      await button(page, '使用这个文件夹').click()
      await expect(unified(page).rows).toHaveCount(2)
      await openPage(page, '资料库')
      const main = page.getByRole('main')
      await expect(main.getByRole('heading', { name: '资料库没有准备好' })).toBeVisible()
      await expect(main.getByText('原来的数据没有改变。')).toBeVisible()
      expect(old()).toEqual(before)

      edit(`UPDATE reader_paper_state SET notes_json = '[]' WHERE arxiv_id = '${SECOND.id}'`)
      await button(main, '重试').click()
      await expectTotal(page, 0)
      await openTab(page, '收藏', 2)
      await inNav(page, 'Edge').click()
      await expect(page.locator('.tr-project-count')).toHaveText(/^1 /u)
      await openTab(page, '待读', 0)

      // One is put there, read, and stays.
      await openPage(page, '今日')
      await unified(page).row(SECOND.title).click({ button: 'right' })
      await entryOf(page.getByRole('menu'), '加入待读').click()
      await expect(message(page, '已加入待读')).toBeVisible()
      await openTitle(page, SECOND.title, unified(page).row(SECOND.title))
      await expect
        .poll(() => libraryMarks(profile, arxivKey(SECOND.id)))
        .toEqual({ ...NONE, saved: true, queued: true, read: true })
      await openTab(page, '待读', 1)
      await expect(rowOf(page, SECOND.id)).toBeVisible()
    } finally {
      await application.close()
    }
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
})

test('换页后才到的结果只改变它的论文；连续撤销只撤一次；别处删除项目后页面说明原因', async () => {
  await withReading(async ({ application, page, profile }) => {
    await withParts(page)
    const { reader } = unified(page)
    const marks = (id: string) => libraryMarks(profile, arxivKey(id))
    const projectId = randomUUID()
    await changeLibrary(page, { kind: 'create-project', projectId, name: 'Edge', first: null })
    await page.reload()
    await page.waitForFunction(() => window.unifiedServices !== undefined)
    await openTitle(page, FIRST.title, unified(page).row(FIRST.title))
    await expect.poll(() => marks(FIRST.id)).toEqual({ ...NONE, read: true })

    // The answer comes on another page: it moves neither the page nor the focus.
    await page.evaluate(() => window.heldApi!.hold('library.change'))
    await button(reader, '收藏').click()
    await openPage(page, '资料库')
    await expect(shownTitle(page)).toHaveText('资料库')
    const focus = () => page.evaluate(() => document.activeElement?.outerHTML)
    const before = await focus()
    await page.evaluate(() => window.heldApi!.release('library.change'))
    await expect(message(page, '已收藏')).toBeVisible()
    await expect(shownTitle(page)).toHaveText('资料库')
    expect(await focus()).toBe(before)
    expect(marks(FIRST.id)).toEqual({ ...NONE, read: true, saved: true })
    expect(marks(SECOND.id)).toEqual(NONE)

    // Only the last change can be taken back, however often the user asks.
    // The page change closed the paper of 今日, so it is opened again.
    await openPage(page, '今日')
    await expect(reader).toHaveCount(0)
    await openTitle(page, FIRST.title, unified(page).row(FIRST.title))
    await button(reader, '加入待读').click()
    await expect(message(page, '已加入待读')).toBeVisible()
    await menuCommand(application, '撤销')
    await menuCommand(application, '撤销')
    await expect.poll(() => marks(FIRST.id)).toEqual({ ...NONE, read: true, saved: true })
    await expect(undoButton(page)).toHaveCount(0)
    await page.waitForTimeout(400)
    expect(marks(FIRST.id)).toEqual({ ...NONE, read: true, saved: true })

    // Another process deletes the project whose page is open.
    await inNav(page, 'Edge').click()
    await expect(shownTitle(page)).toHaveText('Edge')
    const database = new Database(join(profile, 'therss.sqlite'))
    try {
      database.prepare('DELETE FROM library_project WHERE id = ?').run(projectId)
    } finally {
      database.close()
    }
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(inNav(page, 'Edge')).toHaveCount(0)
    await expect(button(page.getByRole('main'), '更多')).toHaveCount(0)
    await expect(dialogOf(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '项目已经不存在。' })).toBeVisible()
    // Its button in the navigation had the focus. The focus stays there, on the next control.
    await expect(inNav(page, '新建项目')).toBeFocused()
    await button(page.getByRole('main'), '转到资料库').click()
    await expect(shownTitle(page)).toHaveText('资料库')
  })
})

test('窗口跨过 860 px 时，不同高度下关闭阅读区后仍在原来的位置', async () => {
  test.setTimeout(90_000)
  await withTrial(
    async ({ application, page }) => {
      await openTab(page, '收藏', TRIAL_LIBRARY.saved)
      const scroller = libraryList(page).locator('.tr-scroll')
      const works = libraryList(page).locator('[data-work]')
      const seen = (index: number) =>
        works.nth(index).evaluate((work) => {
          const [box, area] = [work, work.closest('.tr-scroll')!].map((it) =>
            it.getBoundingClientRect()
          )
          return box!.top >= area!.top - 1 && box!.bottom <= area!.bottom + 1
        })
      for (const height of [600, 700, 820])
        for (const [from, to] of [
          [1040, 840],
          [840, 1040]
        ] as const) {
          await resizeTo(application, page, from, height)
          await works.nth(30).evaluate((work) => work.scrollIntoView({ block: 'center' }))
          await works.nth(30).click()
          await expect(unified(page).reader).toBeVisible()
          await resizeTo(application, page, to, height)
          await button(unified(page).reader, '关闭').click()
          await expect(scroller).toBeVisible()
          await expect.poll(() => seen(30), `${height}: ${from} → ${to}`).toBe(true)
          await expect(works.nth(30)).toBeFocused()
        }
    },
    { library: true }
  )
})
