import { expect, test } from '@playwright/test'
import { unified } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'
import {
  PAPER,
  CANCELED,
  WRITES,
  listing,
  changeDatabase,
  receipts,
  search,
  dialogOf,
  button,
  heading,
  openItem,
  openMore,
  entryOf,
  openWrite,
  openPreview,
  factOf,
  snackbar,
  gateOf,
  shiftClock
} from './support/unifiedWiki'

test('不能写入的预览没有确认按钮，写入没有全部完成时不显示为成功', async () => {
  await withTrial(async (open) => {
    const { page, trial, control } = open
    await search(open)
    const before = await listing(trial.vault)
    await control('answer', 'codex-available', { value: false })
    const dialog = await openWrite(page, 'promotion')
    await button(dialog, '准备预览').click()
    await expect(heading(page, '现在不能写入')).toBeFocused()
    expect(await factOf(dialog, '原因')).toEqual(['Codex CLI was not found'])
    await expect(button(dialog, '写入知识库…')).toHaveCount(0)
    await button(dialog, '关闭').last().click()
    // A preview without a number was not canceled either: that would leave a receipt.
    expect(receipts(open, 'promotion')).toEqual([])
    expect(await listing(trial.vault)).toEqual(before)

    await openPreview(page, 'promotion')
    await open.answerDialogs(1)
    const lease = (await control('calls')).lease ?? 0
    await control('answer', 'lease', { value: { status: 'rejected' } }, lease + 2)
    await button(dialog, '写入知识库…').click()
    await expect(heading(page, '写入没有全部完成')).toBeFocused()
    await expect(dialog).not.toContainText('已写入知识库')
    const stored = receipts(open, 'promotion').at(-1)!
    expect(stored.status).toBe('partial')
    expect(await factOf(dialog, '已创建')).toEqual(stored.created)
    expect((await factOf(dialog, '原因'))!.length).toBeGreaterThan(1)
  })
})

const UNKNOWN = '没有得到写入结果，不能确认是否写入文件。请先检查知识库。'
const WRITTEN = '已写入知识库'

test('确认报错时写明不能确认，并重新检查状态；没有检索编号时不发送这一项', async () => {
  await withTrial(async (open) => {
    const { page } = open
    await search(open)
    const sessionId = await page.evaluate(
      async () => (await window.therss!.getLatestDiscover())!.id
    )
    const previews = await gateOf(open, 'previewLlmWikiPromotion')
    const confirms = await gateOf(open, 'confirmLlmWikiPromotion')
    const statuses = await gateOf(open, 'getLlmWikiStatuses')
    const dialog = await openPreview(page, 'promotion')
    expect(await previews.calls()).toEqual([[{ itemId: PAPER.id, sessionId }]])
    const checks = (await statuses.calls()).length
    await confirms.set('refuse')
    await button(dialog, '写入知识库…').click()
    await expect(heading(page, UNKNOWN)).toBeFocused()
    await expect(heading(page, WRITTEN)).toHaveCount(0)
    expect((await factOf(dialog, '预览中的路径'))!.length).toBeGreaterThan(2)
    await expect.poll(async () => (await factOf(dialog, '收录状态'))![0]).toContain('知识库中没有')
    expect(await statuses.calls()).toHaveLength(checks + 1)
    await button(dialog, '重新检查').click()
    await expect(dialog).toContainText('仍然没有得到写入结果。也可以关闭后重新打开查看。')
    await expect.poll(async () => (await statuses.calls()).length).toBe(checks + 2)
    await expect(heading(page, UNKNOWN)).toBeVisible()
    await expect(heading(page, WRITTEN)).toHaveCount(0)
    // Nothing is tried again by itself.
    expect(await confirms.calls()).toHaveLength(1)
    await button(dialog, '关闭').last().click()

    // A saved item is written from its own record, without the number of a search.
    await button(unified(page).reader, '收藏').click()
    await expect(button(unified(page).reader, '取消收藏')).toBeVisible()
    await entryOf(await openMore(page), '提升到知识库…').click()
    await button(dialog, '准备预览').click()
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    expect((await previews.calls()).at(-1)).toEqual([{ itemId: PAPER.id }])
  })
})

test('R1 提升：旧的准备结束前不显示更早的回执，也不能准备', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await search(open)
    // An earlier write that did not end well.
    await open.answerDialogs(1)
    const dialog = await openPreview(page, 'promotion')
    const lease = (await control('calls')).lease ?? 0
    await control('answer', 'lease', { value: { status: 'rejected' } }, lease + 2)
    await button(dialog, '写入知识库…').click()
    await expect(heading(page, '写入没有全部完成')).toBeVisible()
    await button(dialog, '关闭').last().click()

    await openWrite(page, 'promotion')
    await expect(heading(page, '写入没有全部完成')).toBeVisible()
    await control('pause', 'codex')
    await button(dialog, '准备新的预览').click()
    await expect.poll(() => control('waiting', 'codex')).toBe(1)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    const latest = await gateOf(open, 'getLatestLlmWikiPromotion')
    await openWrite(page, 'promotion')
    await expect(dialog).toContainText('正在结束上一次准备')
    await expect(button(dialog, '准备预览')).toBeDisabled()
    await expect(dialog).not.toContainText('写入没有全部完成')
    expect(await latest.calls()).toEqual([])

    // The old preparation has ended, but its result is not read yet.
    await latest.set('hold')
    await control('release', 'codex')
    await expect.poll(async () => (await latest.calls()).length).toBe(1)
    expect(receipts(open, 'promotion').map(({ status }) => status)).toEqual(['partial', 'skipped'])
    await expect(button(dialog, '准备预览')).toBeDisabled()
    await latest.set('open')
    await expect(button(dialog, '准备预览')).toBeEnabled()
    await expect(dialog).not.toContainText('写入没有全部完成')
    expect(await latest.calls()).toHaveLength(1)
  })
})

test('R1 Inbox：旧的准备结束后读取回执，只自动准备一次', async () => {
  await withTrial(async (open) => {
    const { page } = open
    await search(open)
    const previews = await gateOf(open, 'previewLlmWikiInboxCapture')
    const latest = await gateOf(open, 'getLatestLlmWikiInboxCapture')
    await previews.set('hold')
    const dialog = await openWrite(page, 'inbox')
    await expect.poll(async () => (await previews.calls()).length).toBe(1)
    await page.keyboard.press('Escape')
    await openWrite(page, 'inbox')
    await expect(dialog).toContainText('正在结束上一次准备')
    expect(await latest.calls()).toHaveLength(1)
    expect(await previews.calls()).toHaveLength(1)
    await previews.set('open')
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    expect(await latest.calls()).toHaveLength(2)
    expect(await previews.calls()).toHaveLength(2)
    expect(receipts(open, 'inbox').map(({ status }) => status)).toEqual(['skipped'])
  })
})

for (const kind of ['promotion', 'inbox'] as const)
  test(`R2 ${WRITES[kind].title}：只有未结束的回执时写明不能确认，可以重新检查`, async () => {
    await withTrial(async (open) => {
      const { page, trial } = open
      const { table } = WRITES[kind]
      await search(open)
      await open.answerDialogs(1)
      const before = await listing(trial.vault)
      const dialog = await openPreview(page, kind)
      // The files are written, but the final receipt cannot be saved.
      changeDatabase(
        open,
        `CREATE TRIGGER lost BEFORE INSERT ON ${table} WHEN NEW.status <> 'running'
         BEGIN SELECT RAISE(ABORT, 'lost by the test'); END`
      )
      await button(dialog, '写入知识库…').click()
      // The main process says so in its answer, but its database only knows a started write.
      await expect(heading(page, '写入没有全部完成')).toBeFocused()
      expect((await listing(trial.vault)).size).toBeGreaterThan(before.size)
      expect(receipts(open, kind)).toEqual([])
      await button(dialog, '关闭').last().click()

      const previews = await gateOf(
        open,
        kind === 'promotion' ? 'previewLlmWikiPromotion' : 'previewLlmWikiInboxCapture'
      )
      await openWrite(page, kind)
      await expect(heading(page, '上次的结果')).toBeVisible()
      await expect(heading(page, UNKNOWN)).toBeVisible()
      await expect(dialog).not.toContainText('没有完成写入')
      // No path is guessed, and nothing is prepared by itself.
      for (const name of ['已创建', '已修改', '预览中的路径'])
        expect(await factOf(dialog, name)).toBeNull()
      await button(dialog, '重新检查').click()
      await expect(dialog).toContainText('仍然没有得到写入结果。也可以关闭后重新打开查看。')
      await expect(button(dialog, '准备新的预览')).toBeEnabled()
      expect(await previews.calls()).toEqual([])
    })
  })

test('R4 重新检查不把更早的回执当成这次的结果，也能找回丢失的成功回复', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    await search(open)
    await open.answerDialogs(1)
    // The clock was one day ahead, so the first receipt looks newer than every later write.
    await shiftClock(open, 24 * 3_600_000)
    const dialog = await openPreview(page, 'inbox')
    await button(dialog, '写入知识库…').click()
    await expect(heading(page, WRITTEN)).toBeVisible()
    await button(dialog, '关闭').last().click()
    await shiftClock(open, 0)
    const before = await listing(trial.vault)
    const [first] = receipts(open, 'inbox')

    const confirms = await gateOf(open, 'confirmLlmWikiInboxCapture')
    const latest = await gateOf(open, 'getLatestLlmWikiInboxCapture')
    const writeAgain = async () => {
      await openWrite(page, 'inbox')
      await expect(heading(page, '上次的结果')).toBeVisible()
      await expect(heading(page, WRITTEN)).toBeVisible()
      await button(dialog, '准备新的预览').click()
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      const previewed = (await factOf(dialog, '将创建或修改的路径'))!
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, UNKNOWN)).toBeFocused()
      await expect(heading(page, WRITTEN)).toHaveCount(0)
      return previewed
    }

    await test.step('确认被拒绝：重新检查后仍不能确认', async () => {
      await confirms.set('refuse')
      await writeAgain()
      const reads = (await latest.calls()).length
      await button(dialog, '重新检查').click()
      await expect(dialog).toContainText('仍然没有得到写入结果。也可以关闭后重新打开查看。')
      expect(await latest.calls()).toHaveLength(reads + 1)
      await expect(heading(page, UNKNOWN)).toBeVisible()
      await expect(heading(page, WRITTEN)).toHaveCount(0)
      expect(receipts(open, 'inbox')).toEqual([first])
      expect(await listing(trial.vault)).toEqual(before)
      await button(dialog, '关闭').last().click()
    })

    await test.step('已写入，但回复丢失：重新检查后显示这次的结果', async () => {
      await confirms.set('lose')
      const previewed = await writeAgain()
      await button(dialog, '重新检查').click()
      await expect(heading(page, WRITTEN)).toBeFocused()
      await expect(heading(page, UNKNOWN)).toHaveCount(0)
      const stored = receipts(open, 'inbox')
      expect(stored.map(({ status }) => status)).toEqual(['completed', 'completed'])
      expect(await factOf(dialog, '已创建')).toEqual(stored[1]!.created)
      expect(stored[1]!.created).not.toEqual(first!.created)
      for (const path of stored[1]!.created) expect(previewed).toContain(path)
      expect(await confirms.calls()).toHaveLength(2)
    })
  })
})

test('R3 标题以实际预览的记录为准；版本已改变时不准备', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await search(open)
    await openItem(page, PAPER.title)
    await button(unified(page).reader, '收藏').click()
    await expect(button(unified(page).reader, '取消收藏')).toBeVisible()
    const previews = await gateOf(open, 'previewLlmWikiPromotion')
    const dialog = dialogOf(page)
    await entryOf(await openMore(page), '提升到知识库…').click()
    const stored = '【模拟】The Title That Is Really Written'
    changeDatabase(open, `UPDATE discovery_item SET title = '${stored}' WHERE id = '${PAPER.id}'`)
    await button(dialog, '准备预览').click()
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    await expect(dialog).toContainText(stored)
    await expect(dialog).not.toContainText(PAPER.title)
    await button(dialog, '取消').click()

    const { codex } = await control('calls')
    await entryOf(await openMore(page), '提升到知识库…').click()
    await expect(button(dialog, '准备预览')).toBeEnabled()
    changeDatabase(
      open,
      `UPDATE discovery_item SET url = replace(url, 'v2', 'v3') WHERE id = '${PAPER.id}'`
    )
    await button(dialog, '准备预览').click()
    await expect(heading(page, '没有准备好预览')).toBeFocused()
    await expect(dialog).toContainText('请关闭后重新打开，核对后再准备预览。')
    await expect(button(dialog, '重试')).toHaveCount(0)
    expect(await previews.calls()).toHaveLength(1)
    expect((await control('calls')).codex).toBe(codex)
  })
})

test('N3 读取上次的结果时取消，也显示已取消', async () => {
  await withTrial(async (open) => {
    const { page } = open
    await search(open)
    const latest = await gateOf(open, 'getLatestLlmWikiPromotion')
    await latest.set('hold')
    const dialog = await openWrite(page, 'promotion')
    await expect(dialog).toContainText('正在读取上次的结果')
    await button(dialog, '取消').click()
    await expect(dialog).toHaveCount(0)
    await expect(snackbar(page, CANCELED)).toBeVisible()
    await latest.set('open')
    expect(receipts(open, 'promotion')).toEqual([])
  })
})
