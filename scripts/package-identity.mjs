/**
 * What makes a macOS application the default package or the test package. The installer and
 * `check-package.mjs` read it here. The start of the application reads the identifier with the same
 * function, so that all three agree about a file.
 */
import { extractFile } from '@electron/asar'
import { join } from 'node:path'
import { bundleIdentifier } from '../src/main/macSystem.ts'

/** Empty when the field is absent. A field with the value null is there. */
const own = (manifest, field) => (Object.hasOwn(manifest, field) ? [manifest[field]] : [])

/** Throws when the `package.json` of the application cannot be read. */
export function packageIdentity(application) {
  const contents = join(application, 'Contents')
  const manifest = JSON.parse(extractFile(join(contents, 'Resources/app.asar'), 'package.json'))
  return {
    identifier: bundleIdentifier(join(contents, 'Info.plist')),
    name: manifest.name,
    productName: own(manifest, 'productName'),
    mark: own(manifest, 'therssPackage')
  }
}

export const DEFAULT_PACKAGE = {
  identifier: 'dev.dtjgp.therss',
  name: 'therss',
  productName: [],
  mark: []
}
