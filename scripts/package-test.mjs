/**
 * Makes the separate test package: `npm run package:test`. It uses the packaging settings of
 * `package.json` and changes only what gives the package its own identity. The mark and the name
 * are written into the package; the `package.json` of the repository never has the mark.
 * Contract: docs/audits/2026-12-27-unified-ui/M4_CONTRACT.md, section 12.
 */
import { createRequire } from 'node:module'
import { join, relative } from 'node:path'
import { argv, platform, stdout } from 'node:process'
import { fileURLToPath } from 'node:url'

export const testPackageConfig = {
  appId: 'dev.dtjgp.therss.unified-test',
  productName: 'TheRSS Test',
  directories: { output: 'release/unified-test' },
  extraMetadata: { name: 'therss-unified-test', therssPackage: 'unified-test' }
}

async function packageTest() {
  if (platform !== 'darwin') throw new Error('The test package supports macOS only')
  const { build, Platform } = await import('electron-builder')
  const projectDir = join(import.meta.dirname, '..')
  const files = await build({
    projectDir,
    targets: Platform.MAC.createTarget('dir'),
    publish: 'never',
    config: {
      ...testPackageConfig,
      // Not signed, so the keychain is not searched for an identity.
      mac: { identity: null },
      // The checksums of the installed Electron. Without them each build downloads the list.
      electronDownload: { checksums: createRequire(import.meta.url)('electron/checksums.json') }
    }
  })
  for (const file of files) stdout.write(`${relative(projectDir, file)}\n`)
}

if (argv[1] === fileURLToPath(import.meta.url)) await packageTest()
