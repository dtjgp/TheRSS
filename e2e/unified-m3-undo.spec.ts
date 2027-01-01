import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { LIBRARY_CHANNELS } from '../src/shared/ipc'
import { answersOf } from './support/unifiedDetail'
import {
  arxivKey,
  changeLibrary,
  libraryMarks,
  libraryNotes,
  readDatabase
} from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, entryOf, gateOf } from './support/unifiedWiki'

/**
 * The message, its button and the undo of the edit menu are about one change, also when that change
 * is not the last thing that the user did. Contract: M3_CONTRACT.md, sections 3.1 and 9.6.
 */

const PAPER = { id: '2601.00001', title: 'Sparse Memory Routing' }
const says = (page: Page, text: string) => page.getByRole('status').getByText(text, { exact: true })
const isQueued = ({ trial }: OpenTrial) => libraryMarks(trial.profile, arxivKey(PAPER.id)).queued
const projectsOf = ({ trial }: OpenTrial) =>
  readDatabase(trial.profile, (database) =>
    database.prepare('SELECT name FROM library_project ORDER BY name').pluck().all()
  )
/** Everything that a late request would have done by now. */
const settle = (page: Page) => page.waitForTimeout(500)

async function openPaper({ page }: OpenTrial): Promise<void> {
  const { row, reader } = unified(page)
  await row(PAPER.title).click()
  await expect(reader.getByRole('heading', { level: 1 })).toHaveText(PAPER.title)
}

test('先加入待读，再保存摘记，然后撤销：消息说明撤销的是待读，摘记保留', async () => {
  await withTrial(async (open) => {
    const { page, application } = open
    const { reader } = unified(page)
    await button(page, '使用这个文件夹').click()
    await openPaper(open)
    await button(reader, '加入待读').click()
    await expect(says(page, '已加入待读')).toBeVisible()
    const notes = reader.getByRole('tab', { name: /^摘记/u })
    await notes.click()
    await reader.getByRole('textbox', { name: '摘记', exact: true }).fill('My note')
    await button(reader, '保存').click()
    await expect(says(page, '已保存')).toBeVisible()
    await expect(button(page, '撤销')).toHaveCount(0)

    // In the text field the command would only edit the text.
    await notes.focus()
    await menuCommand(application, '撤销')
    await expect(says(page, '已撤销：已加入待读')).toBeVisible()
    await expect(says(page, '已保存')).toHaveCount(0)
    await expect(button(reader, '加入待读')).toBeVisible()
    await expect.poll(() => isQueued(open)).toBe(false)
    expect(libraryNotes(open.trial.profile, arxivKey(PAPER.id)).map(({ text }) => text)).toEqual([
      'My note'
    ])
    // There is nothing more to take back.
    await menuCommand(application, '撤销')
    await settle(page)
    await expect(says(page, '已撤销：已加入待读')).toBeVisible()
    expect(isQueued(open)).toBe(false)
  })
})

for (const isClosed of [true, false])
  test(`撤销成功后写明撤销了什么：${isClosed ? '等待中关闭了原消息' : '第一次没有撤销，重试后成功'}`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      const { reader } = unified(page)
      const bar = page.getByRole('status')
      await button(page, '使用这个文件夹').click()
      await openPaper(open)
      await button(reader, '加入待读').click()
      await expect(says(page, '已加入待读')).toBeVisible()
      const undos = await gateOf(open, 'library.undo')
      await undos.set(isClosed ? 'hold' : 'refuse')
      await button(bar, '撤销').click()
      if (isClosed) {
        await expect.poll(async () => (await undos.calls()).length).toBe(1)
        await button(bar, '关闭').click()
        await expect(says(page, '已加入待读')).toHaveCount(0)
        await undos.set('open')
      } else {
        await expect(says(page, '没有撤销。请重试。')).toBeVisible()
        expect(isQueued(open)).toBe(true)
        await undos.set('open')
        await button(bar, '撤销').click()
      }
      await expect(says(page, '已撤销：已加入待读')).toBeVisible()
      await expect(button(bar, '撤销')).toHaveCount(0)
      await expect(button(reader, '加入待读')).toBeVisible()
      expect(isQueued(open)).toBe(false)
    })
  })

/** `stored`: which of the two changes the main process stores last. `heard`: which answer is last. */
for (const { title, stored, heard } of [
  { title: '按点击顺序存入，答复逆序：两处都撤销改名', stored: 'rename', heard: 'mark' },
  { title: '逆序存入，答复按点击顺序：两处都不撤销', stored: 'mark', heard: 'rename' },
  { title: '逆序存入，答复也逆序：两处都不撤销', stored: 'mark', heard: 'mark' }
] as const)
  test(`D3 先加入待读，再改项目名；${title}，消息始终写改名`, async () => {
    await withTrial(async (open) => {
      const { page, application } = open
      const { reader, navigation } = unified(page)
      await button(page, '使用这个文件夹').click()
      const before = projectsOf(open)
      await changeLibrary(page, {
        ...{ kind: 'create-project', projectId: randomUUID(), name: 'One', first: null }
      })
      await page.reload()
      await openPaper(open)

      const requests = await gateOf(open, 'library.change', '"queued"')
      const held = heard === 'mark' ? '"queued"' : '"rename-project"'
      const answers = await answersOf(open, LIBRARY_CHANNELS.change, held)
      if (stored === 'mark') await requests.set('hold')
      if (stored === 'rename' || heard === 'rename') await answers.hold()
      await button(reader, '加入待读').click()
      if (stored === 'rename') await expect.poll(answers.waiting).toBe(1)
      else await expect.poll(async () => (await requests.calls()).length).toBe(1)

      await button(navigation, 'One').click()
      const main = page.getByRole('main')
      await button(main, '更多').click()
      await entryOf(page.getByRole('menu'), '改名').click()
      const name = main.getByRole('textbox', { name: '项目名称' })
      await name.fill('Two')
      await name.press('Enter')
      await expect.poll(() => projectsOf(open)).toEqual([...before, 'Two'].sort())
      const told = says(page, '项目已改名为 Two')
      const undo = button(page.getByRole('status'), '撤销')

      if (heard === 'mark') {
        await expect(told).toBeVisible()
        await expect(undo).toBeVisible()
        await requests.set('open')
        await answers.release()
      } else {
        await requests.set('open')
        await expect(says(page, '已加入待读')).toBeVisible()
        await expect(undo).toBeVisible()
        await answers.release()
      }
      await expect.poll(() => isQueued(open)).toBe(true)
      await expect(undo).toHaveCount(stored === 'rename' ? 1 : 0)
      await settle(page)
      await expect(told).toBeVisible()
      await expect(says(page, '已加入待读')).toHaveCount(0)
      await expect(undo).toHaveCount(stored === 'rename' ? 1 : 0)

      const undos = await gateOf(open, 'library.undo')
      await menuCommand(application, '撤销')
      const last = stored === 'rename' ? 'One' : 'Two'
      await settle(page)
      expect(projectsOf(open)).toEqual([...before, last].sort())
      expect(await undos.calls()).toHaveLength(stored === 'rename' ? 1 : 0)
      expect(isQueued(open)).toBe(true)
      await expect(told).toHaveCount(stored === 'rename' ? 0 : 1)
    })
  })
