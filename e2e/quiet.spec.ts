import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { isQuiet } from '../scripts/quiet-tests.mjs'
import { launchDesktop, withTemporaryDirectory } from './support/unifiedApp'

/** The tests must not disturb the person at this Mac, and the application must not notice it. */
test('测试的窗口看不见、不在前台，应用仍认为自己在前台', async () => {
  test.skip(!isQuiet, '这次运行显示窗口')
  await withTemporaryDirectory(async (directory) => {
    const application = await launchDesktop(join(directory, 'profile'), 'unified')
    try {
      const page = await application.firstWindow()
      await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
      const seen = () =>
        application.evaluate(({ app, BrowserWindow }) => ({
          copy: process.execPath.includes('/therss-quiet-electron/'),
          dock: app.dock?.isVisible(),
          windows: BrowserWindow.getAllWindows().map((window) => ({
            opacity: window.getOpacity() < 0.01,
            visible: window.isVisible(),
            focused: window.isFocused()
          }))
        }))
      const quiet = { opacity: true, visible: true, focused: true }
      await expect.poll(seen).toEqual({ copy: true, dock: false, windows: [quiet] })

      // Neither the application nor a test can bring it to the front.
      await application.evaluate(({ app, BrowserWindow }) => {
        app.focus({ steal: true })
        BrowserWindow.getAllWindows()[0]!.focus()
        BrowserWindow.getAllWindows()[0]!.webContents.focus()
        new BrowserWindow({ width: 400, height: 300 })
      })
      await expect.poll(seen).toEqual({
        copy: true,
        dock: false,
        windows: expect.arrayContaining([quiet, { ...quiet, focused: false }])
      })

      // A page in front has the focus and draws at the full rate.
      expect(
        await page.evaluate(async () => {
          const start = performance.now()
          for (let count = 0; count < 30; count++)
            await new Promise((done) => requestAnimationFrame(done))
          return [document.hasFocus(), document.visibilityState, performance.now() - start < 2_000]
        })
      ).toEqual([true, 'visible', true])

      const refused = await application.evaluate(async ({ dialog, Menu, shell }) => {
        const attempts = [
          () => dialog.showMessageBox({ message: 'test' }),
          () => Menu.buildFromTemplate([{ label: 'test' }]).popup(),
          () => shell.openExternal('https://example.test/')
        ]
        const errors: string[] = []
        for (const attempt of attempts)
          try {
            await attempt()
          } catch (error) {
            errors.push(String(error))
          }
        return errors
      })
      expect(refused).toEqual([
        'Error: Quiet tests do not open: dialog.showMessageBox',
        'Error: Quiet tests do not open: Menu.popup',
        'Error: Quiet tests do not open: shell.openExternal'
      ])
    } finally {
      await application.close()
    }
  })
})
