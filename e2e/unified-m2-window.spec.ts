import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { inBothOrders, menuCommand, redo } from './support/unifiedMenu'
import { unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, openPage } from './support/unifiedWiki'

/** Commands and undo in the real pages of all parts of milestone 2, without stand-ins. */

const NOTED = { id: '2601.00001', title: 'Sparse Memory Routing' }
const UNDO = 'CommandOrControl+Z'

const questionOf = (page: Page) => page.getByRole('textbox', { name: '研究问题' })
const noteOf = (page: Page) =>
  unified(page).reader.getByRole('textbox', { name: '摘记', exact: true })
const searchOf = (page: Page) => page.getByRole('combobox', { name: '搜索' })
const popupOf = (page: Page) => page.locator('.tr-search-list')

async function openQuestion({ page }: OpenTrial): Promise<Locator> {
  await openPage(page, '发现')
  await expect(page.getByRole('button', { name: /个来源$/u })).toBeEnabled()
  return questionOf(page)
}
async function openNote({ page }: OpenTrial): Promise<Locator> {
  await openPage(page, '今日')
  const folder = button(page, '使用这个文件夹')
  const row = unified(page).row(NOTED.title)
  await expect(folder.or(row).first()).toBeVisible()
  if (await folder.count()) await folder.click()
  await row.click()
  await unified(page).reader.getByRole('tab', { name: '摘记' }).click()
  await expect(noteOf(page)).toBeEnabled()
  return noteOf(page)
}
const FIELDS = [
  ['研究问题框', openQuestion],
  ['摘记框', openNote]
] as const

function storedNotes({ trial }: OpenTrial): readonly string[] {
  const database = new Database(join(trial.profile, 'therss.sqlite'), { readonly: true })
  try {
    const notes = database
      .prepare('SELECT notes_json FROM reader_paper_state WHERE arxiv_id = ?')
      .pluck()
      .get(NOTED.id) as string | undefined
    return notes ? (JSON.parse(notes) as string[]) : []
  } finally {
    database.close()
  }
}

type TextControl = HTMLInputElement | HTMLTextAreaElement
const selectBackward = (field: Locator) =>
  field.evaluate((node: TextControl) => {
    node.focus()
    node.setSelectionRange(1, 5, 'backward')
  })
const selectionOf = (field: Locator) =>
  field.evaluate((node: TextControl) => [
    node.selectionStart,
    node.selectionEnd,
    node.selectionDirection
  ])

for (const [name, openField] of FIELDS) {
  inBothOrders(`R4 Esc 清空搜索后，在${name}中撤销不会重新打开搜索，也不移走焦点`, async (open) => {
    const { application, page, control } = open
    const field = await openField(open)
    const search = searchOf(page)
    await field.click()
    await page.keyboard.type('draft')
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('alpha')
    await expect(popupOf(page)).toBeVisible()
    await page.keyboard.press('Escape')
    const searchStaysClosed = async (text: string) => {
      // Longer than the search waits after a key.
      await page.waitForTimeout(400)
      await expect(search).toHaveValue('')
      await expect(popupOf(page)).toHaveCount(0)
      await expect(field).toBeFocused()
      await expect(field).toHaveValue(text)
    }
    await searchStaysClosed('draft')
    for (let time = 0; time < 2; time++) {
      await menuCommand(application, UNDO)
      await searchStaysClosed('draft')
    }
    await page.keyboard.type('x')
    await searchStaysClosed('draftx')
    await menuCommand(application, UNDO)
    await searchStaysClosed('draft')
    await redo(application)
    await searchStaysClosed('draftx')
    expect((await control('calls')).plan).toBeUndefined()
    expect(storedNotes(open)).toEqual([])
  })

  inBothOrders(`N8 搜索框和${name}：跨框撤销和重做不改变文字、选区和方向`, async (open) => {
    const { application, page } = open
    const field = await openField(open)
    const search = searchOf(page)
    const nothingChanges = async (current: Locator, other: Locator) => {
      await selectBackward(other)
      await selectBackward(current)
      for (const act of [() => menuCommand(application, UNDO), () => redo(application)]) {
        await act()
        await page.waitForTimeout(100)
        for (const one of [current, other])
          expect(await selectionOf(one)).toEqual([1, 5, 'backward'])
        await expect(current).toBeFocused()
        await expect(search).toHaveValue('some words')
        await expect(field).toHaveValue('draft text')
      }
    }
    await search.click()
    await page.keyboard.type('some words')
    await field.click()
    await page.keyboard.type('draft text')
    await nothingChanges(search, field)
    await search.click()
    await page.keyboard.press('End')
    await page.keyboard.type('!')
    await page.keyboard.press('Backspace')
    await nothingChanges(field, search)
  })
}

inBothOrders('研究问题和摘记之间：⌘Z 只改当前文本框，换页后也一样', async (open) => {
  const { application, page } = open
  await openQuestion(open)
  // Both fields stay in the document while their page is hidden.
  const hidden = { exact: true, includeHidden: true }
  const question = page.getByRole('textbox', { name: '研究问题', ...hidden })
  await question.click()
  await page.keyboard.type('my question')
  await openNote(open)
  const note = page.getByRole('textbox', { name: '摘记', ...hidden })
  await note.click()
  // The last edit is in the question, which is on a hidden page now.
  await menuCommand(application, UNDO)
  await expect(question).toHaveValue('my question')
  await expect(note).toHaveValue('')
  await expect(note).toBeFocused()
  await page.keyboard.type('my note')
  await menuCommand(application, UNDO)
  // After an undo that was stopped, one step can be a part of the text.
  const undone = await note.inputValue()
  expect('my note'.startsWith(undone) && undone !== 'my note').toBe(true)
  await expect(question).toHaveValue('my question')
  await redo(application)
  await expect(note).toHaveValue('my note')

  // The paper is closed with its page, so the last edit that is left is the one of the question.
  await openPage(page, '发现')
  await expect(note).toHaveCount(0)
  await question.focus()
  await menuCommand(application, UNDO)
  const left = await question.inputValue()
  expect('my question'.startsWith(left) && left !== 'my question').toBe(true)
  await expect(question).toBeFocused()
  await redo(application)
  await expect(question).toHaveValue('my question')
  await openNote(open)
  await expect(note).toHaveValue('my note')
  expect(storedNotes(open)).toEqual([])
})

inBothOrders('删除摘记后的 ⌘Z：摘记回到原位一次，草稿的文字不变', async (open) => {
  const { application, page } = open
  const note = await openNote(open)
  const { reader } = unified(page)
  const rows = reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
  for (const [index, text] of ['第一条', '第二条', '第三条'].entries()) {
    await note.fill(text)
    await button(reader, '保存').click()
    await expect(rows).toHaveCount(index + 1)
  }
  await note.click()
  await page.keyboard.type('unsaved draft')
  await button(rows.nth(1), '删除').click()
  await expect(rows).toHaveCount(2)
  expect(storedNotes(open)).toEqual(['第一条', '第三条'])
  // The focus is on a button here, not in a text field.
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON')
  await expect(button(rows.nth(1), '编辑')).toBeFocused()
  await menuCommand(application, UNDO)
  await expect(rows).toHaveCount(3)
  expect(storedNotes(open)).toEqual(['第一条', '第二条', '第三条'])
  await page.waitForTimeout(300)
  await expect(note).toHaveValue('unsaved draft')
  // Only one step can be undone, and saved notes are not removed by it.
  await menuCommand(application, UNDO)
  await page.waitForTimeout(300)
  await expect(note).toHaveValue('unsaved draft')
  expect(storedNotes(open)).toEqual(['第一条', '第二条', '第三条'])
})

inBothOrders('C9 最近检索替换问题后，⌘Z 只恢复文字，不检索', async (open) => {
  const { application, page, control } = open
  const question = await openQuestion(open)
  const pane = page.getByRole('region', { name: '发现', exact: true })
  const replaced = page.getByRole('status').getByText('已替换问题')
  for (const text of ['较早的问题', '最近的问题']) {
    await question.fill(text)
    await question.press('Enter')
    await expect(button(pane, '检索')).toBeEnabled({ timeout: 20_000 })
    await expect(pane.locator('[data-result]').first()).toBeVisible()
  }
  await question.click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.type('unsearched question')
  await button(pane, '较早的问题').click()
  await expect(question).toHaveValue('较早的问题')
  await expect(replaced).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('TEXTAREA')
  await menuCommand(application, UNDO)
  await page.waitForTimeout(300)
  await expect(question).toHaveValue('unsearched question')
  await expect(pane.getByText('尚未检索。下面是“较早的问题”的结果。')).toBeVisible()
  // One step only.
  await menuCommand(application, UNDO)
  await expect(question).toHaveValue('unsearched question')

  // Text that is written later ends the undo.
  await button(pane, '较早的问题').click()
  await expect(replaced).toBeVisible()
  await question.click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.type('a newer question')
  await expect(button(page, '撤销')).toHaveCount(0)
  await button(pane, '检索').focus()
  await menuCommand(application, UNDO)
  await page.waitForTimeout(300)
  await expect(question).toHaveValue('a newer question')
  expect((await control('calls')).plan).toBe(2)
})

test('C11 “分析”命令打开标签，焦点在“开始分析”，不运行分析', async () => {
  await withTrial(async (open) => {
    const { application, page, control } = open
    const { reader } = unified(page)
    const expectStart = async (title: string) => {
      await expect(reader.getByRole('heading', { level: 1 })).toHaveText(title)
      await expect(reader.getByRole('tab', { name: '分析' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(button(reader, '开始分析')).toBeFocused()
      await page.waitForTimeout(300)
      await expect(button(reader, '开始分析')).toBeFocused()
      expect((await control('calls')).analysis).toBeUndefined()
    }
    // A paper of the daily report, chosen in the list and then open in the reader.
    await button(page, '使用这个文件夹').click()
    await unified(page).row('Quantized Attention').focus()
    await menuCommand(application, 'Shift+CommandOrControl+A')
    await expectStart('Quantized Attention')
    await reader.getByRole('tab', { name: '阅读' }).click()
    await menuCommand(application, 'Shift+CommandOrControl+A')
    await expectStart('Quantized Attention')

    // A result of a search, where the button can be used.
    const question = await openQuestion(open)
    await question.fill('edge intelligence')
    await question.press('Enter')
    const pane = page.getByRole('region', { name: '发现', exact: true })
    const title = '【模拟】Layer Budgets for Small Devices'
    await expect(button(pane, title)).toBeVisible({ timeout: 20_000 })
    await expect(button(pane, '检索')).toBeEnabled()
    await button(pane, title).focus()
    await menuCommand(application, 'Shift+CommandOrControl+A')
    await expectStart(title)
    await expect(button(reader, '开始分析')).toHaveAttribute('aria-disabled', 'false')
  })
})

test('搜索的末行立即检索并显示结果，只计 1 次', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await expect(button(page, '使用这个文件夹')).toBeVisible()
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('edge intelligence')
    const last = page.getByRole('option').last()
    await expect(last).toHaveText('在 22 个来源中检索“edge intelligence”')
    // Nothing is selected without a local record, so a quick Enter does not search.
    await expect(page.getByText('本机没有匹配的记录。')).toBeVisible()
    await expect(last).toHaveAttribute('aria-selected', 'false')
    await page.keyboard.press('ArrowUp')
    await expect(last).toHaveAttribute('aria-selected', 'true')
    // Held down: the repeated keys belong to the same press.
    for (let time = 0; time < 4; time++) await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    const pane = page.getByRole('region', { name: '发现', exact: true })
    await expect(questionOf(page)).toHaveValue('edge intelligence')
    await expect(pane.locator('[data-result]').first()).toBeVisible({ timeout: 20_000 })
    await expect(button(pane, '检索')).toBeEnabled()
    await expect(pane.getByText(/尚未检索/u)).toHaveCount(0)
    await page.waitForTimeout(300)
    const calls = await control('calls')
    expect([calls.plan, calls['source:arxiv'], calls['source:github']]).toEqual([1, 1, 1])
  })
})
