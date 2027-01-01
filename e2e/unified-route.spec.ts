import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import {
  expectOnlyUnified,
  launchDesktop,
  withTemporaryDirectory,
  type RequestedInterface
} from './support/unifiedApp'

/** Opens the application on a new profile and hands over its first window. */
async function openRoute(
  ui: RequestedInterface,
  check: (page: Page, pageFile: string, application: ElectronApplication) => Promise<void>
): Promise<void> {
  await withTemporaryDirectory(async (directory) => {
    const application = await launchDesktop(join(directory, 'profile'), ui)
    try {
      const page = await application.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      const address = new URL(page.url())
      expect(address.protocol).toBe('file:')
      await check(page, address.pathname.split('/').at(-1) ?? '', application)
    } finally {
      await application.close()
    }
  })
}

test('A10 正向: THERSS_UI=unified 打开新界面', async () => {
  await openRoute('unified', async (page, pageFile) => {
    expect(pageFile).toBe('unified.html')
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
    await expect(page.getByRole('button', { name: '今日' })).toHaveAttribute('aria-current', 'page')
  })
})

test('SW1: 未设置开关时打开新界面', async () => {
  await openRoute(undefined, async (page, pageFile) => {
    expect(pageFile).toBe('unified.html')
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
  })
})

for (const value of ['appkit', 'web', '', 'other'])
  test(`SW1、RM3: THERSS_UI 为“${value}”时仍打开新界面，没有其他窗口`, async () => {
    await openRoute(value, async (_page, pageFile, application) => {
      expect(pageFile).toBe('unified.html')
      expect(await application.evaluate(() => process.env.THERSS_UI)).toBe(value)
      await expectOnlyUnified(application)
    })
  })

test('RM3: 页面进程中止后，不打开其他页面', async () => {
  await openRoute(undefined, async (_page, _pageFile, application) => {
    await expectOnlyUnified(application)
    const after = await application.evaluate(async ({ app, BrowserWindow }) => {
      const seen: string[] = []
      const [window] = BrowserWindow.getAllWindows()
      app.on('browser-window-created', () => seen.push('window'))
      window!.webContents.on('did-start-navigation', () => seen.push('navigation'))
      await new Promise<void>((done) => {
        window!.webContents.once('render-process-gone', () => done())
        window!.webContents.forcefullyCrashRenderer()
      })
      await new Promise((done) => setTimeout(done, 1000))
      return {
        seen,
        crashed: window!.webContents.isCrashed(),
        pages: BrowserWindow.getAllWindows().map(({ webContents }) =>
          new URL(webContents.getURL()).pathname.split('/').at(-1)
        )
      }
    })
    expect(after).toEqual({ seen: [], crashed: true, pages: ['unified.html'] })
  })
})
