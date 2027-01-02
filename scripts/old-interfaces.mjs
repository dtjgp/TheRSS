/**
 * The list that keeps the old interfaces out of the repository and out of the packages: RM1 and RM2
 * of docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md, section 16. The rules say first what is
 * allowed, so that an old page, style or native module fails under a new name too.
 *
 * The list is enforced: `npm run check` and `npm run check:packages` fail for each finding. To see
 * what it finds:
 *   node scripts/old-interfaces.mjs --report                         the repository
 *   node scripts/check-package.mjs --old-interfaces                  both packages
 *   node scripts/check-package.mjs --old-interfaces --default-only   the default package, for CI
 * These commands end with 1 when they find something.
 *
 * What it cannot do: an old page that somebody writes again, with the styles of the new interface
 * and without a name of this list, looks like new code. Only a review of the entries, of the calls
 * that load a page and of what the page draws can find that.
 */
import { extractFile, getRawHeader, uncache } from '@electron/asar'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, posix, relative } from 'node:path'
import process, { argv, stdout } from 'node:process'
import { fileURLToPath } from 'node:url'

/**
 * `npm run check` and `npm run check:packages` fail for each finding. `oldInterfaces.test.ts` also
 * fails when nothing is found and this is `false`, so nobody can turn it off unnoticed.
 */
export const IS_ENFORCED = true

const PAGE = 'unified.html'
const LIBRARY = 'lucide-react'

/** The first rule whose `inside` holds the file decides. Each other file there is a finding. */
const ALLOWED_PLACES = [
  {
    inside: /^src\/renderer\/src\//u,
    allowed: /^src\/renderer\/src\/(?:global\.d\.ts$|(?:reading|unified)\/)/u
  },
  { inside: /^src\/renderer\//u, allowed: /^src\/renderer\/unified\.html$/u },
  { inside: /^native\//u, allowed: /^native\/fsat\//u }
]
const PAGE_FILE = /\.(?:x?html?|mhtml)$/iu
const NATIVE_CODE = /\.(?:mm?|cc|cpp|cxx|c|h|hpp|swift|node|dylib|so|dll)$/iu
/** The tool for the visible checks reads which application is in front. It shows nothing. */
const ALLOWED_NATIVE_CODE = /^(?:native\/fsat\/|scripts\/watch-foreground\.swift$)/u
const PAGE_ENTRY = `{ unified: resolve('src/renderer/${PAGE}') }`

/** The new interface starts from one script in its page, and draws into the page at one place. */
const PAGE_SCRIPT = '/src/unified/main.tsx'
const MOUNT_FILE = 'src/renderer/src/unified/main.tsx'
const MOUNT = /\bcreateRoot\(/gu

/** The classes of the new interface. All others are old, or a new rule must be written here. */
const ALLOWED_CLASS = new RegExp(
  `^(?:tr-.*|${[
    // The text of a report (`src/renderer/src/reading/`).
    'rr-(?:reading-body|section-block|section-head|l1-section)',
    'reader-(?:prov-details|notice-box|math-inline|math-equation|safe-link|markdown|literal-fallback|code-block)',
    'reader-(?:md-h[234]|md-hr|md-p|md-quote|md-list|table-scroll|data-table|task-item)',
    // The formula library.
    'tml-.*|chr-.*|mathscr|upstrike|downstrike|sout|mord|nobreak'
  ].join('|')})$`,
  'u'
)
const ALLOWED_PROPERTY = /^--(?:tr-.*|rr-page-zoom)$/u
/** Where the old pages were mounted or marked. The new interface has none of these attributes. */
const OLD_MARKS =
  /\bdata-(?:system-accent|view|emphasis|tone|health|window-active|state|native-[a-z]+|reader-takeover|reader-drawer(?:-trigger)?|sidebar-constrained|discover-result-id|save-star|signal-id)(?![\w-])/gu

const within = (folder, names) => names.map((name) => `${folder}/${name}`)
/** Old files outside the places above, without their ends. Their tests have the same start. */
const OLD_FILES = [
  ...within('src/main', [
    ...['applicationMenu', 'auxiliaryWindows', 'interfaceRoute', 'nativeAppKitRuntime'],
    ...['nativeGlassRuntime', 'nativeGlassSession', 'recordWindowRouting']
  ]),
  ...within('src/shared', [
    ...['discoverRunProgress', 'nativeGlassSchema', 'sourceChoice', 'sourceHealth'],
    ...['nativeGlass', 'contextMenu', 'appearance', 'analytics', 'localSearch'],
    ...['readerDocument', 'readerGraphScene']
  ]),
  ...within('src/core', [
    ...['menus/contextMenu', 'appearance/systemAccent', 'integrations/llmWikiDaily'],
    ...['storage/analyticsRepository', 'storage/localSearchStore']
  ]),
  ...within('scripts', [
    ...['build-native-appkit', 'build-native-glass', 'smoke-native-appkit'],
    ...['smoke-native-surfaces', 'smoke-appkit-controls', 'appkit-controls-window'],
    ...['appkit-controls-page', 'native-smoke-options', 'native-smoke-diagnostics'],
    ...['smoke-reader-probes', 'smoke-reader-probe-app', 'smoke-reader-probe-folders'],
    ...['smoke-reader-graph-hits', 'saved-source-update-fixture', 'source-health-fixture']
  ]),
  'vitest.appkit.config'
]
const isOldFile = (file) =>
  file.startsWith('src/main/appkit/') || OLD_FILES.some((name) => file.startsWith(`${name}.`))

/** The methods that the interface of the page had before. Nothing else has these names. */
const OWN_METHODS = [
  ...['nativeGlass', 'showContextMenu', 'getSystemAccent', 'onSystemAccentChange', 'searchLocal'],
  ...['getAnalytics', 'testModelProvider', 'setSettingsDirty', 'confirmDiscardSettings'],
  ...['getLlmWikiStatus', 'getLlmWikiSettings', 'getLlmWikiDaily', 'openLlmWikiDaily'],
  'getDashboard'
]
/** The page had these too, but methods that stay in `src/core/` have the same names. */
const SHARED_METHODS = [
  ...['getInterestProfile', 'saveInterestProfile', 'saveDiscoverResult', 'setTriageState'],
  ...['saveModelProvider', 'clearModelProviderCredential', 'saveLlmWikiVaultPath'],
  ...['getReaderState', 'updateReaderState']
]
/** All 24. `refresh` is an everyday word, so only the fixed list of the interface checks it. */
export const OLD_METHODS = [...OWN_METHODS, ...SHARED_METHODS, 'refresh']

/** The channels of the 24 methods. Those of the glass window are found by `native-glass`. */
const OLD_CHANNELS = [
  ...['menu:show-context', 'appearance:get-system-accent', 'appearance:system-accent-changed'],
  ...['interests:get', 'interests:save', 'dashboard:get', 'dashboard:refresh', 'search:local'],
  ...['analytics:get', 'discover:save-result', 'triage:set', 'models:save-provider'],
  ...['models:test-provider', 'models:clear-provider-credential', 'settings:set-dirty'],
  ...['settings:confirm-discard', 'llm-wiki-library:status', 'llm-wiki-settings:get'],
  ...['llm-wiki-settings:save-path', 'llm-wiki-daily:get', 'llm-wiki-daily:open'],
  ...['reader:get-state', 'reader:update-state']
].map((name) => [name, new RegExp(`(["'\`])${name}\\1`, 'gu')])

const word = (name) => [name, new RegExp(`\\b${name}\\b`, 'giu')]
const anywhere = (name) => [name, new RegExp(name.replaceAll('.', '\\.'), 'giu')]
const OWN_NAMES = [
  ...['appkit', 'native-glass', 'nativeGlass', 'THERSS_UI', 'THERSS_NATIVE_GLASS'].map(anywhere),
  ...['THERSS_NATIVE_SCREENSHOTS', 'native-host', 'therss-ui.node'].map(anywhere),
  ...['therss-glass.node', 'InterfaceRoute', 'native-ui.json'].map(anywhere),
  ...OWN_METHODS.filter((name) => name !== 'nativeGlass').map(word)
]
const SHARED_NAMES = SHARED_METHODS.map(word)
/**
 * Outside the page the storage keeps methods with these names, so there only a use of the interface
 * of the page or of its table of channels is old. These forms are found, also over several lines:
 * `therss.name`, `therss?.name`, `therss!.name`, `therss['name']` and `const { name } = therss`.
 * Another name for the interface, or a name that the code puts together, is not found here. The
 * fixed list of the members of the interface (RM6) and the review find those.
 */
const PAGE_OBJECT = String.raw`\b(?:therss|api|IPC_CHANNELS(?:\$\d+)?)\b(?:["'\x60]\s*\])?`
const PAGE_CALLS = [...SHARED_METHODS, 'refresh'].map((name) => [
  `therss.${name}`,
  new RegExp(
    [
      `${PAGE_OBJECT}\\s*!?\\s*\\??\\.\\s*${name}\\b`,
      `${PAGE_OBJECT}\\s*!?\\s*(?:\\?\\.\\s*)?\\[\\s*(["'\`])${name}\\1\\s*\\]`,
      `\\{[^{};]*\\b${name}\\b[^{};]*\\}\\s*(?::[^=;{}]+)?=\\s*(?:\\w+\\s*\\??\\.\\s*)*${PAGE_OBJECT}(?!\\s*!?\\s*(?:\\??\\.|[[(]))`
    ].join('|'),
    'gu'
  )
])
const OLD_COMMAND_NAMES = ['smoke:native', 'smoke:appkit', 'test:appkit']
const OLD_COMMANDS = OLD_COMMAND_NAMES.map((name) => [
  name,
  new RegExp(`\\b${name}(?![\\w:-])`, 'giu')
])

/** What no current document has, as an exact part of its text: `currentDocuments.test.ts`. */
export const OLD_NAMES_IN_DOCUMENTS = [
  ...['THERSS_UI', 'THERSS_NATIVE_', 'native-ui.json'],
  ...OLD_COMMAND_NAMES
]

/** The files of the list itself hold all the names. */
const LIST = ['scripts/old-interfaces.mjs', 'src/core/architecture/oldInterfaces.test.ts']

const VARIABLE_TESTS = 'This check proves that the variable has no effect.'
/**
 * The only other places where an old name may stay: the file, the name in the form that is written
 * here, the purpose and how many times. Any other number is a finding, also zero. The numbers are
 * those of today. A step that changes such a test changes the number with it.
 */
export const EXCEPTIONS = [
  {
    // Before the variable itself, because this value is known by the name before it.
    name: 'appkit',
    form: /(?<=['"])appkit(?=['"])|(?<=THERSS_UI=)appkit\b/gu,
    reason: VARIABLE_TESTS,
    counts: {
      'src/main/defaultStart.test.ts': 2,
      'src/main/onlyInterface.test.ts': 4,
      'src/main/startOrder.test.ts': 1,
      'src/main/testPackage.test.ts': 1,
      'src/main/trial/guard.test.ts': 1,
      'e2e/default-start.spec.ts': 1,
      'e2e/unified-route.spec.ts': 1,
      'e2e/unified-library-migration.spec.ts': 1,
      'e2e/unified-trial-guard.spec.ts': 2,
      'scripts/smoke-packaged-app.mjs': 2
    }
  },
  {
    name: 'appkit',
    form: /(?<=['"]--)appkit(?=['"])/gu,
    reason: 'This check proves that the argument has no effect.',
    counts: { 'src/main/onlyInterface.test.ts': 1 }
  },
  {
    name: 'THERSS_UI',
    form: /\bTHERSS_UI\b/gu,
    reason: VARIABLE_TESTS,
    counts: {
      'src/main/defaultStart.test.ts': 2,
      'src/main/onlyInterface.test.ts': 6,
      'src/main/startOrder.test.ts': 14,
      'src/main/testPackage.test.ts': 5,
      'src/main/trial/guard.test.ts': 2,
      'e2e/support/unifiedApp.ts': 2,
      'e2e/default-start.spec.ts': 1,
      'e2e/unified-route.spec.ts': 3,
      'e2e/unified-library-migration.spec.ts': 1,
      'e2e/unified-trial-guard.spec.ts': 6,
      'scripts/smoke-packaged-app.mjs': 4
    }
  },
  {
    name: 'THERSS_NATIVE_GLASS',
    form: /\bTHERSS_NATIVE_GLASS\b/gu,
    reason: VARIABLE_TESTS,
    counts: { 'src/main/onlyInterface.test.ts': 2 }
  },
  {
    name: 'native-ui.json',
    form: /\bnative-ui\.json\b/gu,
    reason:
      'This old file of the user stays in the data folder. The start only checks that it is not a ' +
      'link, and the tests check this and that the file does not change.',
    counts: {
      'src/main/libraryAccess.ts': 1,
      'src/main/defaultStart.test.ts': 2,
      'src/main/onlyInterface.test.ts': 2,
      'e2e/unified-settings.spec.ts': 1
    }
  },
  {
    name: 'appkit',
    form: /^import AppKit$/gmu,
    reason: 'The framework of macOS says which application is in front. The tool shows nothing.',
    counts: { 'scripts/watch-foreground.swift': 1 }
  }
]

const isPageSide = (file) =>
  /^src\/(?:preload|renderer|shared)\//u.test(file) && !/\.(?:test|testSupport)\.tsx?$/u.test(file)
const isChecked = (file) =>
  /^(?:src|scripts|e2e|native|\.github\/workflows)\//u.test(file) ||
  (!file.includes('/') && !/\.md$|^LICENSE$/u.test(file))
const namesIn = (text, rules) => [
  ...new Set(
    rules.filter(([, form]) => text.search(form) >= 0).map(([name]) => `has the name ${name}`)
  )
]

/** The same content gives the same digest after a move: the paths of its imports do not count. */
export const digestOf = (text) =>
  createHash('sha256')
    .update(
      text.replace(/(\b(?:from|import)\s*\(?\s*)(["'])\.[^"']*\2/gu, '$1').replace(/\s+/gu, '')
    )
    .digest('hex')
    .slice(0, 16)
const oldContentOf = (text) => OLD_CONTENTS.get(digestOf(text))

/** What the page has that only an old page had. For its styles and its code, built or not. */
function pageFindings(file, text) {
  const isStyle = file.endsWith('.css')
  const plain = isStyle
    ? text.replace(/\/\*[^]*?\*\//gu, '').replace(/url\([^)]*\)|"[^"]*"|'[^']*'/gu, '')
    : text
  const classes = isStyle
    ? [...plain.matchAll(/\.(-?[a-z_][\w-]*)/giu)].map((match) => match[1])
    : [...plain.matchAll(/\bclassName\s*[=:]\s*\{?\s*(["'`])([^"'`]*)/gu)].flatMap((match) =>
        match[2].split('${')[0].split(/\s+/u).filter(Boolean)
      )
  const properties = isStyle
    ? [...plain.matchAll(/(?:[;{]\s*|var\(\s*)(--[\w-]+)/gu)].map((match) => match[1])
    : [...plain.matchAll(/["'`](--[a-z][\w-]*)["'`]/gu)].map((match) => match[1])
  const old = [
    ...classes.filter((name) => !ALLOWED_CLASS.test(name)).map((name) => `the class ${name}`),
    ...properties
      .filter((name) => !ALLOWED_PROPERTY.test(name))
      .map((name) => `the style property ${name}`),
    ...[...text.matchAll(OLD_MARKS)].map((match) => `the mark ${match[0]}`)
  ]
  const all = [...new Set(old)]
  const more = all.length > 3 ? [`and ${all.length - 3} more like these`] : []
  return [...all.slice(0, 3).map((name) => `has ${name}`), ...more]
}

/** Every dependency, also one with another name: `"icons": "npm:lucide-react@1"`. */
function hasOldLibrary(file, text) {
  if (file === 'package.json') {
    const manifest = JSON.parse(text)
    return Object.entries(manifest)
      .filter(([field]) => /dependencies$/iu.test(field))
      .some(([, list]) => JSON.stringify(list).includes(LIBRARY))
  }
  return file === 'package-lock.json' && text.includes(LIBRARY)
}

/** The page entries must be exactly the one that is allowed, in the form that is known. */
function hasOnePageEntry(text) {
  const entries = [...text.matchAll(/\binput\b\s*:?\s*(\{[^}]*\}|[^\n]*)/gu)].map((match) =>
    match[1].replace(/\s+/gu, ' ').replace(/,$/u, '')
  )
  return entries.length === 1 && entries[0] === PAGE_ENTRY
}

const scriptsOf = (page) => [...page.matchAll(/<script\b([^>]*)>/giu)].map((match) => match[1])
const hasOneScript = (page, source) => {
  const scripts = scriptsOf(page)
  return scripts.length === 1 && (source === null || scripts[0].includes(`src="${source}"`))
}

/**
 * What is left of the old interfaces in the files of a folder: `[{ file, reason }]`.
 * Files outside the checked places are ignored.
 */
export function findInSource(root, files) {
  const found = []
  const checked = files.filter(isChecked)
  for (const file of checked) {
    const add = (reason) => found.push({ file, reason })
    const place = ALLOWED_PLACES.find(({ inside }) => inside.test(file))
    if (place && !place.allowed.test(file)) add('is not in an allowed place')
    if (isOldFile(file)) add('is a file of the old interfaces')
    if (PAGE_FILE.test(file) && file !== `src/renderer/${PAGE}`) add('is another page')
    if (NATIVE_CODE.test(file) && !ALLOWED_NATIVE_CODE.test(file)) add('is other native code')
    if (LIST.includes(file)) continue
    const whole = readFileSync(join(root, file), 'utf8')
    const old = oldContentOf(whole)
    if (old) add(`has the content of ${old}`)
    let text = whole
    for (const { name, form, counts } of EXCEPTIONS) {
      if (!Object.hasOwn(counts, file)) continue
      const count = text.match(form)?.length ?? 0
      if (count !== counts[file])
        add(`has the allowed name ${name} ${count} times and not ${counts[file]}`)
      text = text.replace(form, '')
    }
    const isCode = !/\.(?:test|testSupport)\.tsx?$/u.test(file)
    const own = isPageSide(file) ? SHARED_NAMES : []
    const rules = [...OWN_NAMES, ...OLD_CHANNELS, ...OLD_COMMANDS, ...PAGE_CALLS, ...own]
    for (const reason of namesIn(`${file}\n${text}`, rules)) add(reason)
    if (file.startsWith('src/renderer/') && isCode) {
      for (const reason of pageFindings(file, whole)) add(reason)
      if ((whole.match(MOUNT)?.length ?? 0) > (file === MOUNT_FILE ? 1 : 0))
        add('draws into the page at another place')
    }
    if (file === `src/renderer/${PAGE}` && !hasOneScript(whole, PAGE_SCRIPT))
      add(`has other scripts than ${PAGE_SCRIPT}`)
    if (hasOldLibrary(file, whole)) add(`has the dependency ${LIBRARY}`)
    if (file === 'electron.vite.config.ts' && !hasOnePageEntry(whole))
      add(`has other page entries than ${PAGE_ENTRY}`)
  }
  for (const needed of [`src/renderer/${PAGE}`, 'electron.vite.config.ts', 'package.json'])
    if (!checked.includes(needed)) found.push({ file: needed, reason: 'is missing' })
  for (const { name, counts } of EXCEPTIONS)
    for (const file of Object.keys(counts).filter((own) => !checked.includes(own)))
      found.push({ file, reason: `is missing, but may have the name ${name}` })
  return found
}

/**
 * The files of the repository that exist, also new ones that are not yet added. In the folders that
 * the build reads also those that git ignores, because the build does not know that.
 */
export function repositoryFiles(root) {
  const list = (...options) =>
    execFileSync('git', ['ls-files', '-z', ...options], { cwd: root, encoding: 'utf8' }).split('\0')
  const files = [
    ...list('--cached', '--others', '--exclude-standard'),
    ...list('--others', '--', 'src', 'native', 'scripts')
  ]
  return [...new Set(files)].filter(
    (file) => file && basename(file) !== '.DS_Store' && existsSync(join(root, file))
  )
}

const PACKAGE_FOLDERS = ['main', 'preload', 'renderer', 'mcp', 'native-fsat']
const PACKAGE_PAGE = `out/renderer/${PAGE}`
const PACKAGE_MODULE = 'out/native-fsat/therss-fsat.node'
/**
 * The native modules of dependencies, each with its exact path: those that better-sqlite3 13.2.0
 * brings. The build makes no other one. The application itself has only the one above.
 */
export const DEPENDENCY_MODULES = ['darwin', 'linux', 'linuxmusl', 'win32'].flatMap((system) =>
  ['arm64', 'x64'].map((cpu) => `node_modules/better-sqlite3/prebuilds/${system}-${cpu}.node`)
)
/** Where the application starts. Everything else of its own must be reached from one of these. */
const PACKAGE_ENTRIES = [
  ...['out/main/index.js', 'out/preload/index.cjs', PACKAGE_PAGE, 'out/mcp/stdio.js'],
  ...[PACKAGE_MODULE, 'out/native-fsat/manifest.json']
]
/** What Electron and electron-builder put beside the archive. P3 compares the licenses. */
const ALLOWED_RESOURCE =
  /^(?:[\w-]+\.icns|[\w-]+\.lproj(?:\/[\w-]+\.(?:strings|pak))?|licenses\/[\w-]+\.(?:md|txt))$/u
/**
 * electron-builder moves these two files of Electron beside the archive, because their licenses say
 * that they must stay. Only the exact files of the installed Electron are allowed.
 */
const ELECTRON = join(fileURLToPath(import.meta.url), '../../node_modules/electron/dist')
const ELECTRON_LICENSES = new Map([
  ['LICENSE.electron.txt', 'LICENSE'],
  ['LICENSES.chromium.html', 'LICENSES.chromium.html']
])
const isElectronLicense = (file, content) => {
  const original = ELECTRON_LICENSES.get(file)
  return original !== undefined && content.equals(readFileSync(join(ELECTRON, original)))
}
const TEXT_FILE = /\.(?:[cm]?js|css|html|json)$/iu
/** The code of the main process may name this file one time in all, where the start checks it. */
const USER_FILE = 'native-ui.json'
const LOADABLE = /\.(?:node|dylib|so|dll|asar)$/iu

/** macOS programs and libraries begin with one of these, whatever the name of the file is. */
const isMachO = (content) =>
  ['cffaedfe', 'cefaedfe', 'cafebabe', 'cafebabf'].includes(content.toString('hex', 0, 4))
const isPage = (content) =>
  /^\uFEFF?\s*(?:<!--[^]*?-->\s*)*<(?:!doctype\s+html|html|head|body)\b/iu.test(
    content.toString('utf8', 0, 4096)
  )

const filesIn = (folder) =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    : []

/** The files in the archive. Those of the unpacked folder are only named there. */
function packedFiles(archive) {
  const walk = (node, path) =>
    Object.entries(node.files).flatMap(([name, entry]) => {
      if (entry.files) return walk(entry, `${path}${name}/`)
      return entry.unpacked ? [] : [`${path}${name}`]
    })
  return walk(getRawHeader(archive).header, '')
}

/** The files that are reached from the entries by a path in quotes, in `url()` or in the page. */
function reachedFiles(texts) {
  const reached = new Set()
  const wait = PACKAGE_ENTRIES.filter((file) => texts.has(file))
  while (wait.length > 0) {
    const file = wait.pop()
    if (reached.has(file)) continue
    reached.add(file)
    if (!TEXT_FILE.test(file)) continue
    for (const match of texts.get(file).matchAll(/["'`(](\.{1,2}\/[^"'`()\s?#]+)/gu)) {
      const target = posix.join(posix.dirname(file), match[1])
      if (texts.has(target)) wait.push(target)
    }
  }
  return reached
}

/** What is left of the old interfaces in an application for macOS: `[{ file, reason }]`. */
export function findInPackage(application) {
  const resources = join(application, 'Contents/Resources')
  const archive = join(resources, 'app.asar')
  const unpacked = `${archive}.unpacked`
  const found = []
  const texts = new Map()
  const checksOfUserFile = []
  // A package that was read before and made again must not be read from the memory.
  uncache(archive)
  const entries = [
    ...packedFiles(archive).map((file) => [file, 'app.asar', () => extractFile(archive, file)]),
    ...filesIn(unpacked).map((file) => [
      file,
      'app.asar.unpacked',
      () => readFileSync(join(unpacked, file))
    ])
  ]
  const places = new Map()
  for (const [file, place, read] of entries) {
    const add = (reason) => found.push({ file: `${place}/${file}`, reason })
    if (places.has(file)) add('is there two times')
    places.set(file, place)
    const isDependency = file.startsWith('node_modules/')
    const content = read()
    const whole = content.toString('utf8')
    const old = oldContentOf(whole)
    if (old) add(`has the content of ${old}`)
    if (`/${file}`.includes(`/node_modules/${LIBRARY}/`)) add(`is a file of ${LIBRARY}`)
    if (file !== PACKAGE_PAGE && (PAGE_FILE.test(file) || (!isDependency && isPage(content))))
      add('is another page')
    const isModule = LOADABLE.test(file) || isMachO(content)
    if (isModule && file !== PACKAGE_MODULE && !DEPENDENCY_MODULES.includes(file))
      add('is another native module')
    // The names, the folders and what the application uses are rules for its own files only.
    if (isDependency) continue
    if (whole.includes(LIBRARY)) add(`has the name ${LIBRARY}`)
    if (file === 'package.json') continue
    const [top, folder, ...rest] = file.split('/')
    if (top !== 'out' || rest.length === 0 || !PACKAGE_FOLDERS.includes(folder))
      add('is not in an allowed folder')
    texts.set(file, whole)
    // An archive that is cut off gives zeros, which must not look like a file without old names.
    if (TEXT_FILE.test(file) && content.includes(0)) add('cannot be read as text')
    // The start checks the old file of the user. See the exceptions above.
    const userFiles = folder === 'main' ? whole.split(USER_FILE).length - 1 : 0
    if (userFiles > 0) checksOfUserFile.push({ file: `${place}/${file}`, count: userFiles })
    const text = folder === 'main' ? whole.replaceAll(USER_FILE, '') : whole
    const isOfPage = folder === 'preload' || folder === 'renderer'
    const own = isOfPage ? SHARED_NAMES : []
    for (const reason of namesIn(`${file}\n${text}`, [
      ...[...OWN_NAMES, ...OLD_CHANNELS, ...PAGE_CALLS, ...own]
    ]))
      add(reason)
    if (folder === 'renderer' && TEXT_FILE.test(file))
      for (const reason of pageFindings(file, whole)) add(reason)
    if (file === PACKAGE_PAGE && !hasOneScript(whole, null)) add('has other scripts than one')
  }
  const count = checksOfUserFile.reduce((sum, entry) => sum + entry.count, 0)
  if (count > 1)
    for (const { file } of checksOfUserFile)
      found.push({ file, reason: `is a part of ${count} uses of ${USER_FILE}, and one is allowed` })
  const own = (file) => ({ file: `${places.get(file) ?? 'app.asar'}/${file}` })
  for (const file of PACKAGE_ENTRIES)
    if (!texts.has(file)) found.push({ ...own(file), reason: 'is missing' })
  const reached = reachedFiles(texts)
  for (const file of texts.keys())
    if (!reached.has(file)) found.push({ ...own(file), reason: 'is not used by the application' })
  const mounts = [...texts].filter(([file]) => /^out\/renderer\/.*\.[cm]?js$/u.test(file))
  if (mounts.reduce((count, [, text]) => count + (text.match(MOUNT)?.length ?? 0), 0) > 1)
    for (const [file] of mounts.filter(([, text]) => text.search(MOUNT) >= 0))
      found.push({ ...own(file), reason: 'is one of several that draw into the page' })
  for (const file of filesIn(resources)) {
    if (file === 'app.asar' || file.startsWith('app.asar.unpacked/')) continue
    const content = readFileSync(join(resources, file))
    if (isElectronLicense(file, content)) continue
    const add = (reason) => found.push({ file, reason })
    if (!ALLOWED_RESOURCE.test(file)) add('is not an allowed resource')
    if (PAGE_FILE.test(file) || isPage(content)) add('is another page')
    if (LOADABLE.test(file) || isMachO(content)) add('is another native module')
    const old = oldContentOf(content.toString('utf8'))
    if (old) add(`has the content of ${old}`)
  }
  return found
}

/** One line for each file. */
export function describeFindings(found) {
  const files = Map.groupBy(found, ({ file }) => file)
  return [
    ...[...files].map(([file, own]) => `${file}: ${own.map(({ reason }) => reason).join('; ')}`),
    `${files.size} files with something of the old interfaces`
  ].join('\n')
}

/**
 * The content of the files that steps D2 to D4 delete, as it was in the commit 27ee30d: the digest
 * of `digestOf` and the old path. Tests and their helpers are not in it. `useReaderPageZoom.ts` is
 * not in it either, because the new interface takes all of it. Of two files the new interface takes
 * only a part, so their old content is here: `reportReaderSession.ts`, `reportReaderMutationStore.ts`.
 */
const OLD_CONTENTS = new Map(
  `
095a971ffd75c4ee native/appkit/bridge.mm
2879b057f407bc48 native/appkit/chart.mm
c07c3e21ea31806b native/appkit/chrome.mm
e35ea05812eef99a native/appkit/host.mm
936b882470c3f695 native/appkit/node.mm
6d4dba47c68fce84 native/appkit/nodeControls.mm
2e0848a9429a9ccf native/appkit/nodeInteraction.mm
d1be8f401882621d native/appkit/nodeInternal.h
293732db38734516 native/appkit/nodeLayout.mm
7f728722bc9328a2 native/appkit/popover.mm
6dc05ee8ec72997d native/appkit/readerButtons.mm
8b56d81d65d2e1ee native/appkit/readerCards.mm
b0d5c588c5bd86d8 native/appkit/readerControls.mm
1927f00da9887789 native/appkit/readerHtml.mm
97c96e5b8aac91f5 native/appkit/readerIcons.mm
eea818840a788d33 native/appkit/readerText.mm
3d3a9f321998f053 native/appkit/researchText.mm
fb79d69f2ab5c46f native/appkit/ui.h
50c0d89608b19f59 native/glass/bridge.mm
653c2975f7f55fdc scripts/appkit-controls-page.html
47b83eaab89bfb9f scripts/appkit-controls-window.d.mts
ff80a09ad9431119 scripts/appkit-controls-window.mjs
a27d23788998730b scripts/build-native-appkit.mjs
344c0d69eb205c00 scripts/build-native-glass.mjs
54704e1921c488c3 scripts/native-smoke-diagnostics.d.mts
e4a20b572688205b scripts/native-smoke-diagnostics.mjs
b4c545a39f65fda9 scripts/native-smoke-options.d.mts
cbf34207d1a5d2dc scripts/native-smoke-options.mjs
e56c2f43fdd11f19 scripts/saved-source-update-fixture.mjs
dcc381d3142a894c scripts/smoke-appkit-controls.mjs
cc3596bb50ba3a55 scripts/smoke-native-appkit.mjs
917cb4b880f8cba2 scripts/smoke-native-surfaces.mjs
fc1a693f2e93c54e scripts/smoke-reader-graph-hits.mjs
f362a59c92f9c384 scripts/smoke-reader-probe-app.mjs
8065b009f28ef317 scripts/smoke-reader-probe-folders.d.mts
66ec84eabf4c7264 scripts/smoke-reader-probe-folders.mjs
07856452ab3ccb25 scripts/smoke-reader-probes.mjs
b1b712f124e9ea90 scripts/source-health-fixture.mjs
1d4c882970fa61c1 src/core/appearance/systemAccent.ts
327a0b00f91e7486 src/core/integrations/llmWikiDaily.ts
eb1bf571fac04e06 src/core/menus/contextMenu.ts
ee7f777828325f61 src/core/storage/analyticsRepository.ts
94ce339540d7f37d src/core/storage/localSearchStore.ts
b35057377a2c203a src/main/appkit/analytics.ts
8b6c8ef2a4c06175 src/main/appkit/common.ts
1ebc1622f2f56c73 src/main/appkit/dailyPapers.ts
377d3c15eb0a3e33 src/main/appkit/discover.ts
e4882ef31f15491f src/main/appkit/discoverSourceScope.ts
4b116239315e9aa9 src/main/appkit/discoverToolbar.ts
b194b47f6015f2b3 src/main/appkit/inboxModal.ts
ea333ae33da3225f src/main/appkit/localSearch.ts
f65e3d39536ee225 src/main/appkit/modals.ts
9bf2158115f75562 src/main/appkit/mySources.ts
e36a5e169cf8467d src/main/appkit/preferences.ts
34da51b6fd36daf8 src/main/appkit/presentation.ts
411e44b0be6651e0 src/main/appkit/presenter.ts
e0fef82cb2ddb4c4 src/main/appkit/readerNativeStyle.ts
392d6ca9661f772a src/main/appkit/readerNativeText.ts
64c8d85fe4b72945 src/main/appkit/readerSettingsCommit.ts
61385d42772883b2 src/main/appkit/reading.ts
5dc13efcd7e78725 src/main/appkit/readingWorkspace.ts
f62b560a27754235 src/main/appkit/recordPresenter.ts
0a599c1de3d4c6fa src/main/appkit/reportReader.ts
afa16ae3259d16bc src/main/appkit/reportReaderArticleHeader.ts
dca4885d409b37b5 src/main/appkit/reportReaderDetailBody.ts
eca85d29c01bc50c src/main/appkit/reportReaderDigest.ts
47e48b4009f2d9ca src/main/appkit/reportReaderGraphPane.ts
d2a7a2a40b65c4a9 src/main/appkit/reportReaderHistory.ts
c431fea59504fd6e src/main/appkit/reportReaderListPane.ts
693c3d410565d174 src/main/appkit/reportReaderNotesPane.ts
d6a900eae6a160f8 src/main/appkit/reportReaderPopovers.ts
17be2797b2ef9020 src/main/appkit/reportReaderProjection.ts
38453f44e4f4f2f3 src/main/appkit/reportReaderProjects.ts
db10e891838a914d src/main/appkit/reportReaderScreenPopover.ts
f1f30a5d2ab28ade src/main/appkit/reportReaderSettingsForm.ts
5fb8609c3c218b43 src/main/appkit/reportReaderShell.ts
7b8a591b16d6aa89 src/main/appkit/reportReaderSidebar.ts
d38d5454af643dd8 src/main/appkit/reportReaderStateController.ts
3dd682fb500a9a55 src/main/appkit/reportReaderToolbar.ts
132550e00fb4eee0 src/main/appkit/reportReaderView.ts
345b5a1c0ceecad6 src/main/appkit/reportReaderWeeklyPane.ts
46fcb644d42bfa73 src/main/appkit/researchMetadata.ts
210dd035ca2cb833 src/main/appkit/saved.ts
e580efcf1ec15a05 src/main/appkit/savedSourceUpdate.ts
5e707ec176df33bd src/main/appkit/settings.ts
1b5dc46e0f47f28e src/main/appkit/settingsPresenter.ts
89c18772c1389298 src/main/appkit/settingsReader.ts
74c63e6194ef05d5 src/main/appkit/settingsWiki.ts
e7fa537f552d5cd2 src/main/appkit/sourceChooser.ts
f2e0d99381b86b7b src/main/appkit/sourcePreferences.ts
d800081ebdd562d7 src/main/appkit/sources.ts
d621db5c6f9ef4ce src/main/appkit/wikiListState.ts
6900bbb4fe839eb3 src/main/appkit/wikiStatus.ts
36b2bb214d385a39 src/main/applicationMenu.ts
552999bd3ef7d06d src/main/auxiliaryWindows.ts
603ef40107c0d7e3 src/main/interfaceRoute.ts
e7e6d219cfb1d584 src/main/nativeAppKitRuntime.ts
e40fad118c72c5ac src/main/nativeGlassRuntime.ts
2075418472019e88 src/main/nativeGlassSession.ts
fd23ae7720e8a824 src/main/recordWindowRouting.ts
fe9e95b17d676e79 src/renderer/index.html
67c2796394c50ce7 src/renderer/src/App.tsx
9f85c8624d8671a8 src/renderer/src/AppSections.tsx
e7ee27abb72095d7 src/renderer/src/AppTopbar.tsx
5a3c0da1eb44bc15 src/renderer/src/DailyPapersView.tsx
3fb08fe7c666932e src/renderer/src/DailyStream.tsx
50f96b00c9965d8e src/renderer/src/DataAnalyticsView.tsx
9c5b75f48f6326e8 src/renderer/src/DiscoverResultWorkspace.tsx
bea57c3740ecd8ab src/renderer/src/DiscoverRunStatus.tsx
06ff2c659cdc2616 src/renderer/src/DiscoverSourcesControl.tsx
3fa66532aa227882 src/renderer/src/DiscoverView.tsx
b16c498502e0f10a src/renderer/src/LocalSearchPanel.tsx
32235dc779165898 src/renderer/src/MySourcesDialog.tsx
1deff81a07328fd0 src/renderer/src/PaperPromotionAction.tsx
8c34381150a07543 src/renderer/src/PaperWikiStatus.tsx
23ba886eda529430 src/renderer/src/ReaderGraphPanel.tsx
af35499ffa2b5bc9 src/renderer/src/ReaderIcons.tsx
9ec897b0bab6bd6b src/renderer/src/ReaderToolbar.tsx
b5c49229fcec775a src/renderer/src/ReportReaderActiveWorkspace.tsx
ab7a92daf18530db src/renderer/src/ReportReaderContent.tsx
17455c37c2db190f src/renderer/src/ReportReaderDetail.tsx
96dcee0059286051 src/renderer/src/ReportReaderList.tsx
535fb1b1a01882f9 src/renderer/src/ReportReaderListPane.tsx
5de8abd609d9be04 src/renderer/src/ReportReaderNotesTab.tsx
b510903e788d959f src/renderer/src/ReportReaderPopovers.tsx
ea0545bae72eb8e6 src/renderer/src/ReportReaderSidebar.tsx
2f1b9bb61630ae92 src/renderer/src/ReportReaderView.tsx
d042b5ffa453151a src/renderer/src/ReportReaderWeeklyOverview.tsx
37523aef8d147754 src/renderer/src/ResizableSplitPane.tsx
a29d4c6b776278f0 src/renderer/src/SaveStar.tsx
77344f52826dbffd src/renderer/src/SavedSignalsView.tsx
ec97220bf75ec59b src/renderer/src/SavedSourceUpdate.tsx
35d601b4c07d9631 src/renderer/src/SettingsView.tsx
c286ddf0f1aaa91f src/renderer/src/SignalWorkspace.tsx
c4137f3018ec74bb src/renderer/src/SourceCatalogView.tsx
f8c38c6fb804d0a8 src/renderer/src/SourceChooser.tsx
6de4910eb2d1d351 src/renderer/src/discoverSession.ts
61b68e24c7477354 src/renderer/src/focusTrap.ts
ac99ec655ff1fc4d src/renderer/src/main.tsx
1ae559cfb5ac2dd2 src/renderer/src/nativeGlassProjection.ts
71aaf05cb7587fae src/renderer/src/reportReaderMutationStore.ts
ce2951c13198f939 src/renderer/src/reportReaderSession.ts
1b4728418eb3b075 src/renderer/src/styles.css
d3ebec638ab01980 src/renderer/src/styles/accessibility.css
717eaea0b74e8718 src/renderer/src/styles/analytics.css
f037f7eaf3b5ae34 src/renderer/src/styles/discover.css
199f9b0f55a8d289 src/renderer/src/styles/local-search.css
0b129abdb5c470af src/renderer/src/styles/macos.css
a3f29ef4be19ea5e src/renderer/src/styles/native-glass.css
0d6f3d5a16688e9d src/renderer/src/styles/reader-article.css
332c01ae2b6a1d26 src/renderer/src/styles/reader-content.css
75308c1eb10b78dc src/renderer/src/styles/reader.css
46ba76e95a014687 src/renderer/src/styles/settings.css
20021578f27c9cf6 src/renderer/src/styles/sources.css
5aeeb7d4323196da src/renderer/src/styles/workspace.css
5073eb187e4f1316 src/renderer/src/useDiscoverSources.ts
edd3a802234b097b src/renderer/src/useNativeGlass.ts
00ad076fceb9b9aa src/renderer/src/useOutsideDismiss.ts
7c24344055dd198a src/renderer/src/useReaderDrawers.ts
1bc2714d29430fb3 src/renderer/src/useReportReaderLoader.ts
df17e66afcc5ee54 src/renderer/src/useReportReaderMutations.ts
8ba934c17b3543a3 src/renderer/src/useReportReaderNavigation.ts
3f87ebb27a674e73 src/renderer/src/useReportReaderScroll.ts
115fc0419b453213 src/renderer/src/useSettingsReader.ts
39c1dcec8e9765fc src/renderer/src/useSidebarResize.ts
33e44b06a5e4e6bb src/renderer/src/useSystemAccent.ts
f63f840520f48c42 src/shared/analytics.ts
6b9bad1042667777 src/shared/appearance.ts
09b1aa8627e08587 src/shared/contextMenu.ts
2a44a3e1d4c80d41 src/shared/discoverRunProgress.ts
54cb9c0b8eebd884 src/shared/localSearch.ts
4fe01c877dbcc082 src/shared/nativeGlass.ts
3095060751622188 src/shared/nativeGlassSchema.ts
70f6f3ed2a7fe6b0 src/shared/readerDocument.ts
64d3e3f87e4c2456 src/shared/readerGraphScene.ts
1c218f4108a2ba2e src/shared/sourceChoice.ts
85ad4499cf6a6cba src/shared/sourceHealth.ts
9c89a1ea53f13dc1 vitest.appkit.config.ts
`
    .trim()
    .split('\n')
    .map((line) => line.split(' '))
)

function main() {
  if (argv[2] !== '--report' || argv.length !== 3) {
    stdout.write('Usage: node scripts/old-interfaces.mjs --report\n')
    return 2
  }
  const root = join(import.meta.dirname, '..')
  const found = findInSource(root, repositoryFiles(root))
  stdout.write(`${describeFindings(found)}\n`)
  stdout.write(`The list is ${IS_ENFORCED ? '' : 'NOT '}enforced by npm run check.\n`)
  return found.length === 0 ? 0 : 1
}

if (argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main()
