import { expect, test, type Locator, type Page } from '@playwright/test'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import { arxivKey, changeLibrary, libraryMarks, readDatabase } from './support/unifiedLibrary'
import { resizeTo, unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, entryOf, openMore, openPage } from './support/unifiedWiki'

/**
 * One press is one action, in every place that shows works, with the library of a trial in a real
 * window. The browser decides which clicks and repeated keys follow a press, and where they land.
 */

const KEY = arxivKey(TRIAL_LIBRARY.versions)
const TITLE = '【模拟】Two Versions of One Paper'
const PROJECT = TRIAL_LIBRARY.project
/** Longer than a late click or key would need to arrive. */
const wait = (page: Page) => page.waitForTimeout(400)
const works = (page: Page) => page.locator('.tr-surface:not([hidden]) [data-work]')
const menuOf = (page: Page) => page.getByRole('menu')

/** Everything that the user chose, for each work, from the database file. */
const stored = ({ trial }: OpenTrial): ReadonlyMap<string, string> =>
  readDatabase(trial.profile, (database) => {
    const rows = database
      .prepare(
        `SELECT w.work_key AS key, w.saved_at IS NOT NULL AS saved, w.to_read_at IS NOT NULL AS queued,
           w.dismissed_at IS NOT NULL AS dismissed,
           (SELECT group_concat(project_id) FROM library_project_work p
            WHERE p.work_key = w.work_key) AS projects
         FROM library_work w ORDER BY w.work_key`
      )
      .all() as ({ key: string } & Record<string, unknown>)[]
    return new Map(rows.map(({ key, ...rest }) => [key, JSON.stringify(rest)]))
  })
/** The works that differ between two of them. */
const changed = (before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter(
    (key) => before.get(key) !== after.get(key)
  )

async function openLibrary(page: Page): Promise<void> {
  await openPage(page, '资料库')
  await page.getByRole('tab', { name: '收藏', exact: true }).click()
  await expect(works(page)).toHaveCount(50)
}
async function openProject(page: Page, name: string = PROJECT): Promise<void> {
  await button(unified(page).navigation, name).click()
  await expect(
    page.locator('.tr-surface:not([hidden])').getByRole('heading', { level: 1 })
  ).toHaveText(name)
}
async function openWork(page: Page, key = KEY): Promise<Locator> {
  await page.locator(`.tr-surface:not([hidden]) [data-work="${key}"]`).click()
  const { reader } = unified(page)
  await expect(button(reader, '更多')).toBeEnabled()
  return reader
}
/** The labels of the buttons that got the clicks, with the number in their series. */
const watchClicks = (page: Page) =>
  page.evaluateHandle(() => {
    const seen: [number, string][] = []
    window.addEventListener(
      'click',
      ({ detail, target }) => {
        const pressed = (target as Element).closest('button, [role^="menuitem"]')
        seen.push([detail, pressed?.getAttribute('aria-label') ?? pressed?.textContent ?? ''])
      },
      true
    )
    return seen
  })

for (const key of ['Enter', 'Space'])
  test(`按住${key === 'Enter' ? '回车' : '空格'}打开菜单，不执行菜单中的任何一项`, async () => {
    await withTrial(
      async (open) => {
        const { page } = open
        const hold = async (opener: Locator) => {
          const before = stored(open)
          await opener.focus()
          for (let press = 0; press < 6; press++) {
            await page.keyboard.down(key)
            await page.waitForTimeout(60)
          }
          await page.keyboard.up(key)
          await wait(page)
          await expect(menuOf(page)).toBeVisible()
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await expect(page.getByRole('textbox', { name: '项目名称' })).toHaveCount(0)
          expect(changed(before, stored(open))).toEqual([])
          await page.keyboard.press('Escape')
          await expect(menuOf(page)).toHaveCount(0)
          await expect(opener).toBeFocused()
        }
        await openLibrary(page)
        const reader = await openWork(page)
        await hold(button(reader, '更多'))
        await hold(button(reader, '加入项目'))
        await openProject(page)
        await hold(button(page.getByRole('main'), '更多'))
        await resizeTo(open.application, page, 1040, 700)
        await hold(page.getByRole('button', { name: '项目', exact: true }))

        // A press of its own acts on the entry with the focus.
        await openLibrary(page)
        await button(reader, '更多').focus()
        await page.keyboard.press(key)
        await expect(menuOf(page)).toBeVisible()
        const entry = entryOf(menuOf(page), '加入待读')
        for (let at = 0; at < 12; at++) {
          if (await entry.evaluate((element) => element === document.activeElement)) break
          await page.keyboard.press('ArrowDown')
        }
        await expect(entry).toBeFocused()
        await page.keyboard.press(key)
        await expect.poll(() => libraryMarks(open.trial.profile, KEY).queued).toBe(true)
      },
      { library: true }
    )
  })

test('双击右键菜单和“更多”中的一项，只改变这一篇，第二击不落到别的按钮上', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      await resizeTo(application, page, 1360, 800)
      const twice = async (entry: Locator) => {
        await entry.scrollIntoViewIfNeeded()
        const box = (await entry.boundingBox())!
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
        const before = stored(open)
        const clicks = await watchClicks(page)
        await page.mouse.dblclick(x, y, { delay: 50 })
        await wait(page)
        expect((await clicks.jsonValue()).map(([detail]) => detail)).toEqual([1, 2])
        await expect(menuOf(page)).toHaveCount(0)
        return changed(before, stored(open))
      }
      const menuOfRow = async (index: number) => {
        await works(page).nth(index).click({ button: 'right' })
        return menuOf(page)
      }

      // The library page: every entry of the context menu that takes the row away or changes it.
      await openLibrary(page)
      for (const [index, entry] of [
        [0, '取消收藏'],
        [1, '不感兴趣'],
        [2, '加入待读']
      ] as const) {
        const key = (await works(page).nth(index).getAttribute('data-work'))!
        expect(await twice(entryOf(await menuOfRow(index), entry))).toEqual([key])
        await expect(unified(page).reader).toHaveCount(0)
      }

      // The page of a project.
      await openProject(page)
      await expect(works(page)).toHaveCount(4)
      const member = (await works(page).nth(1).getAttribute('data-work'))!
      expect(await twice(entryOf(await menuOfRow(1), '不感兴趣'))).toEqual([member])
      await expect(works(page)).toHaveCount(3)
      await expect(page.locator('.tr-project-count')).toHaveText(/^3 /u)

      // The detail, where the menu covers the text, the tabs and the notes.
      const target = (await works(page).first().getAttribute('data-work'))!
      await openWork(page, target as typeof KEY)
      const queued = entryOf(await openMore(page), '加入待读')
      expect(await twice(queued)).toEqual([target])
      expect(libraryMarks(open.trial.profile, target as typeof KEY).queued).toBe(true)
    },
    { library: true }
  )
})

test('双击一条搜索结果，只打开这一篇，第二击不改变标记，也不切换标签', async () => {
  await withTrial(
    async (open) => {
      const { application, page } = open
      const field = page.getByRole('combobox', { name: '搜索' })
      // Not the last row, which goes to the sources and is there before any result.
      const option = page.getByRole('option').filter({ hasText: TITLE }).first()
      const { reader } = unified(page)
      await openLibrary(page)
      const before = stored(open)
      // The list ends above the marks of the reader at every size, so the second click reaches what
      // the reader has below them: the title, the line with the wiki and the projects, or the tabs.
      for (const [width, height] of [
        [1360, 800],
        [1040, 700],
        [820, 660]
      ] as const) {
        await resizeTo(application, page, width, height)
        for (const part of [0.15, 0.5, 0.85]) {
          await field.click()
          await field.fill('Two Versions')
          await expect(option).toBeVisible()
          const { x, y, width: wide, height: high } = (await option.boundingBox())!
          const point = [x + wide * part, y + high * 0.6] as const
          await page.mouse.move(point[0], point[1] + 3)
          await page.mouse.dblclick(...point, { delay: 50 })
          await expect(reader.getByRole('heading', { level: 1 })).toHaveText(TITLE)
          await wait(page)
          await expect(page.getByRole('option')).toHaveCount(0)
          await expect(reader.getByRole('tab', { name: '阅读' })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          expect(changed(before, stored(open))).toEqual([])
          await page.keyboard.press('Escape')
          await expect(reader).toHaveCount(0)
        }
      }
    },
    { library: true }
  )
})

test('从搜索的“收藏”和“分析”打开论文，加入项目后作品和成员都正确，撤销后恢复', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      const projectId = '7f1c1b5e-7a35-4e0e-9f1d-000000000009'
      await openPage(page, '资料库')
      await changeLibrary(page, { kind: 'create-project', projectId, name: 'New', first: null })
      await page.reload()
      const members = () =>
        readDatabase(open.trial.profile, (database) =>
          database
            .prepare('SELECT work_key FROM library_project_work WHERE project_id = ?')
            .pluck()
            .all(projectId)
        )
      const { reader } = unified(page)
      for (const scope of ['收藏', '分析']) {
        await page.getByRole('combobox', { name: '搜索' }).fill('Two Versions')
        await page
          .getByRole('group', { name: '搜索范围' })
          .getByRole('button', { name: scope })
          .click()
        await page.getByRole('option').first().click()
        await expect(reader.getByRole('heading', { level: 1 })).toHaveText(TITLE)
        await button(reader, '加入项目').click()
        await menuOf(page).getByRole('menuitemcheckbox', { name: 'New', exact: true }).click()
        await expect.poll(members).toEqual([KEY])
        await page.keyboard.press('Escape')
        await button(page.getByRole('status'), '撤销').click()
        await expect.poll(members).toEqual([])
        await page.keyboard.press('Escape')
      }
    },
    { library: true }
  )
})

test('在两个项目之间来回切换：标题、数量、行和改名输入框都属于当前项目', async () => {
  await withTrial(
    async (open) => {
      const { page } = open
      const projectId = '7f1c1b5e-7a35-4e0e-9f1d-000000000009'
      await openPage(page, '资料库')
      await changeLibrary(page, {
        ...{ kind: 'create-project', projectId, name: 'Other' },
        first: { key: KEY, origin: { kind: 'work' } }
      } as Parameters<typeof changeLibrary>[1])
      await page.reload()
      const main = page.getByRole('main')
      const count = page.locator('.tr-surface:not([hidden]) .tr-project-count')
      const field = main.getByRole('textbox', { name: '项目名称' })
      for (const [name, total] of [
        [PROJECT, 4],
        ['Other', 1],
        [PROJECT, 4]
      ] as const) {
        await openProject(page, name)
        await expect(works(page)).toHaveCount(total)
        await expect(count).toHaveText(new RegExp(`^${total} `, 'u'))
        await expect(field).toHaveCount(0)
        await button(main, '更多').click()
        await entryOf(menuOf(page), '改名').click()
        await expect(field).toBeFocused()
        await expect(field).toHaveValue(name)
      }
      await page.keyboard.press('Escape')

      // Taken out in the detail: the row and the number follow, and the undo brings both back.
      await openProject(page, 'Other')
      const reader = await openWork(page)
      await button(reader, '加入项目').click()
      await menuOf(page).getByRole('menuitemcheckbox', { name: 'Other', exact: true }).click()
      await expect(count).toHaveText(/^0 /u)
      await page.keyboard.press('Escape')
      await button(page.getByRole('status'), '撤销').click()
      await expect(count).toHaveText(/^1 /u)
      await expect(works(page)).toHaveCount(1)
    },
    { library: true }
  )
})
