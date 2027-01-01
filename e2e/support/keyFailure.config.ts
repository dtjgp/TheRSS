import { join } from 'node:path'
import { env } from 'node:process'
import { defineConfig } from '@playwright/test'
import '../../scripts/quiet-tests.mjs'

/**
 * Only for `e2e/unified-provider.spec.ts`, which starts it: tests that fail on purpose with a key
 * on the page, with the reporters and the settings of the real suite.
 */
const output = env.THERSS_KEY_FAILURE_OUTPUT ?? ''
if (!output) throw new Error('Only the test of the key starts this')

export default defineConfig({
  testDir: '.',
  testMatch: 'keyFailure.probe.ts',
  outputDir: join(output, 'results'),
  timeout: 30_000,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: join(output, 'report') }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' }
})
