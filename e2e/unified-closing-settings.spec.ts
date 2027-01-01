import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import type { MessageBoxOptions } from 'electron'
import { launchDesktop, withTemporaryDirectory } from './support/unifiedApp'
import { isFrozen, leaves, NOTHING, requestClose } from './support/unifiedClosing'
import { notesOf } from './support/unifiedDetail'
import {
  cipherOf,
  filesWith,
  isBoxEmpty,
  newKey,
  placesInPage,
  protectKeys,
  typeKey
} from './support/unifiedKeys'
import { menuCommand } from './support/unifiedMenu'
import { unified } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'
import { button, gateOf, openPage } from './support/unifiedWiki'

/**
 * Q1 for the settings: closing with the real form of the model service and its password box. The
 * keys are synthetic, and an assertion only compares them. Contract: M4_CONTRACT.md, section 10.
 */
protectKeys()

const SERVICE = { 名称: 'Service', 地址: 'https://service.example/v1', 模型: 'small-model' }
const DRAFT = 'A note that is not saved'

const openAnalysis = async (page: Page) => {
  await button(page, '设置').click()
  await page.getByRole('tab', { name: '分析', exact: true }).click()
  await expect(page.getByLabel('密钥', { exact: true })).toBeVisible()
}
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const hasKey = (page: Page, key: string): Promise<boolean> =>
  page.evaluate(
    (text) => document.querySelector<HTMLInputElement>('input[type="password"]')!.value === text,
    key
  )

type Shown = {
  readonly [Key in 'message' | 'detail' | 'buttons']: MessageBoxOptions[Key] | undefined
}
interface MainProcess {
  therssQuestions?: { answer: number | 'wait'; readonly shown: Shown[]; end?: () => void }
  therssRelease?: () => void
}
/** The real question of the application, but the system does not show it. The first answer is “返回”. */
const recordQuestions = (application: ElectronApplication) =>
  application.evaluate(({ dialog }) => {
    const state: NonNullable<MainProcess['therssQuestions']> = { answer: 0, shown: [] }
    ;(globalThis as MainProcess).therssQuestions = state
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const { message, detail, buttons } = args.at(-1) as MessageBoxOptions
      state.shown.push({ message, detail, buttons })
      if (state.answer === 'wait') await new Promise<void>((resolve) => (state.end = resolve))
      return { response: state.answer, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  })
const questions = (application: ElectronApplication) =>
  application.evaluate(() => (globalThis as MainProcess).therssQuestions!.shown)
/** Also answers a question that waits. */
const answerWith = (application: ElectronApplication, answer: number | 'wait') =>
  application.evaluate((_electron, value) => {
    const state = (globalThis as MainProcess).therssQuestions!
    state.answer = value
    state.end?.()
  }, answer)
/** Everything that a person could still press while the question is open. */
async function pressEverything(page: Page, application: ElectronApplication): Promise<void> {
  for (const label of ['撤销', '发现', '分析', '统计', '查找'])
    await menuCommand(application, label)
  for (const name of ['Meta+k', 'Escape', 'Enter', 'x', 'Backspace', 'Meta+v'])
    await page.keyboard.press(name)
}

async function withWindow(
  run: (open: {
    readonly page: Page
    readonly application: ElectronApplication
    readonly profile: string
    readonly directory: string
  }) => Promise<void>
): Promise<void> {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    const extra = { THERSS_E2E_NATIVE_DIALOGS: '1' }
    const application = await launchDesktop(profile, 'unified', extra)
    try {
      const page = await application.firstWindow()
      await recordQuestions(application)
      await openAnalysis(page)
      await run({ page, application, profile, directory })
    } finally {
      await application.close()
    }
  })
}

test('Q1 设置中的修改：真实的提醒只写设置；询问期间按键不起作用，返回后字段、密钥和焦点不变，放弃后都不保存', async () => {
  const key = newKey(38)
  await withWindow(async ({ page, application, profile, directory }) => {
    for (const [name, value] of Object.entries(SERVICE)) await field(page, name).fill(value)
    await typeKey(page, key)
    for (let count = 1; count <= 2; count++) {
      if (count === 2) await answerWith(application, 'wait')
      await requestClose({ application })
      await expect.poll(() => questions(application)).toHaveLength(count)
      if (count === 2) {
        await pressEverything(page, application)
        await answerWith(application, 0)
      }
      await expect.poll(() => isFrozen({ page })).toBe(false)
      const [question] = (await questions(application)).slice(-1)
      expect(question!.message).toBe('有内容还没有保存')
      expect(question!.detail!.split('\n').slice(0, 2)).toEqual(['设置中的修改', ''])
      expect(question!.buttons).toEqual(['返回', '不保存并关闭'])
      for (const [name, value] of Object.entries(SERVICE))
        await expect(field(page, name)).toHaveValue(value)
      expect(await hasKey(page, key)).toBe(true)
      await expect(page.getByLabel('密钥', { exact: true })).toBeFocused()
    }
    // The key is in the box only, also after the question.
    expect(await placesInPage(page, key)).toEqual([])
    await answerWith(application, 1)
    const closed = page.waitForEvent('close')
    await requestClose({ application })
    await closed
    expect(await questions(application)).toHaveLength(3)
    const database = new Database(join(profile, 'therss.sqlite'), { readonly: true })
    expect(database.prepare('SELECT count(*) FROM model_provider').pluck().get()).toBe(0)
    database.close()
    expect(await filesWith(directory, key)).toEqual([])
  })
})

test('Q1 设置改回原来的值，或已经保存，关闭时不提醒', async () => {
  const key = newKey(40)
  await withWindow(async ({ page, application }) => {
    await field(page, '名称').fill('Something')
    await field(page, '名称').fill('')
    await field(page, '研究背景').fill('Edge intelligence')
    await button(page, '保存研究背景').click()
    for (const [name, value] of Object.entries(SERVICE)) await field(page, name).fill(value)
    await typeKey(page, key)
    await button(page, '保存').click()
    await expect(
      page.locator('.tr-setting-status').getByText('已保存', { exact: true })
    ).toHaveCount(2)
    expect(await isBoxEmpty(page)).toBe(true)
    const closed = page.waitForEvent('close')
    await requestClose({ application })
    await closed
    expect(await questions(application)).toEqual([])
  })
})

test('Q1 关闭时正在保存密钥：在 2 秒内完成就不提醒，密钥已保存', async () => {
  const key = newKey(42)
  await withWindow(async ({ page, application, profile }) => {
    await application.evaluate(({ ipcMain }) => {
      const channel = 'unified:save-provider'
      type Handler = (...args: unknown[]) => Promise<unknown>
      const { _invokeHandlers: handlers } = ipcMain as unknown as {
        _invokeHandlers: Map<string, Handler>
      }
      const handler = handlers.get(channel)!
      const held = new Promise<void>((resolve) => {
        ;(globalThis as MainProcess).therssRelease = resolve
      })
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, async (...args) => {
        await held
        return handler(...args)
      })
    })
    for (const [name, value] of Object.entries(SERVICE)) await field(page, name).fill(value)
    await typeKey(page, key)
    await button(page, '保存').click()
    const closed = page.waitForEvent('close')
    await requestClose({ application })
    await expect.poll(() => isFrozen({ page })).toBe(true)
    await application.evaluate(() => (globalThis as MainProcess).therssRelease!())
    await closed
    expect(await questions(application)).toEqual([])
    const database = new Database(join(profile, 'therss.sqlite'), { readonly: true })
    const stored = database.prepare('SELECT secret_ciphertext FROM model_provider').pluck().get()
    database.close()
    expect((stored as Buffer).toString('utf8') === cipherOf(key)).toBe(true)
  })
})

test('Q1 询问期间菜单和快捷键不起作用；返回后设置页、修改和摘记草稿仍在', async () => {
  await withTrial(async (open) => {
    const { page, application, control } = open
    const { reader, row } = unified(page)
    const openNotes = async () => {
      await row('Sparse Memory Routing').click()
      await reader.getByRole('tab', { name: /^摘记/u }).click()
    }
    await button(page, '使用这个文件夹').click()
    await openNotes()
    await notesOf(page).draft.fill(DRAFT)
    await openAnalysis(page)
    await field(page, '研究背景').fill('Edge intelligence')
    const save = await gateOf(open, 'saveDiscoverPersonalizationPrompt')
    const analyze = await gateOf(open, 'analyzeItem')
    await control('pause', 'leave')
    await control('answer', 'leave', { value: false })
    await requestClose(open)
    await expect.poll(() => control('waiting', 'leave')).toBe(1)
    await pressEverything(page, application)
    expect(await leaves(open)).toEqual([{ kind: 'close', ...NOTHING, notes: true, settings: true }])
    await control('release', 'leave')
    await expect.poll(() => isFrozen(open)).toBe(false)
    expect([await save.calls(), await analyze.calls()]).toEqual([[], []])
    await expect(page.getByRole('tab', { name: '分析', selected: true })).toBeVisible()
    await expect(field(page, '研究背景')).toHaveValue('Edge intelligence')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await openPage(page, '今日')
    await openNotes()
    await expect(notesOf(page).draft).toHaveValue(DRAFT)
  })
})
