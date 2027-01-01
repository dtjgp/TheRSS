import { join } from 'node:path'
import { env } from 'node:process'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { launchDesktop } from './unifiedApp'
import { isBoxEmpty, protectKeys, typeInto, typeKey } from './unifiedKeys'

/** These tests fail on purpose. `e2e/unified-provider.spec.ts` searches what they leave. */
protectKeys()

const key = env.THERSS_KEY_FAILURE_KEY!
let application: ElectronApplication | null = null
test.afterEach(async () => {
  await application?.close()
  application = null
})

for (const name of ['first', 'second'])
  test(`the ${name} failure with a typed key`, async () => {
    const profile = join(env.THERSS_KEY_FAILURE_OUTPUT!, `profile-${name}`)
    application = await launchDesktop(profile, 'unified')
    const page = await application.firstWindow()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '分析', exact: true }).click()
    await expect(page.getByLabel('密钥', { exact: true })).toBeVisible()
    await typeKey(page, key)
    await typeInto(page, '名称', key)
    // The box still has the key, and the window is open while Playwright writes about the failure.
    expect(await isBoxEmpty(page), 'the failure on purpose').toBe(true)
  })
