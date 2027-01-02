import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { capture, resizeTo, unified } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'
import {
  DISCOVER_ID,
  PAPER,
  REPOSITORY,
  CANCELED,
  WRITES,
  listing,
  receipts,
  search,
  openPage,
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
  menuCommands,
  gateOf,
  changeDatabase,
  expectNothingBlocked
} from './support/unifiedWiki'

/** The record of the running application is always in the stage (contract, section 10.1). */
const EMPTY_STAGE = ['session.json']
const stageOf = async (stage: string) => (await readdir(stage, { recursive: true })).sort()
/** A promotion keeps its PDF in a new folder of the stage until it ends; a capture keeps nothing. */
const PREPARED_STAGE = {
  promotion: [
    'session.json',
    expect.stringMatching(/^therss-llm-wiki-promotion-[^/]+$/u),
    expect.stringMatching(/^therss-llm-wiki-promotion-[^/]+\/paper\.pdf$/u)
  ],
  inbox: EMPTY_STAGE
}

test.describe('B6：预览、系统确认、取消和写入', () => {
  for (const kind of ['promotion', 'inbox'] as const)
    test(`B6 ${WRITES[kind].title}：两种取消都不改变知识库，同意后只写入预览中的路径`, async () => {
      await withTrial(async (open) => {
        const { page, trial } = open
        await search(open)
        const before = await listing(trial.vault)
        expect(await stageOf(trial.stage)).toEqual(EMPTY_STAGE)

        const dialog = await openWrite(page, kind)
        if (kind === 'promotion') {
          await expect(dialog).toContainText(
            '准备预览会下载全文，并运行本机 Codex，可能产生费用。这一步不写入知识库。'
          )
          expect((await open.control('calls')).pdf).toBeUndefined()
          await button(dialog, '准备预览').click()
        }
        await expect(heading(page, '将写入知识库的内容')).toBeFocused()
        await expect(dialog).toContainText(WRITES[kind].item.title)
        expect(await stageOf(trial.stage)).toEqual(PREPARED_STAGE[kind])
        const facts = {
          promotion: {
            目标: ['知识库'],
            等级: ['L2'],
            选择原因: ['【模拟】固定的归类理由，没有读取论文。'],
            PDF: [expect.stringMatching(/^3 页，\d+ 字节$/u)],
            来源: null,
            类型: null,
            地址: null,
            证据范围: ['笔记依据在本机核对过的全文 PDF。作者报告的结果没有经过复现。']
          },
          inbox: {
            目标: ['知识库的 Inbox'],
            等级: null,
            选择原因: null,
            PDF: null,
            来源: ['GitHub'],
            类型: ['代码仓库'],
            地址: [REPOSITORY.url],
            证据范围: [
              '只写入检索得到的信息和简介，作为未处理的 Inbox 条目。内容没有核对，也没有审查代码。'
            ]
          }
        }[kind]
        for (const [name, lines] of Object.entries(facts))
          expect(await factOf(dialog, name), name).toEqual(lines)
        if (kind === 'promotion') await expect(dialog).toContainText('arXiv 2601.00001v2')
        expect(await factOf(dialog, '失效时间')).toEqual([
          expect.stringMatching(/^\d+月\d+日 \d\d:\d\d$/u)
        ])
        const intended = (await factOf(dialog, '将创建或修改的路径'))!
        expect(intended.length).toBeGreaterThan(2)
        // The checksums and the number of the preview are closed at first.
        const technical = dialog.locator('details')
        await expect(technical).not.toHaveAttribute('open')
        await technical.locator('summary').click()
        await expect(technical).toContainText('来源校验值')
        await expect(technical).toContainText('预览编号')
        await expect(technical.getByText(/^[0-9a-f]{64}$/u).first()).toBeVisible()

        // 1. Canceled in the preview: the system was not asked.
        await button(dialog, '取消').click()
        await expect(dialog).toHaveCount(0)
        await expect(snackbar(page, CANCELED)).toBeVisible()
        expect(await open.dialogs()).toEqual([])
        // The dialog closes before the main process has ended the preview.
        await expect.poll(() => receipts(open, kind).at(-1)?.status).toBe('skipped')
        await expect.poll(() => stageOf(trial.stage)).toEqual(EMPTY_STAGE)
        expect(await listing(trial.vault)).toEqual(before)

        // 2. Canceled in the message of the system.
        await openPreview(page, kind)
        await button(dialog, '写入知识库…').click()
        await expect(heading(page, CANCELED)).toBeFocused()
        await expect(button(dialog, '写入知识库…')).toHaveCount(0)
        expect(await listing(trial.vault)).toEqual(before)
        expect(await open.dialogs()).toEqual([
          expect.objectContaining({
            title: WRITES[kind].systemTitle,
            buttons: ['取消', '写入知识库'],
            cancelId: 0,
            defaultId: 0
          })
        ])
        expect(receipts(open, kind).map(({ status }) => status)).toEqual(['skipped', 'skipped'])
        expect(await stageOf(trial.stage)).toEqual(EMPTY_STAGE)
        await button(dialog, '关闭').last().click()

        // 3. Agreed. A canceled result is not shown again.
        await open.answerDialogs(1)
        await openPreview(page, kind)
        const previewed = (await factOf(dialog, '将创建或修改的路径'))!
        expect(await stageOf(trial.stage)).toEqual(PREPARED_STAGE[kind])
        await button(dialog, '写入知识库…').click()
        await expect(heading(page, '已写入知识库')).toBeFocused()
        await expect.poll(() => stageOf(trial.stage)).toEqual(EMPTY_STAGE)
        const after = await listing(trial.vault)
        const isFile = (path: string) => after.get(path) !== 'folder'
        const created = [...after.keys()].filter((path) => !before.has(path) && isFile(path))
        const updated = [...after].flatMap(([path, digest]) =>
          before.has(path) && before.get(path) !== digest ? [path] : []
        )
        expect([...before.keys()].filter((path) => !after.has(path))).toEqual([])
        const stored = receipts(open, kind).at(-1)!
        expect(stored.status).toBe('completed')
        expect([...stored.created].sort()).toEqual(created.sort())
        expect([...stored.updated].sort()).toEqual(updated.sort())
        expect(await factOf(dialog, '已创建')).toEqual(stored.created)
        expect(await factOf(dialog, '已修改')).toEqual(stored.updated)
        for (const path of [...created, ...updated]) expect(previewed).toContain(path)

        // The next time, the dialog starts with this result and prepares nothing by itself.
        await button(dialog, '关闭').last().click()
        await openWrite(page, kind)
        await expect(heading(page, '上次的结果')).toBeVisible()
        await expect(heading(page, '已写入知识库')).toBeVisible()
        await expect(button(dialog, '准备新的预览')).toBeEnabled()
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        expect(receipts(open, kind)).toHaveLength(3)
        await expectNothingBlocked(open)
      })
    })
})

test('C1 在 Obsidian 中打开四种目标，分享只有标题和地址', async () => {
  await withTrial(async (open) => {
    const { page, trial, control } = open
    const ui = unified(page)
    await search(open)
    const before = await listing(trial.vault)
    /** The file of the last address that would have been opened. */
    const target = async () => {
      const detail = (await open.dialogs()).at(-1)?.detail ?? ''
      const url = new URL(detail)
      expect(url.protocol).toBe('obsidian:')
      return url.searchParams.get('path')!
    }
    const openIn = async (count: number) => {
      const entry = entryOf(await openMore(page), '在 Obsidian 中打开')
      await expect(entry).toBeEnabled()
      await entry.click()
      await expect.poll(async () => (await control('opened')).length).toBe(count)
      return target()
    }

    await test.step('分享', async () => {
      await openItem(page, PAPER.title)
      await entryOf(await openMore(page), '分享…').click()
      await expect
        .poll(() => control('shared'))
        .toEqual([{ title: PAPER.title, url: 'https://arxiv.org/abs/2601.00001v2' }])
    })

    await test.step('没有收录的论文写明原因', async () => {
      const entry = entryOf(await openMore(page), '在 Obsidian 中打开')
      await expect(entry).toBeDisabled()
      await expect(entry).toContainText('知识库中没有')
      await page.keyboard.press('Escape')
    })

    let note = ''
    await test.step('收录的论文打开记录中的笔记', async () => {
      await open.answerDialogs(1)
      const dialog = await openPreview(page, 'promotion')
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, '已写入知识库')).toBeVisible()
      await button(dialog, '关闭').last().click()
      note = receipts(open, 'promotion')[0]!.created.find((path) =>
        path.startsWith('Literature/Paper_Notes/L2_Structured/')
      )!
      expect(await openIn(1)).toBe(join(trial.vault, note))
    })

    await test.step('日报论文有笔记时打开笔记，没有时打开这一期报告', async () => {
      await openPage(page, '今日')
      await button(page, '使用这个文件夹').click()
      await expect(ui.title).toHaveText('12月20日')
      await ui.row('Sparse Memory Routing').click()
      const first = await openIn(2)
      expect(first.startsWith(join(trial.vault, 'Literatures/Notes/'))).toBe(true)
      expect(await readFile(first, 'utf8')).toContain('Sparse Memory Routing')

      await ui.row('Quantized Attention').click()
      await expect(ui.reader.getByRole('heading', { level: 1 })).toContainText(
        'Quantized Attention'
      )
      expect(await openIn(3)).toBe(
        join(trial.vault, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json')
      )
    })

    await test.step('关闭 Obsidian 后停用，并写明原因', async () => {
      await page.evaluate(async () => {
        const { settings } = await window.therss!.getReaderConfig!()
        await window.therss!.saveReaderSettings!({ ...settings, obsidian: false })
      })
      await ui.row('Sparse Memory Routing').click()
      const entry = entryOf(await openMore(page), '在 Obsidian 中打开')
      await expect(entry).toBeDisabled()
      await expect(entry).toContainText('Obsidian 跳转已关闭。请在“设置”的“连接”中打开。')
      expect(await control('opened')).toHaveLength(3)
    })

    // Opening and sharing change no file; only the one confirmed write did.
    const { created, updated } = receipts(open, 'promotion')[0]!
    const after = await listing(trial.vault)
    const changed = [...after].filter(
      ([path, digest]) => digest !== 'folder' && before.get(path) !== digest
    )
    expect(changed.map(([path]) => path).sort()).toEqual([...created, ...updated].sort())
    expect([...before.keys()].filter((path) => !after.has(path))).toEqual([])
    await expectNothingBlocked(open)
  })
})

test('准备中关闭甲再打开乙：甲的预览作废；同条重开时 Codex 只运行一次', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await search(open)
    const first = await openWrite(page, 'promotion')
    await control('pause', 'codex')
    await button(first, '准备预览').click()
    await expect(first.getByRole('status')).toContainText('正在准备预览')
    await expect.poll(() => control('waiting', 'codex')).toBe(1)
    await page.keyboard.press('Escape')
    await expect(first).toHaveCount(0)
    await expect(snackbar(page, CANCELED)).toBeVisible()

    // The same item again: it must wait.
    await openWrite(page, 'promotion')
    await expect(first).toContainText('正在结束上一次准备')
    await expect(button(first, '准备预览')).toBeDisabled()
    expect((await control('calls')).codex).toBe(1)
    await page.keyboard.press('Escape')

    // Another item while the preview of the first one is late.
    const second = await openWrite(page, 'inbox')
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    await control('release', 'codex')
    await expect.poll(() => receipts(open, 'promotion').at(-1)?.status).toBe('skipped')
    await expect(second).toContainText(REPOSITORY.title)
    await expect(second).not.toContainText(PAPER.title)
    expect(await factOf(second, '来源')).toEqual(['GitHub'])
    await button(second, '取消').click()

    await openWrite(page, 'promotion')
    await expect(button(first, '准备预览')).toBeEnabled()
    expect((await control('calls')).codex).toBe(1)
    await button(first, '准备预览').click()
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    expect((await control('calls')).codex).toBe(2)
    expect(await open.dialogs()).toEqual([])
  })
})

test('知识库没有登记 Inbox 的写入范围时，写明原因，不能确认，不写入', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    const file = join(trial.vault, 'System/Configs/Automation_Runtime_Scopes.json')
    const registered = await readFile(file, 'utf8')
    const config = JSON.parse(registered) as { automations: Record<string, unknown> }
    expect(config.automations).toHaveProperty('therss-inbox-capture')
    delete config.automations['therss-inbox-capture']
    await writeFile(file, JSON.stringify(config))
    const before = await listing(trial.vault)
    const gate = await gateOf(open, 'confirmLlmWikiInboxCapture')
    // A system message that came anyway would agree to the write.
    await open.answerDialogs(1)
    await search(open)
    const dialog = await openWrite(page, 'inbox')
    await expect(heading(page, '现在不能写入')).toBeVisible()
    expect(await factOf(dialog, '原因')).toEqual([
      expect.stringMatching(/therss-inbox-capture .+ is not registered in System\/Configs/u)
    ])
    await expect(dialog.getByRole('button', { name: /^写入知识库/u })).toHaveCount(0)
    await expect(heading(page, '将写入知识库的内容')).toHaveCount(0)
    // No key starts the write either.
    for (const key of ['Enter', 'Space', 'Meta+Enter']) await page.keyboard.press(key)
    await button(dialog, '关闭').last().click()
    await expect(dialog).toHaveCount(0)
    expect(await gate.calls()).toEqual([])
    expect(await open.dialogs()).toEqual([])
    expect(receipts(open, 'inbox')).toEqual([])
    expect(await listing(trial.vault)).toEqual(before)

    // With the registration again, the same item can be written.
    await writeFile(file, registered)
    await openPreview(page, 'inbox')
    await expect(button(dialog, '写入知识库…')).toBeEnabled()
    await button(dialog, '取消').click()
    await expectNothingBlocked(open)
  })
})

test('确认期间不能操作其他内容，重复点击只写一次', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await search(open)
    const dialog = await openPreview(page, 'promotion')
    await open.answerDialogs(1)
    await control('pause', 'lease')
    await button(dialog, '写入知识库…').evaluate((element) => {
      for (let count = 0; count < 3; count++) (element as HTMLElement).click()
    })
    await expect.poll(() => control('waiting', 'lease')).toBe(1)
    const waits = async () => {
      await expect(dialog).toContainText('请在系统对话框中确认。写入完成前不能关闭。')
      await expect(page.getByRole('heading', { level: 1, name: '发现' })).toBeAttached()
    }
    await waits()
    for (const name of ['取消', '写入知识库…']) await expect(button(dialog, name)).toHaveCount(0)
    // The only control left is the close button of the title, and it does nothing.
    await dialog.getByRole('button').click()
    for (const key of ['Escape', 'Meta+1', 'Meta+3', 'Meta+f', 'Meta+k'])
      await page.keyboard.press(key)
    const pages = ['1', '2', '3', '4', '5'].map((key) => `CommandOrControl+${key}`)
    expect(await menuCommands(open, [...pages, 'CommandOrControl+F'])).toBeGreaterThan(4)
    // Everything behind the dialog is inert, so no click and no focus can reach it.
    const reached = await page.evaluate(() => {
      const behind = document.querySelectorAll<HTMLElement>('.tr-behind-dialog button, input')
      for (const element of behind) element.focus()
      return [...behind].filter((element) => element === document.activeElement).length
    })
    expect(reached).toBe(0)
    await waits()

    await control('release', 'lease')
    await expect(heading(page, '已写入知识库')).toBeVisible()
    expect(receipts(open, 'promotion').map(({ status }) => status)).toEqual(['completed'])
    expect(await open.dialogs()).toHaveLength(1)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
})

test('预览失效后不能确认，可以重新准备', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await page.clock.install()
    await search(open)
    const dialog = await openPreview(page, 'promotion')
    await page.clock.fastForward('31:00')
    await expect(dialog).toContainText('预览已失效，不能写入。')
    await expect(button(dialog, '写入知识库…')).toBeDisabled()
    // The clock of the main process did not change.
    await page.clock.setSystemTime(new Date())
    await button(dialog, '重新准备预览').click()
    await expect(button(dialog, '写入知识库…')).toBeEnabled()
    expect((await control('calls')).codex).toBe(2)
    expect(receipts(open, 'promotion').map(({ status }) => status)).toEqual(['skipped'])
    expect(await open.dialogs()).toEqual([])
  })
})

test('日报论文用本机检索记录提升；没有记录时停用并写明', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const ui = unified(page)
    await search(open)
    await openPage(page, '今日')
    await button(page, '使用这个文件夹').click()
    await ui.row('Quantized Attention').click()
    const missing = entryOf(await openMore(page), '提升到知识库…')
    await expect(missing).toContainText('没有本机检索记录')
    await expect(missing).toBeDisabled()
    await page.keyboard.press('Escape')
    await ui.row('Sparse Memory Routing').click()
    const entry = entryOf(await openMore(page), '提升到知识库…')
    await expect(entry).toBeEnabled()
    await entry.click()
    const dialog = dialogOf(page)
    // The dialog names the local record, with its version.
    await expect(dialog).toContainText('arXiv 2601.00001v2')
    await button(dialog, '准备预览').click()
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    await button(dialog, '取消').click()
  })
})

const LONG_TITLE = `${'A very long title about edge intelligence '.repeat(6)}${'x'.repeat(160)}`

const LONG_PAPER = {
  ...REPOSITORY,
  id: PAPER.id,
  source: 'arxiv',
  kind: 'paper',
  externalId: '2601.00001v2',
  title: LONG_TITLE,
  url: 'https://arxiv.org/abs/2601.00001v2',
  language: null,
  stars: null
}

test.describe('布局', () => {
  test('很长的标题、窄窗口、放大和键盘：没有横向滚动，按钮一直可见', async () => {
    await withTrial(async (open) => {
      const { application, page } = open
      const item = {
        ...REPOSITORY,
        title: LONG_TITLE,
        url: `https://example.org/${'path'.repeat(60)}`
      }
      await open.control('answer', 'source:github', { value: [item] })
      await page.evaluate(
        (id) =>
          window.therss!.searchDiscover(
            { intent: 'edge intelligence', sources: ['github'], runner: 'model-provider' },
            id
          ),
        DISCOVER_ID
      )
      await openPage(page, '发现')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await openItem(page, LONG_TITLE)
      await entryOf(await openMore(page), '采集到知识库 Inbox…').click()
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      const dialog = dialogOf(page)
      for (const zoom of [1, 1.5]) {
        await resizeTo(application, page, 820, 600, zoom)
        if (zoom === 1) await dialog.locator('summary').click()
        expect(
          await page.evaluate(() =>
            [...document.querySelectorAll('html, .tr-dialog, .tr-dialog-content')].map(
              (element) => element.scrollWidth <= element.clientWidth
            )
          )
        ).toEqual([true, true, true])
        for (const edge of [0, 100_000]) {
          await dialog
            .locator('.tr-dialog-content')
            .evaluate((element, top) => (element.scrollTop = top), edge)
          for (const name of ['取消', '写入知识库…'])
            await expect(button(dialog, name)).toBeInViewport({ ratio: 1 })
        }
        // At the end, the row of buttons covers no content and leaves no empty space below it.
        expect(
          await dialog.evaluate((box) => {
            const edge = (selector: string) => box.querySelector(selector)!.getBoundingClientRect()
            const actions = edge('.tr-wiki-actions')
            const isBelow = actions.top >= edge('.tr-wiki-step').bottom
            // In whole pixels of the screen: a scroll position cannot be between two of them.
            const space = Math.abs(box.getBoundingClientRect().bottom - actions.bottom)
            return { isBelow, gap: Math.floor(space * devicePixelRatio) }
          })
        ).toEqual({ isBelow: true, gap: 0 })
      }
      // By the keyboard only: the last button is reached and the dialog closes.
      await button(dialog, '取消').focus()
      await page.keyboard.press('Tab')
      await expect(button(dialog, '写入知识库…')).toBeFocused()
      await page.keyboard.press('Tab')
      expect(await dialog.evaluate((box) => box.contains(document.activeElement))).toBe(true)
      await button(dialog, '取消').focus()
      await page.keyboard.press('Enter')
      await expect(dialog).toHaveCount(0)
      await expect(button(unified(page).reader, '更多')).toBeFocused()
    })
  })

  test('N1 四种状态：费用提示和开始准备的按钮始终同时可见', async () => {
    test.setTimeout(90_000)
    await withTrial(async (open) => {
      const { application, page } = open
      await page.clock.install()
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await search(open, [LONG_PAPER])
      await openItem(page, LONG_TITLE)
      const dialog = dialogOf(page)
      let last: Buffer | undefined
      const expectCost = async (state: string, name: string) => {
        await expect(dialog).toContainText(LONG_TITLE)
        for (const zoom of [1, 1.5]) {
          await resizeTo(application, page, 820, 600, zoom)
          const content = dialog.locator('.tr-dialog-content')
          for (const edge of [100_000, 0]) {
            await content.evaluate((element, top) => (element.scrollTop = top), edge)
            await expect(dialog.getByText(/可能产生费用/u)).toBeInViewport({ ratio: 1 })
            await expect(button(dialog, name)).toBeInViewport({ ratio: 1 })
          }
          expect(
            await content.evaluate((element) => element.scrollWidth <= element.clientWidth)
          ).toBe(true)
        }
        const path = test.info().outputPath(`cost-${state}-820-150.png`)
        last = await capture(application, page, path, last)
      }

      const previews = await gateOf(open, 'previewLlmWikiPromotion')
      await previews.set('refuse')
      await entryOf(await openMore(page), '提升到知识库…').click()
      await expect(button(dialog, '准备预览')).toBeEnabled()
      await expectCost('first', '准备预览')
      await button(dialog, '准备预览').click()
      await expect(heading(page, '没有准备好预览')).toBeVisible()
      await expectCost('retry', '重试')
      await previews.set('open')
      await button(dialog, '重试').click()
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      await expect(dialog.getByText(/可能产生费用/u)).toHaveCount(0)
      await page.clock.fastForward('31:00')
      await expect(dialog).toContainText('预览已失效，不能写入。')
      await expectCost('expired', '重新准备预览')
      await page.clock.setSystemTime(new Date())
      await button(dialog, '重新准备预览').click()
      await open.answerDialogs(1)
      await expect(button(dialog, '写入知识库…')).toBeEnabled()
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, '已写入知识库')).toBeVisible()
      await button(dialog, '关闭').last().click()
      await entryOf(await openMore(page), '提升到知识库…').click()
      await expect(heading(page, '上次的结果')).toBeVisible()
      await expectCost('previous', '准备新的预览')
    })
  })

  test('N8 上次的结果不能确认：提示一直在按钮旁，正文仍可滚动', async () => {
    test.setTimeout(90_000)
    await withTrial(async (open) => {
      const { application, page } = open
      await page.clock.install()
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await search(open, [LONG_PAPER])
      await openItem(page, LONG_TITLE)
      const dialog = dialogOf(page)
      await entryOf(await openMore(page), '提升到知识库…').click()
      await button(dialog, '准备预览').click()
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      await button(dialog, '取消').click()
      await expect.poll(() => receipts(open, 'promotion').length).toBe(1)
      // Now the last write looks as if it was started and never ended.
      changeDatabase(
        open,
        `UPDATE llm_wiki_promotion_receipt SET id = 'running:test', status = 'running',
         evidence_tier = 'pending', completed_at = NULL`
      )

      let last: Buffer | undefined
      const expectReminder = async (state: string, names: readonly string[], hasCost: boolean) => {
        const reminder = dialog.getByText('不能确认上次的结果。写入前请先检查知识库。')
        const cost = dialog.getByText(/可能产生费用/u)
        await expect(cost).toHaveCount(hasCost ? 1 : 0)
        const together = [
          reminder,
          ...(hasCost ? [cost] : []),
          ...names.map((name) => button(dialog, name))
        ]
        const content = dialog.locator('.tr-dialog-content')
        for (const zoom of [1, 1.5]) {
          await resizeTo(application, page, 820, 600, zoom)
          for (const edge of [100_000, 0]) {
            await content.evaluate((element, top) => (element.scrollTop = top), edge)
            for (const one of together) await expect(one).toBeInViewport({ ratio: 1 })
          }
          const room = await content.evaluate((element) => {
            const actions = element.querySelector('.tr-wiki-actions')!.getBoundingClientRect()
            const lines = [...element.querySelectorAll('.tr-wiki-actions > *')].map((line) =>
              line.getBoundingClientRect()
            )
            element.scrollTop = 40
            const scrolled = element.scrollTop
            element.scrollTop = 0
            return {
              text: actions.top - element.getBoundingClientRect().top,
              scrolled,
              isWide: element.scrollWidth > element.clientWidth,
              isCovered: lines.some((one, index) =>
                lines
                  .slice(index + 1)
                  .some(
                    (other) =>
                      one.bottom > other.top &&
                      one.right > other.left &&
                      one.top < other.bottom &&
                      one.left < other.right
                  )
              )
            }
          })
          // At least three lines of the content stay readable above the buttons.
          expect(room.text).toBeGreaterThan(72)
          expect(room).toMatchObject({ isWide: false, isCovered: false })
          if (zoom === 1.5) expect(room.scrolled).toBe(40)
        }
        const path = test.info().outputPath(`reminder-${state}-820-150.png`)
        last = await capture(application, page, path, last)
      }

      await entryOf(await openMore(page), '提升到知识库…').click()
      await expect(heading(page, '上次的结果')).toBeVisible()
      await expectReminder('previous', ['关闭', '准备新的预览'], true)
      await button(dialog, '准备新的预览').click()
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      await expectReminder('preview', ['取消', '写入知识库…'], false)
      await page.clock.fastForward('31:00')
      await expect(dialog).toContainText('预览已失效，不能写入。')
      await expectReminder('expired', ['取消', '重新准备预览', '写入知识库…'], true)
    })
  })

  test('截图：1360 和 820 宽，浅色和深色', async () => {
    test.setTimeout(90_000)
    await withTrial(async (open) => {
      const { application, page } = open
      await search(open)
      await open.answerDialogs(1)
      let last: Buffer | undefined
      const shoot = async (name: string) => {
        for (const width of [1360, 820]) {
          await resizeTo(application, page, width, width === 820 ? 600 : 860)
          for (const theme of ['light', 'dark'] as const) {
            await application.evaluate(({ nativeTheme }, source) => {
              nativeTheme.themeSource = source
            }, theme)
            const path = test.info().outputPath(`${name}-${width}-${theme}.png`)
            last = await capture(application, page, path, last)
          }
        }
      }
      await openItem(page, PAPER.title)
      const menu = await openMore(page)
      await expect(entryOf(menu, '在 Obsidian 中打开')).toContainText('知识库中没有')
      await shoot('menu')
      await entryOf(menu, '提升到知识库…').click()
      const dialog = dialogOf(page)
      await expect(button(dialog, '准备预览')).toBeVisible()
      await shoot('start')
      await button(dialog, '准备预览').click()
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      await shoot('preview')
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, '已写入知识库')).toBeVisible()
      await shoot('written')
      await button(dialog, '关闭').last().click()
      // In a narrow window the reader covers the list.
      await page.keyboard.press('Escape')
      await openWrite(page, 'inbox')
      await expect(heading(page, '将写入知识库的内容')).toBeVisible()
      await shoot('inbox')
    })
  })
})
