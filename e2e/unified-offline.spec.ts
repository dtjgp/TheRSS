import { expect, test, type Page } from '@playwright/test'
import { resizeTo, unified, withReading } from './support/unifiedReading'

async function openSparse(page: Page): Promise<Buffer> {
  const ui = unified(page)
  await ui.row('Sparse Memory Routing').click()
  await expect(ui.reader.getByRole('cell', { name: '4-bit' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(5, 300)
  return page.screenshot({ animations: 'disabled', caret: 'hide' })
}

test('A8: 断网后字体、图标和页面不变，也没有对外请求', async () => {
  await withReading(async ({ application, page }) => {
    const ui = unified(page)
    await resizeTo(application, page, 1360, 800)
    await openSparse(page)
    await page.keyboard.press('Escape')
    await expect(ui.navigation.getByRole('button', { name: /^今日/u })).toContainText('1')
    await page.reload()
    const online = await openSparse(page)

    await application.evaluate(async ({ session }) => {
      const target = session.defaultSession
      const requests: string[] = []
      ;(globalThis as { unifiedRequests?: string[] }).unifiedRequests = requests
      target.webRequest.onBeforeRequest((details, callback) => {
        requests.push(details.url)
        callback({ cancel: !details.url.startsWith('file:') && !details.url.startsWith('data:') })
      })
      target.enableNetworkEmulation({ offline: true })
      await target.clearCache()
    })
    await page.reload()
    const offline = await openSparse(page)

    const requests = await application.evaluate(
      () => (globalThis as { unifiedRequests?: string[] }).unifiedRequests ?? []
    )
    const pageDirectory = new URL('.', page.url()).href
    const external = requests.filter(
      (url) => !url.startsWith(pageDirectory) && !url.startsWith('data:image/svg+xml')
    )
    expect(external).toEqual([])
    expect(requests.some((url) => /app-ui-sans-variable[^/]*\.woff2$/u.test(url))).toBe(true)
    expect(
      await page.evaluate(() =>
        [...document.fonts].some(
          (face) => face.family.includes('App UI Sans') && face.status === 'loaded'
        )
      )
    ).toBe(true)
    expect(
      await page.evaluate(() => getComputedStyle(document.body).fontFamily.split(',')[0])
    ).toMatch(/App UI Sans/u)
    const icons = await page.locator('svg.tr-icon:visible').evaluateAll((elements) =>
      elements.map((element) => ({
        path: element.querySelector('path')?.getAttribute('d')?.length ?? 0,
        width: element.getBoundingClientRect().width
      }))
    )
    expect(icons.length).toBeGreaterThan(8)
    for (const icon of icons) {
      expect(icon.path).toBeGreaterThan(0)
      expect(icon.width).toBeGreaterThan(0)
    }
    expect(offline.equals(online)).toBe(true)
  })
})
