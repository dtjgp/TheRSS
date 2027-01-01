import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Node 25+ host Web Storage shadows jsdom's real, origin-scoped Storage in
    // Vitest workers (vitest-dev/vitest#10867). Keep browser storage in jsdom.
    execArgv: ['--no-experimental-webstorage'],
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts'],
    // The Linux runner of GitHub needs about 4 times as long as a Mac: a test of 1.7 seconds here
    // was stopped there by the default limit of 5 seconds.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      include: [
        'src/core/**/*.{ts,tsx}',
        'src/shared/**/*.{ts,tsx}',
        'src/main/windowApplication*.ts',
        'src/renderer/src/unified/**/*.{ts,tsx}',
        'src/renderer/src/reading/**/*.{ts,tsx}'
      ],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.testSupport.{ts,tsx}', 'src/**/*.d.ts'],
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
        // Checked separately, so older directories cannot hide a gap in the new interface.
        'src/renderer/src/unified/**': { statements: 80, branches: 80, functions: 80, lines: 80 },
        'src/renderer/src/reading/**': { statements: 80, branches: 80, functions: 80, lines: 80 }
      }
    }
  }
})
