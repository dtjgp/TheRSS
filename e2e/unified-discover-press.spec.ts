import { expect, test, type Page } from '@playwright/test'
import { withTrial } from './support/unifiedTrial'

/**
 * What one press does on the discover page. The browser decides whether a release is a click, so
 * this needs the real window. Each test counts the plans, which can cost money.
 */

async function openDiscover(page: Page) {
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: /^发现/u })
    .click()
  const pane = page.getByRole('region', { name: '发现', exact: true })
  const button = (name: string) => pane.getByRole('button', { name, exact: true })
  await expect(pane.getByRole('button', { name: /个来源$/u })).toBeEnabled()
  return {
    button,
    question: pane.getByRole('textbox', { name: '研究问题' }),
    planning: pane.getByText('正在生成检索计划'),
    failure: pane.locator('.tr-notice').filter({ hasText: '没有生成检索计划。' })
  }
}
/** Longer than a late click or key would need to arrive. */
const wait = (page: Page) => page.waitForTimeout(400)

const HOLDS = {
  鼠标: { down: (page: Page) => page.mouse.down(), up: (page: Page) => page.mouse.up() },
  // Without a release in between, the browser sees the later ones as repeats of the same press.
  空格: {
    down: (page: Page) => page.keyboard.down('Space'),
    up: (page: Page) => page.keyboard.up('Space')
  }
}

for (const [name, { down, up }] of Object.entries(HOLDS))
  test(`用${name}按住“取消”，等检索结束后才松开，不会检索新问题`, async () => {
    await withTrial(async ({ page, control }) => {
      const ui = await openDiscover(page)
      const plans = async () => (await control('calls')).plan
      // A plan that fails ends the search at once.
      await control('answer', 'plan', { error: 'Synthetic failure of the plan' })
      await control('pause', 'plan')
      await ui.question.fill('甲问题')
      await ui.question.press('Enter')
      await expect(ui.planning).toBeVisible()
      await ui.question.fill('乙问题')
      await ui.button('取消').focus()
      await ui.button('取消').hover()
      await down(page)
      if (name === '空格') await down(page)
      await control('release', 'plan')
      await expect(ui.button('检索')).toBeEnabled()
      if (name === '空格') await down(page)
      await up(page)
      await wait(page)
      expect(await plans()).toBe(1)
      await expect(ui.question).toHaveValue('乙问题')
      await expect(ui.button('检索')).toBeFocused()

      // The next press is another action.
      await control('pause', 'plan')
      await down(page)
      await up(page)
      await expect(ui.button('取消')).toBeFocused()
      await expect.poll(plans).toBe(2)
      await down(page)
      await up(page)
      await expect(page.getByRole('status').getByText('已取消，没有产生新结果。')).toBeVisible()
      await control('release', 'plan')
      expect(await plans()).toBe(2)
    })
  })

test('双击“重试”，中间很快又失败，只多生成一次计划', async () => {
  await withTrial(async ({ page, control }) => {
    const ui = await openDiscover(page)
    const again = ui.failure.getByRole('button', { name: '重试', exact: true })
    const plans = async () => (await control('calls')).plan
    const fail = () => control('answer', 'plan', { error: 'Synthetic failure of the plan' })
    await fail()
    await ui.question.fill('甲问题')
    await ui.question.press('Enter')
    await expect(again).toBeVisible()

    await fail()
    await control('pause', 'plan')
    await again.hover()
    await page.mouse.down({ clickCount: 1 })
    await page.mouse.up({ clickCount: 1 })
    await expect(ui.planning).toBeVisible()
    await control('release', 'plan')
    await expect(again).toBeVisible()
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await wait(page)
    expect(await plans()).toBe(2)
    await expect(again).toBeVisible()

    // A click of its own, and a key, work at once.
    await fail()
    await again.click()
    await expect.poll(plans).toBe(3)
    await expect(again).toBeVisible()
    await again.press('Enter')
    await expect.poll(plans).toBe(4)
  })
})
