import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { launchDesktop, loadedWindow, withTemporaryDirectory } from './support/unifiedApp'
import { readDatabase } from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'

/** Step M4-0: the frame of the settings, the appearance and the rules of the window. */

type Theme = 'system' | 'light' | 'dark'
const PAGE_COLORS = { light: 'rgb(248, 250, 253)', dark: 'rgb(19, 19, 20)' }
const WINDOW_COLORS = { light: '#F8FAFD', dark: '#131314' }

async function withWindow<T>(
  profile: string,
  run: (page: Page, application: ElectronApplication) => Promise<T>
): Promise<T> {
  const application = await launchDesktop(profile, 'unified')
  try {
    const page = await loadedWindow(application)
    return await run(page, application)
  } finally {
    await application.close()
  }
}
const inProfile = (run: (profile: string) => Promise<void>) =>
  withTemporaryDirectory((directory) => run(join(directory, 'profile')))

const openTab = async (page: Page, name: string) => {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name, exact: true }).click()
}
const themeChoice = (page: Page) => page.getByRole('combobox', { name: '主题' })

/** What a person sees, and what the main process says about it. */
const looks = async (page: Page, application: ElectronApplication) => ({
  page: await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
  ...(await application.evaluate(({ BrowserWindow, nativeTheme }) => {
    const window = BrowserWindow.getAllWindows()[0]!
    return {
      window: window.getBackgroundColor(),
      zoom: Math.round(window.webContents.getZoomFactor() * 100),
      source: nativeTheme.themeSource,
      isDark: nativeTheme.shouldUseDarkColors
    }
  }))
})
const expected = (theme: Theme, zoom: number, isDark: boolean) => {
  const shown = theme === 'system' ? (isDark ? 'dark' : 'light') : theme
  return {
    ...{ page: PAGE_COLORS[shown], window: WINDOW_COLORS[shown] },
    ...{ zoom, source: theme, isDark: shown === 'dark' }
  }
}

for (const theme of ['light', 'dark', 'system'] as const)
  test(`A1 主题“${theme}”和 80%、100%、150% 在重新启动后不变`, async () => {
    await inProfile(async (profile) => {
      const steps = [
        [80, ['缩小', '缩小', '缩小']],
        [100, ['实际大小']],
        [150, ['放大', '放大', '放大', '放大', '放大', '放大']]
      ] as const
      let isFirst = true
      for (const [zoom, entries] of steps) {
        await withWindow(profile, async (page, application) => {
          await openTab(page, '外观')
          if (isFirst) {
            // Another value first, so that “system” is a change, too.
            for (const value of [theme === 'dark' ? 'light' : 'dark', theme]) {
              await themeChoice(page).selectOption(value)
              await expect(themeChoice(page)).toHaveValue(value)
              await expect(themeChoice(page)).not.toHaveAttribute('aria-disabled', 'true')
            }
            isFirst = false
          }
          for (const entry of entries) await menuCommand(application, entry)
          await expect
            .poll(async () => (await looks(page, application)).zoom, { timeout: 5_000 })
            .toBe(zoom)
        })
        await withWindow(profile, async (page, application) => {
          const now = await looks(page, application)
          expect(now).toEqual(expected(theme, zoom, now.isDark))
          await page.reload()
          expect((await looks(page, application)).zoom).toBe(zoom)
          await openTab(page, '外观')
          await expect(themeChoice(page)).toHaveValue(theme)
        })
      }
    })
  })

test('A2 设置的五个标签、统计和帮助都可以打开，只用键盘也可以', async () => {
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      await openTab(page, '信息源')
      for (const name of ['阅读资料', '分析', '连接', '外观', '信息源']) {
        await page.keyboard.press('ArrowRight')
        await expect(page.getByRole('tab', { name, exact: true })).toBeFocused()
        await expect(page.getByRole('tabpanel', { name })).not.toBeEmpty()
      }
      const help = page.getByRole('button', { name: '帮助', exact: true })
      await help.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'TheRSS 帮助' })
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(help).toBeFocused()
      await menuCommand(application, 'TheRSS 帮助')
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await menuCommand(application, '统计')
      await expect(page.getByRole('heading', { level: 1, name: '统计' })).toBeVisible()
    })
  )
})

test('A2 偏好文件只属于新界面，旧版本的偏好文件逐字不变，重新启动后两份文件都不变', async () => {
  await inProfile(async (profile) => {
    await mkdir(profile, { recursive: true, mode: 0o700 })
    const [mine, old] = [join(profile, 'unified-ui.json'), join(profile, 'native-ui.json')]
    // Not a valid file of an earlier version, so that a reader of it would also rewrite it.
    await writeFile(old, '{"zoom":1.4}')
    await withWindow(profile, async (page, application) => {
      await openTab(page, '外观')
      await themeChoice(page).selectOption('dark')
      await expect(themeChoice(page)).toHaveValue('dark')
      for (let step = 0; step < 5; step++) await menuCommand(application, '放大')
      await expect.poll(() => readFile(mine, 'utf8')).toContain('1.5')
    })
    expect((await lstat(mine)).mode & 0o777).toBe(0o600)
    const before = { text: await readFile(mine, 'utf8'), at: (await stat(mine)).mtimeMs }
    expect(JSON.parse(before.text)).toEqual({
      ...{ version: 1, theme: 'dark', zoom: 1.5, defaultRunner: 'auto', language: 'zh' }
    })
    await withWindow(profile, async (page, application) =>
      expect(await looks(page, application)).toMatchObject({ zoom: 150, source: 'dark' })
    )
    expect({ text: await readFile(mine, 'utf8'), at: (await stat(mine)).mtimeMs }).toEqual(before)
    expect(await readFile(old, 'utf8')).toBe('{"zoom":1.4}')
  })
})

test('A2 单独刷新一个来源不改变已收藏的条目', async () => {
  // The stand-ins of the tests answer for this source, so nothing asks the network.
  const refresh = (page: Page) =>
    page.evaluate(() =>
      window.therss!.refreshSourceContent!('folo:302').then(
        () => 'refreshed',
        () => 'refused'
      )
    )
  await inProfile(async (profile) => {
    await withWindow(profile, async (page) => {
      const environment = await page.evaluate(() => window.therss!.unified!.getEnvironment())
      expect(environment).toMatchObject({
        ...{ mode: 'normal', canWriteWiki: true, canRefreshSources: true }
      })
      expect(await refresh(page)).toBe('refreshed')
      // The source brings the same ID with its own title and summary again.
      const item = () =>
        readDatabase(profile, (database) =>
          database.prepare("SELECT * FROM discovery_item WHERE source = 'folo:302'").all()
        )
      expect(item()).toHaveLength(1)
      const other = new Database(join(profile, 'therss.sqlite'))
      other.exec(`UPDATE discovery_item SET title = 'Kept title', summary = 'Kept summary',
        triage_state = 'saved', triage_updated_at = '2026-12-01T08:00:00.000Z'`)
      other.close()
      const saved = item()
      expect(await refresh(page)).toBe('refreshed')
      expect(item()).toEqual(saved)
    })
  })
})

test('桌面测试中的主进程没有真实网络，错误只写主机名', async () => {
  await inProfile((profile) =>
    withWindow(profile, async (_, application) => {
      const errors = await application.evaluate(async ({ net }) => {
        const https = process.getBuiltinModule('node:https')
        const address = 'https://host.invalid/path?query=private'
        const calls = [
          () => fetch(address),
          () => net.fetch(address),
          async () => net.request(address),
          async () => https.get(address)
        ]
        return Promise.all(
          calls.map((call) =>
            call().then(
              () => 'sent',
              (error: unknown) => String(error)
            )
          )
        )
      })
      const message = 'The desktop tests have no stand-in for a request to host.invalid'
      expect(errors).toEqual(Array(4).fill(`MissingStandInError: ${message}`))
    })
  )
})

for (const order of ['activate', 'quit'] as const)
  test(`Q3 退出时不再打开窗口，先收到的是 ${order}`, async () => {
    test.skip(process.platform !== 'darwin', 'Only macOS sends “activate” without a window.')
    await inProfile(async (profile) => {
      const application = await launchDesktop(profile, 'unified')
      const child = application.process()
      const result = join(profile, 'opened-windows.txt')
      try {
        await (await application.firstWindow()).waitForLoadState('domcontentloaded')
        const windows = () =>
          application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
        await application.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().forEach((window) => window.close())
        )
        await expect.poll(windows).toBe(0)
        await application.evaluate(
          ({ app }, { file, isFirst }) => {
            const { writeFileSync } = process.getBuiltinModule('node:fs')
            let opened = 0
            app.on('browser-window-created', () => (opened += 1))
            process.on('exit', () => writeFileSync(file, String(opened)))
            setImmediate(() => {
              if (isFirst) app.emit('activate')
              app.quit()
              if (!isFirst) app.emit('activate')
            })
          },
          { file: result, isFirst: order === 'activate' }
        )
        await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 5_000 }).toBe(0)
        expect(await readFile(result, 'utf8')).toBe('0')
      } finally {
        if (child.exitCode === null && child.signalCode === null) await application.close()
      }
    })
  })
