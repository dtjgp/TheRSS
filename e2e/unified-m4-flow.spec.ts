import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeAndReturn, leaves, requestClose } from './support/unifiedClosing'
import { notesOf } from './support/unifiedDetail'
import { arxivKey, libraryNotes } from './support/unifiedLibrary'
import { capture, resizeTo, unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { PAPER } from './support/unifiedWiki'

/**
 * The pages of milestone 4 as one user meets them, with the keyboard only: no step of these tests
 * clicks, fills a field or selects an option in another way. Contract: M4_CONTRACT.md, F1.
 */

const QUESTION = 'sparse routing on small devices'
const NOTE = 'Written with the keyboard'
/** 840 at 150% is a page of 560 points. A narrower window is not possible. */
const SIZES = [
  [1360, 1],
  [1040, 1],
  [860, 1],
  [840, 1.5],
  [820, 1.5]
] as const

/** Moves with the Tab key until this element has the focus. */
async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  const hasFocus = () => target.evaluate((element) => element === document.activeElement)
  await expect(target).toBeVisible()
  for (let count = 0; count < 80 && !(await hasFocus()); count++) await page.keyboard.press(key)
  await expect(target).toBeFocused()
}
/**
 * A real key with this character. `keyboard.type` only inserts a character that the keyboard of the
 * test does not have, and a list takes no inserted text.
 */
async function pressCharacter(page: Page, key: string): Promise<void> {
  const client = await page.context().newCDPSession(page)
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key })
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key })
  await client.detach()
}
async function goTo(page: Page, name: string): Promise<void> {
  // The settings are in the bar at the top, the other pages are in the navigation.
  const place = name === '设置' ? page.getByRole('banner') : unified(page).navigation
  await tabTo(page, place.getByRole('button', { name: new RegExp(`^${name}`, 'u') }), 'Shift+Tab')
  await page.keyboard.press('Enter')
}
async function openTab(page: Page, name: string): Promise<void> {
  const tabs = page.getByRole('tablist', { name: '设置' })
  await tabTo(page, tabs.getByRole('tab', { selected: true }))
  const wanted = tabs.getByRole('tab', { name, exact: true })
  for (let count = 0; count < 5; count++) {
    if ((await wanted.getAttribute('aria-selected')) === 'true') break
    await page.keyboard.press('ArrowRight')
  }
  await expect(wanted).toBeFocused()
  // The row of tabs cuts off what is outside of it, so the ring of the focus is inside the button.
  await expect(wanted).toHaveCSS('outline-offset', '-2px')
}

/** Everything that is shown and wider than its place, although the user could scroll it sideways. */
const tooWide = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('*')]
      .filter((element) => element.checkVisibility())
      .filter(
        (element) =>
          element === document.documentElement ||
          element === document.body ||
          ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)
      )
      .filter((element) => element.scrollWidth > element.clientWidth)
      .map(({ tagName, className }) => `${tagName}.${className}`)
  )

/** The page fits at every size. Afterwards the window has its first size again. */
async function expectFits({ application, page }: OpenTrial, name: string): Promise<void> {
  for (const [width, zoom] of [...SIZES, SIZES[0]]) {
    await resizeTo(application, page, width, 760, zoom)
    expect(await tooWide(page), `${name}, ${width} at ${zoom}`).toEqual([])
  }
}

test('F1 只用键盘：换主题、关闭来源、看统计、检索、写摘记，在关闭提醒中返回', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page, trial } = open
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)

    await test.step('换主题', async () => {
      await goTo(page, '设置')
      await openTab(page, '外观')
      const theme = page.getByRole('combobox', { name: '主题' })
      await expect(theme).toHaveValue('system')
      await tabTo(page, theme)
      await pressCharacter(page, '深')
      // The system can be dark already, so the color alone does not prove the choice.
      await expect(theme).toHaveValue('dark')
      await expect.poll(background).toBe('rgb(19, 19, 20)')
    })
    await test.step('关闭一个来源', async () => {
      await tabTo(page, page.getByRole('tab', { name: '外观', exact: true }), 'Shift+Tab')
      await openTab(page, '信息源')
      const cnbc = page.getByRole('switch', { name: 'CNBC，新检索默认使用', exact: true })
      await tabTo(page, cnbc)
      await page.keyboard.press('Space')
      await expect(cnbc).toHaveAttribute('aria-checked', 'false')
      await expect(cnbc).toBeFocused()
    })
    await test.step('看统计', async () => {
      await goTo(page, '统计')
      await expect(page.getByRole('heading', { level: 1, name: '统计' })).toBeVisible()
      await expect(page.locator('.tr-numbers > div').first()).toHaveText('检索0')
    })
    const { reader } = unified(page)
    await test.step('返回发现并检索', async () => {
      await goTo(page, '发现')
      await expect(page.getByRole('button', { name: /个来源$/u })).toHaveText('21 / 22 个来源')
      await tabTo(page, page.getByRole('textbox', { name: '研究问题' }))
      await page.keyboard.type(QUESTION)
      await page.keyboard.press('Enter')
      const result = page.locator(`[data-result="${PAPER.id}"]`)
      await expect(result).toBeVisible({ timeout: 30_000 })
      await tabTo(page, result)
      await page.keyboard.press('Enter')
      await expect(reader.getByRole('heading', { level: 1 })).toHaveText(PAPER.title)
    })
    const notes = notesOf(page)
    const texts = () => libraryNotes(trial.profile, arxivKey('2601.00001')).map(({ text }) => text)
    await test.step('写摘记，在关闭提醒中返回，再保存', async () => {
      await tabTo(page, reader.getByRole('tab', { selected: true }))
      const tab = reader.getByRole('tab', { name: /^摘记/u })
      for (let count = 0; count < 3 && !(await notes.draft.isVisible()); count++)
        await page.keyboard.press('ArrowRight')
      await expect(tab).toBeFocused()
      await tabTo(page, notes.draft)
      await page.keyboard.type(NOTE)
      await closeAndReturn(open, { notes: true })
      await expect(notes.draft).toBeFocused()
      await expect(notes.draft).toHaveValue(NOTE)
      expect(texts()).toEqual([])
      await tabTo(page, reader.getByRole('button', { name: '保存', exact: true }))
      await page.keyboard.press('Enter')
      await expect.poll(texts).toEqual([NOTE])
    })
    await test.step('统计包括这次检索', async () => {
      await goTo(page, '统计')
      await expect(page.locator('.tr-numbers > div').first()).toHaveText('检索1')
    })
    await test.step('没有未保存的内容，关闭时不再提醒', async () => {
      const closed = page.waitForEvent('close')
      await requestClose(open)
      await closed
      expect(await leaves(open)).toHaveLength(1)
    })
  })
})

test('F1 设置、统计、发现和摘记在每个宽度和 150% 时没有横向滚动，设置的标题与内容对齐', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { application, page } = open
    await resizeTo(application, page, 1360, 760)
    await goTo(page, '设置')
    for (const name of ['信息源', '阅读资料', '分析', '连接', '外观']) {
      await tabTo(page, page.getByRole('tab', { selected: true }).first(), 'Shift+Tab')
      await openTab(page, name)
      await expectFits(open, name)
      for (const [width, zoom] of SIZES) {
        await resizeTo(application, page, width, 760, zoom)
        const [title, tabs, panel] = await page.evaluate(() =>
          [
            '.tr-settings-header h1',
            '.tr-settings-header [role="tablist"]',
            '.tr-settings [role="tabpanel"]'
          ].map((selector) => {
            const element = document.querySelector(selector)!
            const { paddingLeft } = getComputedStyle(element)
            return element.getBoundingClientRect().left + parseFloat(paddingLeft)
          })
        )
        expect([tabs, panel], `${name}, ${width} at ${zoom}`).toEqual([title, title])
        await capture(
          application,
          page,
          test.info().outputPath(`${name}-${width}-${zoom * 100}.png`)
        )
      }
      await resizeTo(application, page, 1360, 760)
    }
    await goTo(page, '统计')
    await expectFits(open, '统计')
    await goTo(page, '发现')
    await tabTo(page, page.getByRole('textbox', { name: '研究问题' }))
    await page.keyboard.type(QUESTION)
    await page.keyboard.press('Enter')
    const result = page.locator(`[data-result="${PAPER.id}"]`)
    await expect(result).toBeVisible({ timeout: 30_000 })
    await expectFits(open, '发现')
    await tabTo(page, result)
    await page.keyboard.press('Enter')
    const { reader } = unified(page)
    await tabTo(page, reader.getByRole('tab', { selected: true }))
    for (let count = 0; count < 3; count++) {
      await expectFits(open, `详情 ${count}`)
      await page.keyboard.press('ArrowRight')
    }
  })
})
