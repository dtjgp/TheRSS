/**
 * Checks the default package and the test package after both were made: `npm run check:packages`.
 * It only reads their files and starts nothing. P1 to P3 of
 * docs/audits/2026-12-27-unified-ui/M4_CONTRACT.md, section 12, and P4, that no old interface is in
 * a package (RM2 of M5_CONTRACT.md, section 16).
 * P4 alone: for both packages, for the default package only, as in CI where the test package is not
 * made, or for the applications that are named. Without `--default-only` both packages must exist.
 *   node scripts/check-package.mjs --old-interfaces [--default-only | application ...]
 */
import { extractFile, listPackage } from '@electron/asar'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process, { arch, argv, stdout } from 'node:process'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { describeFindings, findInPackage, IS_ENFORCED } from './old-interfaces.mjs'
import { packageIdentity } from './package-identity.mjs'
import { testPackageConfig } from './package-test.mjs'

const ROOT = join(import.meta.dirname, '..')
const LICENSES = join(ROOT, 'assets/third-party-licenses')
const sha256 = (content) => createHash('sha256').update(content).digest('hex')

/** The RGBA bytes of a PNG with 8 bits for each channel, which is what the icon tools write. */
export function decodePng(png) {
  if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error('Not a PNG file')
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)]
  if (png.toString('hex', 24, 29) !== '0806000000') throw new Error('Not an 8-bit RGBA PNG')
  const parts = []
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)))
  const lines = inflateSync(Buffer.concat(parts))
  const stride = width * 4
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = lines[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x
      const left = x < 4 ? 0 : pixels[at - 4]
      const up = y === 0 ? 0 : pixels[at - stride]
      const corner = x < 4 || y === 0 ? 0 : pixels[at - stride - 4]
      const toLeft = Math.abs(up - corner)
      const toUp = Math.abs(left - corner)
      const toCorner = Math.abs(left + up - 2 * corner)
      const paeth = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
      const expected = [0, left, up, (left + up) >> 1, paeth][filter]
      if (expected === undefined) throw new Error('Unknown PNG filter')
      pixels[at] = lines[y * (stride + 1) + 1 + x] + expected
    }
  }
  return { width, height, pixels }
}

/** The content of one entry of an ICNS file. `ic10` is the picture with 1024 pixels. */
export function icnsEntry(icns, type) {
  if (icns.toString('latin1', 0, 4) !== 'icns') throw new Error('Not an ICNS file')
  for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4))
    if (icns.toString('latin1', at, at + 4) === type)
      return icns.subarray(at + 8, at + icns.readUInt32BE(at + 4))
  throw new Error(`The ICNS file has no ${type}`)
}

/** The digests in the record of the icon export, and those of the two files now. */
export function iconRecord(root) {
  const record = JSON.parse(readFileSync(join(root, 'docs/brand/icon-v7/export.json'), 'utf8'))
  const digest = ({ path }) => sha256(readFileSync(join(root, path)))
  return {
    found: { source: digest(record.source), icon: digest(record.icon) },
    recorded: { source: record.source.sha256, icon: record.icon.sha256 }
  }
}

/** The version in the archive, and the two versions in the property list. All three must agree. */
export const packageVersions = (application, information) => [
  JSON.parse(extractFile(join(application, 'Contents/Resources/app.asar'), 'package.json')).version,
  information.CFBundleShortVersionString ?? null,
  information.CFBundleVersion ?? null
]

/** Every value that must not differ from the contract, for one application. */
function facts(application) {
  const resources = join(application, 'Contents/Resources')
  const archive = join(resources, 'app.asar')
  const information = JSON.parse(
    execFileSync(
      '/usr/bin/plutil',
      ['-convert', 'json', '-o', '-', join(application, 'Contents/Info.plist')],
      { encoding: 'utf8' }
    )
  )
  const fonts = listPackage(archive, {}).filter((name) => /\.(?:woff2?|ttf|otf)$/iu.test(name))
  const icon = decodePng(
    icnsEntry(readFileSync(join(resources, information.CFBundleIconFile)), 'ic10')
  )
  const licenses = readdirSync(join(resources, 'licenses')).sort()
  return {
    P1: {
      ...packageIdentity(application),
      displayName: information.CFBundleDisplayName,
      bundleName: information.CFBundleName,
      versions: packageVersions(application, information)
    },
    P2: {
      ...{ size: `${icon.width}x${icon.height}`, pixels: sha256(icon.pixels) },
      ...iconRecord(ROOT).found
    },
    P3: {
      fonts: fonts.map((name) => sha256(extractFile(archive, name.replace(/^\//u, '')))),
      licenses: licenses.map((name) => [
        name,
        sha256(readFileSync(join(resources, 'licenses', name)))
      ])
    }
  }
}

function expectedFacts(identity) {
  const icon = decodePng(readFileSync(join(ROOT, 'build/icon.png')))
  const font = /`app-ui-sans-variable\.woff2`\s*\|\s*`([0-9a-f]{64})`/u.exec(
    readFileSync(join(LICENSES, 'README.md'), 'utf8')
  )[1]
  return {
    P1: identity,
    P2: { size: '1024x1024', pixels: sha256(icon.pixels), ...iconRecord(ROOT).recorded },
    P3: {
      fonts: [font],
      licenses: readdirSync(LICENSES)
        .sort()
        .map((name) => [name, sha256(readFileSync(join(LICENSES, name)))])
    }
  }
}

const FOLDER = arch === 'arm64' ? 'mac-arm64' : 'mac'
const DEFAULT_APPLICATION = join(ROOT, 'release', FOLDER, 'TheRSS.app')
const TEST_APPLICATION = join(ROOT, testPackageConfig.directories.output, FOLDER, 'TheRSS Test.app')

/** P4 for each application. */
function checkOldInterfaces(applications) {
  let isRight = true
  for (const application of applications) {
    if (!existsSync(join(application, 'Contents/Resources/app.asar'))) {
      stdout.write(`${application}\n  P4 FAILED: there is no package\n`)
      isRight = false
      continue
    }
    const found = findInPackage(application)
    isRight &&= found.length === 0
    stdout.write(`${application}\n  P4 ${found.length === 0 ? 'passed' : 'FAILED'}\n`)
    if (found.length > 0) stdout.write(`${describeFindings(found).replace(/^/gmu, '     ')}\n`)
  }
  return isRight
}

function checkPackages() {
  const { name, version, build } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const identity = (config, manifest) => ({
    identifier: config.appId,
    name: manifest.name,
    productName: [],
    mark: manifest.therssPackage === undefined ? [] : [manifest.therssPackage],
    displayName: config.productName,
    bundleName: config.productName,
    versions: [version, version, version]
  })
  const packages = [
    [DEFAULT_APPLICATION, identity(build, { name })],
    [TEST_APPLICATION, identity(testPackageConfig, testPackageConfig.extraMetadata)]
  ]
  let isRight = true
  for (const [application, own] of packages) {
    stdout.write(`${application.slice(ROOT.length + 1)}\n`)
    const [found, expected] = [facts(application), expectedFacts(own)]
    for (const check of Object.keys(expected)) {
      const passed = JSON.stringify(found[check]) === JSON.stringify(expected[check])
      isRight &&= passed
      stdout.write(`  ${check} ${passed ? 'passed' : 'FAILED'} ${JSON.stringify(found[check])}\n`)
      if (!passed) stdout.write(`     expected ${JSON.stringify(expected[check])}\n`)
    }
  }
  const applications = packages.map(([application]) => application)
  if (IS_ENFORCED) return checkOldInterfaces(applications) && isRight
  stdout.write('P4 NOT CHECKED: old interfaces can be in the packages. See --old-interfaces\n')
  return isRight
}

const USAGE =
  'Usage: node scripts/check-package.mjs [--old-interfaces [--default-only | application ...]]\n'

function main() {
  const [option, ...names] = argv.slice(2)
  if (option === undefined) return checkPackages() ? 0 : 1
  const isDefaultOnly = names.length === 1 && names[0] === '--default-only'
  if (option !== '--old-interfaces' || (!isDefaultOnly && names.some((n) => n.startsWith('-')))) {
    stdout.write(USAGE)
    return 2
  }
  if (isDefaultOnly) {
    stdout.write('Only the default package. The test package is NOT checked.\n')
    return checkOldInterfaces([DEFAULT_APPLICATION]) ? 0 : 1
  }
  const named = names.map((name) => resolve(name))
  return checkOldInterfaces(named.length > 0 ? named : [DEFAULT_APPLICATION, TEST_APPLICATION])
    ? 0
    : 1
}

if (argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main()
