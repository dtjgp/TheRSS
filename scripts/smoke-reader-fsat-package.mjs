// Checks that the packaged reader reads a synthetic report through the unpacked fsat binding, and
// refuses without a compatible one. Before an installation, for the package that will be installed:
//
//   node scripts/smoke-reader-fsat-package.mjs --package=<TheRSS.app> --expect=<fingerprint>
//
// It starts that package itself for the good case, changes only copies for the others, and looks at
// the fingerprint before and afterwards. The other way packages a built app offline in a disposable
// directory. That is an unsigned build with the stock Electron icon, and not evidence for another
// package, or for a signed or installed app:
//
//   node scripts/smoke-reader-fsat-package.mjs [--input DIR] [--fsat FILE]
//
// --input  directory with a built out/, package.json and package-lock.json (this project)
// --fsat   binding to package (this project's out/native-fsat/therss-fsat.node)
// --keep   keeps the disposable directory. Otherwise it is removed after each process has ended.
// The packaged app opens its unified interface as a desktop test, so its
// folder, its reports and their names follow the rules of src/main/libraryAccess.ts.
import './visible-tests-only.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { log } from 'node:console'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { arch, argv, execPath, platform } from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { extractFile, statFile } from '@electron/asar'
import { _electron as electron } from '@playwright/test'
import {
  packageCheckArguments,
  packageVariant,
  unpackedBinding,
  withUnchangedPackage
} from './checked-package.mjs'
import { timeLimit, withFolder, withWindow } from './smoke-application.mjs'

if (platform !== 'darwin') throw new Error('This package check supports macOS only')

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BINDING = 'out/native-fsat/therss-fsat.node'
const chosen = packageCheckArguments(argv.slice(2), project)
const { input, fsat } = chosen
/** The disposable directory of this run. */
let work

/** A complete child environment. Nothing is inherited, so no user profile or credential is. */
function isolatedEnv(home) {
  mkdirSync(join(home, 't'), { recursive: true })
  return {
    PATH: `${dirname(execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    LANG: 'en_US.UTF-8',
    HOME: home,
    CFFIXED_USER_HOME: home,
    TMPDIR: join(home, 't'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'),
    ELECTRON_BUILDER_CACHE: join(home, 'cache/builder'),
    npm_config_cache: join(home, 'cache/npm'),
    npm_config_userconfig: join(home, 'npmrc'),
    npm_config_offline: 'true',
    CSC_IDENTITY_AUTO_DISCOVERY: 'false'
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

/** Copies the input, then packages it with the project's own ASAR settings and no network. */
function packageApp() {
  const app = join(work, 'app')
  const { dependencies } = readJson(join(project, 'package.json'))
  assert.deepEqual(readJson(join(input, 'package.json')).dependencies, dependencies)
  for (const name of ['out', 'package.json', 'package-lock.json'])
    cpSync(join(input, name), join(app, name), { recursive: true })
  cpSync(fsat, join(app, BINDING))
  // -c makes copy-on-write clones, so the dependency tree costs almost no space.
  execFileSync('/bin/cp', ['-Rc', join(project, 'node_modules'), join(app, 'node_modules')])
  // The builder downloads a tool to convert the PNG icon. The stock icon needs no conversion.
  const icon = join(project, 'node_modules/electron/dist/Electron.app/Contents/Resources')
  const builder = join(project, 'node_modules/electron-builder/cli.js')
  const options = [
    `-c.mac.icon=${join(icon, 'electron.icns')}`,
    ...['--mac', 'dir', '--projectDir', app, '--publish', 'never'],
    ...['-c.npmRebuild=false', '-c.mac.identity=null'],
    `-c.electronDist=${join(project, 'node_modules/electron/dist')}`
  ]
  const offline = '(version 1)(allow default)(deny network*)'
  execFileSync('/usr/bin/sandbox-exec', ['-p', offline, execPath, builder, ...options], {
    cwd: app,
    stdio: 'inherit',
    env: isolatedEnv(join(work, 'b'))
  })
  return join(app, 'release', arch === 'arm64' ? 'mac-arm64' : 'mac', 'TheRSS.app')
}

const resources = (bundle) => join(bundle, 'Contents/Resources')

/** The archive holds the given main process, and the binding is unpacked and unchanged. */
function checkLayout(bundle) {
  const archive = join(resources(bundle), 'app.asar')
  const main = 'out/main/index.js'
  assert.equal(sha256(extractFile(archive, main)), sha256(readFileSync(join(input, main))))
  assert.equal(statFile(archive, BINDING).unpacked, true)
  const digest = sha256(readFileSync(unpackedBinding(bundle)))
  assert.equal(digest, sha256(readFileSync(fsat)))
  log(`Packaged app.asar ${sha256(readFileSync(archive))}`)
  log(`Packaged fsat binding ${digest}`)
}

const DATE = '2026-01-02'
const LINKED_DATE = '2026-01-01'
const TITLE = 'Synthetic packaged reader paper'
const MARKER = 'synthetic-body-marker'
const OUTSIDE = 'outside-root-marker'

const edition = (date, marker) => `---
type: feed
source: arxiv
date: ${date}
run_status: completed
scanned: 3
selected: 1
---

## Selected papers

### 1. ${TITLE} — 9/10, direct

| Field | Value |
| --- | --- |
| arXiv / categories | https://arxiv.org/abs/2601.00001 |

- Example angle: ${marker}
`

/** One ordinary edition, and one that is a hard link to a file outside the vault. */
function createVault(vault) {
  const folder = join(vault, 'Literatures/Digests/ArXiv_Daily')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `ArXiv_Daily_${DATE}.md`), edition(DATE, MARKER))
  const outside = join(dirname(vault), 'outside.md')
  writeFileSync(outside, edition(LINKED_DATE, OUTSIDE))
  linkSync(outside, join(folder, `ArXiv_Daily_${LINKED_DATE}.md`))
}

/** Runs in the renderer and only reads, through the packaged preload API. */
async function readInRenderer({ root, linkedDate }) {
  const api = globalThis.therss
  const { settings } = await api.getReaderConfig()
  const config = await api.saveReaderSettings({ ...settings, root, enabled: true, obsidian: false })
  const latest = await api.readReaderReport({ kind: 'daily' })
  const linked = await api.readReaderReport({ kind: 'daily', date: linkedDate })
  return { status: config.status, latest, linked }
}

/** Runs in the main process after the reads, when any binding in use has been loaded. */
function inspectMain({ app }) {
  const { report } = globalThis.process
  report.excludeNetwork = true
  const { sharedObjects } = report.getReport()
  const bindings = sharedObjects.filter((path) => path.endsWith('therss-fsat.node'))
  return { packaged: app.isPackaged, path: app.getAppPath(), bindings }
}

let launches = 0
/** For one start with its reads. */
const TOTAL = 90_000

/** Fixture mode replaces every network source and the external opener, but not the reader. */
async function run(bundle) {
  const home = join(work, `h${++launches}`)
  const env = isolatedEnv(home)
  const folder = mkdtempSync(join(env.TMPDIR, 'therss-unified-e2e-'))
  const profile = join(folder, 'profile')
  const vault = join(folder, 'vault')
  mkdirSync(profile, { mode: 0o700 })
  createVault(vault)
  const limit = timeLimit(TOTAL)
  const step = (run) => limit.within('A step of the check', run)
  const launch = (timeout) =>
    electron.launch({
      executablePath: join(bundle, 'Contents/MacOS/TheRSS'),
      args: [`--user-data-dir=${profile}`, '--use-mock-keychain', '--proxy-server=127.0.0.1:9'],
      env: { ...env, THERSS_E2E_FIXTURES: '1' },
      timeout
    })
  return withWindow(limit, launch, async (application) => {
    const page = await step((timeout) => application.firstWindow({ timeout }))
    assert.equal(new URL(page.url()).pathname.split('/').at(-1), 'unified.html')
    const hasPreload = () => Boolean(globalThis.therss)
    await step((timeout) => page.waitForFunction(hasPreload, undefined, { timeout }))
    const query = { root: vault, linkedDate: LINKED_DATE }
    const result = await step(() => page.evaluate(readInRenderer, query))
    const main = await step(() => application.evaluate(inspectMain))
    assert.equal(main.packaged, true)
    assert.equal(main.path, join(resources(bundle), 'app.asar'))
    return { ...result, bindings: main.bindings }
  })
}

function assertNoLeak(...outcomes) {
  const text = JSON.stringify(outcomes)
  for (const secret of [work, OUTSIDE]) assert.ok(!text.includes(secret), 'private data returned')
}

/** The packaged binding reads the ordinary edition and refuses the hard-linked one. */
async function checkCompatible(bundle) {
  const { status, latest, linked, bindings } = await run(bundle)
  assert.equal(status, 'ready')
  assert.equal(latest.result.status, 'completed', latest.detail)
  assert.equal(latest.result.date, DATE)
  assert.equal(latest.result.scanned, 3)
  assert.deepEqual(
    latest.result.papers.map(({ arxivId, title }) => [arxivId, title]),
    [['2601.00001', TITLE]]
  )
  assert.ok(latest.result.body.includes(MARKER))
  assert.deepEqual(bindings, [unpackedBinding(bundle)])
  assert.equal(linked.result.status, 'unavailable', 'the hard-linked edition was read')
  assert.equal(linked.result.body, '')
  assert.deepEqual(linked.result.papers, [])
  assertNoLeak(latest, linked)
  log('Compatible binding: read the synthetic edition and refused the hard-linked edition.')
}

/** Builds the same source with another interface version, through the normal build script. */
function buildOtherVersion() {
  const other = join(work, 'v2')
  for (const name of ['scripts/build-native-fsat.mjs', 'native/fsat/binding.cc'])
    cpSync(join(project, name), join(other, name))
  symlinkSync(join(project, 'node_modules'), join(other, 'node_modules'))
  const source = join(other, 'native/fsat/binding.cc')
  const text = readFileSync(source, 'utf8')
  const changed = text.replace('kInterfaceVersion = 1;', 'kInterfaceVersion = 2;')
  assert.notEqual(changed, text)
  writeFileSync(source, changed)
  execFileSync(execPath, [join(other, 'scripts/build-native-fsat.mjs')], {
    stdio: 'inherit',
    env: isolatedEnv(join(work, 'c'))
  })
  return join(other, BINDING)
}

/** No content, no title and no path fallback without a compatible binding. */
async function checkRefused(name, bundle) {
  const { latest, linked } = await run(bundle)
  for (const { result, detail } of [latest, linked]) {
    assert.ok(result === null || result.status === 'unavailable', `${name}: ${result?.status}`)
    assert.deepEqual([result?.body ?? '', result?.papers ?? []], ['', []])
    assert.ok(detail.length > 0)
  }
  assertNoLeak(latest, linked)
  for (const text of [MARKER, TITLE]) assert.ok(!JSON.stringify([latest, linked]).includes(text))
  log(`${name}: refused. ${latest.detail}`)
}

async function checkBundle(bundle) {
  await checkCompatible(bundle)
  const other = buildOtherVersion()
  const cases = {
    missing: (path) => rmSync(path),
    damaged: (path) => writeFileSync(path, 'not a binding'),
    'other-version': (path) => cpSync(other, path)
  }
  for (const [name, change] of Object.entries(cases))
    await checkRefused(name, packageVariant({ bundle, folder: join(work, name), change }))
}

async function check(folder) {
  work = folder
  if (!chosen.bundle) {
    const bundle = packageApp()
    checkLayout(bundle)
    await checkBundle(bundle)
    return 'Reader package check passed (unsigned directory build).'
  }
  await withUnchangedPackage(chosen, () => checkBundle(chosen.bundle))
  return `Reader package check passed for ${chosen.bundle}, unchanged: ${chosen.expected}`
}

// The name stays short because Electron creates a length-limited socket path below it.
const place = [realpathSync(tmpdir()), 'fsat-pkg-']
if (chosen.keep) {
  const folder = await mkdtemp(join(...place))
  log(`Keeps ${folder}`)
  log(await check(folder))
} else log(await withFolder(...place, check))
