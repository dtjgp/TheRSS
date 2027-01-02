import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { arxivKey, libraryNotes } from './support/unifiedLibrary'
import { launchDesktop, withTemporaryDirectory } from './support/unifiedApp'
import {
  closeAndReturn,
  closeWithoutSaving,
  isFrozen,
  leaves,
  NOTHING,
  requestClose
} from './support/unifiedClosing'
import { menuCommand } from './support/unifiedMenu'
import { notesOf } from './support/unifiedDetail'
import { unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import {
  button,
  dialogOf,
  gateOf,
  menuCommands,
  openPage,
  openPreview,
  receipts,
  search
} from './support/unifiedWiki'

/**
 * Closing and quitting with something that is not saved, the ends of the zoom, and the help.
 * Contract: M4_CONTRACT.md, sections 7, 8 and 10. No test shows a real question of the system.
 */

const PAPER = { id: '2601.00001', title: 'Sparse Memory Routing' }
const DRAFT = 'An idea that is not saved'
const textsOf = ({ trial }: OpenTrial) =>
  libraryNotes(trial.profile, arxivKey(PAPER.id)).map(({ text }) => text)

/** The notes of a paper of today, with a text in the draft and the caret in the middle of it. */
async function writeDraft(open: OpenTrial) {
  const { page } = open
  await button(page, '使用这个文件夹').click()
  await openPage(page, '今日')
  await unified(page).row(PAPER.title).click()
  await unified(page).reader.getByRole('tab', { name: /^摘记/u }).click()
  const notes = notesOf(page)
  await notes.draft.fill(DRAFT)
  await notes.draft.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(3, 7))
  return notes
}
const selectionOf = (page: Page) =>
  page.evaluate(() => {
    const field = document.activeElement as HTMLTextAreaElement
    return [field.value, field.selectionStart, field.selectionEnd]
  })
const quit = ({ application }: OpenTrial) =>
  application.evaluate(({ app }) => {
    // The answer to this call must leave before the process ends.
    setTimeout(() => app.quit(), 50)
  })
/** Ends by itself, and with the normal code. Playwright forgets the process of an ended application. */
const hasEnded = (child: ReturnType<OpenTrial['application']['process']>) =>
  expect.poll(() => child.signalCode ?? child.exitCode, { timeout: 15_000 }).toBe(0)

test('Q1 没有未保存的内容时直接关闭，不提醒', async () => {
  await withTrial(async (open) => {
    await button(open.page, '使用这个文件夹').click()
    const closed = open.page.waitForEvent('close')
    await requestClose(open)
    await closed
    expect(await leaves(open)).toEqual([])
  })
})

test('Q1 有摘记草稿时先提醒；返回后内容、选区和焦点不变，再次关闭时仍提醒', async () => {
  await withTrial(async (open) => {
    const notes = await writeDraft(open)
    for (let count = 0; count < 2; count++) {
      await closeAndReturn(open, { notes: true })
      expect(await selectionOf(open.page)).toEqual([DRAFT, 3, 7])
    }
    // The page works again, also with the keyboard.
    await open.page.keyboard.type('!')
    await expect(notes.draft).toHaveValue('An ! that is not saved')
    await closeWithoutSaving(open, { notes: true })
    expect(textsOf(open)).toEqual([])
  })
})

test('Q1 对话框失败时留在页面；没有答复的页面在 2 秒后直接关闭', async () => {
  await withTrial(async (open) => {
    await writeDraft(open)
    await open.control('answer', 'leave', { error: 'No dialog' })
    await requestClose(open)
    await expect.poll(() => leaves(open)).toHaveLength(1)
    await expect.poll(() => isFrozen(open)).toBe(false)
    expect(await selectionOf(open.page)).toEqual([DRAFT, 3, 7])

    await open.application.evaluate(({ ipcMain }) => {
      ipcMain.removeAllListeners('unified:answer-leave')
    })
    const closed = open.page.waitForEvent('close')
    await requestClose(open)
    await closed
    expect(await leaves(open)).toHaveLength(1)
  })
})

for (const [name, isRefused, expected] of [
  ['在 2 秒内完成时不提醒，内容已写入', false, []],
  ['在 2 秒内失败时提醒摘记', true, [{ kind: 'close', ...NOTHING, notes: true }]]
] as const)
  test(`Q1 关闭时正在保存：${name}`, async () => {
    await withTrial(async (open) => {
      const notes = await writeDraft(open)
      // The first gate stands behind the second one, which holds the request.
      if (isRefused) await (await gateOf(open, 'library.change', DRAFT)).set('refuse')
      const change = await gateOf(open, 'library.change', DRAFT)
      await change.set('hold')
      await notes.button('保存').click()
      await expect.poll(async () => (await change.calls()).length).toBe(1)
      const closed = open.page.waitForEvent('close')
      await requestClose(open)
      await expect.poll(() => isFrozen(open)).toBe(true)
      expect(await leaves(open)).toEqual([])
      await change.set('open')
      await closed
      expect(await leaves(open)).toEqual(expected)
      expect(textsOf(open)).toEqual(isRefused ? [] : [DRAFT])
    })
  })

test('Q1 等待保存和询问期间：撤销、切页、分析和页面快捷键都不起作用，返回后内容仍在', async () => {
  await withTrial(async (open) => {
    const { page, application } = open
    const notes = await writeDraft(open)
    const change = await gateOf(open, 'library.change')
    const undo = await gateOf(open, 'library.undo')
    const analyze = await gateOf(open, 'analyzeItem')
    await change.set('hold')
    await notes.button('保存').click()
    await expect.poll(async () => (await change.calls()).length).toBe(1)
    await notes.draft.focus()
    await open.control('pause', 'leave')
    await open.control('answer', 'leave', { value: false })
    await requestClose(open)
    await expect.poll(() => isFrozen(open)).toBe(true)
    const use = async () => {
      for (const label of ['撤销', '发现', '分析', '收藏或取消收藏', '不感兴趣', '查找'])
        await menuCommand(application, label)
      for (const key of ['Meta+k', 'Escape', 'Enter', 'x', 'Backspace', 'Meta+v'])
        await page.keyboard.press(key)
    }
    await use()
    await expect.poll(() => open.control('waiting', 'leave')).toBe(1)
    await use()
    // Another close or quit asks nothing more.
    await requestClose(open)
    expect(await leaves(open)).toEqual([{ kind: 'close', ...NOTHING, notes: true, saving: true }])
    await open.control('release', 'leave')
    await expect.poll(() => isFrozen(open)).toBe(false)
    expect(await change.calls()).toHaveLength(1)
    expect([await undo.calls(), await analyze.calls()]).toEqual([[], []])
    await expect(page.getByRole('navigation').getByText('今日')).toBeVisible()
    await expect(notes.draft).toBeFocused()
    await expect(notes.draft).toHaveValue(DRAFT)
    await expect(page.getByRole('listbox')).toHaveCount(0)
    // The write goes on and is stored once.
    await change.set('open')
    await expect(notes.rows).toHaveCount(1)
    expect(textsOf(open)).toEqual([DRAFT])
  })
})

test('Q1 关闭的询问中收到退出：确认后退出一次，没有第二次询问', async () => {
  await withTrial(async (open) => {
    const child = open.application.process()
    await writeDraft(open)
    await open.control('pause', 'leave')
    await requestClose(open)
    await expect.poll(() => open.control('waiting', 'leave')).toBe(1)
    await quit(open)
    await expect.poll(() => open.control('waiting', 'leave')).toBe(1)
    expect(await leaves(open)).toHaveLength(1)
    await open.control('release', 'leave')
    await hasEnded(child)
    expect(textsOf(open)).toEqual([])
  })
})

test('Q3 退出时等待已确认的知识库写入，超过 20 秒也不中断；期间不打开新窗口', async () => {
  test.setTimeout(120_000)
  await withTrial(async (open) => {
    const { page, application, control } = open
    const child = application.process()
    await search(open)
    const dialog = await openPreview(page, 'promotion')
    await open.answerDialogs(1)
    await control('pause', 'lease')
    await button(dialog, '写入知识库…').click()
    await expect.poll(() => control('waiting', 'lease')).toBe(1)
    await quit(open)
    await expect.poll(() => leaves(open)).toEqual([{ kind: 'quit', ...NOTHING, saving: true }])
    const windows = () =>
      application.evaluate(({ app, BrowserWindow }) => {
        app.emit('activate')
        return BrowserWindow.getAllWindows().length
      })
    const before = await windows()
    await new Promise((resolve) => setTimeout(resolve, 22_000))
    expect(child.exitCode).toBeNull()
    expect(await windows()).toBeLessThanOrEqual(before)
    expect(await leaves(open)).toHaveLength(1)
    expect(receipts(open, 'promotion')).toEqual([])
    await control('release', 'lease')
    await hasEnded(child)
    expect(receipts(open, 'promotion').map(({ status }) => status)).toEqual(['completed'])
  })
})

test('Q2 缩放每次改变 10%，两端停用，“实际大小”恢复，重新启动后不变', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    const inWindow = async (run: (step: (label?: string) => Promise<unknown>) => Promise<void>) => {
      const application = await launchDesktop(profile, 'unified')
      try {
        await (await application.firstWindow()).waitForLoadState('domcontentloaded')
        await run(async (label) => {
          if (label) await menuCommand(application, label)
          return application.evaluate(({ BrowserWindow, Menu }) => {
            const enabled = (id: string) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled
            const { webContents } = BrowserWindow.getAllWindows()[0]!
            const zoom = Math.round(webContents.getZoomFactor() * 100)
            return [zoom, enabled('zoom-out'), enabled('zoom-in')]
          })
        })
      } finally {
        await application.close()
      }
    }
    await inWindow(async (step) => {
      expect(await step()).toEqual([100, true, true])
      expect(await step('缩小')).toEqual([90, true, true])
      expect(await step('缩小')).toEqual([80, false, true])
      expect(await step('缩小')).toEqual([80, false, true])
    })
    await inWindow(async (step) => {
      expect(await step()).toEqual([80, false, true])
      expect(await step('实际大小')).toEqual([100, true, true])
      for (const zoom of [110, 120, 130, 140])
        expect(await step('放大')).toEqual([zoom, true, true])
      expect(await step('放大')).toEqual([150, true, false])
    })
    await inWindow(async (step) => {
      expect(await step()).toEqual([150, true, false])
      expect(await step('实际大小')).toEqual([100, true, true])
    })
  })
})

test('H1 帮助从菜单和设置打开，内容相同；快捷键与菜单相同；Esc 关闭并恢复焦点', async () => {
  await withTrial(async (open) => {
    const { page, application } = open
    await openPage(page, '今日')
    await menuCommand(application, 'TheRSS 帮助')
    const dialog = dialogOf(page)
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('TheRSS 帮助')
    const text = await dialog.innerText()
    const shown = await dialog
      .locator('dl[data-kind="keys"] > div')
      .evaluateAll((rows) => rows.map((row) => [...row.children].map((one) => one.textContent)))
    const inMenu = await application.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()!
        .items.flatMap((item) => item.submenu?.items ?? [])
        // An entry of the system has the usual keys of the system.
        .filter(({ role, accelerator }) => accelerator && (!role || role === 'close'))
        .map(({ label, accelerator }) => [String(accelerator), label])
    )
    const SIGNS: Readonly<Record<string, string>> = {
      ...{ CommandOrControl: '⌘', Shift: '⇧', Backspace: '⌫', Plus: '+' }
    }
    const keysOf = (accelerator: string) =>
      accelerator
        .split('+')
        .map((key) => SIGNS[key] ?? key)
        .join('')
    const sorted = (entries: readonly (readonly (string | null)[])[]) =>
      entries.map((entry) => entry.join(' ')).sort()
    expect(sorted(shown)).toEqual(sorted(inMenu.map(([keys, label]) => [keysOf(keys!), label!])))
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    await button(page, '设置').click()
    const entry = button(page, '帮助')
    await entry.focus()
    await page.keyboard.press('Enter')
    expect(await dialog.innerText()).toBe(text)
    // Its end can be read without a mouse.
    const isAtEnd = () =>
      dialog
        .locator('.tr-dialog-content')
        .evaluate(
          (box) => box.scrollTop > 0 && box.scrollTop + box.clientHeight + 1 > box.scrollHeight
        )
    expect(await isAtEnd()).toBe(false)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('End')
    await expect.poll(isAtEnd).toBe(true)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(entry).toBeFocused()
    // The help has no page of the network, and nothing was opened.
    expect(await menuCommands(open, ['CommandOrControl+1'])).toBe(1)
    expect(await open.control('opened')).toEqual([])
  })
})
