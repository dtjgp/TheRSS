import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { finished } from 'node:stream/promises'
import { createPackageWithOptions } from '@electron/asar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEPENDENCY_MODULES,
  digestOf,
  EXCEPTIONS,
  findInPackage,
  findInSource,
  IS_ENFORCED,
  OLD_METHODS,
  repositoryFiles
} from '../../../scripts/old-interfaces.mjs'

type Files = Record<string, string | Buffer>

const ROOT = join(import.meta.dirname, '../../..')
let folder: string
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'therss-old-interfaces-'))))
afterEach(() => rmSync(folder, { recursive: true, force: true }))

function write(root: string, files: Files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
}

/** Each allowed name as many times as the list says. */
function allowedNames(): Record<string, string> {
  const texts: Record<string, string> = {}
  for (const { name, form, counts } of EXCEPTIONS)
    for (const [file, count] of Object.entries(counts)) {
      const forms = [`'${name}';\n`, `'--${name}';\n`, 'import AppKit\n']
      const sample = forms.find((text) => text.match(form))
      texts[file] = (texts[file] ?? '') + sample!.repeat(count)
    }
  return texts
}
const PAGE =
  '<!doctype html><script type="module" src="/src/unified/main.tsx"></script><div id="root"></div>'
const CONFIG = `export default { renderer: { build: { rollupOptions: {
  input: {
    unified: resolve('src/renderer/unified.html')
  }
} } } }`
/** `focusTrap.ts` of the old pages. */
const OLD_FILE = `/** Whether a control can take keyboard focus now (enabled, rendered and not hidden). */
export function isTabbable(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.matches(':disabled')) return false
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  if (getComputedStyle(element).visibility !== 'visible') return false
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    if (getComputedStyle(ancestor).display === 'none') return false
  }
  return true
}

/**
 * Moves focus to the next or previous focusable control inside a modal container, wrapping at
 * both ends. With no focusable control the container itself keeps focus.
 */
export function cycleFocus(container: HTMLElement, backwards: boolean): void {
  const controls = Array.from(
    container.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')
  ).filter(isTabbable)
  const currentIndex = controls.findIndex((control) => control === document.activeElement)
  const nextIndex = backwards
    ? currentIndex <= 0
      ? controls.length - 1
      : currentIndex - 1
    : (currentIndex + 1) % controls.length
  ;(controls[nextIndex] ?? container).focus()
}
`

/** A repository without the old interfaces, with everything that may stay. */
const SOURCE: Files = {
  'README.md': 'The AppKit interface was removed.',
  'docs/audits/old/prototype.html': '<!doctype html>AppKit',
  'package.json': JSON.stringify({
    scripts: { check: 'vitest run', 'test:native-fsat': 'node scripts/test-native-fsat.mjs' },
    dependencies: { react: '19.3.1' }
  }),
  'package-lock.json': JSON.stringify({ packages: { 'node_modules/react': {} } }),
  'electron.vite.config.ts': CONFIG,
  '.github/workflows/ci.yml': 'steps: [{ run: npm run check }]',
  'native/fsat/binding.cc': 'napi_value Init()',
  'src/renderer/unified.html': PAGE,
  'src/renderer/src/global.d.ts': 'export {}',
  'src/renderer/src/reading/PaperReadingContent.tsx': '<p className="rr-section-head reader-md-p">',
  'src/renderer/src/unified/main.tsx':
    'createRoot(root); refresh(); api.getLlmWikiStatuses(); <p className={`tr-row ${kind}`}>',
  'src/renderer/src/unified/styles/base.css':
    '/* .old */ .tr-row--primary:hover, .tml-prime { --tr-gap: 1.5px; margin: var(--tr-gap) }',
  'src/renderer/src/unified/boundaries.test.ts': "never('setTriageState'); never('lucide-react')",
  'src/renderer/src/unified/fonts/font.woff2': Buffer.from('\0font'),
  'src/preload/index.ts': 'export const api = { getSourceHealth }',
  'src/core/storage/researchRepository.ts': 'setTriageState() {} getDashboardSnapshot() {}',
  ...allowedNames(),
  'scripts/old-interfaces.mjs': "['appkit', 'THERSS_NATIVE_GLASS']",
  'src/core/architecture/oldInterfaces.test.ts': 'appkit'
}

describe('RM1 the list for the source', () => {
  const find = (changes: Files = {}, removed: string[] = []) => {
    const files: Files = { ...SOURCE, ...changes }
    for (const file of removed) delete files[file]
    write(folder, files)
    return findInSource(folder, Object.keys(files))
  }
  const reasons = (changes: Files, removed?: string[]) =>
    find(changes, removed).map(({ file, reason }) => `${file}: ${reason}`)

  it('passes a repository without the old interfaces', () => {
    expect(find()).toEqual([])
  })

  it.each([
    'src/main/appkit/anything.ts',
    ...['applicationMenu', 'auxiliaryWindows', 'interfaceRoute', 'nativeAppKitRuntime'].map(
      (name) => `src/main/${name}.ts`
    ),
    ...['nativeGlassRuntime', 'nativeGlassSession', 'recordWindowRouting'].map(
      (name) => `src/main/${name}.ts`
    ),
    'src/main/auxiliaryWindows.test.ts',
    ...['discoverRunProgress', 'nativeGlassSchema', 'sourceChoice', 'sourceHealth'].map(
      (name) => `src/shared/${name}.ts`
    ),
    ...['nativeGlass', 'contextMenu', 'appearance', 'analytics', 'localSearch'].map(
      (name) => `src/shared/${name}.ts`
    ),
    ...['readerDocument', 'readerGraphScene'].map((name) => `src/shared/${name}.ts`),
    'src/core/menus/contextMenu.ts',
    'src/core/appearance/systemAccent.ts',
    'src/core/integrations/llmWikiDaily.ts',
    'src/core/storage/analyticsRepository.ts',
    'src/core/storage/localSearchStore.ts',
    ...['build-native-appkit', 'build-native-glass', 'smoke-native-appkit'].map(
      (name) => `scripts/${name}.mjs`
    ),
    ...['smoke-native-surfaces', 'smoke-appkit-controls', 'appkit-controls-window'].map(
      (name) => `scripts/${name}.mjs`
    ),
    ...['native-smoke-options', 'native-smoke-diagnostics', 'smoke-reader-probes'].map(
      (name) => `scripts/${name}.mjs`
    ),
    ...['smoke-reader-probe-app', 'smoke-reader-probe-folders', 'smoke-reader-graph-hits'].map(
      (name) => `scripts/${name}.mjs`
    ),
    ...['saved-source-update-fixture', 'source-health-fixture'].map(
      (name) => `scripts/${name}.mjs`
    ),
    'scripts/appkit-controls-window.d.mts',
    'scripts/appkit-controls-page.html',
    'vitest.appkit.config.ts'
  ])('fails with the old file %s, whatever is in it', (file) => {
    expect(reasons({ [file]: '' })).toContain(`${file}: is a file of the old interfaces`)
  })

  it.each([
    ['src/renderer/index.html', 'is not in an allowed place'],
    ['src/renderer/src/App.tsx', 'is not in an allowed place'],
    ['src/renderer/src/styles/macos.css', 'is not in an allowed place'],
    ['native/appkit/bridge.mm', 'is not in an allowed place'],
    ['native/glass/bridge.mm', 'is not in an allowed place'],
    // The same things with new names and in new places.
    ['src/renderer/classic.html', 'is not in an allowed place'],
    ['src/renderer/src/classic/Main.tsx', 'is not in an allowed place'],
    ['src/renderer/src/unified/classic.html', 'is another page'],
    ['src/main/window.htm', 'is another page'],
    ['native/window/view.mm', 'is not in an allowed place'],
    ['src/main/window/view.mm', 'is other native code'],
    ['scripts/window.node', 'is other native code']
  ])('allows nothing else: %s', (file, reason) => {
    expect(reasons({ [file]: '' })).toContain(`${file}: ${reason}`)
  })

  it.each([
    ...['AppKit', 'native-glass', 'nativeGlassStatus', 'THERSS_UI', 'THERSS_NATIVE_GLASS'],
    ...['THERSS_NATIVE_SCREENSHOTS', 'native-host.html', 'therss-ui.node', 'therss-glass.node'],
    ...['chooseInterfaceRoute', 'native-ui.json', 'smoke:native', 'smoke:appkit', 'test:appkit']
  ])('fails with the name %s in each checked place', (name) => {
    for (const file of [
      'src/main/index.ts',
      'src/core/window.test.ts',
      'scripts/window.mjs',
      'e2e/window.spec.ts',
      'native/fsat/binding.cc',
      '.github/workflows/ci.yml',
      'playwright.config.ts'
    ]) {
      const found = find({ [file]: `first\n${name.toLowerCase()} last` })
      expect(new Set(found.map((finding) => finding.file))).toEqual(new Set([file]))
    }
  })

  it('has each of the 24 old methods, and finds them in the interface of the page', () => {
    expect(new Set(OLD_METHODS).size).toBe(24)
    for (const name of OLD_METHODS.filter((method) => method !== 'refresh'))
      for (const file of ['src/preload/index.ts', 'src/shared/api.ts'])
        expect(reasons({ [file]: `{ ${name}: 1 }` })).toEqual([`${file}: has the name ${name}`])
  })

  it('compares the name of a method as a whole word', () => {
    expect(find({ 'src/main/a.ts': 'getDashboardSnapshot(); getLlmWikiStatuses()' })).toEqual([])
    expect(reasons({ 'src/main/a.ts': 'getDashboard()' })).toHaveLength(1)
  })

  it.each([
    ['dependencies', { 'lucide-react': '1.75.0' }],
    ['devDependencies', { icons: 'npm:lucide-react@1.75.0' }]
  ])('fails with the old library in %s', (field, list) => {
    expect(reasons({ 'package.json': JSON.stringify({ [field]: list }) })).toEqual([
      'package.json: has the dependency lucide-react'
    ])
  })

  it('fails with the old library in the lock file', () => {
    const packages = { 'node_modules/icons': { name: 'lucide-react' } }
    expect(reasons({ 'package-lock.json': JSON.stringify({ packages }) })).toEqual([
      'package-lock.json: has the dependency lucide-react'
    ])
  })

  it.each([
    ['a second page', CONFIG.replace('unified:', "classic: resolve('src/a.html'),\n unified:")],
    ['another page', CONFIG.replace('unified.html', 'classic.html')],
    ['entries in another form', CONFIG.replace(/input: \{[^}]*\}/u, 'input: pages')],
    ['entries in two places', `${CONFIG}\n${CONFIG}`],
    ['no entry, so the default page', CONFIG.replace(/input: \{[^}]*\}/u, '')]
  ])('fails when the build has %s', (_name, config) => {
    expect(reasons({ 'electron.vite.config.ts': config })).toEqual([
      expect.stringMatching(/^electron\.vite\.config\.ts: has other page entries/u)
    ])
  })

  it('fails when the files that it reads are missing', () => {
    const needed = ['src/renderer/unified.html', 'electron.vite.config.ts', 'package.json']
    expect(reasons({}, needed)).toEqual(needed.map((file) => `${file}: is missing`))
  })

  it('allows an exception only in its files, in its form and as many times as it is written', () => {
    const file = 'src/main/startOrder.test.ts'
    const own = allowedNames()[file]!
    for (const text of ["import '../appkit/host'", 'AppKit', 'THERSS_UI_MODE', 'native-ui.json'])
      expect(reasons({ [file]: `${own}\n${text}` })).toHaveLength(1)
    expect(reasons({ [file]: `${own}\n'--appkit'` })).toEqual([`${file}: has the name appkit`])
    expect(reasons({ [file]: `${own}\nTHERSS_UI` })).toEqual([
      expect.stringMatching(/has the allowed name THERSS_UI \d+ times and not \d+$/u)
    ])
    expect(reasons({ 'src/main/other.test.ts': own })).toEqual([
      'src/main/other.test.ts: has the name appkit',
      'src/main/other.test.ts: has the name THERSS_UI'
    ])
  })

  it('has a purpose for each exception, and fails when one is not used any more', () => {
    for (const { name, counts, reason } of EXCEPTIONS) {
      expect(reason).not.toBe('')
      for (const [file, count] of Object.entries(counts))
        expect(reasons({ [file]: '' })).toContain(
          `${file}: has the allowed name ${name} 0 times and not ${count}`
        )
    }
    expect(reasons({}, ['src/main/libraryAccess.ts'])).toEqual([
      'src/main/libraryAccess.ts: is missing, but may have the name native-ui.json'
    ])
  })

  it.each(['saveDiscoverResult', 'saveModelProvider', 'saveLlmWikiVaultPath', 'refresh'])(
    'keeps the method %s of the storage, and finds a call of the old page beside it',
    (name) => {
      for (const file of ['scripts/evaluate-discovery.ts', 'src/main/readerWiring.ts']) {
        const kept = `repository.${name}(value); this.#store.${name}(value)`
        expect(find({ [file]: kept })).toEqual([])
        expect(reasons({ [file]: `${kept}\nwindow.therss.${name}(value)` })).toEqual([
          `${file}: has the name therss.${name}`
        ])
        expect(reasons({ [file]: `${kept}\nhandle(IPC_CHANNELS.${name}, run)` })).toHaveLength(1)
      }
    }
  )

  it.each([
    ...['window.therss.getReaderState()', 'window.therss!.getReaderState()'],
    ...['api?.getReaderState()', 'api\n  .getReaderState()', 'api\n  ?.\n  getReaderState()'],
    ...["api['getReaderState']()", 'api?.["getReaderState"]()', 'api[\n`getReaderState`\n]()'],
    ...["window['therss'].getReaderState()", "IPC_CHANNELS['getReaderState']"],
    ...['const { getReaderState } = window.therss', 'const { getReaderState } = api!\nrun()'],
    ...[
      'const {\n  a,\n  getReaderState: read\n} = api',
      '({ getReaderState } = globalThis.therss)',
      'const { getReaderState }: TheRssApi = window.therss'
    ]
  ])('finds the use of the interface of the page in the form %j', (use) => {
    const file = 'src/main/readerService.ts'
    const kept = 'options.repository.getReaderState(scope)'
    expect(reasons({ [file]: `${kept}\n${use}` })).toEqual([
      `${file}: has the name therss.getReaderState`
    ])
  })

  it.each([
    ...["repository['getReaderState']()", 'repository\n  ?.getReaderState()', 'getReaderState()'],
    ...['const { getReaderState } = repository', 'const { getReaderState } = api.library'],
    ...['const { a } = api; repository.getReaderState()', "api['getReaderStates']()"],
    ...['const { getReaderState } = apiOf(repository)', 'myapi.getReaderState()']
  ])('keeps the use of another object in the form %j', (use) => {
    expect(find({ 'src/main/readerService.ts': use })).toEqual([])
  })

  it.each([
    ...['triage:set', 'dashboard:refresh', 'reader:get-state', 'appearance:system-accent-changed'],
    ...['llm-wiki-library:status', 'settings:set-dirty']
  ])('finds the old channel %s, but not a longer name', (name) => {
    expect(reasons({ 'src/main/a.ts': `handle('${name}', run)` })).toEqual([
      `src/main/a.ts: has the name ${name}`
    ])
    expect(find({ 'src/main/a.ts': `handle('${name}-batch', run)` })).toEqual([])
  })

  it('keeps the reads and writes of the report service, and finds a call of the page beside', () => {
    const file = 'src/main/readerService.ts'
    const kept =
      'options.repository.getReaderState(scope); options.repository.updateReaderState(scope, change)'
    expect(find({ [file]: kept })).toEqual([])
    for (const name of ['getReaderState', 'updateReaderState'])
      expect(reasons({ [file]: `${kept}\nwindow.therss.${name}()` })).toEqual([
        `${file}: has the name therss.${name}`
      ])
  })

  it('reads what git ignores in the folders of the build, and nothing ignored elsewhere', () => {
    const file = 'src/renderer/src/unified/data/outside.ts'
    write(folder, {
      '.gitignore': 'data/\n',
      [file]: OLD_FILE,
      'native/data/outside.ts': OLD_FILE,
      'scripts/data/outside.mjs': OLD_FILE,
      'data/private.txt': 'private',
      'src/data/.DS_Store': ''
    })
    execFileSync('git', ['init', '--quiet'], { cwd: folder })
    const files = repositoryFiles(folder)
    expect(files.sort()).toEqual([
      '.gitignore',
      'native/data/outside.ts',
      'scripts/data/outside.mjs',
      file
    ])
    expect(findInSource(folder, files)).toContainEqual({
      file,
      reason: 'has the content of src/renderer/src/focusTrap.ts'
    })
  })

  it('finds an old component with a new name that holds none of the names', () => {
    const file = 'src/renderer/src/unified/app/SplitRow.tsx'
    // From `ResizableSplitPane.tsx`.
    const text = `<div
      className={\`resizable-split-pane \${className}\`}
      style={{ '--split-before-width': width }}
    ><div className="split-pane-divider" /></div>`
    expect(reasons({ [file]: text })).toEqual([
      `${file}: has the class resizable-split-pane`,
      `${file}: has the class split-pane-divider`,
      `${file}: has the style property --split-before-width`
    ])
  })

  it('finds an old style with a new name that holds none of the names', () => {
    const file = 'src/renderer/src/unified/styles/rows.css'
    // From `styles/reader-article.css`.
    const text = '.rr-reader-shell,\n.rr-setup-pane { background: var(--r-bg-app); }'
    expect(reasons({ [file]: text })).toEqual([
      `${file}: has the class rr-reader-shell`,
      `${file}: has the class rr-setup-pane`,
      `${file}: has the style property --r-bg-app`
    ])
  })

  it.each([
    'src/renderer/src/unified/app/outside.ts',
    'src/main/outside.ts',
    'scripts/outside.mjs',
    'playwright.config.ts'
  ])('finds the content of a deleted file as %s, also with other import paths', (file) => {
    expect(reasons({ [file]: OLD_FILE })).toEqual([
      `${file}: has the content of src/renderer/src/focusTrap.ts`
    ])
    expect(digestOf("import a from './a'\n  run(a)")).toBe(
      digestOf("import a from '../../b/a'\nrun( a )")
    )
    expect(digestOf("import a from './a'\nrun(a)")).not.toBe(digestOf("import a from 'a'\nrun(a)"))
  })

  it.each([
    ['another script', PAGE.replace('/src/unified/main.tsx', '/src/unified/classic.tsx')],
    ['a second script', `${PAGE}<script src="/src/unified/classic.tsx"></script>`],
    ['no script', '<!doctype html>']
  ])('fails when the page has %s', (_name, page) => {
    expect(reasons({ 'src/renderer/unified.html': page })).toEqual([
      'src/renderer/unified.html: has other scripts than /src/unified/main.tsx'
    ])
  })

  it('fails with a second place that draws into the page, and with the marks of old pages', () => {
    const main = 'src/renderer/src/unified/main.tsx'
    const other = 'src/renderer/src/unified/app/start.tsx'
    expect(reasons({ [main]: 'createRoot(a); createRoot(b)' })).toHaveLength(1)
    expect(reasons({ [other]: 'createRoot(a)' })).toEqual([
      `${other}: draws into the page at another place`
    ])
    expect(reasons({ [other]: '<main data-view="today" data-native-surface>' })).toHaveLength(2)
  })
})

describe('RM2 the list for a package', () => {
  const MACH_O = Buffer.from('cffaedfe0c000001', 'hex')
  const ARCHIVE: Files = {
    'package.json': JSON.stringify({ name: 'therss', dependencies: { react: '19.3.1' } }),
    'out/main/index.js':
      "const files = ['native-ui.json']; repository.setTriageState(); import('./runtime-a1.js')",
    'out/main/runtime-a1.js': 'trial()',
    'out/preload/index.cjs': 'exports.api = { getSourceHealth }',
    'out/renderer/unified.html':
      '<!doctype html><script type="module" src="./assets/unified.js"></script>' +
      '<link rel="stylesheet" href="./assets/unified.css">',
    'out/renderer/assets/unified.js':
      'import "./shared.js"; client.createRoot(root); ({ className: "tr-row mord" })',
    'out/renderer/assets/shared.js': '({ className: `reader-markdown ${kind}` })',
    'out/renderer/assets/unified.css':
      ".tr-row { --tr-a: 1 } @font-face { src: url('./font.woff2') }",
    'out/renderer/assets/font.woff2': Buffer.from('\0font'),
    'out/mcp/stdio.js': 'serve()',
    'out/native-fsat/therss-fsat.node': MACH_O,
    'out/native-fsat/manifest.json': '{}',
    'node_modules/better-sqlite3/prebuilds/darwin-arm64.node': MACH_O,
    'node_modules/react/index.js': 'react()'
  }
  const RESOURCES: Files = {
    'icon.icns': 'icns',
    'en.lproj/locale.pak': '',
    'licenses/README.md': 'Licenses'
  }

  /** Puts `archive` in the archive, and the native modules in the unpacked folder, as the build. */
  async function find(archive: Files = {}, resources: Files = {}, removed: string[] = []) {
    const files: Files = { ...ARCHIVE, ...archive }
    for (const file of removed) delete files[file]
    write(join(folder, 'files'), files)
    const own = join(folder, 'TheRSS.app/Contents/Resources')
    write(own, { ...RESOURCES, ...resources })
    const archiveFile = join(own, 'app.asar')
    const options = { unpack: '**/*.node' }
    // The promise gives a stream that can still be writing.
    await finished(await createPackageWithOptions(join(folder, 'files'), archiveFile, options))
    return findInPackage(join(folder, 'TheRSS.app')).map(({ file, reason }) => `${file}: ${reason}`)
  }

  it('passes a package without the old interfaces', async () => {
    expect(await find()).toEqual([])
  })

  it.each<[string, string | Buffer, string]>([
    ['out/native-glass/manifest.json', '{}', 'is not in an allowed folder'],
    ['out/renderer/native-host.html', '', 'is another page'],
    ['out/renderer/index.html', '', 'is another page'],
    ['node_modules/lucide-react/index.js', '', 'is a file of lucide-react'],
    ['out/renderer/assets/icons.js', '/** lucide-react v1 */', 'has the name lucide-react'],
    ['package.json', '{"dependencies":{"lucide-react":"1"}}', 'has the name lucide-react'],
    // The same things with new names and in new places.
    ['out/classic/index.js', '', 'is not in an allowed folder'],
    ['out/index.js', '', 'is not in an allowed folder'],
    ['out/renderer/classic.html', '', 'is another page'],
    ['out/renderer/assets/classic.txt', '<!-- a -->\n<!DOCTYPE html>', 'is another page'],
    ['node_modules/classic/index.html', '', 'is another page'],
    ['node_modules/better-sqlite3/window.dylib', '', 'is another native module'],
    ['node_modules/classic/focus.js', OLD_FILE, 'has the content of src/renderer/src/focusTrap.ts'],
    ['node_modules/better-sqlite3/prebuilds/data', MACH_O, 'is another native module'],
    // Files that stay from an older build, and copies with new names.
    ['out/renderer/assets/classic-b2.js', 'start()', 'is not used by the application'],
    ['out/main/window.mjs', 'start()', 'is not used by the application'],
    ['out/renderer/assets/picture.png', 'png', 'is not used by the application'],
    ['out/renderer/assets/backup.css', '.rr-setup-pane { top: 0 }', 'has the class rr-setup-pane'],
    ['out/renderer/assets/rows.js', 'n = { className: "signal-row" }', 'has the class signal-row'],
    ['out/main/focus.js', OLD_FILE, 'has the content of src/renderer/src/focusTrap.ts'],
    ['classic/start.js', '', 'is not in an allowed folder']
  ])('fails with %s', async (file, content, reason) => {
    expect(await find({ [file]: content })).toContain(`app.asar/${file}: ${reason}`)
  })

  it.each([
    ['out/native-appkit/therss-ui.node', 'app.asar.unpacked'],
    ['out/native-glass/therss-glass.node', 'app.asar.unpacked'],
    ['node_modules/classic/window.node', 'app.asar.unpacked'],
    ['node_modules/better-sqlite3/prebuilds/window.node', 'app.asar.unpacked'],
    ['node_modules/better-sqlite3/build/Release/window.node', 'app.asar.unpacked'],
    ['out/native-fsat/window.node', 'app.asar.unpacked'],
    ['out/main/window.dat', 'app.asar']
  ])('allows only one native module of its own: %s', async (file, place) => {
    expect(await find({ [file]: MACH_O })).toContain(`${place}/${file}: is another native module`)
  })

  it('finds what is used too: an old chunk, an old style and a second place to draw', async () => {
    const found = await find({
      'out/renderer/assets/shared.js': 'import("./classic.js")',
      'out/renderer/assets/classic.js': 'n = { className: "app-shell" }; client.createRoot(other)'
    })
    expect(found).toEqual([
      'app.asar/out/renderer/assets/classic.js: has the class app-shell',
      ...['classic', 'unified'].map(
        (name) =>
          `app.asar/out/renderer/assets/${name}.js: is one of several that draw into the page`
      )
    ])
  })

  it('fails when the page starts a second script', async () => {
    const file = 'out/renderer/unified.html'
    const page = `${String(ARCHIVE[file])}<script src="./assets/shared.js"></script>`
    expect(await find({ [file]: page })).toEqual([`app.asar/${file}: has other scripts than one`])
  })

  it.each([
    ...['appkit', 'native-glass', 'nativeGlass', 'THERSS_UI', 'THERSS_NATIVE_GLASS'],
    ...['THERSS_NATIVE_SCREENSHOTS', 'native-host', 'therss-ui.node', 'therss-glass.node'],
    ...['InterfaceRoute', 'getDashboard', 'getLlmWikiStatus']
  ])('fails with the name %s in the code', async (name) => {
    const files = [
      'out/main/index.js',
      'out/mcp/stdio.js',
      'out/renderer/assets/unified.js',
      'out/renderer/assets/unified.css',
      'out/renderer/unified.html'
    ]
    const found = await find(
      Object.fromEntries(files.map((file) => [file, `${String(ARCHIVE[file])}\n/* a ${name} b */`]))
    )
    expect(found.sort()).toEqual(
      files.map((file) => `app.asar/${file}: has the name ${name}`).sort()
    )
  })

  it('fails when the code cannot be read, as in an archive that is cut off', async () => {
    expect(await find({ 'out/mcp/stdio.js': Buffer.alloc(8) })).toEqual([
      'app.asar/out/mcp/stdio.js: cannot be read as text'
    ])
  })

  it.each(["api['setTriageState']()", 'const { setTriageState: save } = window.therss;'])(
    'finds the use of the interface of the page in the code of the main process: %s',
    async (use) => {
      const file = 'out/main/runtime-a1.js'
      expect(await find({ [file]: `store.setTriageState(); ${use}` })).toEqual([
        `app.asar/${file}: has the name therss.setTriageState`
      ])
    }
  )

  it('allows the old file of the user one time in all the code of the main process', async () => {
    const reason = 'is a part of 2 uses of native-ui.json, and one is allowed'
    const [index, runtime] = ['out/main/index.js', 'out/main/runtime-a1.js'] as const
    expect(await find({ [runtime]: "read('native-ui.json')" })).toEqual(
      [index, runtime].map((file) => `app.asar/${file}: ${reason}`)
    )
    const twice = `${String(ARCHIVE[index])}; read('native-ui.json')`
    expect(await find({ [index]: twice, [runtime]: '' })).toEqual([`app.asar/${index}: ${reason}`])
    expect(
      await find({ [index]: ARCHIVE[index]!, 'out/preload/index.cjs': 'native-ui.json' })
    ).toEqual(['app.asar/out/preload/index.cjs: has the name native-ui.json'])
  })

  it('fails with a method that stays in the storage only where the page can call it', async () => {
    const text = 'store.setTriageState()'
    expect(await find({ 'out/mcp/stdio.js': text, 'out/preload/index.cjs': text })).toEqual([
      'app.asar/out/preload/index.cjs: has the name setTriageState'
    ])
    const old = `${text}; ipcMain.handle(IPC_CHANNELS$1.setTriageState, run); use('triage:set')`
    expect(await find({ 'out/mcp/stdio.js': old, 'out/preload/index.cjs': '' })).toEqual([
      'app.asar/out/mcp/stdio.js: has the name triage:set',
      'app.asar/out/mcp/stdio.js: has the name therss.setTriageState'
    ])
  })

  it.each<[string, string | Buffer, string]>([
    ['app.asar.unpacked/out/native-appkit/other.node', MACH_O, 'is another native module'],
    ['app.asar.unpacked/out/classic/readme.txt', '', 'is not in an allowed folder'],
    [
      'app.asar.unpacked/node_modules/classic/focus.js',
      OLD_FILE,
      'has the content of src/renderer/src/focusTrap.ts'
    ],
    [
      'app.asar.unpacked/node_modules/better-sqlite3/prebuilds/window.node',
      MACH_O,
      'is another native module'
    ],
    ['app.asar.unpacked/out/renderer/classic.html', '', 'is another page'],
    ['app.asar.unpacked/out/renderer/assets/unified.js', 'start()', 'is there two times'],
    ['app.asar.unpacked/out/main/copy.js', 'start()', 'is not used by the application']
  ])('reads the unpacked folder itself: %s', async (file, content, reason) => {
    expect(await find({}, { [file]: content })).toContain(`${file}: ${reason}`)
  })

  it.each<[string, string | Buffer, string]>([
    ['classic.html', '', 'is another page'],
    ['classic.js', '', 'is not an allowed resource'],
    ['licenses/copy.txt', OLD_FILE, 'has the content of src/renderer/src/focusTrap.ts'],
    ['licenses/classic.txt', '<html>', 'is another page'],
    ['window.node', '', 'is another native module'],
    ['licenses/window', MACH_O, 'is another native module'],
    ['classic.asar', '', 'is another native module']
  ])('fails with %s beside the archive', async (file, content, reason) => {
    expect(await find({}, { [file]: content })).toContain(`${file}: ${reason}`)
  })

  it('passes the licenses of Electron beside the archive, and only with their exact content', async () => {
    const original = (name: string) => readFileSync(join(ROOT, 'node_modules/electron/dist', name))
    const licenses = {
      'LICENSE.electron.txt': original('LICENSE'),
      'LICENSES.chromium.html': original('LICENSES.chromium.html')
    }
    expect(await find({}, licenses)).toEqual([])
    expect(
      await find({}, { 'LICENSE.electron.txt': 'other', 'LICENSES.chromium.html': '<html>' })
    ).toEqual([
      'LICENSE.electron.txt: is not an allowed resource',
      'LICENSES.chromium.html: is not an allowed resource',
      'LICENSES.chromium.html: is another page'
    ])
    expect(await find({}, { 'classic.html': licenses['LICENSES.chromium.html'] })).toContain(
      'classic.html: is another page'
    )
    for (const place of ['sub', 'licenses'])
      for (const [name, content] of Object.entries(licenses))
        expect(await find({}, { [`${place}/${name}`]: content })).toContain(
          `${place}/${name}: is not an allowed resource`
        )
  })

  it.each(['out/renderer/unified.html', 'out/native-fsat/therss-fsat.node'])(
    'fails without %s, because then it did not read the right package',
    async (file) => {
      expect(await find({}, {}, [file])).toContain(`app.asar/${file}: is missing`)
    }
  )
})

describe('the check of this repository', () => {
  const found = () => findInSource(ROOT, repositoryFiles(ROOT))

  it.skipIf(!IS_ENFORCED)('RM1 finds nothing of the old interfaces', () => {
    expect(found()).toEqual([])
  })

  it.skipIf(IS_ENFORCED)('is not enforced, and must be as soon as it finds nothing', () => {
    expect(found().length).toBeGreaterThan(0)
  })

  it('allows exactly the native modules that the installed better-sqlite3 has', () => {
    const files = readdirSync(join(ROOT, 'node_modules/better-sqlite3'), { recursive: true })
    const modules = files.map(String).filter((file) => file.endsWith('.node'))
    expect(modules.map((file) => `node_modules/better-sqlite3/${file}`).sort()).toEqual(
      [...DEPENDENCY_MODULES].sort()
    )
  })

  it('runs alone with a parameter, and then also fails while it is not enforced', () => {
    const run = (...options: string[]) => {
      try {
        const script = join(ROOT, 'scripts/old-interfaces.mjs')
        return [0, execFileSync(process.execPath, [script, ...options], { encoding: 'utf8' })]
      } catch (error) {
        const { status, stdout } = error as { status: number; stdout: string }
        return [status, stdout]
      }
    }
    const isClean = found().length === 0
    expect(run('--report')).toEqual([
      isClean ? 0 : 1,
      expect.stringContaining(`The list is ${IS_ENFORCED ? '' : 'NOT '}enforced`)
    ])
    expect(run()).toEqual([2, expect.stringContaining('--report')])
  })
})
