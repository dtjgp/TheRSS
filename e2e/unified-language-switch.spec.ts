import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchDesktop, loadedWindow, withTemporaryDirectory } from './support/unifiedApp'
import { languageChoice as choice, openAppearance } from './support/unifiedLanguage'

/**
 * Step M5-0a: one saved language for the page, the menu and the system windows. The texts of the
 * pages come with steps M5-0b and M5-0c, and `unified-language.spec.ts` of step M5-0d reads them.
 */

const FILE = 'unified-ui.json'

async function withWindow(
  profile: string,
  run: (page: Page, application: ElectronApplication) => Promise<void>
): Promise<void> {
  const application = await launchDesktop(profile, 'unified', { THERSS_E2E_NATIVE_DIALOGS: '1' })
  try {
    const page = await loadedWindow(application)
    await run(page, application)
  } finally {
    await application.close()
  }
}
const inProfile = (run: (profile: string) => Promise<void>) =>
  withTemporaryDirectory((directory) => run(join(directory, 'profile')))

const documentLanguage = (page: Page) => page.evaluate(() => document.documentElement.lang)
const addressOf = (page: Page) => new URL(page.url()).searchParams.get('lang')

const menuOf = (application: ElectronApplication) =>
  application.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map(({ label }) => label))
const CHINESE_MENU = ['TheRSS', '文件', '编辑', '显示', '论文', '窗口', '帮助']
const ENGLISH_MENU = ['TheRSS', 'File', 'Edit', 'View', 'Paper', 'Window', 'Help']

/** What the system window for a folder says. macOS shows only the message. Nothing is shown here. */
async function folderMessage(page: Page, application: ElectronApplication): Promise<string> {
  await application.evaluate(({ dialog }) => {
    const shown = globalThis as { folderMessage?: string }
    dialog.showOpenDialog = (async (...given: unknown[]) => {
      shown.folderMessage = (given.at(-1) as { message?: string }).message ?? ''
      return { canceled: true, filePaths: [] }
    }) as never
  })
  await page.evaluate(() => window.therss!.chooseReaderFolder!())
  return application.evaluate(() => (globalThis as { folderMessage?: string }).folderMessage ?? '')
}

/** From now on each page notes the language of its document when it draws for the first time. */
const watchFirstFrames = (application: ElectronApplication) =>
  application.context().addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.getElementById('root')?.firstChild) return
      observer.disconnect()
      Object.assign(window, { firstLanguage: document.documentElement.lang })
    })
    observer.observe(document, { childList: true, subtree: true })
  })
const firstLanguage = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => 'firstLanguage' in window)).toBe(true)
  return page.evaluate(() => (window as unknown as { firstLanguage: string }).firstLanguage)
}

test('LA1 选择 English 后不重启，三处都改变；重新载入、重新打开和重启后第一帧也是英文', async () => {
  await inProfile(async (profile) => {
    await withWindow(profile, async (page, application) => {
      expect([await documentLanguage(page), addressOf(page)]).toEqual(['zh-CN', 'zh'])
      expect(await menuOf(application)).toEqual(CHINESE_MENU)
      expect(await folderMessage(page, application)).toBe('选择报告文件夹')
      await openAppearance(page, 'zh')
      await expect(choice(page)).toHaveValue('zh')
      const options = await choice(page)
        .locator('option')
        .evaluateAll((all) => all.map((one) => [one.textContent, one.getAttribute('lang')]))
      expect(options).toEqual([
        ['中文', 'zh-CN'],
        ['English', 'en']
      ])

      await choice(page).focus()
      await choice(page).selectOption('en')
      await expect(choice(page, /^Language$/u)).toHaveValue('en')
      await expect(choice(page)).toBeFocused()
      await expect(page.getByRole('heading', { name: 'Theme', exact: true })).toBeVisible()
      expect([await documentLanguage(page), addressOf(page)]).toEqual(['en', 'en'])
      expect(await menuOf(application)).toEqual(ENGLISH_MENU)
      expect(await folderMessage(page, application)).toBe('Choose the report folder')
      expect(JSON.parse(await readFile(join(profile, FILE), 'utf8'))).toMatchObject({
        ...{ version: 1, language: 'en' }
      })

      await watchFirstFrames(application)
      await page.reload()
      expect(await firstLanguage(page)).toBe('en')
      expect(addressOf(page)).toBe('en')

      const next = application.waitForEvent('window')
      await application.evaluate(async ({ app, BrowserWindow }) => {
        const [window] = BrowserWindow.getAllWindows()
        await new Promise<void>((closed) => {
          window!.once('closed', closed)
          window!.close()
        })
        app.emit('activate')
      })
      const reopened = await next
      expect(await firstLanguage(reopened)).toBe('en')
      expect(addressOf(reopened)).toBe('en')
      expect(await menuOf(application)).toEqual(ENGLISH_MENU)
    })

    await withWindow(profile, async (page, application) => {
      expect([await documentLanguage(page), addressOf(page)]).toEqual(['en', 'en'])
      expect(await menuOf(application)).toEqual(ENGLISH_MENU)
      // And back, without a restart.
      await openAppearance(page, 'en')
      await choice(page).selectOption('zh')
      await expect(choice(page, /^语言$/u)).toHaveValue('zh')
      expect([await documentLanguage(page), addressOf(page)]).toEqual(['zh-CN', 'zh'])
      expect(await menuOf(application)).toEqual(CHINESE_MENU)
    })
  })
})

test('LA2 文件中的语言无效时是中文，其他三项保留；无效的请求不改变文件', async () => {
  await inProfile(async (profile) => {
    await withWindow(profile, async () => undefined)
    const file = join(profile, FILE)
    const kept = { theme: 'dark', zoom: 1.2, defaultRunner: 'codex' }
    await writeFile(file, JSON.stringify({ version: 1, ...kept, language: 'fr' }))
    const before = await readFile(file, 'utf8')
    await withWindow(profile, async (page, application) => {
      expect(await documentLanguage(page)).toBe('zh-CN')
      expect(await menuOf(application)).toEqual(CHINESE_MENU)
      const read = () =>
        page.evaluate(async () => (await window.therss!.unified!.getEnvironment()).preferences)
      expect(await read()).toEqual({ ...kept, language: 'zh' })
      const answer = await page.evaluate(() =>
        window.therss!.unified!.savePreference({ language: 'fr' } as never)
      )
      expect(answer).toEqual({ status: 'not-saved' })
      expect(await read()).toEqual({ ...kept, language: 'zh' })
    })
    expect(await readFile(file, 'utf8')).toBe(before)
  })
})

test('LA3 没有写入时页面、菜单和系统文字都保持中文，并写出原因', async () => {
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      await openAppearance(page, 'zh')
      // A folder in the place of the file makes the rename fail, and nothing else.
      await mkdir(join(profile, FILE))
      await choice(page).selectOption('en')
      await expect(page.getByText('没有保存，请重试。')).toBeVisible()
      await expect(choice(page, /^语言$/u)).toHaveValue('zh')
      expect([await documentLanguage(page), addressOf(page)]).toEqual(['zh-CN', 'zh'])
      expect(await menuOf(application)).toEqual(CHINESE_MENU)
      expect(await folderMessage(page, application)).toBe('选择报告文件夹')
    })
  )
})

test('LA1 地址中的语言较旧时，重新载入后的第一帧也是已保存的语言，两个方向相同', async () => {
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      await watchFirstFrames(application)
      for (const [saved, old, name] of [
        ['en', 'zh', 'en'],
        ['zh', 'en', 'zh-CN']
      ] as const) {
        // The answer of the write does not reach the page, so its address stays as it was.
        await page.evaluate(async (language) => {
          await window.therss!.unified!.savePreference({ language })
        }, saved)
        expect(addressOf(page)).toBe(old)
        await page.reload()
        expect(await firstLanguage(page)).toBe(name)
        expect([await documentLanguage(page), addressOf(page)]).toEqual([name, saved])
      }
    })
  )
})

/** From now on a new file of preferences waits for its place, so `getEnvironment` waits, too. */
const holdSaving = (application: ElectronApplication) =>
  application.evaluate(() => {
    const disk = process.getBuiltinModule('node:fs/promises')
    const { rename } = disk
    const state = globalThis as SavingState
    const gate = new Promise<void>((resolve) => (state.release = resolve))
    disk.rename = async (...args) => {
      if (String(args[1]).endsWith('unified-ui.json')) {
        state.waiting = true
        await gate
      }
      return rename(...args)
    }
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
interface SavingState {
  waiting?: boolean
  release?: () => void
}
const isSaving = (application: ElectronApplication) =>
  expect.poll(() => application.evaluate(() => (globalThis as SavingState).waiting)).toBe(true)
/** Null while the file has no place yet. Every other failure is one of the test. */
async function savedLanguage(profile: string): Promise<unknown> {
  try {
    const text = await readFile(join(profile, FILE), 'utf8')
    return (JSON.parse(text) as { language?: unknown }).language
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
const releaseSaving = (application: ElectronApplication) =>
  application.evaluate(() => (globalThis as SavingState).release!())

test('LA3 保存还没有完成就关闭并重新打开，新窗口的第一帧、菜单和文件一致', async () => {
  await inProfile((profile) =>
    withWindow(profile, async (page, application) => {
      await watchFirstFrames(application)
      await openAppearance(page, 'zh')
      await holdSaving(application)
      await application.evaluate(({ dialog }) => {
        dialog.showMessageBox = (async (...given: unknown[]) => {
          const { buttons = [], cancelId } = given.at(-1) as {
            buttons?: string[]
            cancelId?: number
          }
          return {
            response: buttons.findIndex((_, index) => index !== cancelId),
            checkboxChecked: false
          }
        }) as never
      })
      await choice(page).selectOption('en')
      await isSaving(application)

      const next = application.waitForEvent('window')
      await application.evaluate(async ({ app, BrowserWindow }) => {
        const [window] = BrowserWindow.getAllWindows()
        await new Promise<void>((closed) => {
          window!.once('closed', closed)
          window!.close()
        })
        app.emit('activate')
      })
      const reopened = await next
      await reopened.waitForLoadState('domcontentloaded')
      expect(addressOf(reopened)).toBe('zh')
      expect(await reopened.evaluate(() => 'firstLanguage' in window)).toBe(false)
      await releaseSaving(application)
      expect(await firstLanguage(reopened)).toBe('en')
      expect(addressOf(reopened)).toBe('en')
      expect(await menuOf(application)).toEqual(ENGLISH_MENU)
      expect(JSON.parse(await readFile(join(profile, FILE), 'utf8'))).toMatchObject({
        language: 'en'
      })
    })
  )
})

for (const kind of ['close', 'quit'] as const)
  test(`Q1 首读未返回时${kind === 'close' ? '关窗' : '退出'}：不询问，迟到的页面全程不能编辑`, async () => {
    await inProfile((profile) =>
      withWindow(profile, async (page, application) => {
        const child = application.process()
        await application.evaluate(({ dialog }) => {
          const state = globalThis as { questions?: number }
          state.questions = 0
          dialog.showMessageBox = (async () => {
            state.questions! += 1
            return { response: 0, checkboxChecked: false }
          }) as never
        })
        await holdSaving(application)
        await page.evaluate(() => void window.therss!.unified!.savePreference({ language: 'en' }))
        await isSaving(application)
        // Each look at a page with content notes whether it could be used at that moment.
        await application.context().addInitScript(() => {
          const looks = { drawn: 0, usable: 0 }
          Object.assign(window, { looks })
          const look = () => {
            if (!document.getElementById('root')?.firstChild) return
            looks.drawn += 1
            if (!document.body.hasAttribute('inert')) looks.usable += 1
          }
          new MutationObserver(look).observe(document, {
            ...{ attributes: true, childList: true, subtree: true }
          })
          setInterval(look, 20)
        })
        await page.reload()
        expect(await page.evaluate(() => document.getElementById('root')!.childElementCount)).toBe(
          0
        )

        await application.evaluate(({ app, BrowserWindow }, how) => {
          const [window] = BrowserWindow.getAllWindows()
          if (how === 'quit') return void setTimeout(() => app.quit(), 0)
          // The window that the application has left stays, so that its page can still appear.
          const close = window!.close.bind(window)
          const state = globalThis as { closings?: number; closeNow?: () => void }
          Object.assign(state, { closings: 0, closeNow: close })
          window!.close = () => void (state.closings! += 1)
          close()
        }, kind)
        if (kind === 'close')
          await expect
            .poll(() => application.evaluate(() => (globalThis as { closings?: number }).closings))
            .toBe(1)
        const settings = page.getByRole('button', {
          ...{ name: '设置', exact: true, includeHidden: true }
        })
        await expect(settings).toHaveCount(1)
        await settings.dispatchEvent('click')
        for (const key of ['Tab', 'Enter', 'Meta+k', 'x']) await page.keyboard.press(key)
        await page.waitForTimeout(500)
        // Neither the settings nor the search opened, and no field has a text.
        expect(
          await page.evaluate(() => ({
            tabs: document.querySelectorAll('[role="tab"]').length,
            focused: document.activeElement === document.body,
            texts: [...document.querySelectorAll('input, textarea')]
              .map((field) => (field as HTMLInputElement).value)
              .filter(Boolean)
          }))
        ).toEqual({ tabs: 0, focused: true, texts: [] })
        const looks = await page.evaluate(
          () => (window as unknown as { looks: { drawn: number; usable: number } }).looks
        )
        expect(looks.drawn).toBeGreaterThan(5)
        expect(looks.usable).toBe(0)
        expect(
          await application.evaluate(() => (globalThis as { questions?: number }).questions)
        ).toBe(0)

        await releaseSaving(application)
        if (kind === 'close') {
          const closed = page.waitForEvent('close')
          await application.evaluate(() => (globalThis as { closeNow?: () => void }).closeNow!())
          await closed
        } else
          await expect.poll(() => child.signalCode ?? child.exitCode, { timeout: 15_000 }).toBe(0)
        // A closed window does not wait for the file; only an application that quits does.
        const saved = () => savedLanguage(profile)
        if (kind === 'close') await expect.poll(saved, { timeout: 5_000 }).toBe('en')
        else expect(await saved()).toBe('en')
      })
    )
  })
