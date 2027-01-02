import { defineConfig } from '@playwright/test'
import tests from './playwright.config'

/** Only measures times, see `e2e/unified.measure.ts`. It is not a part of `npm run test:e2e`. */
export default defineConfig(tests, {
  testMatch: '*.measure.ts',
  outputDir: 'test-results/measure',
  timeout: 300_000,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'off' }
})
