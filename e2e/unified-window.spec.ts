import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createSyntheticReaderSources } from '../scripts/synthetic-reader-reports.mjs'
import {
  giveStartSize,
  launchDesktop,
  readyForKeys,
  withTemporaryDirectory
} from './support/unifiedApp'
import { resizeTo, unified, withReading } from './support/unifiedReading'
import {
  button,
  entryOf,
  heading,
  listing,
  openItem,
  openMore,
  openPage
} from './support/unifiedWiki'

/** The window and the folders of the unified interface. Contract: M5_CONTRACT.md, section 14. */

test('N1 普通退出后，进程在 5 秒内以 0 结束', async () => {
  await withTemporaryDirectory(async (directory) => {
    const application = await launchDesktop(join(directory, 'profile'), 'unified')
    // Playwright forgets the process of an ended application.
    const child = application.process()
    try {
      await readyForKeys(await application.firstWindow())
      await application.evaluate(({ app }) => void setImmediate(() => app.quit()))
      await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 5_000 }).toBe(0)
    } finally {
      if (child.exitCode === null && child.signalCode === null) await application.close()
    }
  })
})

interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
const boundsOf = (application: ElectronApplication): Promise<Bounds> =>
  application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())

/** Moves the window, waits until its place is stored, and closes it. The application stays. */
async function placeAndClose(
  application: ElectronApplication,
  page: Page,
  wanted: Bounds
): Promise<Bounds> {
  await application.evaluate(
    ({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0]!.setBounds(bounds),
    wanted
  )
  await expect.poll(() => boundsOf(application)).toMatchObject({ width: wanted.width })
  const placed = await boundsOf(application)
  const folder = await application.evaluate(({ app }) => app.getPath('userData'))
  const state = join(folder, 'window-state.json')
  const stored = () =>
    readFile(state, 'utf8').then(
      (text) => JSON.parse(text) as unknown,
      () => null
    )
  await expect.poll(stored).toEqual({ bounds: placed, maximized: false })
  const closed = page.waitForEvent('close')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await closed
  expect(application.windows()).toEqual([])
  return placed
}
async function openAgain(application: ElectronApplication): Promise<Page> {
  const opened = application.waitForEvent('window')
  await application.evaluate(({ app }) => void app.emit('activate'))
  const page = await opened
  await readyForKeys(page)
  return page
}

test('N2 关闭窗口后重新打开，恢复大小和位置，并留在屏幕的工作区内；重新启动后相同', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    let application = await launchDesktop(profile, 'unified')
    try {
      let page = await application.firstWindow()
      await readyForKeys(page)
      const area = await application.evaluate(
        ({ BrowserWindow, screen }) =>
          screen.getDisplayMatching(BrowserWindow.getAllWindows()[0]!.getBounds()).workArea
      )
      // Smaller than every screen of the tests, and not the size or the place of a first start.
      const inside = { x: area.x + 30, y: area.y + 20, width: 860, height: 620 }
      expect(await boundsOf(application)).not.toEqual(inside)
      expect(await placeAndClose(application, page, inside)).toEqual(inside)
      page = await openAgain(application)
      expect(await boundsOf(application)).toEqual(inside)

      // Its right side is not on the screen. The next window ends at the edge.
      const beyond = { ...inside, x: area.x + area.width - 840, width: 1000 }
      const placed = await placeAndClose(application, page, beyond)
      expect(placed.x + placed.width).toBeGreaterThan(area.x + area.width)
      await openAgain(application)
      const fitted = { ...placed, width: 840 }
      expect(await boundsOf(application)).toEqual(fitted)
      await application.close()

      application = await launchDesktop(profile, 'unified')
      await readyForKeys(await application.firstWindow())
      expect(await boundsOf(application)).toEqual(fitted)
    } finally {
      await application.close()
    }
  })
})

test('小屏幕上的第一个窗口得到通常的大小；测试已经改过的大小不变', async () => {
  await withTemporaryDirectory(async (directory) => {
    const application = await launchDesktop(join(directory, 'profile'), 'unified')
    try {
      await readyForKeys(await application.firstWindow())
      // As on a small screen, and before the window is shown.
      const show = async (chosen: number | null) => {
        await application.evaluate(async ({ BrowserWindow }) => {
          const window = BrowserWindow.getAllWindows()[0]!
          // The messages come later than the calls, in their order. After this one, the message
          // that the window was shown before cannot come anymore.
          const isHidden = new Promise<void>((done) => window.once('hide', () => done()))
          window.hide()
          await isHidden
          window.setSize(1024, 700)
        })
        await giveStartSize(application)
        return application.evaluate(({ BrowserWindow }, width) => {
          const window = BrowserWindow.getAllWindows()[0]!
          if (width !== null) window.setSize(width, 640)
          // What macOS does when it shows a window on a small screen: no call of the test.
          else BrowserWindow.prototype.setSize.call(window, 1024, 690)
          window.show()
          return window.getSize()[0]
        }, chosen)
      }
      await show(null)
      await expect.poll(async () => (await boundsOf(application)).width).toBe(1360)
      await show(860)
      // A late change would come with the message that the window is shown.
      await application.evaluate(() => new Promise((done) => setTimeout(done, 300)))
      expect((await boundsOf(application)).width).toBe(860)
    } finally {
      await application.close()
    }
  })
})

const [LONG, OTHER] = [
  { id: '2601.00001', title: 'Sparse Memory Routing' },
  { id: '2601.00002', title: 'Quantized Attention' }
]
/** Gives the second paper of the newest edition the long note of the first one. */
async function writeSecondNote(root: string): Promise<void> {
  const path = 'Literatures/Notes/2601.00002_Quantized_Attention.md'
  const note = await readFile(
    join(root, 'Literatures/Notes/2601.00001_Sparse_Memory_Routing.md'),
    'utf8'
  )
  const own = note.replace(LONG.id, OTHER.id).replaceAll(LONG.title, OTHER.title)
  await writeFile(join(root, path), own)
  const edition = join(root, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json')
  const report = JSON.parse(await readFile(edition, 'utf8')) as {
    papers: { arxivId: string; notePath: string | null }[]
  }
  report.papers.find(({ arxivId }) => arxivId === OTHER.id)!.notePath = path
  await writeFile(edition, JSON.stringify(report))
}

test('换一篇论文时，阅读区回到顶部', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      const ui = unified(page)
      await writeSecondNote(rootA)
      await button(page, '使用这个文件夹').click()
      await resizeTo(application, page, 1360, 700)
      const scroller = ui.reader.locator('.tr-scroll')
      const top = () => scroller.evaluate(({ scrollTop }) => scrollTop)
      for (const { title } of [LONG, OTHER, LONG]) {
        await ui.row(title).click()
        await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(title)
        await expect(ui.reader.getByText('Extended Section 28')).toHaveCount(1)
        expect(await top()).toBe(0)
        await scroller.evaluate((element) => (element.scrollTop = 400))
        expect(await top()).toBe(400)
      }
      // The same with the button for the next paper of the list.
      await button(ui.reader, '下一篇').click()
      await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(OTHER.title)
      await expect(ui.reader.getByText('Extended Section 28')).toHaveCount(1)
      expect(await top()).toBe(0)
    },
    { confirm: false }
  )
})

test('N3 走过发现、今日、取消和确认写入知识库、设置后，THERSS_LLM_WIKI_PATH 指向的文件夹不变，对话框不写它的路径', async () => {
  const { baseDir, rootA } = await createSyntheticReaderSources()
  try {
    const folder = join(baseDir, 'must-not-touch')
    await mkdir(folder)
    await writeFile(join(folder, 'SENTINEL.txt'), 'The tests must not change this folder.\n')
    const before = [await listing(folder), await listing(rootA)]
    const application = await launchDesktop(join(baseDir, 'profile'), 'unified', {
      THERSS_E2E_READER_ENV_PATH: rootA,
      THERSS_LLM_WIKI_PATH: folder
    })
    try {
      const page = await application.firstWindow()
      const ui = unified(page)
      await readyForKeys(page)
      await button(page, '使用这个文件夹').click()
      await ui.row('Sparse Memory Routing').click()
      await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText('Sparse Memory Routing')
      await button(ui.reader, '收藏').click()
      await expect(button(ui.reader, '取消收藏')).toBeVisible()

      await openPage(page, '发现')
      const question = page.getByRole('textbox', { name: '研究问题' })
      await question.fill('edge intelligence')
      await question.press('Enter')
      await openItem(page, 'Semantic expansion search for edge intelligence')
      await entryOf(await openMore(page), '提升到知识库…').click()
      const dialog = page.getByRole('dialog', { name: '提升到知识库' })
      const expectNoPath = async () => {
        // The closed details of the dialog are part of its markup too.
        expect(await dialog.innerHTML()).not.toContain(folder)
        expect(await listing(folder)).toEqual(before[0])
      }
      const prepare = async () => {
        await expectNoPath()
        await button(dialog, '准备预览').click()
        await expect(heading(page, '将写入知识库的内容')).toBeVisible()
        await expectNoPath()
      }
      await prepare()
      await button(dialog, '取消').click()
      await expect(dialog).toHaveCount(0)
      expect(await listing(folder)).toEqual(before[0])
      await entryOf(await openMore(page), '提升到知识库…').click()
      await prepare()
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, '已写入知识库')).toBeVisible()
      await expectNoPath()
      await button(dialog, '关闭').last().click()

      await button(page, '设置').click()
      const tabs = page.getByRole('main').getByRole('tab')
      const names = await tabs.allTextContents()
      expect(names).toEqual(expect.arrayContaining(['阅读资料', '连接']))
      for (const name of names) {
        await page.getByRole('tab', { name, exact: true }).click()
        await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible()
      }
    } finally {
      await application.close()
    }
    expect([await listing(folder), await listing(rootA)]).toEqual(before)
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
})
