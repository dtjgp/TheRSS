import { expect, test, type Page } from '@playwright/test'
import { ITEM, search } from './support/unifiedDetail'
import { arxivKey, libraryMarks } from './support/unifiedLibrary'
import { unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, entryOf, gateOf, openMore, openPage } from './support/unifiedWiki'

/**
 * After a write to a search result its saved record is read once more, and until the answer nothing
 * of it can be changed. That usually takes a few milliseconds, so the buttons only look off when it
 * takes longer than a quarter of a second. Contract: M3_CONTRACT.md, section 4.5.
 */

const KEY = arxivKey('2601.00001')
const DELAY = 250
/** The time of a frame is the one of its begin, so a look inside it can be a little early. */
const FRAME = 20
const NAMES = ['取消收藏', '加入待读', '加入项目']
const readerOf = (page: Page) => unified(page).reader
const marksOf = ({ trial }: OpenTrial) => libraryMarks(trial.profile, KEY)

async function openResult(open: OpenTrial): Promise<void> {
  const { page } = open
  await button(page, '使用这个文件夹').click()
  await search(open, 1, ITEM.summary)
  // The page did not see the search.
  await page.reload()
  await openPage(page, '今日')
  await openPage(page, '发现')
  await page.getByRole('button', { name: ITEM.title }).click()
  await expect(readerOf(page).getByRole('heading', { level: 1 })).toHaveText(ITEM.title)
  // Opening it writes too, and its record is read again after that.
  await expect.poll(() => marksOf(open).read).toBe(true)
  await expect(button(readerOf(page), '收藏')).not.toHaveAttribute('aria-disabled')
}

async function createProject(page: Page, name: string): Promise<void> {
  const nav = page.getByRole('navigation').first()
  await button(nav, '新建项目').click()
  await nav.getByRole('textbox').fill(name)
  await page.keyboard.press('Enter')
  await expect(button(nav, name)).toBeVisible()
}

/** For each time that the star was off: how long, and when it began to look so. */
interface Off {
  length: number
  dimmedAfter: number | null
}
/** Looks at the star in every frame, and hears each change of its state between two frames. */
const watchStar = (page: Page) =>
  readerOf(page)
    .getByRole('button', { name: '收藏', exact: true })
    .evaluate((star) => {
      const scope = window as unknown as { offs: Off[]; frames: number }
      const offs: Off[] = (scope.offs = [])
      scope.frames = 0
      let began: number | null = null
      const isOff = () => star.matches(':disabled, [aria-disabled=true]')
      const look = () => {
        const now = performance.now()
        if (began === null && isOff()) {
          began = now
          offs.push({ length: 0, dimmedAfter: null })
        }
        if (began === null) return
        const last = offs.at(-1)!
        last.length = now - began
        if (last.dimmedAfter === null && Number(getComputedStyle(star).opacity) < 1)
          last.dimmedAfter = now - began
        if (!isOff()) began = null
      }
      new MutationObserver(look).observe(star, { attributes: true })
      const frame = () => {
        scope.frames += 1
        look()
        requestAnimationFrame(frame)
      }
      frame()
    })
const offsOf = (page: Page) => page.evaluate(() => (window as unknown as { offs: Off[] }).offs)

/** Nothing moves in either of them; less motion does not mean that a button may flicker. */
const MOTIONS = [
  ['no-preference', ''],
  ['reduce', '（减少动态效果）']
] as const
for (const [reducedMotion, note] of MOTIONS) {
  test(`收藏检索结果后很快核对完，按钮没有变淡，焦点仍在按钮上${note}`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      await page.emulateMedia({ reducedMotion })
      await openResult(open)
      await watchStar(page)
      await button(readerOf(page), '收藏').click()
      await expect.poll(() => marksOf(open).saved).toBe(true)
      await expect.poll(async () => (await offsOf(page)).length).toBeGreaterThan(0)
      await expect(button(readerOf(page), '取消收藏')).not.toHaveAttribute('aria-disabled')
      await expect(button(readerOf(page), '取消收藏')).toBeFocused()
      // Frames after the end, so that nothing dims late either.
      const frames = () => page.evaluate(() => (window as unknown as { frames: number }).frames)
      const before = await frames()
      await expect.poll(frames).toBeGreaterThan(before + 5)
      for (const { length, dimmedAfter } of await offsOf(page))
        // A slow machine may need longer, and then the button must dim.
        if (length < DELAY) expect(dimmedAfter).toBeNull()
        else expect(dimmedAfter ?? DELAY).toBeGreaterThanOrEqual(DELAY - FRAME)
    })
  })

  test(`核对超过 0.25 秒时按钮变淡，期间点击不起作用；答复后恢复${note}`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      await page.emulateMedia({ reducedMotion })
      await openResult(open)
      const check = await gateOf(open, 'getLocalResearch')
      const change = await gateOf(open, 'library.change')
      await watchStar(page)
      await check.set('hold')
      await button(readerOf(page), '收藏').click()
      for (const name of NAMES) {
        const mark = button(readerOf(page), name)
        await expect(mark).toHaveAttribute('aria-disabled', 'true')
        await expect(mark).toHaveCSS('opacity', '0.4')
        await mark.click({ force: true })
      }
      await expect(page.getByRole('menu')).toHaveCount(0)
      const [off] = (await offsOf(page)).slice(-1)
      expect(off!.dimmedAfter).toBeGreaterThanOrEqual(DELAY - FRAME)
      await check.set('open')
      for (const name of NAMES) {
        await expect(button(readerOf(page), name)).not.toHaveAttribute('aria-disabled')
        await expect(button(readerOf(page), name)).toHaveCSS('opacity', '1')
      }
      expect(await change.calls()).toHaveLength(1)
      expect(marksOf(open)).toMatchObject({ saved: true, queued: false })
    })
  })
}

for (const from of ['工具栏', '更多'])
  test(`从${from}展开的项目菜单在重新核对时不发送，也不补发；菜单、焦点和草稿保留`, async () => {
    await withTrial(async (open) => {
      const { page } = open
      await openResult(open)
      await createProject(page, 'Edge')
      const check = await gateOf(open, 'getLocalResearch')
      const change = await gateOf(open, 'library.change')
      /** The star is pressed, then the projects are opened, and only then the write ends. */
      const openDuringWrite = async (star: string) => {
        await change.set('hold')
        await button(readerOf(page), star).click()
        if (from === '工具栏') await button(readerOf(page), '加入项目').click()
        else await entryOf(await openMore(page), '加入项目…').click()
      }
      const endWrite = async () => {
        await check.set('hold')
        await change.set('open')
        await expect(button(readerOf(page), '加入待读')).toHaveAttribute('aria-disabled', 'true')
      }
      const menu = page.getByRole('menu')
      const edge = menu.getByRole('menuitemcheckbox', { name: 'Edge' })

      await openDuringWrite('收藏')
      await edge.focus()
      await endWrite()
      await page.keyboard.press('Enter')
      await edge.click({ force: true })
      await expect(edge).toHaveAttribute('aria-disabled', 'true')
      await expect(edge).toHaveCSS('opacity', '0.4')
      await expect(edge).toBeFocused()
      await check.set('open')
      await expect(edge).not.toHaveAttribute('aria-disabled')
      await expect(edge).not.toBeChecked()
      expect(await change.calls()).toHaveLength(1)
      await page.keyboard.press('Escape')
      if (await menu.count()) await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)

      await openDuringWrite('取消收藏')
      await entryOf(menu, '新建项目').click()
      await page.keyboard.type('Radio')
      await endWrite()
      const field = menu.getByRole('textbox')
      await page.keyboard.press('Enter')
      await button(menu, '保存').click({ force: true })
      // The next key goes to the name, as before the press of the mouse.
      await expect(field).toBeFocused({ timeout: 500 })
      await page.keyboard.type('2')
      await expect(field).toHaveValue('Radio2')
      await check.set('open')
      await expect(button(menu, '保存')).not.toHaveAttribute('aria-disabled')
      await expect(field).toHaveValue('Radio2')
      await expect(field).toBeFocused()
      expect(await change.calls()).toHaveLength(2)
      await page.keyboard.press('Enter')
      await expect(menu.getByRole('menuitemcheckbox', { name: 'Radio2' })).toBeChecked()
      expect(await change.calls()).toHaveLength(3)
    })
  })

test('忽略引起的停用立即变淡，即使同时在重新核对', async () => {
  await withTrial(async (open) => {
    const { page } = open
    // A list closes the reader of what is dismissed; the page of a search result keeps it. A paper
    // that was opened before is in the library, and would open as a work.
    await button(page, '使用这个文件夹').click()
    await search(open, 1, ITEM.summary)
    await page.keyboard.press('Meta+k')
    await page.keyboard.type(ITEM.title)
    const scopes = page.getByRole('group', { name: '搜索范围' })
    await scopes.getByRole('button', { name: '检索结果' }).click()
    await expect(page.locator('[role="option"][aria-selected="true"]')).toContainText(ITEM.title)
    await page.keyboard.press('Enter')
    await expect(readerOf(page).getByRole('heading', { level: 1 })).toHaveText(ITEM.title)
    await expect.poll(() => marksOf(open).read).toBe(true)
    await expect(button(readerOf(page), '收藏')).toBeEnabled()
    await expect(button(readerOf(page), '收藏')).not.toHaveAttribute('aria-disabled')
    const check = await gateOf(open, 'getLocalResearch')
    await watchStar(page)
    await check.set('hold')
    const menu = await openMore(page)
    await entryOf(menu, '不感兴趣').click()
    const star = button(readerOf(page), '收藏')
    await expect(star).toBeDisabled()
    await expect(star).toHaveCSS('opacity', '0.38')
    const [off] = await offsOf(page)
    expect(off!.dimmedAfter).toBeLessThan(DELAY - FRAME)
    // The record is read again when the write has ended, and that changes nothing here.
    await expect.poll(async () => (await check.calls()).length).toBeGreaterThan(0)
    await expect(star).toBeDisabled()
    await expect(star).toHaveCSS('opacity', '0.38')
    await check.set('open')
  })
})
