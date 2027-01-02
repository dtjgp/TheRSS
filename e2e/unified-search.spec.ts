import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import {
  addNotes,
  arxivKey,
  changeLibrary,
  libraryMarks,
  libraryNotes,
  readDatabase,
  reportOrigin,
  saveResult
} from './support/unifiedLibrary'
import { readyForKeys } from './support/unifiedApp'
import { inBothOrders, menuCommand, redo } from './support/unifiedMenu'
import { resizeTo, storedMarks, unified } from './support/unifiedReading'
import { startTrial, withPrepared, withTrial, type OpenTrial } from './support/unifiedTrial'
import { addVersionsToProfile } from './support/unifiedVersions'
import { gateOf } from './support/unifiedWiki'

const TITLE = 'Same title in two searches'
const paper = (number: string, title = TITLE) => ({
  id: `arxiv:${number}`,
  source: 'arxiv',
  kind: 'paper',
  externalId: number,
  title,
  summary: `Abstract of ${number} about edge intelligence.`,
  url: `https://arxiv.org/abs/${number}`,
  publishedAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  authors: ['Ada Example'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
})

let runs = 0
/** One search that finds only this paper. Returns its session. */
async function discover(
  { page, control }: OpenTrial,
  item: ReturnType<typeof paper>,
  intent = 'edge intelligence'
): Promise<string> {
  await control('answer', 'source:arxiv', { value: [item] })
  return page.evaluate(
    async ([question, run]) => {
      const { id } = await window.therss!.searchDiscover(
        { intent: question, sources: ['arxiv'], runner: 'model-provider' },
        run
      )
      return id
    },
    [intent, `6f1c1b5e-7a35-4e0e-9f1d-0000000001${String(++runs).padStart(2, '0')}`] as const
  )
}

const box = (page: Page) => {
  const field = page.getByRole('combobox', { name: '搜索' })
  const rows = page.getByRole('option')
  return {
    field,
    rows,
    selected: page.locator('[role="option"][aria-selected="true"]'),
    list: page.getByRole('listbox', { name: '搜索结果' }),
    /** In the message of the list; the line about the daily reports can have one too. */
    retry: page
      .locator('.tr-search-list')
      .getByRole('status')
      .getByRole('button', { name: '重试' }),
    /** The number is in the text only of rows that nothing else tells apart; “已读” can do that. */
    paperRow: (number: string) => rows.and(page.locator(`[data-action*="${number}"]`)),
    scope: (name: string) =>
      page.getByRole('group', { name: '搜索范围' }).getByRole('button', { name })
  }
}
/** From the field: the third scope after “全部”, and the button below the seven scopes. */
const TO_RESULTS = 4
const TO_RETRY = 8
const pressTab = async (page: Page, times: number) => {
  for (let time = 0; time < times; time++) await page.keyboard.press('Tab')
}
/** Later steps add more text fields; this one takes their place. */
async function addDraft(page: Page): Promise<Locator> {
  await page.evaluate(() => {
    const area = document.createElement('textarea')
    area.setAttribute('aria-label', 'Draft')
    area.style.cssText = 'position: fixed; right: 8px; bottom: 8px'
    document.body.append(area)
  })
  return page.getByRole('textbox', { name: 'Draft' })
}
type TextControl = HTMLInputElement | HTMLTextAreaElement
const selectBackward = (field: Locator) =>
  field.evaluate((node: TextControl) => {
    node.focus()
    node.setSelectionRange(1, 5, 'backward')
  })
const selectionOf = (field: Locator) =>
  field.evaluate((node: TextControl) => [
    node.selectionStart,
    node.selectionEnd,
    node.selectionDirection
  ])
const heading = (page: Page) => unified(page).reader.getByRole('heading', { level: 1 })
const visiblePages = (page: Page) => page.locator('.tr-surface:not([hidden])')

interface HeldCalls {
  heldCalls?: { release: () => void }
}
/** The next call of one interface is refused, or its reply waits for `release`. */
const intercept = (application: ElectronApplication, channel: string, how: 'refuse' | 'hold') =>
  application.evaluate(
    ({ ipcMain }, [name, action]) => {
      type Handler = (...args: unknown[]) => unknown
      const { _invokeHandlers: handlers } = ipcMain as unknown as {
        _invokeHandlers: Map<string, Handler>
      }
      const real = handlers.get(name)!
      const released = new Promise<void>((resolve) => {
        ;(globalThis as HeldCalls).heldCalls = { release: resolve }
      })
      handlers.set(name, async (...args) => {
        handlers.set(name, real)
        if (action === 'refuse') throw new Error('Refused by the test')
        const reply = await real(...args)
        await released
        return reply
      })
    },
    [channel, how] as const
  )
const release = (application: ElectronApplication) =>
  application.evaluate(() => (globalThis as HeldCalls).heldCalls!.release())

/** Every local search from now on, as `text scope`. The answers stay the real ones. */
async function countSearches(application: ElectronApplication): Promise<() => Promise<string[]>> {
  await application.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, ...args: unknown[]) => unknown
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
    }
    const real = handlers.get('library:search')!
    const searches: string[] = []
    ;(globalThis as { searches?: string[] }).searches = searches
    handlers.set('library:search', (event, ...args) => {
      const [query, scope] = args
      searches.push(`${String(query)} ${String(scope)}`)
      return real(event, ...args)
    })
  })
  return () => application.evaluate(() => (globalThis as { searches?: string[] }).searches!)
}

/** The stored state of one item, from the database file. */
function triageOf({ trial }: OpenTrial, itemId: string): unknown {
  const database = new Database(join(trial.profile, 'therss.sqlite'), { readonly: true })
  try {
    return database
      .prepare('SELECT triage_state FROM discovery_item WHERE id = ?')
      .pluck()
      .get(itemId)
  } finally {
    database.close()
  }
}

test('B5 ⌘K 和 ⌘F 聚焦同一搜索框，并在应用内打开准确的记录', async () => {
  await withTrial(async (open) => {
    const { application, page, control } = open
    const { field, rows, selected, list, paperRow, scope } = box(page)
    await discover(open, paper('2601.00301v1'))
    await discover(open, paper('2601.00302v1'))

    const settings = page.getByRole('button', { name: '设置' })
    await expect(page.getByRole('banner').getByRole('combobox')).toHaveCount(1)
    for (const press of [
      () => page.keyboard.press('Meta+k'),
      () => menuCommand(application, 'CommandOrControl+F')
    ]) {
      await settings.focus()
      await press()
      await expect(field).toBeFocused()
      await expect(page.getByText('输入至少 2 个字符')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(settings).toBeFocused()
      await expect(list).toHaveCount(0)
    }

    await page.keyboard.press('Meta+k')
    await page.keyboard.type('same title')
    await expect(rows).toHaveCount(3)
    await scope('检索结果').click()
    await expect(rows).toHaveCount(3)
    await expect(selected).toContainText('arXiv 2601.00302')
    await page.keyboard.press('ArrowDown')
    await expect(selected).toContainText(TITLE)
    await expect(selected).toContainText('arXiv 2601.00301')
    await page.keyboard.press('Enter')

    await expect(heading(page)).toHaveText(TITLE)
    const { reader } = unified(page)
    await expect(reader).toContainText('arXiv 2601.00301')
    await expect(reader).toContainText('Abstract of 2601.00301v1')
    await expect(reader).not.toContainText('2601.00302')
    await expect(page.getByText(/^来自 \d+月\d+日的检索：edge intelligence$/u)).toBeVisible()
    await expect(visiblePages(page)).toHaveCount(1)
    expect(await control('opened')).toEqual([])
    expect(application.windows()).toHaveLength(1)

    await page.getByRole('button', { name: '返回', exact: true }).click()
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('same title')
    await expect(scope('检索结果')).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(3)
    await expect(paperRow('2601.00301')).toHaveAttribute('aria-selected', 'true')
    // Opening it has marked it as read.
    await expect(selected).toContainText('已读')
  })
})

test('B5 按键选范围、鼠标打开后回到搜索框；从记录打开另一条，一次返回', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const { field, rows, selected, paperRow, scope } = box(page)
    await discover(open, paper('2601.00301v1'))
    await discover(open, paper('2601.00302v1'))
    // Only the two searches above asked the simulated services, now and at the end.
    const asked = { plan: 2, 'source:arxiv': 2 }
    expect(await control('calls')).toEqual(asked)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('same title')
    await expect(rows).toHaveCount(3)
    await pressTab(page, TO_RESULTS)
    await expect(scope('检索结果')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(selected).toContainText('arXiv 2601.00302')
    await rows.filter({ hasText: '2601.00301' }).click()
    const { reader } = unified(page)
    await expect(reader).toContainText('Abstract of 2601.00301v1')
    // The reasons of the search are shown in Chinese.
    await expect(reader).toContainText('摘要包含“edge intelligence”')

    // From this record to the other one.
    await page.keyboard.press('Meta+k')
    await expect(rows).toHaveCount(3)
    await paperRow('2601.00302').click()
    await expect(reader).toContainText('arXiv 2601.00302')
    await expect(reader).toContainText('Abstract of 2601.00302v1')
    await expect(reader).not.toContainText('2601.00301')
    expect(await control('calls')).toEqual(asked)
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await expect(page.locator('.tr-record')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '返回', exact: true })).toHaveCount(0)
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('same title')
    await expect(scope('检索结果')).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(3)
    expect(await control('calls')).toEqual(asked)
  })
})

test('B5 第二次换词和范围，再打开第三条：一次返回恢复首组搜索', async () => {
  await withTrial(async (open) => {
    const { application, page, control, trial } = open
    const { field, rows, selected, paperRow, scope } = box(page)
    const ui = unified(page)
    const back = page.getByRole('button', { name: '返回', exact: true })
    await discover(open, paper('2601.00301v1'))
    await discover(open, paper('2601.00302v1'))
    await discover(open, paper('2601.00303v1', 'Another title for the second search'))
    const asked = { plan: 3, 'source:arxiv': 3 }
    expect(await control('calls')).toEqual(asked)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await ui.row('Sparse Memory Routing').click()
    await ui.reader.getByRole('tab', { name: '关联' }).click()
    const settings = page.getByRole('button', { name: '设置' })
    await settings.focus()

    const openFirst = async () => {
      await page.keyboard.press('Meta+k')
      await page.keyboard.type('same title')
      await scope('检索结果').click()
      await expect(rows).toHaveCount(3)
      await expect(paperRow('2601.00302')).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('ArrowDown')
      await expect(paperRow('2601.00301')).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Enter')
      await expect(ui.reader).toContainText('Abstract of 2601.00301v1')
    }
    const openSecond = async () => {
      await page.keyboard.press('Meta+k')
      await page.keyboard.type('another title')
      await scope('全部').click()
      await expect(selected).toContainText('Another title for the second search')
      await page.keyboard.press('Enter')
      await expect(ui.reader).toContainText('Abstract of 2601.00303v1')
    }
    const openThird = async () => {
      await page.keyboard.press('Meta+k')
      await page.keyboard.type('two searches')
      await expect(rows).toHaveCount(3)
      await paperRow('2601.00302').click()
      await expect(ui.reader).toContainText('Abstract of 2601.00302v1')
    }
    const searches = await countSearches(application)
    /** An opened paper is marked as read, and an open list asks once more when that is stored. */
    const isMarked = async (number: string) => {
      await expect.poll(() => libraryMarks(trial.profile, arxivKey(number)).read).toBe(true)
      await page.waitForTimeout(400)
    }
    const isFirstAgain = async () => {
      await expect(page.locator('.tr-record')).toHaveCount(0)
      await expect(ui.title).toHaveText('12月20日')
      await expect(ui.reader.getByRole('tab', { name: '关联' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('same title')
      await expect(scope('检索结果')).toHaveAttribute('aria-pressed', 'true')
      await expect(scope('全部')).toHaveAttribute('aria-pressed', 'false')
      await expect(paperRow('2601.00301')).toHaveAttribute('aria-selected', 'true')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(0)).toHaveAttribute('data-action', /2601.00302/u)
      await expect(rows.nth(1)).toHaveAttribute('data-action', /2601.00301/u)
    }

    await openFirst()
    await openSecond()
    // The reply for one more search on the record page comes only after the return.
    await page.keyboard.press('Meta+k')
    await isMarked('2601.00303')
    await intercept(application, 'library:search', 'hold')
    const before = (await searches()).length
    await page.keyboard.type('late words')
    await page.waitForTimeout(400)
    // The list covers the button; it closes when the focus leaves it.
    await back.focus()
    await back.click()
    await isFirstAgain()
    await release(application)
    await page.waitForTimeout(400)
    await isFirstAgain()
    // After the late one only the first search was asked again, and only on this computer.
    expect((await searches()).slice(before)).toEqual(['late words all', 'same title results'])
    expect(await control('calls')).toEqual(asked)
    await page.keyboard.press('Escape')
    await expect(settings).toBeFocused()

    await openFirst()
    await openSecond()
    await openThird()
    await isMarked('2601.00302')
    const third = (await searches()).length
    await back.click()
    await isFirstAgain()
    // Both papers are read now and have one title, so the rows show the user their numbers again.
    await expect(rows.nth(0)).toContainText('arXiv 2601.00302')
    await expect(rows.nth(1)).toContainText('arXiv 2601.00301')
    await page.waitForTimeout(400)
    expect((await searches()).slice(third)).toEqual(['same title results'])
    expect(await control('calls')).toEqual(asked)
    expect(await control('opened')).toEqual([])
  })
})

test('B5 从“查看”进入记录，返回后仍是进入前的搜索文字，不打开弹层', async () => {
  await withTrial(async (open) => {
    const { application, page, control } = open
    const { field, rows, selected, list, scope } = box(page)
    const ui = unified(page)
    const analyzed = paper('2601.00301v1', 'One analyzed paper')
    await discover(open, analyzed)
    await discover(open, paper('2601.00302v1', 'Another paper'))
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await expect(ui.title).toHaveText('12月20日')

    await page.keyboard.press('Meta+k')
    await page.keyboard.type('one analyzed')
    await scope('检索结果').click()
    await expect(selected).toContainText(analyzed.title)
    await page.keyboard.press('Enter')
    await ui.reader.getByRole('tab', { name: '分析' }).click()
    await control('pause', 'analysis')
    await ui.reader.getByRole('button', { name: '开始分析' }).click()
    await expect.poll(() => control('waiting', 'analysis')).toBe(1)
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await expect(selected).toContainText(analyzed.title)
    // The list closes and the text stays.
    await ui.row('Quantized Attention').focus()
    await expect(list).toHaveCount(0)
    await expect(field).toHaveValue('one analyzed')
    await control('release', 'analysis')
    await page.getByRole('button', { name: '查看', exact: true }).click()
    await expect(page.getByText('来自分析记录')).toBeVisible()
    const asked = await control('calls')
    const searches = await countSearches(application)

    await page.keyboard.press('Meta+k')
    await page.keyboard.type('another paper')
    await scope('全部').click()
    await expect(selected).toContainText('Another paper')
    await page.keyboard.press('Enter')
    await expect(ui.reader).toContainText('Abstract of 2601.00302v1')
    const { length } = await searches()
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await expect(page.locator('.tr-record')).toHaveCount(0)
    await expect(ui.title).toHaveText('12月20日')
    await expect(field).toHaveValue('one analyzed')
    await page.waitForTimeout(400)
    await expect(field).not.toBeFocused()
    await expect(list).toHaveCount(0)
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
    expect((await searches()).slice(length)).toEqual([])

    await page.keyboard.press('Meta+k')
    await expect(scope('检索结果')).toHaveAttribute('aria-pressed', 'true')
    await expect(selected).toContainText(analyzed.title)
    await expect(rows).toHaveCount(2)
    expect((await searches()).slice(length)).toEqual(['one analyzed results'])
    expect(await control('calls')).toEqual(asked)
  })
})

test('正在编辑摘记时，在范围和“重试”按钮上按 Esc 只关闭搜索', async () => {
  await withTrial(async ({ application, page }) => {
    const { scope } = box(page)
    const popup = page.locator('.tr-search-list')
    const { row, reader } = unified(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await row('Sparse Memory Routing').click()
    await reader.getByRole('tab', { name: '摘记' }).click()
    await reader.getByRole('textbox', { name: '摘记', exact: true }).fill('one note')
    await reader.getByRole('button', { name: '保存', exact: true }).click()
    const edit = reader.getByRole('button', { name: '编辑', exact: true })
    const editField = reader.getByRole('textbox', { name: '编辑摘记' })
    const { retry } = box(page)
    await edit.click()
    await expect(editField).toBeFocused()
    for (const [target, tabs] of [
      [scope('全部'), 1],
      [retry, TO_RETRY]
    ] as const) {
      await page.keyboard.press('Meta+k')
      if (target === retry) await intercept(application, 'library:search', 'refuse')
      await page.keyboard.type('edge')
      await expect(target).toBeVisible()
      await pressTab(page, tabs)
      await expect(target).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(popup).toHaveCount(0)
      await expect(editField).toBeFocused()
      await expect(editField).toHaveValue('one note')
    }
    await page.keyboard.press('Escape')
    await expect(editField).toHaveCount(0)
    await expect(edit).toBeVisible()
    await expect(reader.getByRole('tab', { name: '摘记' })).toBeVisible()
  })
})

test('在范围按钮上按 Esc，不关闭分析、周报和发现页中的论文', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const { scope } = box(page)
    const popup = page.locator('.tr-search-list')
    const ui = unified(page)
    const title = heading(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await expect(ui.title).toHaveText('12月20日')
    const onlySearchCloses = async () => {
      const text = await title.innerText()
      await page.keyboard.press('Meta+k')
      await page.keyboard.type('edge')
      await expect(scope('全部')).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(scope('全部')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(popup).toHaveCount(0)
      await expect(title).toHaveText(text)
    }
    await ui.row('Sparse Memory Routing').click()
    await ui.reader.getByRole('button', { name: '专注阅读' }).click()
    await onlySearchCloses()
    await expect(ui.reader.getByRole('button', { name: '退出专注阅读' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(ui.reader.getByRole('button', { name: '专注阅读', exact: true })).toBeVisible()

    await ui.navigation.getByRole('button', { name: '周报' }).click()
    await ui.rows.first().getByRole('button').first().click()
    await onlySearchCloses()

    await ui.navigation.getByRole('button', { name: '发现' }).click()
    await page.getByRole('textbox', { name: '研究问题' }).fill('edge intelligence')
    await page.keyboard.press('Enter')
    await page
      .getByRole('button', { name: /Sparse Memory Routing$/u })
      .first()
      .click()
    await ui.reader.getByRole('tab', { name: '分析' }).click()
    await onlySearchCloses()
    await expect(ui.reader.getByRole('tab', { name: '分析' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  })
})

test('用按键重试后焦点回到搜索框，论文命令不改变后面的记录', async () => {
  await withTrial(async (open) => {
    const { application, page } = open
    const { field, rows, selected, list, scope } = box(page)
    const item = paper('2601.00301v1', 'One saved paper')
    const session = await discover(open, item)
    await saveResult(page, session, item.id)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('One saved')
    await scope('检索结果').click()
    await expect(selected).toContainText('One saved paper')
    await page.keyboard.press('Enter')
    await expect(unified(page).reader.getByRole('button', { name: '取消收藏' })).toBeEnabled()

    for (const key of ['Enter', 'Space']) {
      await page.keyboard.press('Meta+k')
      await page.keyboard.press('Backspace')
      await expect(page.getByText('输入至少 2 个字符')).toBeVisible()
      await intercept(application, 'library:search', 'refuse')
      await page.keyboard.type('saved paper')
      const { retry } = box(page)
      await expect(retry).toBeVisible()
      await page.keyboard.press('ArrowLeft')
      await pressTab(page, TO_RETRY)
      await expect(retry).toBeFocused()
      // Also on a button of the search the commands mean its text.
      await menuCommand(application, '不感兴趣')
      await page.keyboard.press(key)
      await expect(selected).toContainText('One saved paper')
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('saved paper')
      expect(
        await field.evaluate((element) => {
          const { selectionStart, selectionEnd } = element as HTMLInputElement
          return [selectionStart, selectionEnd]
        })
      ).toEqual([10, 10])
      await menuCommand(application, '不感兴趣')
      await page.keyboard.press('ArrowDown')
      await expect(selected).toContainText('在 22 个来源中检索“saved paper”')
      await page.keyboard.press('Escape')
      await expect(list).toHaveCount(0)
      await expect(rows).toHaveCount(0)
      await expect(heading(page)).toHaveText(item.title)
      expect(triageOf(open, item.id)).toBe('saved')
    }
  })
})

test('同一作品的两次分析只占一行，文字相同的两条摘记在窄窗口中也能区分', async () => {
  await withTrial(async (open) => {
    const { application, page } = open
    const item = paper('2601.00301v1', 'One analyzed paper')
    const session = await discover(open, item)
    await saveResult(page, session, item.id)
    await page.evaluate(async (id) => {
      await window.therss!.analyzeItem(id, 'claude')
      await window.therss!.analyzeItem(id, 'claude')
    }, item.id)
    await addNotes(page, '2601.00301', ['One analyzed note', 'One analyzed note'], {
      kind: 'item',
      itemId: item.id
    })
    const { rows, scope } = box(page)
    await resizeTo(application, page, 820, 600, 1.5)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('One analyzed')
    await scope('分析').click()
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toHaveText('One analyzed paper分析')
    await scope('摘记').click()
    await expect(rows).toHaveCount(3)
    const lines = rows.locator('small')
    for (const line of [lines.first(), lines.last()]) {
      await expect(line).toHaveText(/^摘记：One analyzed note · 编号 [0-9a-f]{8}$/u)
      await expect(line).toBeInViewport({ ratio: 1 })
      expect(await line.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true)
    }
    expect(new Set(await lines.allTextContents()).size).toBe(2)
  })
})

test('在“分析”范围中打开的是命中的那一份分析，不是最新的一份', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const item = paper('2601.00301v1', 'One analyzed paper')
    await saveResult(page, await discover(open, item), item.id)
    const stored: string[] = []
    for (const content of ['The earlier text about pruning.', 'The later text about routing.']) {
      await control('answer', 'analysis', { value: content })
      stored.push(
        await page.evaluate(
          async (id) => (await window.therss!.analyzeItem(id, 'claude')).id,
          item.id
        )
      )
    }
    expect(new Set(stored).size).toBe(2)
    const { rows, scope } = box(page)
    const { reader } = unified(page)
    const lines = reader.getByRole('list', { name: '分析记录' }).getByRole('listitem')
    // The newest analysis is the first line of the record. Both texts have the last words.
    for (const [words, line, text] of [
      ['about pruning', 1, 'The earlier text about pruning.'],
      ['about routing', 0, 'The later text about routing.'],
      ['text about', 0, 'The later text about routing.']
    ] as const) {
      await ask(page, words)
      await scope('分析').click()
      await expect(rows).toHaveCount(2)
      await rows.first().click()
      await expect(page.getByText('来自分析记录')).toBeVisible()
      await expect(lines).toHaveCount(2)
      const open = lines.filter({ has: page.locator('[aria-expanded="true"]') })
      await expect(open).toHaveCount(1)
      await expect(open).toContainText(text)
      await expect(lines.nth(line)).toContainText(text)
      await page.keyboard.press('Escape')
    }
  })
})

test('迟到的记录不取走新搜索的焦点，论文命令不改变它', async () => {
  await withTrial(async (open) => {
    const { application, page } = open
    const { field, selected, list, scope } = box(page)
    const item = paper('2601.00301v1', 'One saved paper')
    const session = await discover(open, item)
    await saveResult(page, session, item.id)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('One saved')
    // The first result is chosen by itself, before another scope is.
    await expect(selected).toHaveCount(1)
    await scope('检索结果').click()
    await expect(selected).toContainText('One saved paper')
    await intercept(application, 'library:work', 'hold')
    await page.keyboard.press('Enter')
    await expect(page.getByText('正在读取论文')).toBeVisible()
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('second query')
    await expect(field).toBeFocused()
    await release(application)
    await expect(unified(page).reader.getByRole('button', { name: '取消收藏' })).toBeEnabled()
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('second query')
    await expect(list).toBeVisible()
    await menuCommand(application, '不感兴趣')
    await menuCommand(application, '收藏或取消收藏')
    // A later write of the same kind would be there by now.
    await page.evaluate(
      (id) => window.therss!.getLocalResearch({ kind: 'saved', itemId: id }),
      item.id
    )
    expect(triageOf(open, item.id)).toBe('saved')
  })
})

test('C8 ⌘1 至 ⌘5 各打开一个页面，只有对应的导航项为当前项', async () => {
  await withTrial(async ({ application, page }) => {
    const current = unified(page).navigation.locator('[aria-current="page"]')
    for (const [number, name] of ['今日', '周报', '发现', '资料库', '统计'].entries()) {
      await menuCommand(application, `CommandOrControl+${number + 1}`)
      await expect(current).toHaveCount(1)
      await expect(current).toHaveAttribute('title', name)
      await expect(visiblePages(page)).toHaveCount(1)
    }
  })
})

test('C11 菜单命令只改变所选论文，撤销只有一步，“分析”不运行分析', async () => {
  await withTrial(async (open) => {
    const { application, page, control, trial } = open
    const ui = unified(page)
    const undoButton = page.getByRole('button', { name: '撤销', exact: true })
    const chooseFolder = page.getByRole('button', { name: '使用这个文件夹' })
    await expect(chooseFolder).toBeVisible()
    await menuCommand(application, '收藏或取消收藏')
    await expect(page.getByRole('status').getByText('请先选择一篇论文')).toBeVisible()

    // A row of today: the star changes and the focus stays.
    await chooseFolder.click()
    const row = ui.row('Quantized Attention')
    const star = ui.rows.filter({ hasText: 'Quantized Attention' }).locator('.tr-icon-button--star')
    const saved = async () => (await storedMarks(application)).map((mark) => mark.saved)
    await expect(star).toBeEnabled()
    await row.focus()
    await menuCommand(application, '收藏或取消收藏')
    await expect(star).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(saved).toEqual([1])
    await expect(row).toBeFocused()
    await menuCommand(application, '撤销')
    await expect(star).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(saved).toEqual([0])
    await expect(undoButton).toHaveCount(0)
    await menuCommand(application, '撤销')
    await menuCommand(application, '撤销收藏或不感兴趣')
    await expect(row).toBeFocused()
    expect(await saved()).toEqual([0])
    await menuCommand(application, '不感兴趣')
    await expect(page.getByRole('status').getByText('已忽略，可在资料库恢复')).toBeVisible()
    const dismissed = () => libraryMarks(trial.profile, arxivKey('2601.00002')).dismissed
    expect(dismissed()).toBe(true)
    await menuCommand(application, '撤销收藏或不感兴趣')
    await expect.poll(dismissed).toBe(false)
    expect(await saved()).toEqual([0])
    await row.focus()

    // “Analyze” opens the tab of the row and starts nothing.
    await menuCommand(application, '分析')
    await expect(heading(page)).toHaveText('Quantized Attention')
    await expect(ui.reader.getByRole('tab', { name: '分析' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect((await control('calls')).analysis ?? 0).toBe(0)

    // A saved item: dismissed, and brought back once.
    const item = paper('2601.00301v1', 'One saved paper')
    const session = await discover(open, item)
    await saveResult(page, session, item.id)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('One saved')
    await box(page).scope('收藏').click()
    await expect(box(page).selected).toHaveText(/收藏，\d+月\d+日的检索$/u)
    await page.keyboard.press('Enter')
    await expect(heading(page)).toHaveText(item.title)
    await expect(ui.reader.getByRole('button', { name: '取消收藏' })).toBeEnabled()
    expect(triageOf(open, item.id)).toBe('saved')
    await menuCommand(application, '不感兴趣')
    await expect.poll(() => triageOf(open, item.id)).toBe('dismissed')
    // It is still saved, but it must be restored before that can change.
    await expect(ui.reader.getByRole('button', { name: '取消收藏' })).toBeDisabled()
    await menuCommand(application, '撤销收藏或不感兴趣')
    await expect.poll(() => triageOf(open, item.id)).toBe('saved')
    await expect(undoButton).toHaveCount(0)
    await menuCommand(application, '撤销')
    await expect(ui.reader.getByRole('button', { name: '取消收藏' })).toBeEnabled()
    expect(triageOf(open, item.id)).toBe('saved')
  })
})

inBothOrders(
  '文本框中：论文命令不执行，⌘⌫ 删除文字，⌘Z 恢复文字',
  async ({ application, page }) => {
    const ui = unified(page)
    const { field } = box(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await ui.row('Quantized Attention').click()
    await expect.poll(async () => (await storedMarks(application)).length).toBe(1)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('some words')
    for (const command of ['收藏或取消收藏', '不感兴趣', '分析', '撤销收藏或不感兴趣'])
      await menuCommand(application, command)
    await expect(field).toHaveValue('some words')
    await expect(ui.reader.getByRole('tab', { name: '阅读' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(await storedMarks(application)).toMatchObject([{ saved: 0 }])
    // The menu takes Command-Z before the page; the text comes back, not an older mark.
    await page.keyboard.press('Meta+Backspace')
    await expect(field).toHaveValue('')
    await menuCommand(application, 'CommandOrControl+Z')
    await expect(field).toHaveValue('some words')
    await expect(field).toBeFocused()
    expect(await storedMarks(application)).toMatchObject([{ read: 1, saved: 0 }])
  }
)

inBothOrders(
  '焦点在搜索区的按钮上时，撤销、重做和论文命令都不做任何事',
  async ({ application, page }) => {
    const ui = unified(page)
    const { field, scope } = box(page)
    const popup = page.locator('.tr-search-list')
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await ui.row('Quantized Attention').click()
    const saved = async () => (await storedMarks(application)).map((mark) => mark.saved)
    await expect.poll(saved).toEqual([0])
    await menuCommand(application, '收藏或取消收藏')
    await expect.poll(saved).toEqual([1])

    const nothingHappens = async (button: Locator, text: string) => {
      await expect(button).toBeFocused()
      for (const act of [
        () => menuCommand(application, 'CommandOrControl+Z'),
        () => menuCommand(application, 'CommandOrControl+Z'),
        () => redo(application),
        () => menuCommand(application, '撤销收藏或不感兴趣'),
        () => menuCommand(application, '收藏或取消收藏')
      ]) {
        await act()
        await expect(field).toHaveValue(text)
        await expect(button).toBeFocused()
        await expect(popup).toBeVisible()
      }
      expect(await saved()).toEqual([1])
    }
    // On a scope: once with an edit to undo, and once with one to redo.
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('some words')
    await page.keyboard.press('Tab')
    await nothingHappens(scope('全部'), 'some words')
    await field.focus()
    await menuCommand(application, 'CommandOrControl+Z')
    await expect(field).toHaveValue('')
    await page.keyboard.press('Tab')
    await nothingHappens(scope('全部'), '')
    await field.focus()
    await redo(application)
    await expect(field).toHaveValue('some words')

    // On “search again”.
    await intercept(application, 'library:search', 'refuse')
    await page.keyboard.type(' more')
    const { retry } = box(page)
    await expect(retry).toBeVisible()
    const text = await field.inputValue()
    await pressTab(page, TO_RETRY)
    await nothingHappens(retry, text)
    // A press on a scope takes the button away.
    await scope('收藏').click()
    await expect(retry).toHaveCount(0)
    await expect(field).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
    expect(await saved()).toEqual([1])
    // The one undo was still waiting.
    await menuCommand(application, 'CommandOrControl+Z')
    await expect.poll(saved).toEqual([0])
  }
)

inBothOrders('撤销和重做只改变有焦点的文本框，不改变其他文本框', async ({ application, page }) => {
  const { field } = box(page)
  const popup = page.locator('.tr-search-list')
  const draft = await addDraft(page)
  const undo = () => menuCommand(application, 'CommandOrControl+Z')

  // The last edit is in the draft, and the search has nothing to undo.
  await draft.click()
  await page.keyboard.type('draft text')
  await page.keyboard.press('Meta+k')
  await expect(field).toBeFocused()
  await undo()
  await expect(draft).toHaveValue('draft text')
  await expect(field).toBeFocused()
  await expect(popup).toBeVisible()
  await draft.focus()
  await undo()
  await expect(draft).toHaveValue('')
  await page.keyboard.press('Meta+k')
  await redo(application)
  await expect(draft).toHaveValue('')
  await expect(field).toBeFocused()
  await expect(popup).toBeVisible()

  // The other way round.
  await page.keyboard.type('some words')
  await draft.focus()
  await expect(popup).toHaveCount(0)
  await undo()
  await expect(field).toHaveValue('some words')
  await expect(draft).toBeFocused()
  await expect(popup).toHaveCount(0)
  await field.focus()
  await undo()
  await expect(field).toHaveValue('')
  await draft.focus()
  await redo(application)
  await expect(field).toHaveValue('')
  await expect(draft).toBeFocused()
  // Without a text field nothing is done again either.
  await page.getByRole('button', { name: '设置' }).focus()
  await redo(application)
  await expect(field).toHaveValue('')
  await field.focus()
  await redo(application)
  await expect(field).toHaveValue('some words')
  await expect(page.getByText('本机没有匹配的记录。')).toBeVisible()
})

inBothOrders(
  'Esc 清空搜索后，回到原来的文本框撤销，不会重新打开搜索',
  async ({ application, page }) => {
    const { field } = box(page)
    const popup = page.locator('.tr-search-list')
    const draft = await addDraft(page)
    await draft.click()
    await page.keyboard.type('draft')
    await page.keyboard.press('Meta+k')
    await page.keyboard.type('alpha')
    await expect(popup).toBeVisible()
    await page.keyboard.press('Escape')
    const searchStaysClosed = async (text: string) => {
      // Longer than the search waits after a key.
      await page.waitForTimeout(400)
      await expect(field).toHaveValue('')
      await expect(popup).toHaveCount(0)
      await expect(draft).toBeFocused()
      await expect(draft).toHaveValue(text)
    }
    await searchStaysClosed('draft')
    for (let time = 0; time < 2; time++) {
      await menuCommand(application, 'CommandOrControl+Z')
      await searchStaysClosed('draft')
    }
    await page.keyboard.type('x')
    await searchStaysClosed('draftx')
    await menuCommand(application, 'CommandOrControl+Z')
    await searchStaysClosed('draft')
    await redo(application)
    await searchStaysClosed('draftx')
  }
)

inBothOrders(
  '跨文本框的撤销和重做什么都不做时，两个框的选区和方向不变',
  async ({ application, page }) => {
    const { field } = box(page)
    const draft = await addDraft(page)
    const backward = [1, 5, 'backward']
    const nothingChanges = async (current: Locator, other: Locator) => {
      await selectBackward(other)
      await selectBackward(current)
      for (const act of [
        () => menuCommand(application, 'CommandOrControl+Z'),
        () => redo(application)
      ]) {
        await act()
        await page.waitForTimeout(100)
        expect(await selectionOf(current)).toEqual(backward)
        expect(await selectionOf(other)).toEqual(backward)
        await expect(current).toBeFocused()
        await expect(field).toHaveValue('some words')
        await expect(draft).toHaveValue('draft text')
      }
    }
    await field.click()
    await page.keyboard.type('some words')
    await draft.click()
    await page.keyboard.type('draft text')
    // The last edit is in the draft, then in the search.
    await nothingChanges(field, draft)
    await field.click()
    await page.keyboard.press('End')
    await page.keyboard.type('!')
    await page.keyboard.press('Backspace')
    await nothingChanges(draft, field)
  }
)

inBothOrders(
  '焦点在论文列表时，⌘Z 只撤销论文操作一次，不改变文本框',
  async ({ application, page }) => {
    const { field } = box(page)
    const draft = await addDraft(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    const row = unified(page).row('Quantized Attention')
    const saved = async () => (await storedMarks(application)).map((mark) => mark.saved)
    const textStays = async () => {
      await expect(draft).toHaveValue('draft text')
      await expect(field).toHaveValue('some words')
      await expect(row).toBeFocused()
    }
    await field.click()
    await page.keyboard.type('some words')
    await draft.click()
    await page.keyboard.type('draft text')
    await row.focus()
    await menuCommand(application, '收藏或取消收藏')
    await expect.poll(saved).toEqual([1])
    await menuCommand(application, 'CommandOrControl+Z')
    await expect.poll(saved).toEqual([0])
    await textStays()
    await menuCommand(application, 'CommandOrControl+Z')
    await page.waitForTimeout(300)
    expect(await saved()).toEqual([0])
    await textStays()
  }
)

test('输入法组字时不查询、不打开，也不关闭', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const { field, rows, selected } = box(page)
    await discover(open, paper('2601.00301v1', '边缘缓存 cache'))
    await page.keyboard.press('Meta+k')
    const session = await page.context().newCDPSession(page)
    const compose = (text: string) =>
      session.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length
      })
    await compose('huancun')
    await expect(field).toHaveValue('huancun')
    // Longer than the pause before a search; a query for the letters would show “no result”.
    await page.waitForTimeout(500)
    await expect(page.getByText('正在搜索')).toBeVisible()
    await session.send('Input.insertText', { text: '缓存' })
    await expect(field).toHaveValue('缓存')
    await expect(rows).toHaveCount(2)
    await expect(selected).toContainText('边缘缓存 cache')
  })
})

test('最窄的窗口、很长的文字和两种外观：不横向滚动，弹层在窗口内', async () => {
  await withTrial(async (open) => {
    const { application, page } = open
    const long = `${'title-without-a-space'.repeat(12)} ${'and more words '.repeat(20)}`.trim()
    const intent = `edge intelligence ${'很长的问题'.repeat(396)}`.slice(0, 2000)
    const { field, list, rows, selected } = box(page)
    const fits = () =>
      page.evaluate(() =>
        [document.documentElement, document.body, ...document.querySelectorAll('.tr-scroll')].every(
          (element) => element.scrollWidth <= element.clientWidth
        )
      )
    let count = 0
    for (const theme of ['light', 'dark'] as const) {
      await application.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source
      }, theme)
      for (const [width, height, zoom] of [
        [1360, 760, 1],
        [1040, 700, 1],
        [860, 600, 1],
        [820, 600, 1],
        [820, 600, 1.5]
      ] as const) {
        await resizeTo(application, page, width, height, zoom)
        // A new paper each time: one that was read belongs to the library and has no source line.
        const step = `step${count}-`
        await discover(open, paper(`2601.0030${count++}v1`, `Long ${step}${long}`), intent)
        await page.keyboard.press('Meta+k')
        await field.fill('x'.repeat(200))
        await expect(page.getByText('本机没有匹配的记录。')).toBeVisible()
        expect(await fits()).toBe(true)
        await field.fill(`${step}title-without`)
        await expect(rows).toHaveCount(2)
        const popup = await page.locator('.tr-search-list').evaluate((element) => {
          const { left, right, bottom } = element.getBoundingClientRect()
          return left >= 0 && right <= innerWidth && bottom <= innerHeight
        })
        expect(popup).toBe(true)
        await expect(list).toBeVisible()
        await expect(rows.last()).toBeInViewport({ ratio: 1 })
        expect(await fits()).toBe(true)
        await expect(selected).toContainText('Long')
        await page.keyboard.press('Enter')
        await expect(heading(page)).toContainText('Long')
        expect(await fits()).toBe(true)
        // The source line of a long question leaves the space to the record.
        const origin = page.locator('.tr-record-origin')
        expect(await origin.evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(44)
        await page.keyboard.press('Escape')
        await expect(field).toBeFocused()
        await page.keyboard.press('Escape')
      }
    }
  })
})

/** The list with its groups. A row is its title and its description. */
const groupsOf = (page: Page) => {
  const list = page.locator('.tr-search-list')
  const group = (name: string) => list.getByRole('group', { name, exact: true })
  return {
    group,
    rowsOf: (name: string) => group(name).getByRole('option'),
    headings: list.locator('.tr-search-heading'),
    index: list.locator('.tr-search-results .tr-search-message').first(),
    message: list.getByRole('status')
  }
}
const ask = async (page: Page, text: string) => {
  await readyForKeys(page)
  await page.keyboard.press('Meta+k')
  await page.keyboard.type(text)
  await page.waitForTimeout(50)
  // “正在搜索” also covers the pause after the last key.
  await expect(page.locator('.tr-search-list').getByText('正在搜索')).toHaveCount(0)
}
/** The trial of the user has the synthetic library; the numbers prove that it is really there. */
async function expectSyntheticLibrary({ page }: OpenTrial): Promise<void> {
  const saved = await page.evaluate(async () => {
    const { library } = window.therss!
    const request = { view: 'saved', type: 'all', wiki: 'all', cursor: null } as const
    const { value } = await library!.list(request)
    return value === null || value === 'expired' ? null : value.total
  })
  expect(saved).toBe(TRIAL_LIBRARY.saved)
}
const YEAR = new Date().getFullYear()
/** The days of the synthetic data are in 2026. */
const day = (month: number, date: number) => `${YEAR === 2026 ? '' : '2026年'}${month}月${date}日`

test('F10 只在日报、周报、摘记和项目中的内容各在自己的分组，说明写出实际原因', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      const { selected, field } = box(page)
      const { group, rowsOf, headings } = groupsOf(page)
      await expectSyntheticLibrary(open)
      await page.getByRole('button', { name: '使用这个文件夹' }).click()
      await expect(unified(page).title).toHaveText('12月20日')
      // A paper that only a weekly report has becomes part of a project.
      const weekly = { id: '2601.00301', title: 'Example 33: Shared Buffers for Pruned Attention' }
      const projectId = randomUUID()
      await changeLibrary(page, {
        kind: 'create-project',
        projectId,
        name: 'Attention <b>budget</b>',
        first: { key: arxivKey(weekly.id), origin: await reportOrigin(page, weekly.id, 'weekly') }
      })
      await addNotes(page, '2601.00001', ['Compare with attention at 50% of the budget'])
      // These writes went past the page, so it reads the projects again like after a start.
      await page.reload()
      await expect(unified(page).title).toHaveText('12月20日')

      await ask(page, 'attention')
      await expect(rowsOf('日报论文').filter({ hasText: 'Quantized Attention' })).toHaveText(
        `Quantized Attention日报 ${day(12, 20)}`
      )
      await expect(rowsOf('待读和其他')).toHaveText([
        `${weekly.title}已加入项目，周报 ${day(12, 26)}`
      ])
      await expect(rowsOf('摘记')).toHaveText([
        'Sparse Memory Routing摘记：Compare with attention at 50% of the budget'
      ])
      await expect(rowsOf('项目')).toHaveText(['Attention <b>budget</b>项目，1 条'])
      // The synthetic library has more than five saved papers about attention.
      await expect(rowsOf('收藏，前 5 条')).toHaveCount(5)
      await expect(headings).toHaveText([
        /^日报论文/u,
        '收藏，前 5 条',
        '待读和其他',
        '摘记',
        '项目'
      ])
      await expect(group('收藏，前 5 条')).not.toContainText(weekly.title)
      await expect(
        page.getByText('还有更多结果没有显示。请换用更具体的词，或选择一个范围。')
      ).toHaveCount(1)
      await expect(selected).toHaveCount(1)

      // The project opens its page; the words stay in the field.
      await rowsOf('项目').click()
      await expect(visiblePages(page).getByRole('heading', { level: 1 })).toHaveText(
        'Attention <b>budget</b>'
      )
      await expect(field).toHaveValue('attention')
      await expect(page.getByRole('button', { name: '返回', exact: true })).toHaveCount(0)
    },
    { library: true }
  )
})

test('F10 单个范围最多 50 条并说明没有显示全部；% 和 _ 按普通字符查找', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      const { rows, scope } = box(page)
      const { message } = groupsOf(page)
      await expectSyntheticLibrary(open)
      const origin = { kind: 'work' } as const
      await addNotes(page, TRIAL_LIBRARY.notes, ['内存减少 50%_上限', '内存减少 50 倍'], origin)

      await ask(page, '模拟')
      await scope('收藏').click()
      await expect(rows).toHaveCount(51)
      await expect(page.getByText('还有更多结果没有显示。请换用更具体的词。')).toHaveCount(1)
      await expect(page.locator('.tr-search-heading')).toHaveCount(0)

      await scope('全部').click()
      for (const text of ['0%', '%_', '减少 50%']) {
        await ask(page, text)
        await expect(rows).toHaveCount(2)
        await expect(rows.first()).toContainText('摘记：内存减少 50%_上限')
      }
      for (const text of ['%%', '__', '5_', "50' OR 1=1"]) {
        await ask(page, text)
        await expect(message).toHaveText('本机没有匹配的记录。')
        await expect(rows).toHaveCount(1)
      }
    },
    { library: true }
  )
})

test('F10 从搜索打开摘记：定位到那一条，返回后焦点、文字和选中的行不变', async () => {
  await withTrial(
    async (open) => {
      const { application, page, trial } = open
      const { field, rows, selected } = box(page)
      const { reader } = unified(page)
      await expectSyntheticLibrary(open)
      const key = arxivKey(TRIAL_LIBRARY.notes)
      const all = libraryNotes(trial.profile, key)
      expect(all).toHaveLength(23)
      await resizeTo(application, page, 820, 600)
      await ask(page, '摘记 1')
      await expect(rows).not.toHaveCount(1)
      const wanted = rows.filter({ hasText: '摘记 17：' })
      await ask(page, '摘记 17')
      await expect(wanted).toHaveCount(1)
      await expect(selected).toContainText('【模拟】摘记 17：这条文字只用来检查显示。')
      await page.keyboard.press('Enter')
      await expect(reader.getByRole('tab', { name: /^摘记/u })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(reader.getByText('【模拟】摘记 17：', { exact: false })).toBeInViewport()
      await expect(reader.getByText('【模拟】摘记 1：', { exact: false })).not.toBeInViewport()
      await page.getByRole('button', { name: '返回', exact: true }).click()
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('摘记 17')
      await expect(selected).toContainText('摘记 17：')
    },
    { library: true }
  )
})

test('F10 日报还在整理时自动补上结果，不移动焦点和选中的行；没有整理完时可以重试', async () => {
  await withPrepared(async (trial) => {
    const open = await startTrial(trial)
    try {
      const { application, page } = open
      const { field, selected, scope } = box(page)
      const { rowsOf, index, message } = groupsOf(page)
      await expectSyntheticLibrary(open)
      const searches = await countSearches(application)
      await ask(page, 'quantiz')
      await expect(page.locator('.tr-search-list')).not.toContainText('结果可能不全')
      await expect(rowsOf('日报论文')).toHaveCount(0)
      // The first question with a report folder starts the reading, and nothing tells its end. The
      // scope is pressed at once, because the few synthetic reports are read very quickly.
      await scope('日报论文').evaluate(async (chip) => {
        const { settings } = await window.therss!.getReaderConfig!()
        await window.therss!.saveReaderSettings!({ ...settings, enabled: true })
        const all = chip.parentElement!.querySelector('button')!
        ;(chip as HTMLButtonElement).click()
        all.click()
      })
      await expect(index).toHaveText(/^日报还在整理，(?:已完成 \d \/ \d 期，)?结果可能不全。$/u)
      await page.keyboard.press('ArrowDown')
      const before = await selected.innerText()
      await page.keyboard.press('ArrowLeft')
      const daily = rowsOf('日报论文').first()
      await expect(daily).toHaveText(`Quantized Attention日报 ${day(12, 20)}`)
      await expect(selected).toHaveText(before.replace('\n', ''))
      await expect(field).toBeFocused()
      expect(await field.evaluate((one: HTMLInputElement) => one.selectionStart)).toBe(6)

      // One daily report of the synthetic folder is damaged.
      await expect(index).toHaveText('日报没有整理完，结果可能不全。重试')
      const { length } = await searches()
      await page.waitForTimeout(2500)
      expect(await searches()).toHaveLength(length)
      await field.fill('no such words')
      await expect(message).toHaveText('已整理的内容中没有匹配的记录。')
      await field.fill('quantiz')
      await expect(daily).toContainText('Quantized Attention')

      const file = join(trial.vault, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-19')
      await rm(`${file}.json`)
      await index.getByRole('button', { name: '重试' }).dblclick()
      await expect(field).toBeFocused()
      await expect(page.locator('.tr-search-list')).not.toContainText('结果可能不全')
      await expect(daily).toContainText('Quantized Attention')
      await field.fill('no such words')
      await expect(message).toHaveText('本机没有匹配的记录。')
      await field.fill('explicit markdown')
      await expect(rowsOf('日报论文')).toHaveText([
        `Explicit Markdown Recovery Paper日报 ${day(12, 19)}`
      ])
    } finally {
      await open.application.close()
    }
  })
})

test('正在整理时离开搜索、改变文字或关闭后，不再为原来的问题询问', async () => {
  await withTrial(async ({ application, page }) => {
    const { scope } = box(page)
    // From now on the reports are always being read.
    await application.evaluate(({ ipcMain }) => {
      type Handler = (...args: unknown[]) => Promise<{ value: { index: object } }>
      const { _invokeHandlers: handlers } = ipcMain as unknown as {
        _invokeHandlers: Map<string, Handler>
      }
      const real = handlers.get('library:search')!
      handlers.set('library:search', async (...args) => {
        const reply = await real(...args)
        return {
          ...reply,
          value: { ...reply.value, index: { state: 'running', done: 1, total: 8 } }
        }
      })
    })
    const searches = await countSearches(application)
    await ask(page, 'first words')
    await expect.poll(async () => (await searches()).length).toBeGreaterThan(2)
    await expect(page.getByText('已整理的内容中没有匹配的记录。')).toBeVisible()

    await page.keyboard.type(' more')
    await expect.poll(async () => (await searches()).at(-1)).toBe('first words more all')
    await scope('日报论文').click()
    await expect.poll(async () => (await searches()).at(-1)).toBe('first words more daily')
    const changed = await searches()
    expect(changed.lastIndexOf('first words all')).toBeLessThan(
      changed.indexOf('first words more all')
    )
    expect(changed.lastIndexOf('first words more all')).toBeLessThan(
      changed.indexOf('first words more daily')
    )
    for (const leave of [
      () => page.getByRole('button', { name: '设置' }).focus(),
      () => page.keyboard.press('Escape')
    ]) {
      await page.keyboard.press('Meta+k')
      await expect(page.getByRole('listbox', { name: '搜索结果' })).toBeVisible()
      await leave()
      await expect(page.getByRole('listbox', { name: '搜索结果' })).toHaveCount(0)
      const { length } = await searches()
      await page.waitForTimeout(2500)
      expect(await searches()).toHaveLength(length)
    }
  })
})

test('多个版本：显示命中的版本，从它收藏时保存的也是这个版本', async () => {
  await withPrepared(async (trial) => {
    // The application creates its tables, and then the invented versions are added.
    const first = await startTrial(trial)
    await expectSyntheticLibrary(first)
    await first.application.close()
    addVersionsToProfile(trial.profile)
    const open = await startTrial(trial)
    try {
      const { page } = open
      const { reader } = unified(page)
      const { rowsOf } = groupsOf(page)
      const unsave = reader.getByRole('button', { name: '取消收藏' })
      const save = reader.getByRole('button', { name: '收藏', exact: true })
      const savedVersions = (paperId: string) =>
        readDatabase(trial.profile, (database) =>
          database
            .prepare(
              `SELECT external_id FROM discovery_item
               WHERE external_id LIKE ? AND triage_state = 'saved' ORDER BY external_id`
            )
            .pluck()
            .all(`${paperId}%`)
        )
      // Version 2 “Beta” stands for the work and is saved; only version 1 has the word “Alpha”.
      expect(savedVersions('2612.00001')).toEqual(['2612.00001v2'])
      await ask(page, 'alpha method')
      await expect(rowsOf('收藏')).toHaveText(['Alpha Method收藏，分析'])
      await page.keyboard.press('Enter')
      await expect(heading(page)).toHaveText('Alpha Method')
      await unsave.click()
      await expect.poll(() => savedVersions('2612.00001')).toEqual([])
      await save.click()
      await expect.poll(() => savedVersions('2612.00001')).toEqual(['2612.00001v1'])
      await page.keyboard.press('Escape')

      // Version 2 is saved, and version 1 with another title is only the result of a search.
      const stored = paper('2601.00401v2', 'Epsilon Method')
      const session = await discover(open, stored)
      await saveResult(page, session, stored.id)
      await discover(open, paper('2601.00401v1', 'Zeta Method'), 'Invented question')
      await ask(page, 'zeta method')
      await expect(rowsOf('检索结果')).toHaveText([/^Zeta Method.*的检索$/u])
      await page.keyboard.press('Enter')
      await expect(heading(page)).toHaveText('Zeta Method')
      await expect(page.getByText(/^来自 .*的检索：Invented question$/u)).toBeVisible()
      await unsave.click()
      await expect.poll(() => savedVersions('2601.00401')).toEqual([])
      await save.click()
      await expect.poll(() => savedVersions('2601.00401')).toEqual(['2601.00401v1'])
    } finally {
      await open.application.close()
    }
  })
})

test('从“收藏”和“分析”打开的条目可以更改标记、写摘记和加入项目', async () => {
  await withTrial(
    async (open) => {
      const { page, trial } = open
      const { reader } = unified(page)
      const { rows, scope } = box(page)
      await expectSyntheticLibrary(open)
      const key = arxivKey(TRIAL_LIBRARY.versions)
      const queued = () => libraryMarks(trial.profile, key).queued
      for (const [name, origin] of [
        ['收藏', null],
        ['分析', '来自分析记录']
      ] as const) {
        await ask(page, 'Two Versions')
        await scope(name).click()
        await expect(rows).toHaveCount(2)
        await rows.first().click()
        await expect(heading(page)).toHaveText('【模拟】Two Versions of One Paper')
        await expect(page.locator('.tr-record-origin')).toHaveCount(origin ? 1 : 0)
        if (origin) {
          await expect(page.getByText(origin)).toBeVisible()
          await expect(reader.getByRole('tab', { name: '分析' })).toHaveAttribute(
            'aria-selected',
            'true'
          )
        }
        const wasQueued = queued()
        await reader.getByRole('button', { name: wasQueued ? '移出待读' : '加入待读' }).click()
        await expect.poll(queued).toBe(!wasQueued)
        await reader.getByRole('tab', { name: /^摘记/u }).click()
        await reader.getByRole('textbox', { name: '摘记', exact: true }).fill(`来自${name}的摘记`)
        await reader.getByRole('button', { name: '保存', exact: true }).click()
        await expect
          .poll(() => libraryNotes(trial.profile, key).map(({ text }) => text))
          .toContain(`来自${name}的摘记`)
        await expect(reader.getByRole('button', { name: '加入项目' })).toBeEnabled()
        await page.keyboard.press('Escape')
      }
    },
    { library: true }
  )
})

test('F14 已忽略的论文和它的摘记排在同组最后并标明，打开后可以恢复', async () => {
  await withTrial(
    async (open) => {
      const { page, trial } = open
      const { rows, scope } = box(page)
      const { rowsOf } = groupsOf(page)
      await expectSyntheticLibrary(open)
      const dismissed = '2602.09021'
      const origin = { kind: 'work' } as const
      await addNotes(page, dismissed, ['Dismissed paper, written last'], origin)
      await addNotes(page, TRIAL_LIBRARY.notes, ['About a dismissed paper'], origin)
      await changeLibrary(page, {
        kind: 'mark',
        key: arxivKey(TRIAL_LIBRARY.notes),
        origin,
        mark: 'queued',
        value: true,
        by: 'user'
      })
      await ask(page, 'dismissed paper')
      await expect(rowsOf('待读和其他')).toHaveText([/ · 已忽略$/u, /已忽略$/u])
      await expect(rowsOf('摘记')).toHaveText([
        '【模拟】A Paper with Many Notes摘记：About a dismissed paper',
        '【模拟】A Dismissed Paper摘记：Dismissed paper, written last · 已忽略'
      ])
      await scope('摘记').click()
      await expect(rows).toHaveCount(3)
      await rows.nth(1).click()
      const isDismissed = () => libraryMarks(trial.profile, arxivKey(dismissed)).dismissed
      expect(isDismissed()).toBe(true)
      await unified(page).reader.getByRole('button', { name: /^恢复/u }).click()
      await expect.poll(isDismissed).toBe(false)
      await page.getByRole('button', { name: '返回', exact: true }).click()
      await expect(rows).toHaveCount(3)
      await expect(page.locator('.tr-search-list')).not.toContainText('已忽略')
    },
    { library: true }
  )
})

test('F6 资料库由更新的版本创建时，搜索只说明原因并保留到发现页的一行，没有“重试”', async () => {
  await withPrepared(async (trial) => {
    const first = await startTrial(trial)
    await expectSyntheticLibrary(first)
    await first.application.close()
    const database = new Database(join(trial.profile, 'therss.sqlite'))
    database.prepare('UPDATE library_meta SET version = version + 1').run()
    database.close()
    const { application, page } = await startTrial(trial)
    try {
      const { rows, selected } = box(page)
      const { message } = groupsOf(page)
      await ask(page, '模拟')
      await expect(message).toHaveText('资料库没有准备好，不能搜索本机记录。')
      await expect(rows).toHaveCount(1)
      await expect(selected).toHaveCount(0)
      await page.keyboard.press('ArrowDown')
      await expect(selected).toContainText('检索“模拟”')
    } finally {
      await application.close()
    }
  })
})

test('搜索没有答复时说明失败；重试后回到搜索框，按住回车不会打开第一条', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const { field, list, selected, retry } = box(page)
      const { message } = groupsOf(page)
      await expectSyntheticLibrary(open)
      await intercept(application, 'library:search', 'refuse')
      await ask(page, 'Two Versions')
      await expect(message).toHaveText('搜索失败重试')
      await pressTab(page, TO_RETRY)
      await expect(retry).toBeFocused()
      await page.keyboard.down('Enter')
      await expect(selected).toContainText('Two Versions of One Paper')
      // The same key goes on, as macOS sends it.
      for (let time = 0; time < 3; time++) await page.keyboard.down('Enter')
      await page.keyboard.up('Enter')
      await expect(list).toBeVisible()
      await expect(field).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(heading(page)).toHaveText('【模拟】Two Versions of One Paper')
    },
    { library: true }
  )
})

/** Starts the first reading of the daily reports while the list is open with its whole question. */
const startIndexing = (page: Page) =>
  box(page)
    .scope('日报论文')
    .evaluate(async (chip) => {
      const { settings } = await window.therss!.getReaderConfig!()
      await window.therss!.saveReaderSettings!({ ...settings, enabled: true })
      const all = chip.parentElement!.querySelector('button')!
      ;(chip as HTMLButtonElement).click()
      all.click()
    })
/** A point in a row, for the mouse and nothing else: Playwright follows a row that moves. */
const pointIn = (row: Locator) =>
  row.evaluate((node) => {
    const { x, y, height } = node.getBoundingClientRect()
    return { x: x + 120, y: y + height / 2 }
  })
const rowAt = (page: Page, point: { readonly x: number; readonly y: number }) =>
  page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.innerText ?? null,
    point
  )
const press = async (page: Page) => {
  await page.mouse.down()
  await page.mouse.up()
  // An opened record or a started search shows itself in this time.
  await page.waitForTimeout(400)
}
const isStillSearching = async ({ page, control }: OpenTrial) => {
  await expect(page.locator('.tr-search-list')).toBeVisible()
  await expect(page.locator('.tr-record')).toHaveCount(0)
  expect(await control('calls')).toEqual({})
}

test('R1 整理完成后另一篇论文移到不动的指针下：原地单击不打开它，移动后可以打开', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const { rows, selected } = box(page)
      const { index, rowsOf } = groupsOf(page)
      await expectSyntheticLibrary(open)
      await resizeTo(application, page, 1360, 760)
      await ask(page, 'quantiz')
      await startIndexing(page)
      await expect(index).toContainText('日报还在整理')
      const point = await pointIn(rows.nth(1))
      await page.mouse.move(point.x, point.y)
      const aimed = await rowAt(page, point)
      await expect(index).toContainText('日报没有整理完')
      await expect(rowsOf('日报论文')).not.toHaveCount(0)
      const other = await rowAt(page, point)
      expect(other).not.toBeNull()
      expect(other).not.toBe(aimed)
      // The browser itself also has the time to notice what is below the mouse now.
      await page.waitForTimeout(500)
      await press(page)
      await press(page)
      await isStillSearching(open)
      // The keys still open the selected row, wherever the mouse is.
      const chosen = (await selected.locator('.tr-search-title').innerText()).trim()
      await page.keyboard.press('Enter')
      await expect(heading(page)).toHaveText(chosen)
      await page.keyboard.press('Escape')
      await expect(rows.first()).toBeVisible()

      const wanted = rows.nth(1)
      const { x, y } = await pointIn(wanted)
      const title = await wanted.locator('.tr-search-title').innerText()
      await page.mouse.move(x + 1, y)
      await press(page)
      await expect(heading(page)).toHaveText(title.trim())
    },
    { library: true }
  )
})

test('R1 整理完成后“到来源中检索”移到不动的指针下：原地单击不检索，移动后可以检索', async () => {
  await withTrial(
    async (open) => {
      const { application, page, control, trial } = open
      const { rows } = box(page)
      await expectSyntheticLibrary(open)
      // Without the damaged report the line about the reports goes away, and the rows move up.
      await rm(join(trial.vault, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-19.json'))
      await resizeTo(application, page, 1360, 760)
      await menuCommand(application, 'CommandOrControl+3')
      await expect(page.getByRole('textbox', { name: '研究问题' })).toBeVisible()
      await ask(page, 'two versions')
      await startIndexing(page)
      await expect(groupsOf(page).index).toContainText('日报还在整理')
      const point = await pointIn(rows.first())
      await page.mouse.move(point.x, point.y)
      await expect(page.locator('.tr-search-list')).not.toContainText('结果可能不全')
      expect(await rowAt(page, point)).toMatch(/来源中检索“two versions”|到发现页检索/u)
      await page.waitForTimeout(500)
      await press(page)
      await isStillSearching(open)

      const { x, y } = await pointIn(rows.last())
      await page.mouse.move(x + 3, y)
      await press(page)
      await expect(page.locator('.tr-search-list')).toHaveCount(0)
      await expect.poll(async () => (await control('calls')).plan).toBe(1)
    },
    { library: true }
  )
})

test('R1 滚动、用键盘选择或换范围后不移动指针再单击：只打开用户指向或选中的一条', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const { rows, selected, scope } = box(page)
      await expectSyntheticLibrary(open)
      await resizeTo(application, page, 1360, 760)
      const list = page.locator('.tr-search-results')
      const top = () => list.evaluate(({ scrollTop }) => scrollTop)
      await ask(page, '摘记')
      await scope('摘记').click()
      await expect(rows).not.toHaveCount(1)

      // The keys move the list, and another row comes below the mouse.
      const point = await pointIn(rows.nth(3))
      await page.mouse.move(point.x, point.y)
      const aimed = await rowAt(page, point)
      const times = (await rows.count()) - 2
      for (let time = 0; time < times; time++) await page.keyboard.press('ArrowDown')
      await expect.poll(top).toBeGreaterThan(100)
      await page.waitForTimeout(300)
      expect(await rowAt(page, point)).not.toBe(aimed)
      await press(page)
      await isStillSearching(open)
      // The row below the mouse is selected with the keys now.
      const below = await rowAt(page, point)
      for (let time = 0; time < times; time++) {
        if ((await selected.innerText()) === (await rowAt(page, point))) break
        await page.keyboard.press('ArrowUp')
      }
      expect(await selected.innerText()).toBe(await rowAt(page, point))
      expect(below).not.toBeNull()
      await press(page)
      await expect(page.locator('.tr-record')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(rows.first()).toBeVisible()

      // The wheel moves the list, and that is the choice of the user.
      await page.mouse.move(point.x, point.y + 2)
      const start = await top()
      await page.mouse.wheel(0, start > 100 ? -120 : 120)
      await expect.poll(top).not.toBe(start)
      await page.waitForTimeout(300)
      expect(await rowAt(page, point)).not.toBeNull()
      await press(page)
      await expect(page.locator('.tr-record')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(rows.first()).toBeVisible()

      // Another scope, chosen with the keys, brings other rows below the mouse.
      await page.mouse.move(point.x, point.y)
      const before = await rowAt(page, point)
      await scope('全部').focus()
      await page.keyboard.press('Enter')
      await expect(scope('全部')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.tr-search-list').getByText('正在搜索')).toHaveCount(0)
      await page.waitForTimeout(300)
      expect(await rowAt(page, point)).not.toBe(before)
      await press(page)
      await isStillSearching(open)
    },
    { library: true }
  )
})

test('R2 搜索打开时用菜单换页：弹层关闭，不再询问，焦点到新页，文字和范围保留', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const { field, rows, selected, scope } = box(page)
      const list = page.locator('.tr-search-list')
      await expectSyntheticLibrary(open)
      const project = (name: string) =>
        changeLibrary(page, { kind: 'create-project', projectId: randomUUID(), name, first: null })
      await project('First synthetic project')
      await project('Second synthetic project')
      // From now on the reports are always being read, so an open list asks again and again.
      await application.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => Promise<{ value: { index: object } }>
        const { _invokeHandlers: handlers } = ipcMain as unknown as {
          _invokeHandlers: Map<string, Handler>
        }
        const real = handlers.get('library:search')!
        handlers.set('library:search', async (...args) => {
          const reply = await real(...args)
          reply.value.index = { state: 'running', done: 1, total: 8 }
          return reply
        })
      })
      const searches = await countSearches(application)
      const isLeft = async () => {
        await expect(list).toHaveCount(0)
        expect(
          await page.evaluate(() => {
            const used = document.activeElement
            return used?.closest('.tr-surface:not([hidden])') !== null && used !== document.body
          })
        ).toBe(true)
        const { length } = await searches()
        await page.waitForTimeout(2200)
        expect(await searches()).toHaveLength(length)
        await expect(list).toHaveCount(0)
      }
      await ask(page, 'two versions')
      await scope('收藏').click()
      await expect(selected).toHaveCount(1)
      await menuCommand(application, 'CommandOrControl+5')
      await isLeft()
      await expect(field).toHaveValue('two versions')
      await page.keyboard.press('Meta+k')
      await expect(scope('收藏')).toHaveAttribute('aria-pressed', 'true')
      await expect(selected).toHaveCount(1)

      // From a record page, too, and with the focus on a scope.
      await page.keyboard.press('Enter')
      await expect(page.locator('.tr-record')).toBeVisible()
      await page.keyboard.press('Meta+k')
      await expect(rows).not.toHaveCount(0)
      await page.keyboard.press('Tab')
      await menuCommand(application, 'CommandOrControl+4')
      await expect(page.locator('.tr-record')).toHaveCount(0)
      await isLeft()
    },
    { library: true }
  )
})

test('R3 迟到的摘记不取走新搜索中范围按钮的焦点，但仍滚动到那一条', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const { field, selected, scope } = box(page)
      const { reader } = unified(page)
      await expectSyntheticLibrary(open)
      await resizeTo(application, page, 820, 600)
      await ask(page, '摘记 17')
      await expect(selected).toContainText('摘记 17')
      await intercept(application, 'library:work', 'hold')
      await page.keyboard.press('Enter')
      await expect(page.locator('.tr-record')).toBeVisible()
      await page.keyboard.press('Meta+k')
      await page.keyboard.type('next query')
      await page.keyboard.press('Tab')
      await expect(scope('全部')).toBeFocused()
      await release(application)
      await expect(reader.getByText('【模拟】摘记 17：', { exact: false })).toBeInViewport()
      await page.waitForTimeout(400)
      await expect(scope('全部')).toBeFocused()
      await expect(field).toHaveValue('next query')
      await expect(page.locator('.tr-search-list')).toBeVisible()
    },
    { library: true }
  )
})

test('R4 取消收藏的答复迟到时，已经打开的“收藏”结果自己更新', async () => {
  await withTrial(
    async (open) => {
      const { page, trial } = open
      const { rows, selected, scope } = box(page)
      const { reader } = unified(page)
      const key = arxivKey(TRIAL_LIBRARY.versions)
      await expectSyntheticLibrary(open)
      await ask(page, 'two versions')
      await scope('收藏').click()
      await expect(rows).toHaveCount(2)
      await page.keyboard.press('Enter')
      const unsave = reader.getByRole('button', { name: '取消收藏' })
      await expect(unsave).toBeEnabled()
      await expect.poll(() => libraryMarks(trial.profile, key).read).toBe(true)
      const gate = await gateOf(open, 'library.change')
      await gate.set('hold')
      await unsave.click()
      await expect.poll(async () => (await gate.calls()).length).toBe(1)
      await page.keyboard.press('Meta+k')
      await expect(selected).toContainText('Two Versions')
      await gate.set('open')
      await expect(rows).toHaveCount(1)
      await expect(rows).toHaveText(/检索/u)
      expect(libraryMarks(trial.profile, key).saved).toBe(false)
      await expect(scope('收藏')).toHaveAttribute('aria-pressed', 'true')

      // A write that is refused also leads to what is stored.
      await page.keyboard.press('Escape')
      await gate.set('refuse')
      await reader.getByRole('button', { name: '收藏', exact: true }).click()
      await ask(page, 'two versions')
      await page.waitForTimeout(500)
      await expect(rows).toHaveCount(1)
      expect(libraryMarks(trial.profile, key).saved).toBe(false)
    },
    { library: true }
  )
})

test('R5 接近午夜的检索：结果列表和记录页写同一天，即本机的那一天', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    // One of the two is another day in every time zone except the one of Greenwich.
    for (const [number, title, at] of [
      ['2601.00301v1', 'Clock boundary late', '2026-12-28T23:55:00.000Z'],
      ['2601.00302v1', 'Clock boundary early', '2026-12-28T00:05:00.000Z']
    ] as const) {
      const session = await discover(open, paper(number, title))
      const database = new Database(join(trial.profile, 'therss.sqlite'))
      try {
        database.prepare('UPDATE discover_session SET created_at = ? WHERE id = ?').run(at, session)
      } finally {
        database.close()
      }
      const local = new Date(at)
      const shown = `${day(local.getMonth() + 1, local.getDate())}的检索`
      await ask(page, title)
      await expect(box(page).selected).toContainText(shown)
      await page.keyboard.press('Enter')
      await expect(page.locator('.tr-record-origin')).toContainText(shown)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await expect(page.locator('.tr-search-list')).toHaveCount(0)
    }
  })
})

test('R6 选中的版本在打开前失效：说明原因，不换成另一个版本，不标为已读', async () => {
  await withPrepared(async (trial) => {
    const first = await startTrial(trial)
    await expectSyntheticLibrary(first)
    await first.application.close()
    addVersionsToProfile(trial.profile)
    const open = await startTrial(trial)
    try {
      const { page } = open
      const { reader } = unified(page)
      const change = (from: string, to: string) => {
        const database = new Database(join(trial.profile, 'therss.sqlite'))
        try {
          const sql = 'UPDATE discovery_item SET external_id = ? WHERE external_id = ?'
          expect(database.prepare(sql).run(to, from).changes).toBe(1)
        } finally {
          database.close()
        }
      }
      await ask(page, 'alpha method')
      await expect(box(page).selected).toContainText('Alpha Method')
      const gate = await gateOf(open, 'library.change')
      change('2612.00001v1', '2612.00999v1')
      await page.keyboard.press('Enter')
      await expect(
        reader.getByRole('heading', { name: '这条记录已经不存在或无法读取。' })
      ).toBeVisible()
      await expect(heading(page)).toHaveText('arXiv 2612.00001')
      await expect(reader).not.toContainText('Beta Method')
      await expect(reader.getByRole('button', { name: /收藏/u })).toHaveCount(0)
      await page.waitForTimeout(500)
      expect(await gate.calls()).toEqual([])

      change('2612.00999v1', '2612.00001v1')
      await reader.getByRole('button', { name: '重试' }).click()
      await expect(heading(page)).toHaveText('Alpha Method')
      await expect.poll(async () => (await gate.calls()).length).toBe(1)
      expect(await gate.calls()).toMatchObject([
        [{ mark: 'read', origin: { kind: 'item', itemId: 'arxiv:2612.00001v1' } }]
      ])
    } finally {
      await open.application.close()
    }
  })
})

test('Q1 旧搜索中指向过末行：换词、重开或用键盘换范围后，原地单击不检索新的词', async () => {
  await withTrial(
    async (open) => {
      const { application, page, control } = open
      const { rows, scope } = box(page)
      const list = page.locator('.tr-search-list')
      const settled = () => expect(list.getByText('正在搜索')).toHaveCount(0)
      await expectSyntheticLibrary(open)
      await resizeTo(application, page, 1360, 760)
      await menuCommand(application, 'CommandOrControl+3')
      await expect(page.getByRole('textbox', { name: '研究问题' })).toBeVisible()
      // Nothing has these words, so the last line is always the only one and at the same place.
      const pointAtLast = async () => {
        await expect(rows).toHaveCount(1)
        const point = await pointIn(rows.last())
        await page.mouse.move(point.x - 5, point.y)
        await page.mouse.move(point.x, point.y)
        return point
      }
      const clickInPlace = async (point: { x: number; y: number }, words: string) => {
        await expect(rows).toHaveCount(1)
        expect(await rowAt(page, point)).toContain(`检索“${words}”`)
        await page.waitForTimeout(300)
        await press(page)
        await isStillSearching(open)
      }
      await ask(page, 'zqxaaaa')
      let point = await pointAtLast()
      await page.keyboard.type(' more')
      await settled()
      await clickInPlace(point, 'zqxaaaa more')

      point = await pointAtLast()
      await page.keyboard.press('Escape')
      await expect(list).toHaveCount(0)
      await ask(page, 'zqxbbbb')
      await clickInPlace(point, 'zqxbbbb')

      point = await pointAtLast()
      await page.keyboard.press('Escape')
      await ask(page, 'zqxbbbb')
      await clickInPlace(point, 'zqxbbbb')

      point = await pointAtLast()
      await scope('收藏').focus()
      await page.keyboard.press('Space')
      await expect(scope('收藏')).toHaveAttribute('aria-pressed', 'true')
      await settled()
      await clickInPlace(point, 'zqxbbbb')

      // The mouse moves by one pixel, and that is enough.
      await page.mouse.move(point.x + 1, point.y)
      await press(page)
      await expect(list).toHaveCount(0)
      await expect.poll(async () => (await control('calls')).plan).toBe(1)
    },
    { library: true }
  )
})

test('Q1 旧末行的位置先后出现论文和新词的末行：原地单击都不起作用', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const { rows } = box(page)
      const { index } = groupsOf(page)
      await expectSyntheticLibrary(open)
      await rm(
        join(open.trial.vault, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-19.json')
      )
      await resizeTo(application, page, 1360, 760)
      await menuCommand(application, 'CommandOrControl+3')
      await expect(page.getByRole('textbox', { name: '研究问题' })).toBeVisible()
      await ask(page, 'two vers')
      const point = await pointIn(rows.last())
      await page.mouse.move(point.x, point.y)
      expect(await rowAt(page, point)).toContain('检索“two vers”')
      await page.keyboard.press('Escape')
      await ask(page, 'two versions')
      await startIndexing(page)
      await expect(index).toContainText('日报还在整理')
      expect(await rowAt(page, point)).toContain('Two Versions')
      await press(page)
      await isStillSearching(open)
      await expect(page.locator('.tr-search-list')).not.toContainText('结果可能不全')
      expect(await rowAt(page, point)).toContain('检索“two versions”')
      await page.waitForTimeout(300)
      await press(page)
      await isStillSearching(open)
    },
    { library: true }
  )
})

/** A trial with papers that have several versions: “Beta” 2 is saved, and “Alpha” is version 1. */
const withVersions = (run: (open: OpenTrial) => Promise<void>) =>
  withPrepared(async (trial) => {
    const first = await startTrial(trial)
    await expectSyntheticLibrary(first)
    await first.application.close()
    addVersionsToProfile(trial.profile)
    const open = await startTrial(trial)
    try {
      await run(open)
    } finally {
      await open.application.close()
    }
  })
const VERSIONS = arxivKey('2612.00001')
const savedVersions = ({ trial }: OpenTrial) =>
  readDatabase(trial.profile, (database) =>
    database
      .prepare(
        `SELECT external_id FROM discovery_item
         WHERE external_id LIKE '2612.00001%' AND triage_state = 'saved' ORDER BY external_id`
      )
      .pluck()
      .all()
  )

test('Q2 指定的版本读取中、失败和重试时都不能更改；确认后保存的是命中的版本', async () => {
  await withVersions(async (open) => {
    const { application, page } = open
    const { reader } = unified(page)
    const changes = await gateOf(open, 'library.change')
    const work = await gateOf(open, 'library.work')
    const cannotWrite = async () => {
      await expect(heading(page)).toHaveText('arXiv 2612.00001')
      for (const name of [/收藏/u, /待读/u, '加入项目', '更多'])
        await expect(reader.getByRole('button', { name })).toHaveCount(0)
      for (const command of ['收藏或取消收藏', '不感兴趣']) await menuCommand(application, command)
      await page.waitForTimeout(300)
      expect(await changes.calls()).toEqual([])
      expect(savedVersions(open)).toEqual(['2612.00001v2'])
    }
    await ask(page, 'alpha method')
    await expect(box(page).selected).toContainText('Alpha Method')
    await work.set('hold')
    await page.keyboard.press('Enter')
    await expect(reader.getByText('正在读取论文')).toBeVisible()
    await cannotWrite()

    // The held request goes on, so the failure is the one of a new opening.
    await page.keyboard.press('Escape')
    await expect(box(page).selected).toContainText('Alpha Method')
    await work.set('refuse')
    await page.keyboard.press('Enter')
    const retry = reader.getByRole('button', { name: '重试' })
    await expect(retry).toBeVisible()
    await cannotWrite()

    await work.set('hold')
    await retry.click()
    await expect(reader.getByText('正在读取论文')).toBeVisible()
    await cannotWrite()

    await work.set('open')
    await expect(heading(page)).toHaveText('Alpha Method')
    await reader.getByRole('button', { name: '取消收藏' }).click()
    await expect.poll(() => savedVersions(open)).toEqual([])
    await reader.getByRole('button', { name: '收藏', exact: true }).click()
    await expect.poll(() => savedVersions(open)).toEqual(['2612.00001v1'])
    const origin = { kind: 'item', itemId: 'arxiv:2612.00001v1' }
    expect(await changes.calls()).toMatchObject([
      [{ mark: 'read', origin }],
      [{ mark: 'saved', value: false, origin }],
      [{ mark: 'saved', value: true, origin }]
    ])
  })
})

for (const from of ['搜索', '资料库'] as const)
  test(`Q3 先从${from}看过同一论文，命中的版本随后失效：不显示旧内容，不发出已读`, async () => {
    await withVersions(async (open) => {
      const { page, trial } = open
      const { reader } = unified(page)
      const isRead = () => libraryMarks(trial.profile, VERSIONS).read
      if (from === '搜索') {
        await ask(page, 'beta method')
        await expect(box(page).selected).toContainText('Beta Method')
        await page.keyboard.press('Enter')
      } else {
        await changeLibrary(page, {
          ...{ kind: 'mark', key: VERSIONS, mark: 'queued', value: true, by: 'user' },
          origin: { kind: 'work' }
        })
        await page.getByRole('button', { name: '资料库' }).click()
        await page.locator(`[data-work="${VERSIONS}"]`).click()
      }
      await expect(heading(page)).toHaveText('Beta Method')
      await expect.poll(isRead).toBe(true)
      await reader.getByRole('button', { name: '更多' }).click()
      await page.getByRole('menuitem', { name: '标为未读' }).click()
      await expect.poll(isRead).toBe(false)

      await ask(page, 'alpha method')
      await expect(box(page).selected).toContainText('Alpha Method')
      const changes = await gateOf(open, 'library.change')
      const work = await gateOf(open, 'library.work')
      await work.set('hold')
      const database = new Database(join(trial.profile, 'therss.sqlite'))
      try {
        const sql = 'UPDATE discovery_item SET external_id = ? WHERE external_id = ?'
        expect(database.prepare(sql).run('2612.00999v1', '2612.00001v1').changes).toBe(1)
      } finally {
        database.close()
      }
      await page.keyboard.press('Enter')
      const record = page.locator('.tr-record')
      await expect(record.getByText('正在读取论文')).toBeVisible()
      await page.waitForTimeout(400)
      await expect(record).not.toContainText('Method')
      await expect(record.getByRole('button', { name: /收藏/u })).toHaveCount(0)
      expect(await changes.calls()).toEqual([])
      await work.set('open')
      await expect(
        record.getByRole('heading', { name: '这条记录已经不存在或无法读取。' })
      ).toBeVisible()
      await page.waitForTimeout(400)
      expect(await changes.calls()).toEqual([])
      expect(isRead()).toBe(false)
    })
  })
