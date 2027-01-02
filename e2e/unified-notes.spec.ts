import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type Page } from '@playwright/test'
import { launchDesktop } from './support/unifiedApp'
import { addNotes, arxivKey, libraryMarks, libraryNotes, oldNotes } from './support/unifiedLibrary'
import { withParts } from './support/unifiedParts'
import { unified, withReading } from './support/unifiedReading'
import { prepareTrial, startTrial, type OpenTrial } from './support/unifiedTrial'
import { PAPER, button, entryOf, openItem, openMore, openPage, search } from './support/unifiedWiki'

/** Notes that belong to a work and not to a report. The editor itself is in unified-detail. */

const DAILY = { id: '2601.00001', title: 'Sparse Memory Routing' }
const OTHER = { id: '2601.00002', title: 'Quantized Attention' }
const KEY = arxivKey(DAILY.id)

const tabOf = (page: Page, name: string) =>
  unified(page).reader.getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
const rowsOf = (page: Page) =>
  unified(page).reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
const draftOf = (page: Page) =>
  unified(page).reader.getByRole('textbox', { name: '摘记', exact: true })
const lostOf = (page: Page) => unified(page).reader.getByRole('list', { name: '待恢复的摘记' })
const workRow = (page: Page) => page.locator(`[data-work="${KEY}"]`)
const textsOf = (profile: string) => libraryNotes(profile, KEY).map(({ text }) => text)

async function openNotes(page: Page, title: string): Promise<void> {
  await unified(page).row(title).click()
  await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(title)
  await tabOf(page, '摘记').click()
}

async function queue(page: Page): Promise<void> {
  await entryOf(await openMore(page), '加入待读').click()
  await expect(page.getByText('已加入待读', { exact: true })).toBeVisible()
}

test('F8 检索到的论文可以写摘记，不必先收藏；重新启动后从资料库打开仍在', async () => {
  test.setTimeout(90_000)
  const trial = await prepareTrial()
  const run = async (steps: (open: OpenTrial) => Promise<void>) => {
    const open = await startTrial(trial)
    try {
      await steps(open)
    } finally {
      await open.application.close()
    }
  }
  try {
    await run(async (open) => {
      const { page } = open
      await search(open)
      await openItem(page, PAPER.title)
      await tabOf(page, '摘记').click()
      await draftOf(page).fill('检索时写的 $x^2$')
      await button(unified(page).reader, '待核查').click()
      await button(unified(page).reader, '保存').click()
      await expect(rowsOf(page)).toHaveCount(1)
      await queue(page)
      expect(textsOf(trial.profile)).toEqual(['[待核查] 检索时写的 $x^2$'])
      expect(libraryMarks(trial.profile, KEY)).toMatchObject({ saved: false, queued: true })
    })
    await run(async ({ page }) => {
      await openPage(page, '资料库')
      await workRow(page).click()
      await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(PAPER.title)
      await tabOf(page, '摘记 1').click()
      await expect(rowsOf(page)).toContainText('待核查')
      await expect(rowsOf(page).locator('math')).toHaveCount(1)
      await button(rowsOf(page), '删除').click()
      await expect(rowsOf(page)).toHaveCount(0)
      expect(textsOf(trial.profile)).toEqual([])
    })
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

test('同一论文从今日、周报和资料库打开时，草稿、编辑和摘记是同一份', async () => {
  await withReading(async ({ page, profile }) => {
    await addNotes(page, DAILY.id, ['原来的摘记'])
    await page.reload()
    const { reader } = unified(page)
    const edit = reader.getByRole('textbox', { name: '编辑摘记' })
    await openNotes(page, DAILY.title)
    await queue(page)
    await draftOf(page).fill('在今日写的草稿')
    await button(rowsOf(page), '编辑').click()
    await edit.fill('在今日开始的修改')

    await openPage(page, '资料库')
    await workRow(page).click()
    await expect(reader.getByRole('heading', { level: 1 })).toHaveText(DAILY.title)
    await tabOf(page, '摘记').click()
    await expect(draftOf(page)).toHaveValue('在今日写的草稿')
    await expect(edit).toHaveValue('在今日开始的修改')
    await button(reader, '保存修改').click()
    await expect(edit).toHaveCount(0)
    await button(reader, '保存').click()
    await expect(draftOf(page)).toHaveValue('')
    const both = ['在今日开始的修改', '在今日写的草稿']
    expect(textsOf(profile)).toEqual(both)
    expect(oldNotes(profile, DAILY.id)).toEqual(both)

    await openPage(page, '今日')
    await openNotes(page, DAILY.title)
    await expect(draftOf(page)).toHaveValue('')
    await expect(rowsOf(page)).toHaveCount(2)
    await expect(rowsOf(page).nth(0)).toContainText('在今日写的草稿')
    await expect(rowsOf(page).nth(1)).toContainText('在今日开始的修改')
  })
})

test('W10-lost: 回执丢失后找回这一条，不重复；W12: 撤销和重试交错时，摘记最多恢复一次', async () => {
  await withReading(async ({ page, profile }) => {
    await withParts(page)
    const { reader } = unified(page)
    const undo = () => page.getByRole('button', { name: '撤销', exact: true }).click()
    await openNotes(page, DAILY.title)
    await page.evaluate(() => window.heldApi!.lose('library.change'))
    await draftOf(page).fill('第一条')
    await button(reader, '保存').click()
    // The page looks for the note by its number and finds it.
    await expect(draftOf(page)).toHaveValue('')
    await expect(rowsOf(page)).toHaveCount(1)
    expect(textsOf(profile)).toEqual(['第一条'])

    // W12-fail: the message, the command and the line of the lost note mean the same removal.
    await draftOf(page).fill('另一份草稿')
    await button(rowsOf(page), '删除').click()
    await expect(rowsOf(page)).toHaveCount(0)
    await page.evaluate(() => window.heldApi!.refuse('library.undo', 2))
    await undo()
    await expect(lostOf(page)).toContainText('第一条')
    await expect(button(lostOf(page), '恢复')).toHaveCount(0)
    // What the command “undo” does on the page.
    await page.evaluate(() => window.unifiedServices!.undo.run())
    await expect(rowsOf(page)).toHaveCount(1)
    await expect(lostOf(page)).toHaveCount(0)
    expect(textsOf(profile)).toEqual(['第一条'])
    await expect(draftOf(page)).toHaveValue('另一份草稿')

    // W12-lost: the answer of the undo is lost, but the note is back only once.
    await button(rowsOf(page), '删除').click()
    await expect(rowsOf(page)).toHaveCount(0)
    await page.evaluate(() => window.heldApi!.lose('library.undo'))
    await undo()
    await expect(rowsOf(page)).toHaveCount(1)
    await expect(lostOf(page)).toHaveCount(0)
    expect(textsOf(profile)).toEqual(['第一条'])
    await openNotes(page, OTHER.title)
    await expect(rowsOf(page)).toHaveCount(0)
    await expect(draftOf(page)).toHaveValue('')
  })
})

test('多个报告文件夹中的摘记显示在一起，可以改写和删除，旧位置原样保留其余的', async () => {
  await withReading(async ({ application, page, profile, rootA }) => {
    const own = ['共有的摘记', '自己的摘记', '共有两份', '共有两份']
    await addNotes(page, DAILY.id, own)
    await application.close()
    const other = ['共有的摘记', ...Array.from({ length: 19 }, (_, index) => `别处 ${index + 1}`)]
    const database = new Database(join(profile, 'therss.sqlite'))
    database
      .prepare('INSERT INTO reader_paper_state VALUES (?, ?, 0, 0, ?, ?, ?)')
      .run('scope-b', DAILY.id, '[]', JSON.stringify(other), '2026-12-20T00:00:00.000Z')
    database.close()
    const elsewhere = () => {
      const file = new Database(join(profile, 'therss.sqlite'), { readonly: true })
      try {
        const notes = file
          .prepare("SELECT notes_json FROM reader_paper_state WHERE scope = 'scope-b'")
          .pluck()
          .get() as string
        return JSON.parse(notes) as string[]
      } finally {
        file.close()
      }
    }

    const environment = { THERSS_E2E_READER_ENV_PATH: rootA }
    const again = await launchDesktop(profile, 'unified', environment)
    try {
      const next = await again.firstWindow()
      const { reader } = unified(next)
      await openNotes(next, DAILY.title)
      // 4 of this folder and 19 of the other one; the shared note counts once.
      await expect(rowsOf(next)).toHaveCount(23)
      expect([...textsOf(profile)].sort()).toEqual([...own, ...other.slice(1)].sort())
      const last = rowsOf(next).filter({ hasText: '别处 19' })
      await button(last, '编辑').click()
      await reader.getByRole('textbox', { name: '编辑摘记' }).fill('改写后的摘记')
      await button(reader, '保存修改').click()
      await expect(rowsOf(next).filter({ hasText: '改写后的摘记' })).toHaveCount(1)
      const shared = rowsOf(next).filter({ hasText: '共有的摘记' })
      await button(shared, '删除').click()
      await expect(rowsOf(next)).toHaveCount(22)
      expect(elsewhere()).toEqual([...other.slice(1, -1), '改写后的摘记'])
      await draftOf(next).fill('第 23 条')
      await button(reader, '保存').click()
      await expect(rowsOf(next)).toHaveCount(23)
      expect(textsOf(profile).at(-1)).toBe('第 23 条')
    } finally {
      await again.close()
    }
  })
})
