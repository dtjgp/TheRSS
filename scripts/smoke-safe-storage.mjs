/** Verify safeStorage in the real application identity with disposable app data. */
import './visible-tests-only.mjs'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
import { _electron as electron } from '@playwright/test'

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// The names that `libraryAccess.ts` accepts for a desktop test.
const folder = await realpath(await mkdtemp(join(tmpdir(), 'therss-unified-e2e-')))
const profile = join(folder, 'profile')
await mkdir(profile, { mode: 0o700 })
const application = await electron.launch({
  args: [`--user-data-dir=${profile}`, project],
  env: { ...process.env, THERSS_E2E_FIXTURES: '1' },
  timeout: 30000
})
try {
  await application.firstWindow()
  const result = await application.evaluate(async ({ app, safeStorage }, expectedProfile) => {
    const { realpathSync } = process.getBuiltinModule('node:fs')
    const { Buffer } = process.getBuiltinModule('node:buffer')
    if (realpathSync(app.getPath('userData')) !== realpathSync(expectedProfile))
      throw new Error('Credential smoke requires disposable app data')
    if (!(await safeStorage.isAsyncEncryptionAvailable()))
      throw new Error('OS-backed safeStorage is unavailable')
    const sample = ['TheRSS', 'credential', 'smoke'].join('-')
    const ciphertext = await safeStorage.encryptStringAsync(sample)
    const decrypted = await safeStorage.decryptStringAsync(ciphertext)
    return {
      plaintextAbsent: !ciphertext.includes(Buffer.from(sample, 'utf8')),
      roundTrip: decrypted.result === sample,
      reEncryptSignal: typeof decrypted.shouldReEncrypt === 'boolean'
    }
  }, profile)
  assert.deepEqual(result, { plaintextAbsent: true, roundTrip: true, reEncryptSignal: true })
  process.stdout.write('TheRSS application safeStorage encryption round trip passed\n')
} finally {
  await application.close()
}
