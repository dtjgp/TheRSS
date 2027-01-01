import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { launchDesktop } from './support/unifiedApp'
import { arxivKey, changeLibrary, libraryMarks, readDatabase } from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { withParts } from './support/unifiedParts'
import { resizeTo, unified, withReading, type ReadingFixture } from './support/unifiedReading'
import { button, dialogOf, entryOf, openPage } from './support/unifiedWiki'

/**
 * Projects on the real library (F7, and W6 to W9): the page, the preload interface, the main process
 * and the database file together. Everything is invented and disposable.
 */

const FIRST = { id: '2601.00001', title: 'Sparse Memory Routing' }
const SECOND = { id: '2601.00002', title: 'Quantized Attention' }
/** 109 characters without a space, with the text of an element. */
const LONG = `<b>QA</b>${'K'.repeat(100)}`

const message = (page: Page, text: string) =>
  page.getByRole('status').getByText(text, { exact: true })
const undoButton = (page: Page) => button(page, '撤销')
const field = (box: Page | Locator) => box.getByRole('textbox', { name: '项目名称' })
const nav = (page: Page) => unified(page).navigation
const inNav = (page: Page, name: string) => button(nav(page), name)
const menu = (page: Page) => page.getByRole('menu')
const member = (page: Page, name: string) =>
  menu(page).getByRole('menuitemcheckbox', { name, exact: true })
const title = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 }).first()
const works = (page: Page) => page.locator('[data-work]')
/** In the pixels of the page, also when it is zoomed. */
const boxOf = (locator: Locator) =>
  locator.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  })

/** The names of the projects with the papers in them, from the database file. */
const stored = (profile: string): Readonly<Record<string, readonly string[]>> =>
  readDatabase(profile, (database) => {
    const rows = database
      .prepare(
        `SELECT p.name, w.work_key AS work FROM library_project p
         LEFT JOIN library_project_work w ON w.project_id = p.id ORDER BY p.name, w.work_key`
      )
      .all() as { name: string; work: string | null }[]
    const names = new Set(rows.map(({ name }) => name))
    return Object.fromEntries(
      [...names].map((name) => [
        name,
        rows.flatMap((row) => (row.name === name && row.work ? [row.work] : []))
      ])
    )
  })
const expectStored = (profile: string, projects: ReturnType<typeof stored>) =>
  expect.poll(() => stored(profile)).toEqual(projects)

async function openPaper(page: Page, name: string): Promise<void> {
  await unified(page).row(name).click()
  await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(name)
}
async function openProjects(page: Page): Promise<Locator> {
  await button(unified(page).reader, '加入项目').click()
  return menu(page)
}
async function createInNav(page: Page, name: string): Promise<void> {
  await inNav(page, '新建项目').click()
  await expect(field(page)).toBeFocused()
  await field(page).fill(name)
  await field(page).press('Enter')
}
async function openProject(page: Page, name: string): Promise<void> {
  await inNav(page, name).click()
  await expect(title(page)).toHaveText(name)
}
async function choose(page: Page, entry: string): Promise<void> {
  await button(page.getByRole('main'), '更多').click()
  await entryOf(menu(page), entry).click()
}
async function renameTo(page: Page, name: string): Promise<void> {
  await choose(page, '改名')
  const input = field(page.getByRole('main'))
  await expect(input).toBeFocused()
  await input.fill(name)
  await input.press('Enter')
}
const gate = (page: Page, method: 'hold' | 'release' | 'lose', name = 'library.change') =>
  page.evaluate(([what, call]) => window.heldApi![what](call), [method, name] as const)
/**
 * Holds the next write. The gate of a name is only the newest one, so the returned function opens
 * this one after another write was held, too.
 */
async function holdFirst(page: Page): Promise<() => Promise<void>> {
  const gate = await page.evaluateHandle(() => {
    const gates = Promise as unknown as { withResolvers: () => { readonly resolve: () => void } }
    const { withResolvers } = gates
    const made = withResolvers.call(Promise)
    gates.withResolvers = () => made
    window.heldApi!.hold('library.change')
    gates.withResolvers = withResolvers
    return made
  })
  return () => gate.evaluate(({ resolve }) => resolve())
}
const refuse = (page: Page, name: string, times: number) =>
  page.evaluate(([call, count]) => window.heldApi!.refuse(call, count), [name, times] as const)
const arrived = (page: Page, name = 'library.change') =>
  expect.poll(() => page.evaluate((call) => window.heldApi!.arrived(call), name)).toBe(true)
const sent = (page: Page, kind: string) =>
  page.evaluate(
    (wanted) =>
      window
        .heldApi!.calls.filter(({ name }) => name === 'library.change')
        .map(({ args }) => args[0] as { kind: string; projectId?: string })
        .filter((change) => change.kind === wanted),
    kind
  )

/** One more click at the same point, within the time of a double click. */
async function clickAgain(page: Page, clickCount: number): Promise<void> {
  await page.mouse.down({ clickCount })
  await page.mouse.up({ clickCount })
}
/** The whole control is inside the menu or the navigation around it, and nothing covers it. */
const expectInView = (locator: Locator) =>
  expect
    .poll(() =>
      locator.evaluate((element) => {
        const area = element.closest('.tr-menu, .tr-nav')!
        const [box, item] = [area.getBoundingClientRect(), element.getBoundingClientRect()]
        const middle = [item.x + item.width / 2, item.y + item.height / 2] as const
        return {
          isLong: area.scrollHeight > area.clientHeight,
          isInside: item.top >= box.top && item.bottom <= box.bottom,
          isOnTop: element.contains(document.elementFromPoint(...middle))
        }
      })
    )
    .toEqual({ isLong: true, isInside: true, isOnTop: true })

test('F7：新建、从论文菜单新建并加入、改名、删除和撤销都写入数据库，重新启动后相同', async () => {
  await withReading(async ({ application, page, profile, rootA }) => {
    test.setTimeout(90_000)
    const [first, second] = [arxivKey(FIRST.id), arxivKey(SECOND.id)]
    await expect(nav(page).getByText('还没有项目')).toBeVisible()

    // W7-ok in the navigation, and the names that are refused.
    await createInNav(page, '  边缘推理 ')
    await expect(message(page, '已新建项目 边缘推理')).toBeVisible()
    await expect(inNav(page, '边缘推理')).toBeFocused()
    await expect(field(page)).toHaveCount(0)
    await expectStored(profile, { 边缘推理: [] })
    await createInNav(page, '边缘推理')
    await expect(nav(page).getByRole('alert')).toHaveText('已有同名项目')
    await field(page).fill('x'.repeat(121))
    await expect(nav(page).getByRole('alert')).toHaveText('项目名称最多 120 字')
    await expect(button(nav(page), '保存')).toBeDisabled()
    await field(page).press('Enter')
    await field(page).fill('   ')
    await expect(nav(page).getByRole('alert')).toHaveCount(0)
    await field(page).press('Enter')
    await expect(nav(page).getByRole('alert')).toHaveText('请输入项目名称')
    await field(page).press('Escape')
    await expect(inNav(page, '新建项目')).toBeFocused()
    await expectStored(profile, { 边缘推理: [] })

    // W7-ok from the menu of a paper: the project and its first paper are one write.
    await openPaper(page, FIRST.title)
    await openProjects(page)
    await entryOf(menu(page), '新建项目').click()
    await expect(field(menu(page))).toBeFocused()
    await field(menu(page)).fill('KV Cache')
    await button(menu(page), '保存').click()
    await expect(member(page, 'KV Cache')).toBeChecked()
    await expect(member(page, 'KV Cache')).toBeFocused()
    await expectStored(profile, { 'KV Cache': [first], 边缘推理: [] })
    // Its undo removes both.
    await undoButton(page).click()
    await expectStored(profile, { 边缘推理: [] })
    await expect(inNav(page, 'KV Cache')).toHaveCount(0)

    for (const paper of [FIRST, SECOND]) {
      await openPaper(page, paper.title)
      await openProjects(page)
      await member(page, '边缘推理').click()
      await expect(member(page, '边缘推理')).toBeChecked()
      await expect(message(page, '已加入 边缘推理')).toBeVisible()
      await page.keyboard.press('Escape')
    }
    await expectStored(profile, { 边缘推理: [first, second] })

    // W8-ok and undo. The field takes the place of the title, and the list does not move.
    await openProject(page, '边缘推理')
    const top = () => boxOf(works(page).first()).then(({ y }) => y)
    const before = await top()
    await choose(page, '改名')
    await expect(field(page.getByRole('main'))).toBeFocused()
    expect(await top()).toBe(before)
    await page.keyboard.press('Escape')
    await expect(works(page)).toHaveCount(2)
    await expect(page.locator('.tr-project-count')).toHaveText(/^2 (?:篇论文|项内容)$/u)
    await renameTo(page, '端侧推理')
    await expect(title(page)).toHaveText('端侧推理')
    await expect(inNav(page, '端侧推理')).toHaveAttribute('aria-current', 'page')
    await expectStored(profile, { 端侧推理: [first, second] })
    await undoButton(page).click()
    await expect(title(page)).toHaveText('边缘推理')
    await renameTo(page, '端侧推理')
    await expect(message(page, '项目已改名为 端侧推理')).toBeVisible()

    // W9-ok and undo, which does not lead back.
    await choose(page, '删除项目')
    const dialog = dialogOf(page)
    await expect(dialog).toHaveAccessibleName('删除项目“端侧推理”？')
    await expect(dialog.getByText('论文和摘记不会删除。')).toBeVisible()
    await button(dialog, '删除').click()
    await expect(dialog).toHaveCount(0)
    await expect(button(nav(page), '资料库')).toHaveAttribute('aria-current', 'page')
    await expect(message(page, '已删除项目 端侧推理，论文没有删除')).toBeVisible()
    await expectStored(profile, {})
    expect(libraryMarks(profile, first).read).toBe(true)
    await undoButton(page).click()
    await expect(inNav(page, '端侧推理')).toBeVisible()
    await expect(button(nav(page), '资料库')).toHaveAttribute('aria-current', 'page')
    await expectStored(profile, { 端侧推理: [first, second] })
    await application.close()

    const again = await launchDesktop(profile, 'unified', { THERSS_E2E_READER_ENV_PATH: rootA })
    try {
      const next = await again.firstWindow()
      await openProject(next, '端侧推理')
      await expect(works(next)).toHaveCount(2)
      await expect(undoButton(next)).toHaveCount(0)
    } finally {
      await again.close()
    }
  })
})

test('F7：只用键盘新建、加入、改名、删除和撤销', async () => {
  await withReading(async ({ application, page, profile }) => {
    const keys = async (...pressed: readonly string[]) => {
      for (const key of pressed) await page.keyboard.press(key)
    }
    /** Walks to a control from where the focus is now, as a user without a mouse does. */
    const walkTo = async (control: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') => {
      const hasFocus = () => control.evaluate((element) => element === document.activeElement)
      for (let step = 0; step < 40 && !(await hasFocus()); step++) await keys(key)
      await expect(control).toBeFocused()
    }
    await walkTo(inNav(page, '新建项目'))
    await keys('Enter')
    await expect(field(page)).toBeFocused()
    await page.keyboard.type('One')
    // The two buttons of the field come next, and then the pages go on.
    await keys('Tab')
    await expect(button(nav(page), '保存')).toBeFocused()
    await keys('Tab')
    await expect(button(nav(page), '取消')).toBeFocused()
    await keys('Shift+Tab', 'Space')
    await expect(inNav(page, 'One')).toBeFocused()

    await walkTo(unified(page).row(FIRST.title))
    await keys('Enter')
    await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(FIRST.title)
    await walkTo(button(unified(page).reader, '加入项目'))
    await keys('Enter')
    await expect(member(page, 'One')).toBeFocused()
    await keys('Space')
    await expect(member(page, 'One')).toBeChecked()
    await keys('ArrowDown', 'Enter')
    await expect(field(menu(page))).toBeFocused()
    await page.keyboard.type('Two')
    await keys('Enter')
    await expect(member(page, 'Two')).toBeFocused()
    await expectStored(profile, { One: [arxivKey(FIRST.id)], Two: [arxivKey(FIRST.id)] })
    // Escape ends the field, then the menu, and then the reader.
    await keys('ArrowDown', 'Enter', 'Escape')
    await expect(entryOf(menu(page), '新建项目')).toBeFocused()
    await keys('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(button(unified(page).reader, '加入项目')).toBeFocused()
    await expect(unified(page).reader).toBeVisible()

    await walkTo(inNav(page, 'Two'), 'Shift+Tab')
    await keys('Enter')
    await expect(title(page)).toHaveText('Two')
    await walkTo(button(page.getByRole('main'), '更多'))
    await keys('Enter', 'Enter')
    await expect(field(page)).toBeFocused()
    // The old name is selected, so that the new one takes its place.
    await page.keyboard.type('Three')
    await keys('Enter')
    await expect(title(page)).toHaveText('Three')
    await expect(button(page.getByRole('main'), '更多')).toBeFocused()

    await keys('Enter', 'ArrowDown', 'Enter')
    await expect(dialogOf(page)).toBeVisible()
    await keys('Escape')
    await expect(dialogOf(page)).toHaveCount(0)
    await expect(button(page.getByRole('main'), '更多')).toBeFocused()
    await keys('Enter', 'ArrowDown', 'Enter')
    await walkTo(button(dialogOf(page), '删除'))
    await keys('Enter')
    await expect(inNav(page, 'Three')).toHaveCount(0)
    await expectStored(profile, { One: [arxivKey(FIRST.id)] })
    // The focus is on something that the user can see.
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
    await menuCommand(application, '撤销')
    await expect(inNav(page, 'Three')).toBeVisible()
    await expectStored(profile, { One: [arxivKey(FIRST.id)], Three: [arxivKey(FIRST.id)] })
  })
})

test('W6：快速连点以最后一次为准，关闭菜单后到达的结果只改这一篇', async () => {
  await withReading(async ({ page, profile }) => {
    await withParts(page)
    await createInNav(page, 'One')
    await expect(inNav(page, 'One')).toBeVisible()
    await openPaper(page, FIRST.title)
    await openProjects(page)
    await member(page, 'One').click({ clickCount: 3, delay: 5 })
    await expect(member(page, 'One')).toBeChecked()
    await expectStored(profile, { One: [arxivKey(FIRST.id)] })
    await member(page, 'One').dblclick()
    await expect(member(page, 'One')).toBeChecked()
    await expectStored(profile, { One: [arxivKey(FIRST.id)] })

    await gate(page, 'hold')
    await member(page, 'One').click()
    await expect(member(page, 'One')).not.toBeChecked()
    await arrived(page)
    await openPaper(page, SECOND.title)
    await button(unified(page).reader, '收藏').focus()
    await gate(page, 'release')
    await expect(message(page, '已从 One 移除')).toBeVisible()
    await expect(button(unified(page).reader, '收藏')).toBeFocused()
    await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(SECOND.title)
    await expectStored(profile, { One: [] })

    // Nothing arrived, so the choice goes back.
    await openProjects(page)
    await refuse(page, 'library.change', 1)
    await member(page, 'One').click()
    await expect(message(page, '没有保存。请重试。')).toBeVisible()
    await expect(member(page, 'One')).not.toBeChecked()
    await expectStored(profile, { One: [] })
  })
})

test('W7 至 W9：回执迟到或丢失时不重复写入，不移动页面和焦点', async () => {
  await withReading(async ({ page, profile }) => {
    test.setTimeout(90_000)
    await withParts(page)
    // W7-again and W7-away.
    await gate(page, 'hold')
    await createInNav(page, 'One')
    await expect(button(nav(page), '保存')).toBeDisabled()
    await field(page).press('Enter')
    await openPage(page, '资料库')
    await arrived(page)
    await gate(page, 'release')
    await expect(inNav(page, 'One')).toBeVisible()
    await expect(button(nav(page), '资料库')).toBeFocused()
    expect(await sent(page, 'create-project')).toHaveLength(1)

    // W8-again and W8-away.
    await openProject(page, 'One')
    await gate(page, 'hold')
    await renameTo(page, 'Two')
    await expect(inNav(page, 'One')).toBeVisible()
    await field(page).press('Enter')
    await openPage(page, '今日')
    await arrived(page)
    await gate(page, 'release')
    await expect(inNav(page, 'Two')).toBeVisible()
    await expect(unified(page).title).toBeVisible()
    expect(await sent(page, 'rename-project')).toHaveLength(1)

    // W8-lost: the page finds the new name.
    await openProject(page, 'Two')
    await gate(page, 'lose')
    await renameTo(page, 'Three')
    await expect(title(page)).toHaveText('Three')
    await expectStored(profile, { Three: [] })

    // W9-fail stays in the dialog. W9-again is one write, and W9-away leaves the user elsewhere.
    await choose(page, '删除项目')
    await refuse(page, 'library.change', 1)
    await button(dialogOf(page), '删除').click()
    await expect(dialogOf(page).getByRole('alert')).toHaveText('没有保存。请重试。')
    await expectStored(profile, { Three: [] })
    await gate(page, 'hold')
    const before = (await sent(page, 'delete-project')).length
    await button(dialogOf(page), '删除').dblclick()
    await arrived(page)
    await page.keyboard.press('Escape')
    await expect(dialogOf(page)).toHaveCount(0)
    await openPage(page, '今日')
    await gate(page, 'release')
    await expect(inNav(page, 'Three')).toHaveCount(0)
    await expect(
      button(nav(page), '今日').or(nav(page).getByRole('button', { name: /^今日/u }))
    ).toHaveAttribute('aria-current', 'page')
    expect(await sent(page, 'delete-project')).toHaveLength(before + 1)
    await expectStored(profile, {})
  })
})

test('W7-lost/again：较早的新建重试后，消息条和 ⌘Z 仍指向较新的改动，项目显示当前名称', async () => {
  await withReading(async ({ application, page, profile }) => {
    await withParts(page)
    const loseCreation = async (name: string) => {
      await gate(page, 'lose')
      await refuse(page, 'library.projects', 20)
      await createInNav(page, name)
      await expect(nav(page).getByRole('alert')).toHaveText(
        '无法确认是否已保存。再次保存不会重复。'
      )
      await refuse(page, 'library.projects', 0)
    }
    const createAgain = async () => {
      await field(nav(page)).press('Enter')
      await expect(field(nav(page))).toHaveCount(0)
    }
    await loseCreation('One')
    await button(nav(page), '重试').click()
    await openProject(page, 'One')
    await renameTo(page, 'New')
    await expect(title(page)).toHaveText('New')
    await createAgain()
    await expectStored(profile, { New: [] })
    await expect(title(page)).toHaveText('New')
    await expect(inNav(page, 'One')).toHaveCount(0)
    await menuCommand(application, '撤销')
    await expect(title(page)).toHaveText('One')
    await expectStored(profile, { One: [] })

    await loseCreation('Two')
    await openPage(page, '今日')
    await button(unified(page).rows.nth(1), '收藏').click()
    await expect(message(page, '已收藏')).toBeVisible()
    await createAgain()
    await expectStored(profile, { One: [], Two: [] })
    await undoButton(page).click()
    await expect(button(unified(page).rows.nth(1), '收藏')).toBeVisible()
    await expectStored(profile, { One: [], Two: [] })
    const numbers = (await sent(page, 'create-project')).map(({ projectId }) => projectId)
    expect(numbers).toHaveLength(4)
    expect(new Set(numbers).size).toBe(2)
  })
})

test('W7-lost/again：关闭菜单后才知道结果不明的新建，重试成功后提示随即消失，没有别的消息', async () => {
  await withReading(async ({ page, profile }) => {
    await withParts(page)
    await openPaper(page, FIRST.title)
    await openProjects(page)
    await entryOf(menu(page), '新建项目').click()
    await field(menu(page)).fill('One')
    await gate(page, 'hold')
    await gate(page, 'lose')
    await refuse(page, 'library.projects', 20)
    await field(menu(page)).press('Enter')
    await arrived(page)
    await button(unified(page).reader, '加入项目').click()
    await expect(menu(page)).toHaveCount(0)
    await gate(page, 'release')
    const unknown = message(page, '无法确认是否已保存。再次保存不会重复。')
    await expect(unknown).toBeVisible()
    // The pointer keeps the message, so that it cannot go away by its own time.
    await unknown.hover()
    await refuse(page, 'library.projects', 0)
    await page.evaluate(() => {
      const { shell } = window.unifiedServices!
      const told: string[] = []
      Object.assign(window, { told })
      const first = shell.getSnapshot().message
      shell.subscribe(() => {
        const { message: now } = shell.getSnapshot()
        if (now && now !== first) told.push(typeof now.text === 'function' ? now.text() : now.text)
      })
    })
    await button(unified(page).reader, '加入项目').focus()
    await page.keyboard.press('Enter')
    await expect(field(menu(page))).toHaveValue('One')
    await expect(unknown).toBeVisible()
    await field(menu(page)).press('Enter')
    await expect(field(menu(page))).toHaveCount(0)
    await expect(unknown).toHaveCount(0)
    await expect(member(page, 'One')).toBeChecked()
    await expectStored(profile, { One: [arxivKey(FIRST.id)] })
    const numbers = (await sent(page, 'create-project')).map(({ projectId }) => projectId)
    expect(numbers).toHaveLength(2)
    expect(new Set(numbers).size).toBe(1)
    expect(await page.evaluate(() => (window as unknown as { told: string[] }).told)).toEqual([])
  })
})

test('W7-again：双击“保存”时，第二击不改刚出现在那里的项目', async () => {
  await withReading(async ({ page, profile }) => {
    await withParts(page)
    const first = arxivKey(FIRST.id)
    await openPaper(page, FIRST.title)
    await openProjects(page)
    /** Clicks “save” at one point, and there again after the first receipt. */
    const saveTwice = async (name: string, below: string) => {
      await entryOf(menu(page), '新建项目').click()
      await field(menu(page)).fill(name)
      const { x, y, width, height } = await boxOf(button(menu(page), '保存'))
      const point = [x + width / 2, y + height / 2] as const
      await page.mouse.click(...point)
      await expect(member(page, name)).toBeChecked()
      // This is what the second click hits.
      const hit = await page.evaluate(
        ([left, top]) =>
          document.elementFromPoint(left, top)?.closest('[aria-checked]')?.textContent,
        point
      )
      expect(hit).toBe(below)
      await clickAgain(page, 2)
      await clickAgain(page, 3)
      // Nothing was sent, and the state in the page is the stored one.
      expect(await sent(page, 'member')).toEqual([])
      await expect(member(page, name)).toBeChecked()
      await expect(member(page, below)).toBeChecked()
    }

    await saveTwice('Zed', 'Zed')
    await expectStored(profile, { Zed: [first] })
    await saveTwice('Alpha', 'Zed')
    await expectStored(profile, { Alpha: [first], Zed: [first] })
    expect(await sent(page, 'create-project')).toHaveLength(2)
    await undoButton(page).click()
    await expectStored(profile, { Zed: [first] })
    await expect(inNav(page, 'Alpha')).toHaveCount(0)
  })
})

test('W8 和 W9：同一项目一个在保存时另一个不能开始，确认框总是询问当前名称', async () => {
  await withReading(async ({ page, profile }) => {
    test.setTimeout(90_000)
    await withParts(page)
    await createInNav(page, 'Other')
    await expect(inNav(page, 'Other')).toBeVisible()
    await createInNav(page, 'Old')
    await openProject(page, 'Old')
    const more = button(page.getByRole('main'), '更多')

    // First another name, then the deletion.
    await gate(page, 'hold')
    await renameTo(page, 'New')
    await arrived(page)
    await more.click()
    await expect(entryOf(menu(page), '删除项目')).toBeDisabled()
    await expect(entryOf(menu(page), '改名')).toBeEnabled()
    await page.keyboard.press('Escape')
    await gate(page, 'release')
    await expect(title(page)).toHaveText('New')
    await choose(page, '删除项目')
    await expect(dialogOf(page)).toHaveAccessibleName('删除项目“New”？')

    // The project gets another name while the question is on screen.
    const { projectId } = (await sent(page, 'rename-project'))[0]!
    await changeLibrary(page, { kind: 'rename-project', projectId: projectId!, name: 'Newer' })
    await page.evaluate(() => window.unifiedServices!.library.sourceChanged())
    await expect(dialogOf(page)).toHaveAccessibleName('删除项目“Newer”？')
    await expect(dialogOf(page).getByText('项目名称已改变，请重新确认。')).toBeVisible()
    expect(await sent(page, 'delete-project')).toEqual([])
    await expectStored(profile, { Newer: [], Other: [] })

    // First the deletion, then another name. Escape leaves the question.
    await gate(page, 'hold')
    await button(dialogOf(page), '删除').click()
    await arrived(page)
    await page.keyboard.press('Escape')
    await expect(dialogOf(page)).toHaveCount(0)
    await more.click()
    await expect(entryOf(menu(page), '改名')).toBeDisabled()
    await expect(entryOf(menu(page), '删除项目')).toBeEnabled()
    await page.keyboard.press('Escape')
    // Another project does not wait for this one.
    await openProject(page, 'Other')
    await renameTo(page, 'Another')
    await expect(title(page)).toHaveText('Another')
    await gate(page, 'release')
    await expect(inNav(page, 'Newer')).toHaveCount(0)
    await expect(title(page)).toHaveText('Another')
    await expectStored(profile, { Another: [] })
    expect(await sent(page, 'rename-project')).toHaveLength(2)
  })
})

test('F13：列表很长时，新建后的焦点在侧栏或菜单的可视区内，页面和已移走的焦点不动', async () => {
  const run = async ({ application, page }: ReadingFixture) => {
    test.setTimeout(90_000)
    for (let at = 0; at < 22; at++)
      await changeLibrary(page, {
        kind: 'create-project',
        projectId: randomUUID(),
        name: `Mid ${String(at).padStart(2, '0')}`,
        first: null
      })
    await withParts(page)
    await resizeTo(application, page, 1360, 660)
    const { scroller, day } = unified(page)
    await day('2026年12月17日').click()
    await expect(unified(page).rows).toHaveCount(30)
    await scroller.evaluate((element) => element.scrollTo(0, 40))
    const pageTop = () =>
      scroller.evaluate((element) => [element.scrollTop, document.scrollingElement!.scrollTop])
    const before = await pageTop()
    expect(before).toEqual([40, 0])

    await createInNav(page, 'Zed')
    await expect(inNav(page, 'Zed')).toBeFocused()
    await expectInView(inNav(page, 'Zed'))

    // The user goes elsewhere before the receipt, and the navigation stays where it is.
    const navTop = () => nav(page).evaluate(({ scrollTop }) => scrollTop)
    await gate(page, 'hold')
    await createInNav(page, 'Zoe')
    await arrived(page)
    await button(unified(page).rows.nth(1), '收藏').focus()
    const top = await navTop()
    await gate(page, 'release')
    await expect(inNav(page, 'Zoe')).toHaveCount(1)
    await expect(button(unified(page).rows.nth(1), '收藏')).toBeFocused()
    expect(await navTop()).toBe(top)
    expect(await pageTop()).toEqual(before)

    const createWithKeys = async (name: string) => {
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await expect(field(menu(page))).toBeFocused()
      // The message about the project before can cover it for a moment.
      await expect(field(menu(page))).toBeInViewport({ ratio: 0.99 })
      await page.keyboard.type(name)
      await page.keyboard.press('Enter')
    }
    await openPaper(page, 'Example 01: Layer-Wise Budgets for Sparse Key-Value Caches')
    await openProjects(page)
    await createWithKeys('Alpha')
    await expect(member(page, 'Alpha')).toBeFocused()
    await expectInView(member(page, 'Alpha'))
    await page.keyboard.press('Escape')

    await resizeTo(application, page, 820, 660)
    await button(nav(page), '项目').click()
    await createWithKeys('Beta')
    await expect(entryOf(menu(page), 'Beta')).toBeFocused()
    await expectInView(entryOf(menu(page), 'Beta'))
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0)
  }
  await withReading(run, { longEdition: true })
})

test('W7-lost/again：结果未知时改过名称再改回，沿用原编号，不多出一个项目', async () => {
  await withReading(async ({ application, page, profile }) => {
    await withParts(page)
    const first = arxivKey(FIRST.id)
    await openPaper(page, FIRST.title)
    await openProjects(page)
    await entryOf(menu(page), '新建项目').click()
    await field(menu(page)).fill('One')
    await gate(page, 'lose')
    await refuse(page, 'library.projects', 20)
    await field(menu(page)).press('Enter')
    await expect(menu(page).getByRole('alert')).toHaveText('无法确认是否已保存。再次保存不会重复。')
    await refuse(page, 'library.projects', 0)
    await button(nav(page), '重试').click()
    await openProject(page, 'One')
    await renameTo(page, 'Renamed')
    await expect(title(page)).toHaveText('Renamed')
    await openPage(page, '今日')
    await openPaper(page, FIRST.title)
    await openProjects(page)
    await expect(field(menu(page))).toHaveValue('One')
    // Another name is refused for certain, and the first one is still open.
    await field(menu(page)).fill('Renamed')
    await field(menu(page)).press('Enter')
    await expect(menu(page).getByRole('alert')).toHaveText('已有同名项目')
    await field(menu(page)).fill('One')
    await field(menu(page)).press('Enter')
    await expect(field(menu(page))).toHaveCount(0)
    await expect(member(page, 'Renamed')).toBeChecked()
    await expectStored(profile, { Renamed: [first] })
    const [one, other, again] = (await sent(page, 'create-project')).map(
      ({ projectId }) => projectId
    )
    expect(again).toBe(one)
    expect(other).not.toBe(one)
    await expect(message(page, '已新建项目 One')).toHaveCount(0)
    await menuCommand(application, '撤销')
    await expectStored(profile, { One: [first] })
  })
})

test('W9：确认之后、发出之前名称改变时不删除，按当前名称重新询问', async () => {
  await withReading(async ({ page, profile }) => {
    test.setTimeout(90_000)
    await withParts(page)
    await createInNav(page, 'Old')
    await openProject(page, 'Old')
    const { projectId } = (await sent(page, 'create-project'))[0]!
    const removeNow = button(dialogOf(page), '删除')
    const deletions = async () => (await sent(page, 'delete-project')).length
    const expectAnotherQuestion = async (name: string) => {
      await expect(dialogOf(page)).toHaveAccessibleName(`删除项目“${name}”？`)
      await expect(dialogOf(page).getByText('项目名称已改变，请重新确认。')).toBeVisible()
      await expect(dialogOf(page).getByRole('alert')).toHaveCount(0)
      await expect(removeNow).toBeEnabled()
      expect(await deletions()).toBe(0)
      await expectStored(profile, { [name]: [] })
    }

    // The undo of the new name is stored, but its receipt has not arrived.
    await renameTo(page, 'New')
    await expect(title(page)).toHaveText('New')
    await gate(page, 'hold', 'library.undo')
    await undoButton(page).click()
    await expectStored(profile, { Old: [] })
    await choose(page, '删除项目')
    await expect(dialogOf(page)).toHaveAccessibleName('删除项目“New”？')
    await removeNow.click()
    await expect(removeNow).toBeDisabled()
    await gate(page, 'release', 'library.undo')
    await expectAnotherQuestion('Old')

    // The projects are being read again. That reply never comes, and the one for the deletion late.
    await changeLibrary(page, { kind: 'rename-project', projectId: projectId!, name: 'Newer' })
    await gate(page, 'hold', 'library.projects')
    await page.evaluate(() => window.unifiedServices!.library.sourceChanged())
    await arrived(page, 'library.projects')
    await gate(page, 'hold', 'library.projects')
    await removeNow.click()
    await arrived(page, 'library.projects')
    await expect(removeNow).toBeDisabled()
    expect(await deletions()).toBe(0)
    await gate(page, 'release', 'library.projects')
    await expectAnotherQuestion('Newer')

    // Another process has written, and nothing has told the page yet.
    const database = new Database(join(profile, 'therss.sqlite'))
    try {
      database.prepare('UPDATE library_project SET name = ? WHERE id = ?').run('Last', projectId)
    } finally {
      database.close()
    }
    await removeNow.click()
    await expectAnotherQuestion('Last')

    // Without an answer nobody knows the name.
    await refuse(page, 'library.projects', 1)
    await removeNow.click()
    await expect(dialogOf(page).getByRole('alert')).toHaveText(
      '暂时无法确认项目的当前名称。请重试。'
    )
    expect(await deletions()).toBe(0)
    await expectStored(profile, { Last: [] })

    await removeNow.click()
    await expect(dialogOf(page)).toHaveCount(0)
    await expect(message(page, '已删除项目 Last，论文没有删除')).toBeVisible()
    await expectStored(profile, {})
    expect(await deletions()).toBe(1)
  })
})

/**
 * While the other process has the write lock, the service cannot say that it has written, but a read
 * of the projects already has the new name.
 */
for (const [title, isLocked, canRead] of [
  ['仍持有写锁', true, true],
  ['已没有写锁', false, true],
  ['仍持有写锁，项目也读不到', true, false]
] as const)
  test(`W9：另一个进程已改名，${title}：不删除，确认新名称后只删除一次，撤销恢复归属`, async () => {
    await withReading(async ({ application, page, profile }) => {
      await withParts(page)
      const first = arxivKey(FIRST.id)
      await openPaper(page, FIRST.title)
      await openProjects(page)
      await entryOf(menu(page), '新建项目').click()
      await field(menu(page)).fill('Old')
      await field(menu(page)).press('Enter')
      await expectStored(profile, { Old: [first] })
      await page.keyboard.press('Escape')
      await openProject(page, 'Old')
      await choose(page, '删除项目')
      const removeNow = button(dialogOf(page), '删除')
      const deletions = async () => (await sent(page, 'delete-project')).length
      const isAnswered = () => page.evaluate(() => window.heldApi!.arrived('library.projects'))
      const question = (name: string) =>
        expect(dialogOf(page)).toHaveAccessibleName(`删除项目“${name}”？`)

      await question('Old')
      const other = new Database(join(profile, 'therss.sqlite'))
      try {
        other.prepare('UPDATE library_project SET name = ?').run('New')
        if (isLocked) other.exec('BEGIN IMMEDIATE')
        if (!canRead) await refuse(page, 'library.projects', 1)
        await gate(page, 'hold', 'library.projects')
        await removeNow.click()
        // The lock ends after the read, so it is not what stops a deletion that is sent too early.
        await expect.poll(async () => (await deletions()) > 0 || (await isAnswered())).toBe(true)
        expect(await deletions()).toBe(0)
        if (isLocked) other.exec('ROLLBACK')
      } finally {
        other.close()
      }
      await gate(page, 'release', 'library.projects')
      if (!canRead) {
        await expect(dialogOf(page).getByRole('alert')).toHaveText(
          '暂时无法确认项目的当前名称。请重试。'
        )
        expect(await deletions()).toBe(0)
        await expectStored(profile, { New: [first] })
        await removeNow.click()
      }
      await question('New')
      await expect(dialogOf(page).getByText('项目名称已改变，请重新确认。')).toBeVisible()
      expect(await deletions()).toBe(0)
      await expectStored(profile, { New: [first] })

      await removeNow.click()
      await expect(message(page, '已删除项目 New，论文没有删除')).toBeVisible()
      await expectStored(profile, {})
      expect(await deletions()).toBe(1)
      await menuCommand(application, '撤销')
      await expectStored(profile, { New: [first] })
    })
  })

for (const last of ['Other', 'One'])
  test(`W7-lost/again：旧重试和新建 ${last} 先后返回时，消息和 ⌘Z 属于较新的操作`, async () => {
    await withReading(async ({ application, page, profile }) => {
      await withParts(page)
      const first = arxivKey(FIRST.id)
      const isLater = last === 'Other'
      await gate(page, 'lose')
      await refuse(page, 'library.projects', 20)
      await createInNav(page, 'One')
      await expect(nav(page).getByRole('alert')).toBeVisible()
      await refuse(page, 'library.projects', 0)
      await button(nav(page), '重试').click()
      await openProject(page, 'One')
      // Without a receipt this has no undo, so nothing could keep a message of the retry away.
      await gate(page, 'lose')
      await renameTo(page, 'Renamed')
      await expect(title(page)).toHaveText('Renamed')
      await openPage(page, '今日')
      await openPaper(page, FIRST.title)
      // The mark of the opened paper is a write, too. It must not take the place of the retry.
      await expect.poll(() => libraryMarks(profile, first).read).toBe(true)
      await expect
        .poll(() => page.evaluate(() => window.unifiedServices!.library.getSnapshot().writing.size))
        .toBe(0)

      const releaseRetry = await holdFirst(page)
      await field(nav(page)).press('Enter')
      await arrived(page)
      await openProjects(page)
      await entryOf(menu(page), '新建项目').click()
      await field(menu(page)).fill(last)
      await gate(page, isLater ? 'hold' : 'lose')
      await field(menu(page)).press('Enter')
      await expectStored(profile, { Renamed: [], [last]: [first] })
      if (isLater) {
        await arrived(page)
        // A message can be replaced at once, so all of them are kept.
        const said = await page.evaluateHandle(() => {
          const { shell } = window.unifiedServices!
          const texts: string[] = []
          shell.subscribe(() => {
            const text = shell.getSnapshot().message?.text ?? ''
            texts.push(typeof text === 'function' ? text() : text)
          })
          return texts
        })
        await releaseRetry()
        await expect(field(nav(page))).toHaveCount(0)
        await gate(page, 'release')
        await expect(message(page, '已新建项目 Other')).toBeVisible()
        const texts = await said.jsonValue()
        expect(texts).toContain('已新建项目 Other')
        expect(texts).not.toContain('已新建项目 Renamed')
        await expect(undoButton(page)).toBeVisible()
        await menuCommand(application, '撤销')
        await expectStored(profile, { Renamed: [] })
      } else {
        await expect(message(page, '已新建项目 One')).toBeVisible()
        await releaseRetry()
        await expect(field(nav(page))).toHaveCount(0)
        await expect(message(page, '已新建项目 One')).toBeVisible()
        await expect(message(page, '已新建项目 Renamed')).toHaveCount(0)
        await expectStored(profile, { One: [first], Renamed: [] })
      }
    })
  })

test('N1：侧栏项目没有读完时显示提示和“重试”，宽窗口和窄窗口都有', async () => {
  await withReading(async ({ application, page }) => {
    await createInNav(page, 'One')
    await expect(inNav(page, 'One')).toBeVisible()
    await withParts(page)
    await expect(inNav(page, 'One')).toBeVisible()
    await refuse(page, 'library.projects', 20)
    await page.evaluate(() => window.unifiedServices!.library.sourceChanged())
    await expect(nav(page).getByText('项目可能不是最新的')).toBeVisible()
    await expect(inNav(page, 'One')).toBeVisible()
    await resizeTo(application, page, 820, 760)
    await button(nav(page), '项目').click()
    await expect(menu(page).getByText('项目可能不是最新的')).toBeVisible()
    await refuse(page, 'library.projects', 0)
    await entryOf(menu(page), '重试').click()
    await expect(menu(page).getByText('项目可能不是最新的')).toHaveCount(0)
    await expect(menu(page)).toBeVisible()
    await expect(entryOf(menu(page), 'One')).toBeVisible()
  })
})

const ENDS = [
  [5, 20],
  [43, 20],
  [24, 2],
  [24, 38]
] as const

test('T04、F12、F15：窄窗口的项目按钮可点满 48×40，长名称按文字显示并换行，不超出窗口', async () => {
  await withReading(async ({ application, page, profile }) => {
    test.setTimeout(90_000)
    await createInNav(page, LONG)
    await expect(inNav(page, LONG)).toBeVisible()
    await expect(page.locator('.tr-project-heading b, .tr-nav b')).toHaveCount(0)
    const insideWindow = async (locator: Locator) => {
      const { x, y, width, height } = await boxOf(locator)
      const size = await page.evaluate(() => [innerWidth, innerHeight] as const)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x + width).toBeLessThanOrEqual(size[0])
      expect(y + height).toBeLessThanOrEqual(size[1])
    }
    const noOverflow = (locator: Locator) =>
      expect
        .poll(() => locator.evaluate((element) => element.scrollWidth - element.clientWidth))
        .toBeLessThanOrEqual(0)
    // The message with the whole name stays inside the window, too.
    await insideWindow(page.locator('.tr-snackbar'))
    await noOverflow(nav(page))

    // The window has at least 820 points, so a larger zoom gives the page of 547 pixels.
    for (const [width, zoom] of [
      [1040, 1],
      [860, 1],
      [820, 1],
      [820, 1.5]
    ] as const) {
      await resizeTo(application, page, width, 760, zoom)
      const folder = button(nav(page), '项目')
      const box = await boxOf(folder)
      expect([Math.round(box.width), Math.round(box.height)]).toEqual([48, 40])
      // A real click at each end of the round shape.
      for (const [x, y] of zoom === 1 ? ENDS : []) {
        await folder.click({ position: { x, y } })
        await expect(menu(page)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(menu(page)).toHaveCount(0)
      }
      await folder.press('Enter')
      await expect(menu(page)).toHaveAccessibleName('项目')
      await expect(menu(page).getByText('项目', { exact: true })).toBeVisible()
      await insideWindow(menu(page))
      await noOverflow(menu(page))
      await expect(entryOf(menu(page), LONG)).toBeVisible()
      await entryOf(menu(page), '新建项目').press('Enter')
      await expect(field(menu(page))).toBeFocused()
      await insideWindow(field(menu(page)))
      if (zoom !== 1) {
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        continue
      }
      // A press elsewhere ends the empty field together with the menu.
      await page.getByRole('main').click({ position: { x: 400, y: 5 } })
      await expect(menu(page)).toHaveCount(0)
      await folder.click()
      await expect(field(menu(page))).toHaveCount(0)
      await page.keyboard.press('Escape')
    }

    // The same menu creates and opens a project.
    await resizeTo(application, page, 820, 760)
    const folder = button(nav(page), '项目')
    await folder.click()
    await entryOf(menu(page), '新建项目').click()
    await page.keyboard.type('Narrow')
    await page.keyboard.press('Enter')
    await expect(entryOf(menu(page), 'Narrow')).toBeFocused()
    await expectStored(profile, { [LONG]: [], Narrow: [] })
    await entryOf(menu(page), LONG).click()
    await expect(title(page)).toHaveText(LONG)
    await expect(folder).toHaveAttribute('aria-current', 'page')
    for (const [width, zoom] of [
      [820, 1.5],
      [820, 1],
      [1360, 1]
    ] as const) {
      await resizeTo(application, page, width, 760, zoom)
      await noOverflow(page.locator('.tr-project-header'))
      await insideWindow(title(page))
      await insideWindow(button(page.getByRole('main'), '更多'))
    }
    await choose(page, '删除项目')
    await insideWindow(button(dialogOf(page), '删除'))
    await noOverflow(dialogOf(page))
    await page.keyboard.press('Escape')
  })
})

test('行的右键菜单：输入长名称时菜单不关闭，保存后加入这一行的论文', async () => {
  await withReading(async ({ page, profile }) => {
    await unified(page).row(SECOND.title).click({ button: 'right' })
    await entryOf(menu(page), '加入项目').click()
    await entryOf(menu(page), '新建项目').click()
    const name = 'n'.repeat(120)
    await field(menu(page)).pressSequentially(name)
    await field(menu(page)).press('Home')
    await field(menu(page)).press('End')
    await expect(field(menu(page))).toHaveValue(name)
    await field(menu(page)).press('Enter')
    await expect(member(page, name)).toBeChecked()
    await expectStored(profile, { [name]: [arxivKey(SECOND.id)] })
    // The row did not open its paper.
    await expect(unified(page).reader).toHaveCount(0)
    await page.keyboard.press('Escape')
    await openPaper(page, SECOND.title)
    const { reader } = unified(page)
    await expect(button(reader, name)).toBeVisible()
    expect(
      await reader.evaluate((pane) =>
        [pane, ...pane.querySelectorAll('.tr-scroll, .tr-reader')].map(
          ({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth
        )
      )
    ).not.toContain(false)
  })
})

test('项目页的数量和分页：移出第一页的一篇后，下一页不漏行，数量来自同一次读取', async () => {
  await withReading(async ({ page, profile }) => {
    const ids = Array.from({ length: 53 }, (_, at) => `2602.${String(at + 1).padStart(5, '0')}`)
    const projectId = '7f1c1b5e-7a35-4e0e-9f1d-000000000001'
    await changeLibrary(page, { kind: 'create-project', projectId, name: 'Many', first: null })
    const database = new Database(join(profile, 'therss.sqlite'))
    try {
      const work = database.prepare(
        `INSERT INTO library_work (work_key, kind, arxiv_id, added_at) VALUES (?, 'paper', ?, ?)`
      )
      const membership = database.prepare(
        'INSERT INTO library_project_work (project_id, work_key, added_at) VALUES (?, ?, ?)'
      )
      database.transaction(() => {
        for (const [at, id] of ids.entries()) {
          const time = new Date(Date.UTC(2026, 11, 1) + at * 1000).toISOString()
          work.run(arxivKey(id), id, time)
          membership.run(projectId, arxivKey(id), time)
        }
      })()
    } finally {
      database.close()
    }
    await page.reload()
    await openProject(page, 'Many')
    const count = page.locator('.tr-project-count')
    await expect(count).toHaveText(/^53 /u)
    await expect(works(page)).toHaveCount(50)
    const removed = (await works(page).nth(3).getAttribute('data-work'))!
    await works(page).nth(3).click()
    await openProjects(page)
    await member(page, 'Many').click()
    await expect(message(page, '已从 Many 移除')).toBeVisible()
    await page.keyboard.press('Escape')
    await button(unified(page).reader, '关闭').click()
    await page.getByRole('button', { name: /^再显示/u }).click()
    await expect(page.getByRole('button', { name: /^再显示/u })).toHaveCount(0)
    await expect(count).toHaveText(/^52 /u)
    const keys = await works(page).evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-work'))
    )
    expect(new Set(keys).size).toBe(keys.length)
    // Whether the row that left is still shown is up to the list.
    expect(keys.filter((key) => key !== removed).sort()).toEqual(
      ids.map((id): string => arxivKey(id)).filter((key) => key !== removed)
    )
  })
})
