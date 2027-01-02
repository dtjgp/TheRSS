import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { writeSyntheticReports } from '../scripts/synthetic-reader-reports.mjs'
import { readReportWith } from '../src/core/integrations/reportReader'
import { reportIoFromBinding } from '../src/core/integrations/reportReaderFiles'
import type { SharedReaderSource } from '../src/renderer/src/unified/app/readerSource'
import type { ItemTarget } from '../src/renderer/src/unified/app/triage'
import type { DiscoveryItem } from '../src/shared/discovery'
import type { WorkKey, WorkMark } from '../src/shared/library'
import type { ReportReaderQuery } from '../src/shared/reportReader'
import { workKeyOf } from '../src/shared/library'
import { withParts } from './support/unifiedParts'
import { resizeTo, marksInBothPlaces, unified, withReading } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'

const PAPER = '2601.00001'

test('合成周报有两期，最新一期有三篇论文和两种公式', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'therss-weekly-')))
  try {
    await writeSyntheticReports(root, { weeklyHistory: true })
    const binding: unknown = createRequire(import.meta.url)('../out/native-fsat/therss-fsat.node')
    const read = (query: Partial<ReportReaderQuery>) =>
      readReportWith(reportIoFromBinding(binding), root, { kind: 'weekly', ...query })
    const newest = await read({ arxivId: PAPER, includeDailyReferences: true })
    expect(newest).toMatchObject({
      status: 'completed',
      dates: ['2026-12-26', '2026-12-20'],
      selected: 3,
      note: { status: 'available' }
    })
    expect(newest.papers.map(({ priority, sourceDate }) => [priority, sourceDate])).toEqual([
      ['direct', '2026-12-20'],
      ['adjacent', '2026-12-20'],
      ['unclassified', undefined]
    ])
    expect(newest.body.match(/\$\$[^$]+\$\$/gu)).toHaveLength(1)
    expect(newest.body.replace(/\$\$[^$]+\$\$/gu, '').match(/\$[^$\n]+\$/gu)).toHaveLength(1)
    const last = newest.papers[2]!.arxivId
    expect((await read({ arxivId: last })).note?.status).toBe('available')

    // Without the daily reports the linked note names no paper, and the other date is unknown.
    const alone = await read({})
    expect(alone).toMatchObject({ status: 'partial', selected: 3 })
    expect(alone.papers.map(({ arxivId, sourceDate }) => [arxivId, sourceDate])).toEqual([
      ['2601.00002', undefined],
      [last, undefined]
    ])
    expect((await read({ date: '2026-12-20' })).status).toBe('completed')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** Chooses an entry of the real menu, as its keyboard shortcut does. */
const menuCommand = (application: ElectronApplication, accelerator: string) =>
  application.evaluate(({ Menu }, wanted) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? [])
    items.find((item) => String(item.accelerator) === wanted)!.click()
  }, accelerator)
const undoCommand = (application: ElectronApplication) =>
  menuCommand(application, 'CommandOrControl+Z')

/** What a row or the toolbar does when the user presses a mark of a paper of today. */
const markPaper = async (page: Page, arxivId: string, mark: WorkMark, value: boolean) => {
  await page.waitForFunction(
    (id) => window.unifiedServices!.library.getSnapshot().works.has(`arxiv:${id}` as WorkKey),
    arxivId
  )
  await page.evaluate(
    ([id, name, wanted]) => {
      const { library, today } = window.unifiedServices!
      const { reportTicket, view } = today.getSnapshot()
      if (!reportTicket || view.phase !== 'edition') throw new Error('No edition is shown')
      library.setMark(
        {
          key: `arxiv:${id}` as WorkKey,
          origin: {
            kind: 'report',
            ticket: reportTicket,
            arxivId: id,
            report: 'daily',
            date: view.result.date!
          },
          label: id
        },
        name,
        wanted,
        'user'
      )
    },
    [arxivId, mark, value] as const
  )
}

const visiblePage = (page: Page) => page.locator('.tr-surface:not([hidden])')
const weeklyRow = (page: Page, title: string) =>
  visiblePage(page)
    .getByRole('region', { name: 'Weekly list' })
    .getByRole('button', { name: new RegExp(`^${title}`, 'u') })
const openPage = (page: Page, name: string) =>
  unified(page)
    .navigation.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click()

test.describe('页面框架', () => {
  test('换页后筛选和滚动位置都在，隐藏的页面不能得到焦点，也不响应 Esc', async () => {
    await withReading(
      async ({ application, page }) => {
        const ui = unified(page)
        await resizeTo(application, page, 1360, 700)
        await withParts(page)
        await ui.day('2026年12月17日').click()
        await expect(ui.rows).toHaveCount(30)
        await ui.filter('直接相关').click()
        await ui.scroller.evaluate((element) => (element.scrollTop = 120))
        const position = await ui.scroller.evaluate(({ scrollTop }) => scrollTop)
        expect(position).toBeGreaterThan(0)

        await openPage(page, '周报')
        await expect(weeklyRow(page, 'Sparse Memory Routing')).toBeVisible()
        await expect(ui.list).toHaveCount(0)
        // Nothing in the hidden page takes the focus, by the keyboard or by a script.
        const focusHidden = await page.evaluate(() => {
          const hidden = document.querySelector('.tr-surface[hidden]')!
          for (const element of hidden.querySelectorAll<HTMLElement>('button, h1')) element.focus()
          return hidden.contains(document.activeElement)
        })
        expect(focusHidden).toBe(false)
        for (let count = 0; count < 25; count++) {
          await page.keyboard.press('Tab')
          expect(await page.evaluate(() => !!document.activeElement?.closest('[hidden]'))).toBe(
            false
          )
        }

        await openPage(page, '今日')
        await expect(ui.filter('直接相关')).toHaveAttribute('aria-pressed', 'true')
        expect(await ui.scroller.evaluate(({ scrollTop }) => scrollTop)).toBe(position)

        // Escape leaves the record in front; the paper of the hidden page behind it stays open.
        await ui.row('Example 05').click()
        const paper = ui.reader.getByRole('heading', { level: 1 })
        await expect(paper).toContainText('Example 05')
        await page.evaluate(() =>
          window.unifiedServices!.navigate.openRecord({ kind: 'saved', itemId: 'arxiv:none' })
        )
        await expect(ui.reader).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(paper).toContainText('Example 05')
        await page.keyboard.press('Escape')
        await expect(ui.reader).toHaveCount(0)
        await expect(ui.title).toHaveText('12月17日')
      },
      { longEdition: true, weeklyHistory: true }
    )
  })

  test('从周报的来源日期到日报，再回到原来的论文、标签、位置和按钮', async () => {
    await withReading(
      async ({ application, page }) => {
        const ui = unified(page)
        await resizeTo(application, page, 1360, 700)
        await withParts(page)
        await openPage(page, '周报')
        await weeklyRow(page, 'Sparse Memory Routing').click()
        await expect(ui.reader.getByText('Extended Section 28')).toHaveCount(1)
        const article = ui.reader.locator('.tr-scroll')
        await article.evaluate((element) => (element.scrollTop = 400))
        const source = ui.reader.getByRole('button', { name: '来自 12月20日日报' })
        await source.evaluate((element: HTMLElement) => element.focus({ preventScroll: true }))
        const position = await article.evaluate(({ scrollTop }) => scrollTop)
        expect(position).toBeGreaterThan(0)
        await page.keyboard.press('Enter')

        await expect(ui.title).toHaveText('12月20日')
        await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(
          'Sparse Memory Routing'
        )
        await ui.reader.getByRole('button', { name: '返回周报' }).click()
        await expect(ui.list).toHaveCount(0)
        await expect(source).toBeFocused()
        expect(await article.evaluate(({ scrollTop }) => scrollTop)).toBe(position)

        // Another page chosen in the navigation gives the way back up.
        await source.click()
        await expect(ui.title).toHaveText('12月20日')
        await openPage(page, '资料库')
        await openPage(page, '今日')
        await expect(page.getByRole('button', { name: '返回周报' })).toHaveCount(0)
      },
      { weeklyHistory: true }
    )
  })

  test('离开后窗口跨过列表断点，返回时焦点在看得见的位置', async () => {
    await withReading(
      async ({ application, page }) => {
        const ui = unified(page)
        await resizeTo(application, page, 1360, 700)
        await withParts(page)
        await openPage(page, '周报')
        await weeklyRow(page, 'Sparse Memory Routing').click()
        const paper = ui.reader.getByRole('heading', { level: 1 })
        await expect(paper).toHaveText('Sparse Memory Routing')
        const other = visiblePage(page)
          .getByRole('region', { name: 'Weekly list' })
          .getByRole('listitem')
          .filter({ hasText: 'Quantized Attention' })
        await other.getByRole('button', { name: '来自 12月20日日报' }).click()
        await expect(paper).toHaveText('Quantized Attention')

        await resizeTo(application, page, 820, 600, 1.5)
        const back = ui.reader.getByRole('button', { name: '返回周报' })
        await back.click()
        await expect(paper).toHaveText('Sparse Memory Routing')
        await expect(other).toBeHidden()
        await expect(paper).toBeFocused()

        // The other way round the button of the reader is still there.
        const source = ui.reader.getByRole('button', { name: '来自 12月20日日报' })
        await source.click()
        await expect(ui.reader.getByRole('button', { name: '返回周报' })).toBeVisible()
        await resizeTo(application, page, 1360, 700)
        await back.click()
        await expect(other).toBeVisible()
        await expect(source).toBeFocused()
      },
      { weeklyHistory: true }
    )
  })

  test('对话框留住焦点；不能关闭时 Esc、菜单和消息都不改变它', async () => {
    await withReading(async ({ application, page }) => {
      const ui = unified(page)
      await withParts(page)
      await ui.row('Sparse Memory Routing').focus()
      await page.evaluate(() => {
        const { openDialog } = window.unifiedServices!
        const state = window as unknown as { canClose: boolean }
        state.canClose = false
        openDialog({ label: () => 'Writing', canClose: () => state.canClose, render: () => null })
      })
      const dialog = page.getByRole('dialog', { name: 'Writing' })
      await expect(dialog.getByRole('heading')).toBeFocused()
      for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Escape']) {
        await page.keyboard.press(key)
        expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
          true
        )
      }
      await menuCommand(application, 'CommandOrControl+2')
      await expect(dialog).toBeVisible()
      await page.evaluate(() => {
        ;(window as unknown as { canClose: boolean }).canClose = true
      })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(ui.row('Sparse Memory Routing')).toBeFocused()
      await expect(ui.title).toHaveText('12月20日')
    })
  })
})

/** Every entry of the open menu: name, whether it can be used, and the reason below it. */
const menuEntries = (page: Page) =>
  page
    .getByRole('menu')
    .getByRole('menuitem')
    .evaluateAll((items) =>
      items.map((item) => {
        const hint = item.querySelector('small')?.textContent ?? ''
        const name = item.textContent.slice(0, item.textContent.length - hint.length)
        return { name, enabled: !(item as HTMLButtonElement).disabled, hint }
      })
    )
const usable = (name: string) => ({ name, enabled: true, hint: '' })
const PROMOTE = { name: 'Promote', enabled: false, hint: 'Searching' }

test('C12 行的右键菜单只作用于这一行', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    await withParts(page)
    const other = ui.row('Quantized Attention')
    const menu = page.getByRole('menu')
    const entry = (name: string) => menu.getByRole('menuitem', { name, exact: true })
    const marksOf = async (arxivId: string) =>
      (await marksInBothPlaces(application)).find((mark) => mark.arxivId === arxivId)
    await ui.row('Sparse Memory Routing').click()
    await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText('Sparse Memory Routing')
    await expect.poll(() => marksOf(PAPER)).toMatchObject({ read: 1, saved: 0 })

    await other.click({ button: 'right' })
    expect(await menuEntries(page)).toEqual([
      usable('打开'),
      usable('收藏'),
      usable('打开原文'),
      usable('加入待读'),
      usable('加入项目…'),
      usable('标为已读'),
      usable('复制论文编号'),
      { name: 'Plain text', enabled: false, hint: 'Open the paper first' },
      usable('不感兴趣'),
      PROMOTE
    ])
    await entry('标为已读').click()
    await expect(menu).toHaveCount(0)
    await other.click({ button: 'right' })
    await entry('收藏').click()
    await expect.poll(() => marksOf('2601.00002')).toMatchObject({ read: 1, saved: 1 })
    expect(await marksOf(PAPER)).toMatchObject({ read: 1, saved: 0 })
    await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText('Sparse Memory Routing')

    // By the keyboard; afterwards the focus is on the row again.
    await other.focus()
    await page.keyboard.press('Shift+F10')
    await expect(entry('打开')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(other).toBeFocused()

    // The entries after those of the row are the entries of “more”.
    await ui.reader.getByRole('button', { name: '更多' }).click()
    expect(await menuEntries(page)).toEqual([
      usable('加入待读'),
      usable('加入项目…'),
      usable('标为未读'),
      usable('复制论文编号'),
      usable('Plain text'),
      usable('不感兴趣'),
      PROMOTE
    ])
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    // A menu command leaves the page; the menu does not come back with it.
    await page.evaluate(() =>
      window.unifiedServices!.navigate.openRecord({ kind: 'saved', itemId: 'arxiv:none' })
    )
    await page.keyboard.press('Escape')
    await expect(ui.reader).toBeVisible()
    await other.click({ button: 'right' })
    await expect(menu).toBeVisible()
    await menuCommand(application, 'CommandOrControl+4')
    await expect(ui.list).toHaveCount(0)
    await menuCommand(application, 'CommandOrControl+1')
    await expect(ui.list).toBeVisible()
    await expect(menu).toHaveCount(0)
  })
})

test('菜单的论文离开列表后，菜单关闭，不执行任何操作', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    await withParts(page)
    await ui.filter('未读').click()
    await ui.row('Quantized Attention').click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await markPaper(page, '2601.00002', 'read', true)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(ui.title).toBeFocused()
    await expect
      .poll(() => marksInBothPlaces(application))
      .toEqual([{ arxivId: '2601.00002', read: 1, saved: 0 }])
  })
})

test('开关日报时周报重新读取；关闭前的迟到回复不改变显示，已读不重复写入', async () => {
  await withReading(
    async ({ page }) => {
      const ui = unified(page)
      await withParts(page)
      const setDaily = (daily: boolean) =>
        page.evaluate(
          (value) => (window.unifiedServices!.source as SharedReaderSource).save({ daily: value }),
          daily
        )
      const count = (name: string) =>
        page.evaluate(
          (wanted) => window.heldApi!.calls.filter((call) => call.name === wanted).length,
          name
        )
      const rows = visiblePage(page)
        .getByRole('region', { name: 'Weekly list' })
        .getByRole('listitem')
      const dates = rows.getByRole('button', { name: /日报$/u })
      await openPage(page, '周报')
      await expect(rows).toHaveCount(3)
      await expect(dates).toHaveCount(2)
      await weeklyRow(page, 'Sparse Memory Routing').click()
      await expect(ui.reader.getByText('Extended Section 28')).toHaveCount(1)
      await expect.poll(() => count('library.change')).toBe(1)

      // A weekly reply from before the change arrives after the new one.
      await page.evaluate(() => {
        window.heldApi!.hold('readReaderReport')
        window.unifiedServices!.weekly.reloadEdition()
      })
      await expect
        .poll(() => page.evaluate(() => window.heldApi!.arrived('readReaderReport')))
        .toBe(true)
      await setDaily(false)
      await expect(rows).toHaveCount(2)
      await expect(dates).toHaveCount(0)
      await expect(ui.reader).toHaveCount(0)
      await expect(page.getByRole('status').getByText('这篇论文已不在这一期中')).toBeVisible()
      const reads = await count('readReaderReport')
      await page.evaluate(async () => {
        window.heldApi!.release('readReaderReport')
        await new Promise((done) => setTimeout(done, 100))
      })
      await expect(rows).toHaveCount(2)
      expect(await count('readReaderReport')).toBe(reads)

      await setDaily(true)
      await expect(rows).toHaveCount(3)
      await expect(dates).toHaveCount(2)
      expect(await count('library.change')).toBe(1)
    },
    { weeklyHistory: true }
  )
})

test('离开今日后，跳转的迟到回复不打开论文，也不写入已读', async () => {
  await withReading(
    async ({ application, page }) => {
      const ui = unified(page)
      await withParts(page)
      await openPage(page, '周报')
      await expect(weeklyRow(page, 'Sparse Memory Routing')).toBeVisible()
      // Another date than the shown one, so that the edition must be read.
      const held = () => page.evaluate(() => window.heldApi!.arrived('readReaderReport'))
      await page.evaluate(() => {
        window.heldApi!.hold('readReaderReport')
        window.unifiedServices!.navigate.openSourceDaily('2026-11-10', '2601.00001')
      })
      await expect.poll(held).toBe(true)
      await openPage(page, '资料库')
      await page.evaluate(async () => {
        window.heldApi!.release('readReaderReport')
        await new Promise((done) => setTimeout(done, 150))
      })
      expect(await marksInBothPlaces(application)).toEqual([])
      await openPage(page, '今日')
      await expect(ui.title).toHaveText('12月20日')
      await expect(ui.reader).toHaveCount(0)
      expect(await marksInBothPlaces(application)).toEqual([])
    },
    { weeklyHistory: true }
  )
})

test('来源日期在同一天的文件更新后打开新论文；日报文件夹缺失时说明缺少这一期', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      const ui = unified(page)
      await withParts(page)
      await expect(ui.rows).toHaveCount(2)
      const folder = join(rootA, 'Literatures/Digests/ArXiv_Daily')
      const file = join(folder, 'ArXiv_Daily_2026-12-20.json')
      const edition = JSON.parse(await readFile(file, 'utf8')) as {
        selected: number
        papers: { arxivId: string }[]
      }
      const added = { ...edition.papers[1]!, arxivId: '2601.00099', title: 'Added later' }
      const papers = [...edition.papers, added]
      await writeFile(file, JSON.stringify({ ...edition, selected: papers.length, papers }))

      const jump = async (date: string, arxivId: string) => {
        await openPage(page, '周报')
        await weeklyRow(page, 'Sparse Memory Routing').focus()
        await page.evaluate(
          ([target, id]) => window.unifiedServices!.navigate.openSourceDaily(target, id),
          [date, arxivId] as const
        )
      }
      await jump('2026-12-20', '2601.00099')
      const title = ui.reader.getByRole('heading', { level: 1 })
      await expect(title).toHaveText('Added later')
      await expect(ui.rows).toHaveCount(3)
      const gone = page.getByRole('status').getByText('这篇论文已不在这一期中')
      // Nowhere on the page, and not only outside of the messages.
      await expect(page.getByText('这篇论文已不在这一期中')).toHaveCount(0)
      await expect
        .poll(() => marksInBothPlaces(application))
        .toEqual([{ arxivId: '2601.00099', read: 1, saved: 0 }])

      await jump('2026-12-20', '2601.00098')
      await expect(gone).toBeVisible()
      await expect(ui.reader).toHaveCount(0)

      await rm(folder, { recursive: true })
      await jump('2026-11-10', PAPER)
      await expect(ui.title).toHaveText('11月10日')
      await expect(
        ui.list.getByRole('heading', { name: '没有找到这一期日报', exact: true })
      ).toBeVisible()
      await expect(ui.list.getByRole('button', { name: '返回周报' })).toBeVisible()
      expect(await marksInBothPlaces(application)).toHaveLength(1)
    },
    { weeklyHistory: true }
  )
})

test('只为一期选择的格式不减少日报和周报可以切换的期次', async () => {
  await withReading(
    async ({ page }) => {
      const ui = unified(page)
      await withParts(page)
      // The newest daily has only JSON, the newest weekly only Markdown.
      const setFormat = (kind: 'today' | 'weekly', format: 'json' | 'markdown') =>
        page.evaluate(([name, value]) => window.unifiedServices![name].setFormat(value), [
          kind,
          format
        ] as const)
      const shown = (kind: 'today' | 'weekly') =>
        page.evaluate((name) => {
          const { view, format } = window.unifiedServices![name].getSnapshot()
          return { phase: view.phase, dates: 'dates' in view ? view.dates : null, format }
        }, kind)
      await expect(ui.title).toHaveText('12月20日')
      const { dates } = await shown('today')
      expect(dates!.length).toBeGreaterThan(2)
      await setFormat('today', 'markdown')
      await expect(ui.list.getByRole('heading', { name: '没有找到这一期日报' })).toBeVisible()
      expect(await shown('today')).toEqual({ phase: 'failed', dates, format: 'markdown' })
      await ui.day('2026年11月10日').click()
      await expect(ui.rows).toHaveCount(1)
      expect(await shown('today')).toEqual({ phase: 'edition', dates, format: null })

      await openPage(page, '周报')
      await expect(weeklyRow(page, 'Sparse Memory Routing')).toBeVisible()
      const weekly = ['2026-12-26', '2026-12-20']
      await setFormat('weekly', 'markdown')
      await expect
        .poll(() => shown('weekly'))
        .toEqual({ phase: 'edition', dates: weekly, format: 'markdown' })
      await page.evaluate(() => window.unifiedServices!.weekly.selectDate('2026-12-20'))
      await expect
        .poll(() => shown('weekly'))
        .toEqual({ phase: 'edition', dates: weekly, format: null })
      await expect(weeklyRow(page, 'Sparse Memory Routing')).toBeVisible()
    },
    { weeklyHistory: true }
  )
})

test('等待跳转时在搜索框输入，论文打开后文字、选区和焦点都不变', async () => {
  await withReading(
    async ({ application, page }) => {
      const ui = unified(page)
      await withParts(page)
      // The paper is read already, so opening it writes nothing.
      await markPaper(page, '2601.00001', 'read', true)
      const marks = [{ arxivId: '2601.00001', read: 1, saved: 0 }]
      await expect.poll(() => marksInBothPlaces(application)).toEqual(marks)
      const writes = () =>
        page.evaluate(
          () => window.heldApi!.calls.filter(({ name }) => name === 'library.change').length
        )
      const before = await writes()
      const jump = async (date: string) => {
        await openPage(page, '周报')
        // The user starts the jump from inside the weekly page, not from the navigation.
        await weeklyRow(page, 'Sparse Memory Routing').focus()
        await page.evaluate((target) => {
          window.heldApi!.hold('readReaderReport')
          window.unifiedServices!.navigate.openSourceDaily(target, '2601.00001')
        }, date)
        await expect
          .poll(() => page.evaluate(() => window.heldApi!.arrived('readReaderReport')))
          .toBe(true)
        return () => page.evaluate(() => window.heldApi!.release('readReaderReport'))
      }

      const search = page.getByRole('textbox', { name: 'Search' })
      const release = await jump('2026-11-10')
      await search.click()
      await page.keyboard.type('second query')
      await search.evaluate((input: HTMLInputElement) => input.setSelectionRange(2, 6))
      await release()
      await expect(ui.reader.getByRole('tablist')).toBeVisible()
      await expect(ui.reader.getByText('正在读取')).toHaveCount(0)
      await expect(search).toBeFocused()
      expect(
        await search.evaluate(({ value, selectionStart, selectionEnd }: HTMLInputElement) => [
          value,
          selectionStart,
          selectionEnd
        ])
      ).toEqual(['second query', 2, 6])

      // Without such a move the paper has the focus.
      await (
        await jump('2026-12-20')
      )()
      await expect(ui.reader.getByRole('heading', { level: 1 })).toBeFocused()
      expect(await marksInBothPlaces(application)).toEqual(marks)
      expect(await writes()).toBe(before)
    },
    { weeklyHistory: true }
  )
})

test('写入没有回执时，原来的收藏不变，不再提供之前的撤销，另一篇也不变', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    await withParts(page)
    const undo = page.getByRole('button', { name: '撤销', exact: true })
    const star = (title: string) =>
      ui.rows
        .filter({ has: page.getByRole('button', { name: new RegExp(`^${title}`, 'u') }) })
        .getByRole('button', { name: /^(?:取消)?收藏$/u })
    const [first, second] = [star('Sparse Memory Routing'), star('Quantized Attention')]
    const message = (text: string) => page.getByText(text, { exact: true })
    const changes = () =>
      page.evaluate(() =>
        window
          .heldApi!.calls.filter(({ name }) => name === 'library.change')
          .map(({ args }) => args[0] as { key: string; mark: string; value: boolean })
          .map(({ key, mark, value }) => [key, mark, value])
      )
    await first.click()
    await expect(first).toHaveAccessibleName('取消收藏')
    await ui.row('Quantized Attention').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '标为已读', exact: true }).click()
    await expect(message('已标为已读')).toBeVisible()
    await expect(undo).toBeVisible()

    // The test refuses one write late. Everything else is stored by the real main process.
    await page.evaluate(() => {
      window.heldApi!.hold('library.change')
      window.heldApi!.refuse('library.change')
    })
    await first.click()
    await expect
      .poll(() => page.evaluate(() => window.heldApi!.arrived('library.change')))
      .toBe(true)
    await expect(first).toHaveAccessibleName('收藏')
    // The last choice is what is stored already, so nothing is sent again.
    await first.click()
    await page.evaluate(() => window.heldApi!.release('library.change'))
    await expect
      .poll(() => page.evaluate(() => window.unifiedServices!.library.getSnapshot().writing.size))
      .toBe(0)
    expect(await changes()).toEqual([
      ['arxiv:2601.00001', 'saved', true],
      ['arxiv:2601.00002', 'read', true],
      ['arxiv:2601.00001', 'saved', false]
    ])
    await expect(second).toHaveAccessibleName('收藏')
    await expect(first).toHaveAccessibleName('取消收藏')
    // After a lost receipt nothing earlier can be taken back.
    await expect(undo).toHaveCount(0)
    await undoCommand(application)
    // A later write is there, so an undo would be there too.
    await second.click()
    await expect
      .poll(() => marksInBothPlaces(application))
      .toEqual([
        { arxivId: '2601.00001', read: 0, saved: 1 },
        { arxivId: '2601.00002', read: 1, saved: 1 }
      ])
    await expect(undo).toBeVisible()
    await undoCommand(application)
    await expect
      .poll(() => marksInBothPlaces(application))
      .toEqual([
        { arxivId: '2601.00001', read: 0, saved: 1 },
        { arxivId: '2601.00002', read: 1, saved: 0 }
      ])
    await expect(first).toHaveAccessibleName('取消收藏')
    await expect(undo).toHaveCount(0)
  })
})

test('对话框打开时消息可读但不能操作，焦点留在对话框内，关闭后可以撤销', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    await withParts(page)
    const undo = page.getByRole('button', { name: '撤销', exact: true })
    for (const [width, height, zoom] of [
      [1360, 760, 1],
      [1360, 760, 1.5],
      [820, 600, 1],
      [820, 600, 1.5]
    ] as const) {
      await resizeTo(application, page, width, height, zoom)
      // The narrowest list has no star, so the menu of the row is used at every size.
      await ui.row('Sparse Memory Routing').click({ button: 'right' })
      await page.getByRole('menuitem', { name: '收藏', exact: true }).click()
      await expect(undo).toBeEnabled()
      await page.evaluate(() => {
        const state = window as unknown as { canClose: boolean }
        state.canClose = false
        window.unifiedServices!.openDialog({
          label: () => 'Writing',
          canClose: () => state.canClose,
          render: () => 'Two files'
        })
      })
      const dialog = page.getByRole('dialog', { name: 'Writing' })
      const holdsFocus = () =>
        dialog.evaluate((element) => element.contains(document.activeElement))
      await expect(dialog.getByRole('heading')).toBeFocused()
      await expect(undo).toBeDisabled()
      const box = (await undo.boundingBox())!
      const marks = await marksInBothPlaces(application)
      for (const [x, y] of [
        [3, 3],
        [box.x + box.width / 2, box.y + box.height / 2]
      ] as const) {
        await page.mouse.click(x, y)
        expect(await holdsFocus()).toBe(true)
        for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab']) {
          await page.keyboard.press(key)
          expect(await holdsFocus()).toBe(true)
        }
      }
      await dialog.getByText('Two files').click()
      expect(await holdsFocus()).toBe(true)
      expect(await marksInBothPlaces(application)).toEqual(marks)
      // The text is still in the accessibility tree, in its live region.
      await expect(page.getByRole('status').filter({ hasText: '已收藏' })).toHaveCount(1)
      await page.evaluate(() => {
        ;(window as unknown as { canClose: boolean }).canClose = true
      })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await undo.click()
      await expect
        .poll(async () => (await marksInBothPlaces(application)).map(({ saved }) => saved))
        .toEqual([0])
    }
  })
})

test('内容很长的对话框留在窗口内，只有内容区滚动；短对话框居中', async () => {
  await withReading(async ({ application, page }) => {
    await withParts(page)
    const dialog = page.getByRole('dialog', { name: 'Preview' })
    const content = dialog.locator('.tr-dialog-content')
    const show = async (height: number) => {
      await page.evaluate(() =>
        window.unifiedServices!.openDialog({ label: () => 'Preview', render: () => null })
      )
      await content.evaluate((element, pixels) => {
        const filler = document.createElement('div')
        filler.style.height = `${pixels}px`
        element.append(filler)
      }, height)
    }
    const measure = () =>
      page.evaluate(() => {
        const box = (selector: string) => {
          const { top, bottom, left, right } = document
            .querySelector(selector)!
            .getBoundingClientRect()
          return { top, bottom, left, right }
        }
        const scrolls = (element: Element) => element.scrollHeight - element.clientHeight
        return {
          dialog: box('.tr-dialog'),
          title: box('.tr-dialog h2'),
          button: box('.tr-dialog-title button'),
          content: scrolls(document.querySelector('.tr-dialog-content')!),
          others: ['.tr-dialog', '.tr-dialog-area'].map((name) =>
            scrolls(document.querySelector(name)!)
          ),
          window: { width: innerWidth, height: innerHeight }
        }
      })
    for (const [width, height, zoom] of [
      [820, 600, 1],
      [820, 600, 1.5],
      [1360, 760, 1]
    ] as const) {
      await resizeTo(application, page, width, height, zoom)
      await show(2000)
      const long = await measure()
      for (const { top, bottom, left, right } of [long.dialog, long.title, long.button]) {
        expect(Math.min(top, left)).toBeGreaterThanOrEqual(0)
        expect(bottom).toBeLessThanOrEqual(long.window.height)
        expect(right).toBeLessThanOrEqual(long.window.width)
      }
      expect(long.content).toBeGreaterThan(1000)
      for (const rest of long.others) expect(rest).toBeLessThanOrEqual(1)
      await content.hover()
      await page.mouse.wheel(0, 5000)
      await expect.poll(() => content.evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(1000)
      const { title, button } = await measure()
      expect({ title, button }).toEqual({ title: long.title, button: long.button })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)

      await show(40)
      await expect(dialog).toBeVisible()
      const short = await measure()
      expect(short.content).toBeLessThanOrEqual(1)
      const above = short.dialog.top
      const below = short.window.height - short.dialog.bottom
      expect(Math.abs(above - below)).toBeLessThanOrEqual(1.5)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
  })
})

test('没有空格的长文字在对话框内换行；代码、表格和公式在各自的容器内滚动', async () => {
  await withReading(async ({ application, page }) => {
    await withParts(page)
    const dialog = page.getByRole('dialog', { name: 'Preview' })
    for (const [width, height, zoom] of [
      [820, 600, 1],
      [820, 600, 1.5],
      [1360, 760, 1]
    ] as const) {
      await resizeTo(application, page, width, height, zoom)
      await page.evaluate(() =>
        window.unifiedServices!.openDialog({
          label: () => 'Preview',
          render: () => 'W'.repeat(2000)
        })
      )
      const measure = () =>
        dialog.evaluate((element) => {
          const content = element.querySelector('.tr-dialog-content')!
          const right = (selector: string) =>
            element.querySelector(selector)!.getBoundingClientRect().right
          const beyond = (box: Element) => box.scrollWidth - box.clientWidth
          return {
            right: Math.max(
              element.getBoundingClientRect().right,
              right('.tr-dialog-title button'),
              right('.tr-dialog-content')
            ),
            left: element.getBoundingClientRect().left,
            content: beyond(content),
            boxes: [...content.querySelectorAll('.wide')].map(beyond),
            window: innerWidth
          }
        })
      const text = await measure()
      expect(text.right).toBeLessThanOrEqual(text.window)
      expect(text.left).toBeGreaterThanOrEqual(0)
      expect(text.content).toBeLessThanOrEqual(1)

      // The markup of the reading area, with contents that must not be broken into lines.
      await dialog.locator('.tr-dialog-content').evaluate((content) => {
        const long = 'W'.repeat(300)
        const reading = document.createElement('div')
        reading.className = 'tr-reading'
        reading.innerHTML = `<pre class="wide"><code>${long}</code></pre>
          <div class="reader-table-scroll wide"><table><tbody><tr>
            <td>${long}</td><td>${long}</td></tr></tbody></table></div>
          <span class="tr-formula tr-formula--display wide"><math><mrow>
            ${'<mi>x</mi><mo>+</mo>'.repeat(200)}<mi>y</mi></mrow></math></span>`
        content.append(reading)
      })
      const mixed = await measure()
      expect(mixed.right).toBeLessThanOrEqual(mixed.window)
      expect(mixed.content).toBeLessThanOrEqual(1)
      expect(mixed.boxes).toHaveLength(3)
      for (const beyond of mixed.boxes) expect(beyond).toBeGreaterThan(100)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
  })
})

test.describe('旧检索不改写收藏', () => {
  const PAPER_ITEM = {
    id: `arxiv:${PAPER}v2`,
    source: 'arxiv',
    kind: 'paper',
    externalId: `${PAPER}v2`,
    title: 'First version of a paper',
    summary: 'First text about edge intelligence.',
    url: `https://arxiv.org/abs/${PAPER}v2`,
    publishedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    authors: ['Ada Example'],
    categories: ['cs.LG'],
    topics: [],
    language: null,
    stars: null,
    metrics: {}
  }
  const REPOSITORY_ITEM = {
    ...PAPER_ITEM,
    id: 'github:trial-example/one',
    source: 'github',
    kind: 'repository',
    externalId: 'trial-example/one',
    title: 'First version of a repository',
    url: 'https://github.com/trial-example/one',
    authors: [],
    categories: []
  }
  type Item = typeof PAPER_ITEM
  type Operation = 'analyze' | 'promote' | 'capture'

  const changed = (item: Item): Item => ({
    ...item,
    title: item.title.replace('First', 'Second'),
    summary: 'Second text about edge intelligence.'
  })

  /** Two searches find the same items with different content. Returns their sessions. */
  async function searchTwice({ page, control }: OpenTrial): Promise<readonly [string, string]> {
    const sessions: string[] = []
    for (const change of [(item: Item) => item, changed]) {
      await control('answer', 'source:arxiv', { value: [change(PAPER_ITEM)] })
      await control('answer', 'source:github', { value: [change(REPOSITORY_ITEM)] })
      const { id, items } = await page.evaluate(
        (run) =>
          window.therss!.searchDiscover(
            {
              intent: 'edge intelligence',
              sources: ['arxiv', 'github'],
              runner: 'model-provider'
            },
            `6f1c1b5e-7a35-4e0e-9f1d-00000000002${run}`
          ),
        sessions.length
      )
      expect(items.map(({ title }) => title).sort()).toEqual(
        [PAPER_ITEM, REPOSITORY_ITEM].map((item) => change(item).title).sort()
      )
      sessions.push(id)
    }
    return [sessions[0]!, sessions[1]!]
  }

  const targetOf = (item: Item, sessionId: string): ItemTarget => ({
    itemId: item.id,
    itemKind: item.kind as ItemTarget['itemKind'],
    title: item.title,
    externalId: item.kind === 'paper' ? item.externalId : null,
    sessionId,
    workKey: workKeyOf(
      item as unknown as Pick<DiscoveryItem, 'id' | 'source' | 'kind' | 'externalId'>
    )
  })

  /** The whole stored row, from the database file. */
  function rowOf({ trial }: OpenTrial, itemId: string): Record<string, unknown> {
    const database = new Database(join(trial.profile, 'therss.sqlite'), { readonly: true })
    try {
      return database.prepare('SELECT * FROM discovery_item WHERE id = ?').get(itemId) as Record<
        string,
        unknown
      >
    } finally {
      database.close()
    }
  }

  /** What the later steps do with `withSource`: one request, and a preview is canceled at once. */
  const operate = (page: Page, target: ItemTarget, operation: Operation) =>
    page.evaluate(
      async ([given, name]) => {
        const { api, triage } = window.unifiedServices!
        const { itemId } = given
        let used = ''
        const outcome = await triage
          .withSource(given, async (source) => {
            used = source.kind
            const session = source.kind === 'session' ? [source.sessionId] : []
            if (name === 'analyze')
              return source.kind === 'session'
                ? api.analyzeDiscoverResult(source.sessionId, itemId, 'model-provider')
                : api.analyzeItem(itemId, 'model-provider')
            return name === 'promote'
              ? api.previewLlmWikiPromotion(itemId, ...session)
              : api.previewLlmWikiInboxCapture!(itemId, ...session)
          })
          .then(
            async (result) => {
              if (!('previewId' in result)) return 'done'
              if (!result.previewId) return 'no preview'
              await (name === 'promote'
                ? api.cancelLlmWikiPromotion(result.previewId)
                : api.cancelLlmWikiInboxCapture!(result.previewId))
              return 'canceled'
            },
            () => 'failed'
          )
        return { used, outcome }
      },
      [target, operation] as const
    )

  const OPERATIONS = [
    [PAPER_ITEM, 'analyze', 'done'],
    [PAPER_ITEM, 'promote', 'canceled'],
    [REPOSITORY_ITEM, 'capture', 'canceled']
  ] as const
  /** The calls that would replace the stored content, with their arguments. */
  const sent = (page: Page) =>
    page.evaluate(() =>
      window
        .heldApi!.calls.filter(({ name }) =>
          /^(?:save|analyze)Discover|^analyzeItem|^preview/u.test(name)
        )
        .map(({ name, args }) => [name, ...args])
    )
  /** Presses the star of a search result and waits for the end; true when it is saved then. */
  const save = (page: Page, { itemId, sessionId, workKey, title }: ItemTarget, value = true) =>
    page.evaluate(
      async ([key, label, item, session, wanted]) => {
        const { library } = window.unifiedServices!
        const until = (isReached: () => boolean) =>
          new Promise<void>((resolve) => {
            const stop = library.subscribe(check)
            function check() {
              if (!isReached()) return
              stop()
              resolve()
            }
            check()
          })
        library.request([key])
        await until(() => library.getSnapshot().works.has(key))
        const origin = { kind: 'session', sessionId: session, itemId: item } as const
        library.setMark({ key, origin, label }, 'saved', wanted, 'user')
        await until(() => !library.getSnapshot().writing.has(key))
        return library.getSnapshot().works.get(key)!.marks.saved
      },
      [workKey!, title, itemId, sessionId!, value] as const
    )
  const undoButton = (page: Page) => page.getByRole('button', { name: '撤销', exact: true })

  test('收藏后的分析、取消的预览、失败的写入和再次收藏都不改变保存的整行', async () => {
    await withTrial(async (open) => {
      const { page, control } = open
      await withParts(page)
      const [first, second] = await searchTwice(open)
      for (const item of [PAPER_ITEM, REPOSITORY_ITEM])
        expect(await save(page, targetOf(item, first))).toBe(true)
      const before = [PAPER_ITEM, REPOSITORY_ITEM].map(({ id }) => rowOf(open, id))
      expect(before.map((row) => [row.title, row.triage_state])).toEqual([
        [PAPER_ITEM.title, 'saved'],
        [REPOSITORY_ITEM.title, 'saved']
      ])
      const unchanged = () =>
        expect([PAPER_ITEM, REPOSITORY_ITEM].map(({ id }) => rowOf(open, id))).toEqual(before)

      const start = (await sent(page)).length
      for (const [item, operation, outcome] of OPERATIONS) {
        expect(await operate(page, targetOf(changed(item), second), operation)).toEqual({
          used: 'saved',
          outcome
        })
        unchanged()
      }
      await control('answer', 'analysis', { error: 'Synthetic failure' })
      expect(await operate(page, targetOf(PAPER_ITEM, second), 'analyze')).toEqual({
        used: 'saved',
        outcome: 'failed'
      })
      unchanged()

      // A write to the wiki that fails after the confirmation.
      await open.answerDialogs(1)
      await control('answer', 'lease', { error: 'Synthetic failure' })
      const receipt = await page.evaluate(
        async (target) => {
          const { api, triage } = window.unifiedServices!
          const { previewId } = await triage.withSource(target, () =>
            api.previewLlmWikiPromotion(target.itemId)
          )
          return api.confirmLlmWikiPromotion(previewId!).then(
            ({ status }) => status,
            () => 'rejected'
          )
        },
        targetOf(PAPER_ITEM, second)
      )
      expect(receipt).not.toBe('completed')
      unchanged()

      // A star that is pressed on the result of another search changes nothing.
      expect(await save(page, targetOf(changed(PAPER_ITEM), second))).toBe(true)
      for (const [item, operation, outcome] of OPERATIONS)
        expect(await operate(page, targetOf(changed(item), second), operation)).toEqual({
          used: 'saved',
          outcome
        })
      unchanged()
      expect((await sent(page)).slice(start).flat()).not.toContain(second)
    })
  })

  for (const [item, operation, outcome] of OPERATIONS)
    test(`取消收藏后用另一次检索的内容：旧的撤销不能恢复收藏（${operation}）`, async () => {
      await withTrial(async (open) => {
        const { application, page, control } = open
        await withParts(page)
        const [first, second] = await searchTwice(open)
        const target = targetOf(item, first)
        const later = targetOf(changed(item), second)
        const state = () => rowOf(open, item.id).triage_state
        await save(page, target)
        expect(await save(page, target, false)).toBe(false)
        await expect(undoButton(page)).toBeVisible()
        expect(state()).toBe('viewed')

        // While the saved record is checked, the undo waits and does nothing.
        await page.evaluate(() => window.heldApi!.hold('getLocalResearch'))
        const pending = operate(page, later, operation)
        await expect
          .poll(() => page.evaluate(() => window.unifiedServices!.triage.getSnapshot().busy.size))
          .toBe(1)
        await undoCommand(application)
        await expect(page.getByRole('status').getByText('正在处理这条内容。请稍候。')).toBeVisible()
        expect(await page.evaluate(() => window.unifiedServices!.undo.run())).toBe('busy')
        expect(state()).toBe('viewed')

        // The undo ends when the content was replaced, and not when the request was sent.
        const call = operation === 'analyze' ? 'analysis' : operation === 'promote' ? 'pdf' : null
        if (call) await control('pause', call)
        await page.evaluate(() => window.heldApi!.release('getLocalResearch'))
        if (call) await expect.poll(() => control('waiting', call)).toBe(1)
        expect(state()).toBe('viewed')
        if (call) await control('release', call)
        expect(await pending).toEqual({ used: 'session', outcome })
        await undoCommand(application)
        await expect(
          page.getByRole('status').getByText('没有撤销：之后又有新的改动。')
        ).toBeVisible()
        await expect(undoButton(page)).toHaveCount(0)
        expect(await page.evaluate(() => window.unifiedServices!.undo.run())).toBe('none')
        expect(state()).toBe('viewed')
        expect(rowOf(open, item.id).title).toBe(changed(item).title)
      })
    })

  test('取消收藏后重新核对期间不能收藏；再收藏时已有条目不变，页面说明显示保存的版本，焦点回到星标', async () => {
    await withTrial(async (open) => {
      const { page } = open
      await withParts(page)
      const [first, second] = await searchTwice(open)
      await save(page, targetOf(PAPER_ITEM, first))
      await openPage(page, '发现')
      const reader = unified(page).reader
      const title = reader.getByRole('heading', { level: 1 })
      const star = reader.getByRole('button', { name: /^(?:取消)?收藏$/u })
      await expect(title).toHaveText(PAPER_ITEM.title)
      await expect(star).toHaveAccessibleName('取消收藏')
      const saves = async () =>
        page.evaluate(() =>
          window
            .heldApi!.calls.filter(({ name }) => name === 'library.change')
            .map(({ args }) => args[0] as { mark: string; value: boolean; origin: object })
            .filter(({ mark, value }) => mark === 'saved' && value)
            .map(({ origin }) => origin)
            .slice(1)
        )

      await page.evaluate(() => window.heldApi!.hold('library.change'))
      await star.focus()
      await page.keyboard.press('Enter')
      await expect
        .poll(() => page.evaluate(() => window.heldApi!.arrived('library.change')))
        .toBe(true)
      // Now only the read that checks the record again is held.
      await page.evaluate(() => {
        window.heldApi!.hold('getLocalResearch')
        window.heldApi!.release('library.change')
      })
      await expect(star).toBeDisabled()
      await expect(title).toHaveText(PAPER_ITEM.title)
      await page.keyboard.press('Enter')
      await star.click({ force: true })
      expect(await saves()).toEqual([])

      await page.evaluate(() => window.heldApi!.release('getLocalResearch'))
      await expect(title).toHaveText(changed(PAPER_ITEM).title)
      await expect(star).toBeEnabled()
      await expect(star).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(star).toHaveAccessibleName('取消收藏')
      expect(await saves()).toEqual([{ kind: 'session', sessionId: second, itemId: PAPER_ITEM.id }])
      // Saving never replaces an item that this computer has. Its own content is then on the page.
      expect(rowOf(open, PAPER_ITEM.id).title).toBe(PAPER_ITEM.title)
      await expect(title).toHaveText(PAPER_ITEM.title)
      await expect(reader.getByText('显示的是收藏中保存的版本')).toBeVisible()
    })
  })

  test('核对失败时不发送任何请求', async () => {
    await withTrial(async (open) => {
      const { page } = open
      await withParts(page)
      const [first] = await searchTwice(open)
      for (const [item, operation] of OPERATIONS) {
        await page.evaluate(() => window.heldApi!.refuse('getLocalResearch'))
        expect(await operate(page, targetOf(item, first), operation)).toEqual({
          used: '',
          outcome: 'failed'
        })
        expect(rowOf(open, item.id)).toBeUndefined()
      }
      expect(await sent(page)).toEqual([])
    })
  })
})
