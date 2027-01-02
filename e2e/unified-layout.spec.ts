import { expect, test, type Locator } from '@playwright/test'
import { capture, resizeTo, unified, widthOf, withReading } from './support/unifiedReading'

const cases = [
  { width: 1360, zoom: 1, navigation: 248, listBesideReader: true },
  { width: 1040, zoom: 1, navigation: 72, listBesideReader: true },
  { width: 860, zoom: 1, navigation: 72, listBesideReader: false },
  { width: 820, zoom: 1, navigation: 72, listBesideReader: false },
  { width: 820, zoom: 1.5, navigation: 52, listBesideReader: false }
] as const

test('A9: 窄窗口的导航收为图标栏，浅色和深色均可读', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    const noSidewaysScroll = async () =>
      expect(
        await page.evaluate(() =>
          [
            document.documentElement,
            document.body,
            ...document.querySelectorAll('.tr-scroll')
          ].every((element) => element.scrollWidth <= element.clientWidth)
        )
      ).toBe(true)
    // Every state looks different, so a picture that repeats the previous one is an old frame.
    let last: Buffer | undefined
    const shoot = async (name: string) => {
      last = await capture(application, page, test.info().outputPath(`${name}.png`), last)
    }
    for (const theme of ['light', 'dark'] as const) {
      await application.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source
      }, theme)
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
        .toBe(theme === 'light' ? 'rgb(248, 250, 253)' : 'rgb(19, 19, 20)')
      await expect
        .poll(() =>
          application.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase()
          )
        )
        .toBe(theme === 'light' ? '#f8fafd' : '#131314')
      for (const { width, zoom, navigation, listBesideReader } of cases) {
        await resizeTo(application, page, width, 760, zoom)
        const name = `${theme}-${width}-${zoom * 100}`
        await expect.poll(() => widthOf(ui.navigation)).toBeCloseTo(navigation, 0)
        const today = ui.navigation.getByRole('button', { name: /^今日/u })
        await expect(today).toHaveAttribute('title', '今日')
        await expect(ui.rows).toHaveCount(2)
        await expect(ui.rows.nth(0)).toBeVisible()
        await noSidewaysScroll()
        // The system window buttons own the first 80 window points at every zoom.
        const firstControl = await page.locator('.tr-top').evaluate((bar) =>
          Math.min(
            ...[...bar.querySelectorAll('button, img, input')]
              .map((element) => element.getBoundingClientRect())
              .filter((box) => box.width > 0)
              .map((box) => box.left)
          )
        )
        expect(firstControl * zoom).toBeGreaterThanOrEqual(process.platform === 'darwin' ? 79.5 : 0)
        await shoot(`${name}-list`)

        await ui.row('Sparse Memory Routing').click()
        await expect(ui.reader).toBeVisible()
        await expect(ui.list).toBeVisible({ visible: listBesideReader })
        if (listBesideReader) expect(await widthOf(ui.list)).toBeCloseTo(348, 0)
        expect(await widthOf(ui.reader)).toBeCloseTo(
          width / zoom - navigation - (listBesideReader ? 348 : 0),
          0
        )
        await noSidewaysScroll()
        await expect(ui.reader.getByRole('cell', { name: '4-bit' })).toBeVisible()
        await shoot(`${name}-reader`)
        await page.keyboard.press('Escape')
        await expect(ui.list).toBeVisible()
        await expect(ui.row('Sparse Memory Routing')).toBeFocused()
      }
    }
  })
})

test('最小窗口和 150% 缩放时，日期菜单可以滚动到最后一项，主区域不移动', async () => {
  await withReading(
    async ({ application, page }) => {
      const ui = unified(page)
      const more = ui.list.getByRole('button', { name: '更多日期' })
      const menu = page.getByRole('menu', { name: '更多日期' })
      const last = menu.getByRole('menuitemradio').last()
      const geometry = () =>
        page.evaluate(() => {
          const box = document.querySelector('.tr-menu')!.getBoundingClientRect()
          const item = document.querySelector('.tr-menu')!.lastElementChild!.getBoundingClientRect()
          return {
            inWindow: box.bottom <= innerHeight && box.left >= 0,
            lastVisible: item.top >= box.top && item.bottom <= Math.min(box.bottom, innerHeight),
            main: document.querySelector('.tr-main')!.scrollTop
          }
        })
      await resizeTo(application, page, 820, 600, 1.5)
      await more.click()
      await expect(menu).toBeVisible()
      expect(await geometry()).toEqual({ inWindow: true, lastVisible: false, main: 0 })
      await menu.hover()
      await page.mouse.wheel(0, 800)
      await expect.poll(geometry).toEqual({ inWindow: true, lastVisible: true, main: 0 })
      await page.keyboard.press('Escape')
      await more.click()
      await page.keyboard.press('End')
      await expect(last).toBeFocused()
      expect(await geometry()).toEqual({ inWindow: true, lastVisible: true, main: 0 })
      // A smaller window also makes an open menu smaller; a large one keeps the 380 maximum.
      await page.keyboard.press('Escape')
      await resizeTo(application, page, 1360, 900)
      await more.click()
      expect(await menu.evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(380)
      await resizeTo(application, page, 820, 600, 1.5)
      await expect.poll(async () => (await geometry()).inWindow).toBe(true)
    },
    { longEdition: true, runStates: true }
  )
})

test('打开日期菜单后缩短窗口，有焦点的一项仍然可见，主区域不移动', async () => {
  await withReading(
    async ({ application, page }) => {
      const ui = unified(page)
      const menu = page.getByRole('menu', { name: '更多日期' })
      const focused = () =>
        page.evaluate(() => {
          const box = document.querySelector('.tr-menu')!.getBoundingClientRect()
          const item = document.activeElement!.getBoundingClientRect()
          return {
            visible: item.top >= box.top && item.bottom <= Math.min(box.bottom, innerHeight),
            main: document.querySelector('.tr-main')!.scrollTop
          }
        })
      const height = () => page.evaluate(() => innerHeight)
      await resizeTo(application, page, 820, 760, 1.5)
      const tall = await height()
      await ui.list.getByRole('button', { name: '更多日期' }).focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('End')
      const last = menu.getByRole('menuitemradio').last()
      await expect(last).toBeFocused()
      expect(await focused()).toEqual({ visible: true, main: 0 })
      await resizeTo(application, page, 820, 600, 1.5)
      expect(await height()).toBeLessThan(tall)
      await expect.poll(focused).toEqual({ visible: true, main: 0 })
      await expect(last).toBeFocused()
      // The first item stays in place as well; only a hidden item moves the menu.
      await page.keyboard.press('Home')
      await resizeTo(application, page, 820, 640, 1.5)
      await expect.poll(focused).toEqual({ visible: true, main: 0 })
      expect(await menu.evaluate((element) => element.scrollTop)).toBe(0)
    },
    { longEdition: true, runStates: true }
  )
})

test('日期条始终与标题在同一行，没有显示的日期都在菜单中', async () => {
  for (const reports of [{}, { longEdition: true, runStates: true }])
    await withReading(async ({ application, page }) => {
      const ui = unified(page)
      const days = ui.list.getByRole('group', { name: '选择日期' })
      const strip = () =>
        days.evaluate((element) => {
          const title = element.previousElementSibling!.getBoundingClientRect()
          const box = element.getBoundingClientRect()
          const list = element.closest('.tr-list')!.getBoundingClientRect()
          return {
            oneLine: box.top < title.bottom && box.left >= title.right,
            inside: box.right <= list.right,
            shown: element.querySelectorAll('.tr-day').length,
            more: element.querySelectorAll('button[aria-label="更多日期"]').length
          }
        })
      const total = Object.keys(reports).length ? 8 : 4
      const check = async () => {
        // All from one moment: the number of days can still change after a change of the size.
        let shown = 0
        await expect
          .poll(async () => {
            const now = await strip()
            ;({ shown } = now)
            return { ...now, hasRightMore: now.more === (now.shown < total ? 1 : 0) }
          })
          .toMatchObject({ oneLine: true, inside: true, hasRightMore: true })
        expect(shown).toBeGreaterThan(0)
        await expect(days.locator('.tr-day[aria-pressed="true"]')).toHaveCount(1)
        return shown
      }
      const alone = await check()
      expect(alone).toBe(Math.min(total, 5))
      await ui.row('Sparse Memory Routing').click()
      await expect(ui.reader).toBeVisible()
      expect(await check()).toBeGreaterThanOrEqual(3)
      await page.keyboard.press('Escape')
      await expect.poll(async () => (await strip()).shown).toBe(alone)

      // An edition of another month has long labels on both sides.
      const more = days.getByRole('button', { name: '更多日期' })
      if (await more.isVisible()) {
        await more.click()
        await page.getByRole('menuitemradio', { name: '2026年11月10日' }).click()
      } else await ui.day('2026年11月10日').click()
      await expect(ui.title).toHaveText('11月10日')
      await check()
      await ui.list.getByRole('button', { name: '查看完整报告' }).click()
      await expect(ui.report).toBeVisible()
      await check()
      await page.keyboard.press('Escape')
      await resizeTo(application, page, 820, 600, 1.5)
      await check()
    }, reports)
})

test('最窄的布局在行上只留收藏，其余操作在阅读区，读取时显示进度条', async () => {
  await withReading(
    async ({ application, page }) => {
      await application.evaluate(({ ipcMain }) => {
        const shared = globalThis as unknown as { releaseReport: () => void }
        const { _invokeHandlers: handlers } = ipcMain as unknown as {
          _invokeHandlers: Map<string, (...args: unknown[]) => unknown>
        }
        const read = handlers.get('reader:read-report')!
        const released = new Promise<void>((done) => (shared.releaseReport = done))
        ipcMain.removeHandler('reader:read-report')
        ipcMain.handle('reader:read-report', async (...args) => {
          await released
          return read(...args)
        })
      })
      const ui = unified(page)
      await resizeTo(application, page, 820, 600, 1.5)
      await page.getByRole('button', { name: '使用这个文件夹' }).click()
      const loading = page.getByRole('status').filter({ hasText: '正在读取日报' })
      const bar = loading.locator('.tr-progress')
      await expect(bar).toBeVisible()
      const look = () =>
        bar.evaluate((element) => ({
          height: element.getBoundingClientRect().height,
          moving: element.getAnimations({ subtree: true }).length
        }))
      expect(await look()).toEqual({ height: 3, moving: 1 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      expect(await look()).toEqual({ height: 3, moving: 0 })
      await application.evaluate(() =>
        (globalThis as unknown as { releaseReport: () => void }).releaseReport()
      )
      await expect(ui.rows).toHaveCount(2)
      const star = ui.rows.nth(0).locator('.tr-row-actions').getByRole('button')
      await expect(star).toHaveCount(1)
      await expect(star).toHaveAccessibleName('收藏')
      await ui.row('Sparse Memory Routing').click()
      await expect(ui.reader.getByRole('button', { name: '收藏' })).toBeVisible()
      await page.keyboard.press('Escape')
      await resizeTo(application, page, 1360, 760)
      await expect(star.first()).toBeVisible()
    },
    { confirm: false }
  )
})

test('导航、图标按钮、日期和筛选的颜色与字号与 Demo 的实际显示一致', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    const look = (locator: Locator) =>
      locator.evaluate((element) => {
        const { color, fontSize } = getComputedStyle(element)
        return `${color} ${fontSize}`
      })
    for (const [theme, primary, secondary] of [
      ['light', 'rgb(31, 31, 31)', 'rgb(68, 71, 70)'],
      ['dark', 'rgb(227, 227, 227)', 'rgb(196, 199, 197)']
    ] as const) {
      await application.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source
      }, theme)
      const weekly = ui.navigation.getByRole('button', { name: '周报' })
      await expect.poll(() => look(weekly)).toBe(`${primary} 14px`)
      // One by one, because one button of the row can have a rule of its own.
      const actions = ui.rows.nth(0).locator('.tr-row-actions').getByRole('button')
      await expect(actions).toHaveCount(3)
      for (const [index, name] of ['收藏', '加入待读', '不感兴趣'].entries()) {
        await expect(actions.nth(index)).toHaveAccessibleName(name)
        expect(await look(actions.nth(index)), name).toBe(`${primary} 14px`)
      }
      expect(await look(ui.day('2026年12月19日'))).toBe(`${secondary} 14px`)
      expect(await look(ui.filter('相邻'))).toBe(`${secondary} 14px`)
    }
  })
})

/**
 * The contrast of one color of an element, with its own background for the text and with what lies
 * behind the element for its edge, its focus line and the area itself. See WCAG 2.2, 1.4.3 and 1.4.11.
 */
const contrastOf = (
  locator: Locator,
  part: 'color' | 'borderTopColor' | 'outlineColor' | 'backgroundColor'
): Promise<number> =>
  locator.evaluate((element, name) => {
    const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
    /** Paints the colors over each other, the first one below. */
    const luminance = (colors: readonly string[]) => {
      for (const color of colors) {
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
      }
      const [red, green, blue] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
    }
    const layers: string[] = []
    const first = name === 'color' ? element : element.parentElement
    for (let box = first; box; box = box.parentElement)
      layers.unshift(getComputedStyle(box).backgroundColor)
    const values = [luminance(layers), luminance([...layers, getComputedStyle(element)[name]])]
    return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
  }, part)
const TEXT = 4.5
const SHAPE = 3

for (const media of ['forced-colors', 'prefers-contrast'] as const)
  for (const colorScheme of ['light', 'dark'] as const)
    test(`N4 ${media === 'forced-colors' ? '强制颜色' : '增强对比度'}（${colorScheme}）下，选中、焦点和主要按钮仍可辨认`, async () => {
      const isForced = media === 'forced-colors'
      await withReading(async ({ page }) => {
        await page.emulateMedia({
          ...(isForced ? { forcedColors: 'active' } : { contrast: 'more' }),
          colorScheme
        })
        const ui = unified(page)
        await ui.row('Sparse Memory Routing').click()
        await expect(ui.reader).toBeVisible()
        const nav = (name: string) =>
          ui.navigation.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
        const noOutline = (locator: Locator) => expect(locator).toHaveCSS('outline-style', 'none')
        const hasOutline = async (locator: Locator) => {
          await expect(locator).toHaveCSS('outline-style', 'solid')
          await expect(locator).toHaveCSS('outline-width', '2px')
          expect(await contrastOf(locator, 'outlineColor')).toBeGreaterThanOrEqual(SHAPE)
        }

        // Each kind of choice, and another one of the same kind that is not chosen.
        const row = ui.list.locator('.tr-row')
        const tab = ui.reader.getByRole('tab')
        const day = ui.list.locator('.tr-day')
        const chip = ui.list.locator('.tr-chip')
        const pairs = {
          导航: [nav('今日'), nav('周报')],
          论文: [row.and(page.locator('.tr-row--selected')), row.nth(1)],
          标签: [tab.and(page.locator('[aria-selected=true]')), tab.last()],
          日期: [day.and(page.locator('[aria-pressed=true]')), day.first()],
          筛选: [chip.and(page.locator('[aria-pressed=true]')), chip.last()]
        } as const
        const look = (locator: Locator) =>
          locator.evaluate((element) => {
            const { color, backgroundColor } = getComputedStyle(element)
            return { color, backgroundColor }
          })
        for (const [kind, [chosen, other]] of Object.entries(pairs))
          await test.step(kind, async () => {
            await expect(chosen).toHaveCount(1)
            for (const one of [chosen, other])
              expect(await contrastOf(one, 'color')).toBeGreaterThanOrEqual(TEXT)
            await noOutline(other)
            // The forced colors take the colors away, so there a line shows the choice.
            if (isForced) await hasOutline(chosen)
            else expect(await look(chosen)).not.toEqual(await look(other))
          })
        for (const one of [chip.last(), row.nth(1)])
          expect(await contrastOf(one, 'borderTopColor')).toBeGreaterThanOrEqual(SHAPE)

        await test.step('焦点', async () => {
          await nav('今日').focus()
          await page.keyboard.press('Tab')
          await expect(nav('周报')).toBeFocused()
          await hasOutline(nav('周报'))
          await noOutline(nav('发现'))
        })
        await test.step('主要按钮', async () => {
          await nav('发现').click()
          const question = page.getByRole('textbox', { name: '研究问题' })
          await question.fill('edge intelligence')
          const main = page.getByRole('region', { name: '发现', exact: true })
          const start = main.getByRole('button', { name: '检索', exact: true })
          await expect(start).toBeEnabled()
          expect(await contrastOf(start, 'color')).toBeGreaterThanOrEqual(TEXT)
          const shape = isForced ? 'borderTopColor' : 'backgroundColor'
          expect(await contrastOf(start, shape)).toBeGreaterThanOrEqual(SHAPE)
          await noOutline(start)
          await question.focus()
          for (let count = 0; count < 10; count++) {
            await page.keyboard.press('Tab')
            if (await start.evaluate((element) => element === document.activeElement)) break
          }
          await expect(start).toBeFocused()
          await hasOutline(start)
        })
      })
    })
