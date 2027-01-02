import { expect, test, type Locator, type Page } from '@playwright/test'
import { IPC_CHANNELS } from '../src/shared/ipc'
import {
  analysesOf,
  answersOf,
  answerUpdate,
  callsOf,
  FOUND,
  ITEM,
  notesOf,
  openUpdate,
  saveFound,
  search,
  storedVersions,
  UPDATE
} from './support/unifiedDetail'
import { closeAndReturn, closeWithoutSaving } from './support/unifiedClosing'
import { addNotes, arxivKey, libraryMarks, libraryNotes } from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { resizeTo, unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, changeDatabase, entryOf, gateOf, openMore, openPage } from './support/unifiedWiki'

/**
 * What is sent and what is stored: the last look before an analysis, and the update of a saved paper,
 * during which nothing else is written. The tests read the database file and count the requests.
 * Contract: M3_CONTRACT.md, sections 6.3, 6.4 and 9.6.
 */

const FIRST = { id: '2601.00001', title: 'Sparse Memory Routing' }
const SECOND = { id: '2601.00002', title: 'Quantized Attention' }
const NEWER = 'Second text about edge intelligence.'
const STORED = 'A note that was saved before'
const DRAFT = 'A note that is written meanwhile'
const WORK = { kind: 'work' } as const
const PAUSED = '正在更新收藏，暂时不能保存其他改动。'
const UNKNOWN = '无法确认收藏是否已更新，请重新读取后核对。'
const CHANGED = '内容已改变，没有开始分析。请核对后再点一次。'
const SAVING = '正在保存，完成前请不要关闭窗口。'
/** The window waits for the answer and then looks once: 10 and at most 5 seconds. */
const LIMIT = { timeout: 17_000 }

const readerOf = (page: Page) => unified(page).reader
const openTab = (page: Page, name: string) =>
  readerOf(page)
    .getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
    .click()
const says = (page: Page, text: string | RegExp) => page.getByText(text, { exact: true })
/** A message as it is seen. What is read aloud has the same words, but is not a status. */
const told = (page: Page, text: string | RegExp) =>
  page.getByRole('status').getByText(text, { exact: true })
const marksOf = ({ trial }: OpenTrial, id = FIRST.id) => libraryMarks(trial.profile, arxivKey(id))
const textsOf = ({ trial }: OpenTrial, id = FIRST.id) =>
  libraryNotes(trial.profile, arxivKey(id)).map(({ text }) => text)
const summaryOf = ({ trial }: OpenTrial) =>
  storedVersions(trial.profile, FIRST.id).items.find(({ id }) => id === ITEM.id)!.summary
/** Everything that a late request would have done by now. */
const settle = (page: Page) => page.waitForTimeout(500)

/** A press on something that is off. Playwright itself would wait until it is on. */
async function press(target: Locator): Promise<void> {
  await expect(target).toHaveAttribute('aria-disabled', 'true')
  await target.click({ force: true })
  await target.focus()
  await target.press('Enter')
}

async function openResult(page: Page, tab = '阅读'): Promise<void> {
  await openPage(page, '今日')
  await openPage(page, '发现')
  await page.getByRole('button', { name: ITEM.title }).click()
  await expect(readerOf(page).getByRole('heading', { level: 1 })).toHaveText(ITEM.title)
  await openTab(page, tab)
}
async function openDaily(page: Page, { title }: typeof FIRST): Promise<void> {
  await openPage(page, '今日')
  await unified(page).row(title).click()
  await expect(readerOf(page).getByRole('heading', { level: 1 })).toHaveText(title)
}

/** A saved paper with one note, for which a later search has another text. It is open. */
async function openSaved(open: OpenTrial): Promise<void> {
  const { page } = open
  await button(page, '使用这个文件夹').click()
  await search(open, 1, ITEM.summary)
  await saveFound(page)
  await addNotes(page, FIRST.id, [STORED], WORK)
  await search(open, 2, NEWER)
  // The page did not see these writes.
  await page.reload()
  await openResult(page)
  await expect(readerOf(page).getByText(FOUND)).toBeVisible()
  await expect.poll(() => marksOf(open).read).toBe(true)
}

test('N1 检索结果代替了收藏，或来源读不到时，不调用模型；内容恢复后只调用一次', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page, trial } = open
    const start = button(readerOf(page), '开始分析')
    const set = (values: string) =>
      changeDatabase(open, `UPDATE discovery_item SET ${values} WHERE id = '${ITEM.id}'`)
    await search(open, 1, ITEM.summary)
    await saveFound(page)
    await search(open, 2, '')
    const sent = async () => {
      // The model of the trial needs up to two seconds, and what it makes is stored after that.
      await page.waitForTimeout(2500)
      expect(storedVersions(trial.profile, FIRST.id).analyses).toHaveLength(
        await callsOf(open, 'analysis')
      )
      return callsOf(open, 'analysis')
    }

    // The page shows the saved text. Without the saved row only the search is left, without a text.
    await openResult(page)
    await expect(readerOf(page)).toContainText(ITEM.summary)
    await openTab(page, '分析')
    await expect(start).toBeEnabled()
    set("triage_state = 'viewed'")
    await start.click()
    await expect(says(page, CHANGED)).toBeVisible()
    expect(await sent()).toBe(0)

    // The saved row is there again, and then its work cannot be read.
    set("triage_state = 'saved'")
    await page.reload()
    await openResult(page, '分析')
    await expect(start).toBeEnabled()
    const work = await gateOf(open, 'library.work')
    await work.set('refuse')
    await start.click()
    await expect(says(page, '无法确认本机记录。请重试。')).toBeVisible()
    expect(await sent()).toBe(0)

    await work.set('open')
    await page.reload()
    await openResult(page, '分析')
    await expect(start).toBeEnabled()
    await start.click()
    await expect(analysesOf(page)).toHaveCount(1)
    expect(await sent()).toBe(1)
  })
})

test('D1 打开后标题、摘要或版本被另一个进程改变：第一次点击不调用模型，核对后再点才分析新的内容', async () => {
  test.setTimeout(120_000)
  await withTrial(async (open) => {
    const { page, trial } = open
    const reader = readerOf(page)
    const start = button(reader, '开始分析')
    const set = (values: string) =>
      changeDatabase(open, `UPDATE discovery_item SET ${values} WHERE id = '${ITEM.id}'`)
    /** The requests to the model and the stored analyses, when nothing is on its way any more. */
    const made = async () => {
      await page.waitForTimeout(2500)
      return [
        await callsOf(open, 'analysis'),
        storedVersions(trial.profile, FIRST.id).analyses.length
      ]
    }
    const pressStart = async () => {
      await expect(start).toBeEnabled()
      await start.click()
    }
    const done = (title: string) => says(page, `分析已完成：${title}`)
    await search(open, 1, ITEM.summary)
    await saveFound(page)
    await page.reload()
    await openResult(page)
    await expect(reader).toContainText(ITEM.summary)
    await openTab(page, '分析')

    const title = 'A paper with another title'
    let count = 0
    for (const [values, text] of [
      [`title = '${title}'`, title],
      [`summary = '${NEWER}'`, NEWER]
    ] as const) {
      await expect(start).toBeEnabled()
      set(values)
      await pressStart()
      expect(await made()).toEqual([count, count])
      await expect(says(page, CHANGED)).toBeVisible()
      await openTab(page, '阅读')
      await expect(reader).toContainText(text)
      await openTab(page, '分析')
      await pressStart()
      count += 1
      await expect(analysesOf(page)).toHaveCount(count)
      expect(await made()).toEqual([count, count])
      await expect(done(title)).toBeVisible()
    }

    // Only blanks are no other text.
    set(`summary = '  ${NEWER.replace(' ', '  ')} '`)
    await pressStart()
    await expect(analysesOf(page)).toHaveCount(count + 1)
    expect(await made()).toEqual([count + 1, count + 1])

    // The same row is another version of the same paper now.
    await expect(start).toBeEnabled()
    set("external_id = '2601.00001v3', url = 'https://arxiv.org/abs/2601.00001v3'")
    await pressStart()
    expect(await made()).toEqual([count + 1, count + 1])
    await expect(says(page, CHANGED)).toBeVisible()
  })
})

for (const [name, isStored] of [
  ['后来写入', true],
  ['后来因内容已改变而没有写入', false]
] as const)
  test(`N2 更新一直没有答复：其他写入都停用，到上限后恢复；${name}，也不改变期间的标记和摘记`, async () => {
    test.setTimeout(120_000)
    await withTrial(async (open) => {
      const { page } = open
      const reader = readerOf(page)
      const notes = notesOf(page)
      await openSaved(open)
      const update = await gateOf(open, 'applySavedSourceUpdate')
      const change = await gateOf(open, 'library.change')
      await openTab(page, '摘记')
      await notes.draft.fill(DRAFT.slice(0, 6))
      await update.set('hold')
      await answerUpdate(await openUpdate(page), '更新')
      await expect.poll(async () => (await update.calls()).length).toBe(1)
      await expect(told(page, PAUSED)).toBeVisible()

      // The text can be written, and no press is kept for later.
      await notes.draft.pressSequentially(DRAFT.slice(6))
      await press(notes.button('保存'))
      await press(notes.button('删除', notes.rows.first()))
      await press(button(reader, '加入待读'))
      await press(button(reader, '取消收藏'))
      await menuCommand(open.application, '收藏或取消收藏')
      const menu = await openMore(page)
      await expect(entryOf(menu, '不感兴趣')).toHaveAttribute('aria-disabled', 'true')
      await expect(entryOf(menu, UPDATE)).toHaveAttribute('aria-disabled', 'true')
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(reader).toBeVisible()

      // Another paper on another page is off too, and it can be read.
      await openDaily(page, SECOND)
      await expect(reader.getByRole('tabpanel')).not.toBeEmpty()
      await press(button(reader, '收藏'))
      await press(button(reader, '加入待读'))
      expect(await change.calls()).toEqual([])
      expect(marksOf(open)).toMatchObject({ saved: true, queued: false, dismissed: false })
      expect(marksOf(open, SECOND.id)).toMatchObject({ saved: false, queued: false, read: false })
      expect(textsOf(open)).toEqual([STORED])

      // The limit ends the pause. What is open now becomes read once, and nothing else is sent.
      await expect(says(page, PAUSED)).toHaveCount(0, LIMIT)
      await expect(says(page, UNKNOWN)).toBeVisible()
      await expect(button(page, '撤销')).toHaveCount(0)
      await settle(page)
      expect(await change.calls()).toMatchObject([
        [{ kind: 'mark', mark: 'read', by: 'opening', key: arxivKey(SECOND.id) }]
      ])
      expect(await update.calls()).toHaveLength(1)
      expect(summaryOf(open)).toBe(ITEM.summary)

      // Everything can be written again, and the text is stored once.
      await openResult(page, '摘记')
      await expect(notes.draft).toHaveValue(DRAFT)
      await notes.button('保存').click()
      await expect(notes.rows).toHaveCount(2)
      await button(reader, '加入待读').click()
      await expect.poll(() => marksOf(open).queued).toBe(true)
      const now = told(page, /^已加入待读/u)
      await expect(now).toBeVisible()
      const before = { marks: marksOf(open), notes: textsOf(open) }
      expect(before.notes).toEqual([STORED, DRAFT])
      const count = (await change.calls()).length

      // Now the request comes through. It changes at most the text of the paper.
      if (!isStored)
        changeDatabase(open, `UPDATE discovery_item SET summary = 'Other' WHERE id = '${ITEM.id}'`)
      await update.set('open')
      await openTab(page, '阅读')
      await expect(reader).toContainText(isStored ? NEWER : 'Other')
      await settle(page)
      expect(summaryOf(open)).toBe(isStored ? NEWER : 'Other')
      expect({ marks: marksOf(open), notes: textsOf(open) }).toEqual(before)
      expect(await update.calls()).toHaveLength(1)
      expect(await change.calls()).toHaveLength(count)
      await expect(says(page, /^已更新为/u)).toHaveCount(0)
      await expect(says(page, '内容已经改变，没有更新。')).toHaveCount(0)
      await expect(now).toBeVisible()
    })
  })

test('N2 更新已经写入而答复未到：上限后按核对的结果显示；此前的撤销暂停，之后的改动可以撤销', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page } = open
    const reader = readerOf(page)
    await openSaved(open)
    const updates = await answersOf(open, IPC_CHANNELS.applySavedSourceUpdate)
    const undo = await gateOf(open, 'library.undo')
    await button(reader, '加入待读').click()
    await expect(told(page, /^已加入待读/u)).toBeVisible()
    await updates.hold()
    await answerUpdate(await openUpdate(page), '更新')
    await expect.poll(updates.waiting).toBe(1)
    await press(button(page, '撤销'))
    await menuCommand(open.application, '撤销')
    expect(await undo.calls()).toEqual([])
    expect(marksOf(open).queued).toBe(true)

    await expect(told(page, /^已更新为 \d+月\d+日的检索结果$/u)).toBeVisible(LIMIT)
    await expect(says(page, PAUSED)).toHaveCount(0)
    await expect(reader).toContainText(NEWER)
    expect(marksOf(open)).toMatchObject({ saved: true, queued: true })

    // The answer that comes now has nothing more to say, and it takes no undo away.
    await button(reader, '移出待读').click()
    await expect.poll(() => marksOf(open).queued).toBe(false)
    await expect(button(page, '撤销')).toBeVisible()
    await updates.release()
    await settle(page)
    await button(page, '撤销').click()
    await expect.poll(() => marksOf(open).queued).toBe(true)
    expect(summaryOf(open)).toBe(NEWER)
  })
})

for (const isAway of [false, true])
  test(`D2 更新的结果无法确认：此前的撤销作废，按钮和编辑菜单都不发送${
    isAway ? '（已换到另一篇）' : ''
  }；之后的改动可以撤销`, async () => {
    test.setTimeout(90_000)
    await withTrial(async (open) => {
      const { page } = open
      const reader = readerOf(page)
      await openSaved(open)
      const update = await gateOf(open, 'applySavedSourceUpdate')
      const undo = await gateOf(open, 'library.undo')
      const takeBack = async () => {
        await menuCommand(open.application, '撤销')
        await settle(page)
      }
      await button(reader, '加入待读').click()
      await expect(told(page, /^已加入待读/u)).toBeVisible()
      await update.set('hold')
      await answerUpdate(await openUpdate(page), '更新')
      await expect.poll(async () => (await update.calls()).length).toBe(1)
      if (isAway) await openDaily(page, SECOND)
      await expect(says(page, UNKNOWN)).toBeVisible(LIMIT)
      await takeBack()
      expect(await undo.calls()).toEqual([])
      expect(marksOf(open)).toMatchObject({ saved: true, queued: true })
      await expect(button(page, '撤销')).toHaveCount(0)

      // What is changed now has its own undo, and the late answer takes nothing back.
      const id = isAway ? SECOND.id : FIRST.id
      const [on, off] = isAway ? ['收藏', '已收藏'] : ['移出待读', '已移出待读']
      const before = marksOf(open, id)
      await button(reader, on).click()
      await expect(told(page, new RegExp(`^${off}`, 'u'))).toBeVisible()
      expect(marksOf(open, id)).not.toEqual(before)
      await takeBack()
      expect(await undo.calls()).toHaveLength(1)
      expect(marksOf(open, id)).toEqual(before)
      await update.set('open')
      await expect.poll(() => summaryOf(open)).toBe(NEWER)
      await takeBack()
      expect(await undo.calls()).toHaveLength(1)
      expect(marksOf(open)).toMatchObject({ saved: true, queued: true })
    })
  })

test('N2 更新没有答复时关闭窗口：已保存的都在，停用时点过的没有写入', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const reader = readerOf(page)
    const notes = notesOf(page)
    await openSaved(open)
    await button(reader, '加入待读').click()
    await expect(told(page, /^已加入待读/u)).toBeVisible()
    await openTab(page, '摘记')
    await notes.draft.fill('Saved just before')
    await notes.button('保存').click()
    await expect(notes.rows).toHaveCount(2)
    const update = await gateOf(open, 'applySavedSourceUpdate')
    await update.set('hold')
    await answerUpdate(await openUpdate(page), '更新')
    await expect.poll(async () => (await update.calls()).length).toBe(1)
    await press(button(reader, '移出待读'))
    await notes.draft.fill(DRAFT)
    await press(notes.button('保存'))
    // Nothing looks as if it were stored.
    await expect(button(reader, '移出待读')).toBeVisible()
    await expect(notes.draft).toHaveValue(DRAFT)
    await expect(notes.rows).toHaveCount(2)
    await closeAndReturn(open, { notes: true, saving: true })
    await expect(notes.draft).toHaveValue(DRAFT)
    await closeWithoutSaving(open, { notes: true, saving: true })
    await open.application.close()
    expect(marksOf(open)).toMatchObject({ saved: true, queued: true })
    expect(textsOf(open)).toEqual([STORED, 'Saved just before'])
  })
})

test('N2 有写入还没有答复时，“更新收藏”停用并留在菜单中；完成后可以使用', async () => {
  await withTrial(async (open) => {
    const { page } = open
    await openSaved(open)
    const update = await gateOf(open, 'applySavedSourceUpdate')
    const change = await gateOf(open, 'library.change')
    await change.set('hold')
    await button(readerOf(page), '加入待读').click()
    const entry = entryOf(await openMore(page), UPDATE)
    await press(entry)
    await expect(entry).toBeFocused()
    await change.set('open')
    await expect(entry).not.toHaveAttribute('aria-disabled', 'true')
    await expect(entry).toBeFocused()
    // Esc closes the menu only.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(readerOf(page)).toBeVisible()
    expect(await update.calls()).toEqual([])
    await answerUpdate(await openUpdate(page), '更新')
    await expect.poll(() => summaryOf(open)).toBe(NEWER)
    expect(marksOf(open).queued).toBe(true)
  })
})

/**
 * Known limitation: a save is only in the window until it is sent and stored. These tests measure
 * what the page says until then, and what is lost when the user closes the window all the same.
 */
test('限制：摘记的修改在等待重新读取时没有写入，页面写明正在保存；此时关闭窗口先提醒，不保存时丢失修改', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const notes = notesOf(page)
    await openSaved(open)
    await openTab(page, '摘记')
    await notes.button('编辑', notes.rows.first()).click()
    await notes.edit.fill('The edited note')
    // Another process writes. The next answer says so, and then the notes must be read again.
    const work = await gateOf(open, 'library.work')
    changeDatabase(open, 'UPDATE discovery_item SET last_seen_at = last_seen_at')
    await work.set('hold')
    const change = await gateOf(open, 'library.change')
    await button(readerOf(page), '加入待读').click()
    await expect.poll(() => marksOf(open).queued).toBe(true)
    await notes.button('保存修改').click()
    await expect(says(page, SAVING)).toBeVisible()
    await expect(notes.edit).toHaveValue('The edited note')
    expect(await change.calls()).toMatchObject([[{ kind: 'mark', mark: 'queued' }]])
    expect(textsOf(open)).toEqual([STORED])
    await closeAndReturn(open, { notes: true, saving: true })
    await expect(notes.edit).toHaveValue('The edited note')
    await closeWithoutSaving(open, { notes: true, saving: true })
    await open.application.close()
    expect(textsOf(open)).toEqual([STORED])
  })
})

test('“正在保存…”出现时，两个保存按钮都不移动', async () => {
  await withTrial(async (open) => {
    const { page, application } = open
    const notes = notesOf(page)
    await openSaved(open)
    await openTab(page, '摘记')
    const change = await gateOf(open, 'library.change')
    for (const width of [1360, 820]) {
      await resizeTo(application, page, width, 800)
      const staysWhileSaving = async (name: string) => {
        await change.set('hold')
        const save = notes.button(name)
        const before = await save.boundingBox()
        await save.click()
        await expect(says(page, SAVING)).toBeVisible()
        expect(await save.boundingBox()).toEqual(before)
        await change.set('open')
        await expect(says(page, SAVING)).toHaveCount(0)
      }
      await notes.draft.fill(`${DRAFT} ${width}`)
      await staysWhileSaving('保存')
      await notes.button('编辑', notes.rows.first()).click()
      await notes.edit.fill(`Edited ${width}`)
      await staysWhileSaving('保存修改')
      await expect(notes.edit).toHaveCount(0)
    }
  })
})

/** Wherever the save button is while it is in view: the words beside it are in view too. */
for (const [height, zoom] of [
  [600, 1],
  [600, 1.5],
  [800, 1]
] as const)
  test(`“正在保存…”在 820×${height}、缩放 ${zoom * 100}% 的可见区域内，按钮在上边和下边都不移动`, async () => {
    await withTrial(async (open) => {
      const { page, application } = open
      const notes = notesOf(page)
      await openSaved(open)
      await openTab(page, '摘记')
      const change = await gateOf(open, 'library.change')
      await resizeTo(application, page, 820, height, zoom)
      const status = says(page, SAVING)
      const isToldBeside = async (name: string, edge: 'start' | 'end') => {
        await change.set('hold')
        const save = notes.button(name)
        await save.evaluate((button, block) => button.scrollIntoView({ block }), edge)
        await expect(save).toBeInViewport({ ratio: 1 })
        const before = (await save.boundingBox())!
        await save.click()
        await expect(status).toBeVisible()
        await expect(status).toBeInViewport({ ratio: 1 })
        expect(await save.boundingBox()).toEqual(before)
        // Close to the buttons, and not over them.
        const words = (await status.boundingBox())!
        const row = (await status.locator('xpath=preceding-sibling::*[1]').boundingBox())!
        expect(row.y).toBeLessThanOrEqual(before.y)
        const above = row.y - words.y - words.height
        const gap = Math.max(above, words.y - row.y - row.height)
        expect(gap).toBeGreaterThanOrEqual(0)
        expect(gap).toBeLessThanOrEqual(12)
        // The toolbar of the reader does not cover it.
        const isOnTop = await status.evaluate((element) => {
          const { left, top, width, height } = element.getBoundingClientRect()
          const found = document.elementFromPoint(left + width / 2, top + height / 2)
          return found === element || element.contains(found)
        })
        expect(isOnTop).toBe(true)
        await change.set('open')
        await expect(status).toHaveCount(0)
      }
      for (const edge of ['end', 'start'] as const) {
        await notes.draft.fill(`${DRAFT} ${edge}`)
        await isToldBeside('保存', edge)
        await notes.button('编辑', notes.rows.first()).click()
        await notes.edit.fill(`Edited ${edge}`)
        await isToldBeside('保存修改', edge)
        await expect(notes.edit).toHaveCount(0)
      }
    })
  })

for (const isClosed of [false, true])
  test(`限制：前一次写入没有答复时，后面的标记和摘记都没有发出；${
    isClosed ? '此时关闭窗口先提醒，不保存时丢失' : '答复后都写入一次'
  }`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      const reader = readerOf(page)
      const notes = notesOf(page)
      await openSaved(open)
      await openTab(page, '摘记')
      const change = await gateOf(open, 'library.change')
      await change.set('hold')
      await button(reader, '加入待读').click()
      await expect.poll(async () => (await change.calls()).length).toBe(1)
      // The mark already looks changed, and its request is not sent.
      await button(reader, '取消收藏').click()
      await expect(button(reader, '收藏')).toBeVisible()
      await notes.draft.fill(DRAFT)
      await notes.button('保存').click()
      await expect(says(page, SAVING)).toBeVisible()
      await expect(notes.draft).toHaveValue(DRAFT)
      await expect(notes.rows).toHaveCount(1)
      await expect(says(page, /^(已取消收藏|已保存摘记)/u)).toHaveCount(0)
      expect(await change.calls()).toHaveLength(1)
      expect(marksOf(open)).toMatchObject({ saved: true, queued: false })
      expect(textsOf(open)).toEqual([STORED])
      if (isClosed) {
        await closeAndReturn(open, { notes: true, saving: true })
        await expect(notes.draft).toHaveValue(DRAFT)
        await expect(button(reader, '收藏')).toBeVisible()
        await closeWithoutSaving(open, { notes: true, saving: true })
        await open.application.close()
        expect(marksOf(open)).toMatchObject({ saved: true })
        expect(textsOf(open)).toEqual([STORED])
        return
      }
      await change.set('open')
      await expect(notes.rows).toHaveCount(2)
      await expect(says(page, SAVING)).toHaveCount(0)
      await expect(notes.draft).toHaveValue('')
      await expect.poll(() => marksOf(open)).toMatchObject({ saved: false, queued: true })
      expect(textsOf(open)).toEqual([STORED, DRAFT])
      expect(await change.calls()).toHaveLength(3)
    })
  })
