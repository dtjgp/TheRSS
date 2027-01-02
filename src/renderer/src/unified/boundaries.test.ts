import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const UNIFIED = 'src/renderer/src/unified'
const RENDERER = 'src/renderer/src'

const filesOf = (directory: string): string[] =>
  readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
const isCode = (file: string) => /\.tsx?$/u.test(file)
const isTest = (file: string) => /\.(?:test|testSupport)\.tsx?$/u.test(file)

/** Every static, side-effect and dynamic import, re-export and URL of a stylesheet. */
const importsOf = (source: string): string[] =>
  [
    ...source.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|url\(\s*|@import\s+)['"]([^'"]+)['"]/gu
    )
  ].map((match) => match[1]!)

const PACKAGES = new Set([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom/client'
])
const TEST_PACKAGE = /^(?:vitest|@testing-library\/[a-z-]+)$/u
const FILES = new Set(['assets/brand/therss-icon-r.svg'])

/** The formula library has one entrance, which checks everything that it returns. */
const FORMULA_LIBRARY = 'temml'
const FORMULA_FILE = `${UNIFIED}/formula/typesetFormula.ts`

/** Tests put a stand-in in the place of the library. */
const isFormulaTest = (file: string) => file.startsWith(`${UNIFIED}/formula/`) && isTest(file)

/** One test reads the texts of the interface with the parser of the compiler. */
const TEXT_TEST = `${UNIFIED}/copy/chinese.test.ts`

function allowed(file: string, target: string): boolean {
  if (target === 'typescript') return file === TEXT_TEST
  if (target === FORMULA_LIBRARY) return file === FORMULA_FILE || isFormulaTest(file)
  if (!target.startsWith('.')) {
    if (PACKAGES.has(target)) return true
    const node = target.startsWith('node:') || builtinModules.includes(target)
    return isTest(file) && (TEST_PACKAGE.test(target) || node)
  }
  const path = relative(ROOT, resolve(ROOT, dirname(file), target))
  return (
    FILES.has(path) ||
    [UNIFIED, `${RENDERER}/reading`, 'src/shared'].some((directory) =>
      path.startsWith(`${directory}/`)
    )
  )
}

const unified = filesOf(UNIFIED).filter((file) => isCode(file) || file.endsWith('.css'))
const product = unified.filter((file) => !isTest(file))

describe('import boundary', () => {
  it('finds the imports it has to judge', () => {
    expect(importsOf(read(`${UNIFIED}/main.tsx`))).toEqual(
      expect.arrayContaining(['react', 'react-dom/client', './UnifiedApp', './styles/base.css'])
    )
    expect(allowed(`${UNIFIED}/main.tsx`, '../App')).toBe(false)
    expect(allowed(`${UNIFIED}/main.tsx`, '../styles.css')).toBe(false)
    expect(allowed(`${UNIFIED}/main.tsx`, 'lucide-react')).toBe(false)
    expect(allowed(`${UNIFIED}/main.tsx`, 'vitest')).toBe(false)
    expect(allowed(`${UNIFIED}/main.tsx`, 'temml')).toBe(false)
    expect(allowed(`${UNIFIED}/main.tsx`, 'typescript')).toBe(false)
    expect(importsOf(read(FORMULA_FILE))).toEqual([FORMULA_LIBRARY])
    expect(allowed(`${UNIFIED}/main.tsx`, 'node:fs')).toBe(false)
  })

  it.each(unified)('%s imports only what the contract allows', (file) => {
    expect(importsOf(read(file)).filter((target) => !allowed(file, target))).toEqual([])
  })

  it('keeps the formula library out of all other code', () => {
    const users = filesOf('src').filter(
      (file) => isCode(file) && importsOf(read(file)).some((target) => target.startsWith('temml'))
    )
    expect(users.filter((file) => !isFormulaTest(file))).toEqual([FORMULA_FILE])
  })

  it('is not imported by code outside it', () => {
    const others = filesOf('src').filter((file) => isCode(file) && !file.startsWith(`${UNIFIED}/`))
    expect(others.length).toBeGreaterThan(100)
    for (const file of others) {
      const paths = importsOf(read(file)).filter((target) => target.startsWith('.'))
      const inside = paths.filter((target) =>
        `${relative(ROOT, resolve(ROOT, dirname(file), target))}/`.startsWith(`${UNIFIED}/`)
      )
      expect(inside, file).toEqual([])
    }
  })

  it('is the only page of the renderer', () => {
    const pages = filesOf('src/renderer').filter((file) => file.endsWith('.html'))
    expect(pages).toEqual(['src/renderer/unified.html'])
    const outside = filesOf('src/renderer').filter(
      (file) =>
        ![UNIFIED, `${RENDERER}/reading`].some((directory) => file.startsWith(`${directory}/`))
    )
    expect(outside.sort()).toEqual([`${RENDERER}/global.d.ts`, 'src/renderer/unified.html'])
  })
})

describe('content rules', () => {
  it.each(product)('%s has no raw HTML, network address or browser storage', (file) => {
    expect(read(file)).not.toMatch(/dangerouslySetInnerHTML|innerHTML|https?:|localStorage/u)
  })

  it.each(['updateReaderState', 'saveDiscoverResult', 'setTriageState'])(
    'has no old write %s, because the library is the only place of marks and notes',
    (name) => {
      const files = ['src/shared/api.ts', 'src/preload/index.ts', ...product]
      expect(files.filter((file) => read(file).includes(name))).toEqual([])
    }
  )

  it('keeps Chinese text in the Chinese copy modules only (LA9)', () => {
    const elsewhere = product.filter(
      (file) => !/\/unified\/copy\/zh\/[^/]+\.ts$/u.test(file) && /\p{Script=Han}/u.test(read(file))
    )
    expect(elsewhere).toEqual([])
  })

  it('takes the name of a source from one place', () => {
    // The search of the sources page also finds the name as the catalog writes it.
    expect(product.filter((file) => read(file).includes('sourceDisplayName')).sort()).toEqual([
      `${UNIFIED}/copy/zh/sourceNames.ts`,
      `${UNIFIED}/settings/sources/SourcesSettings.tsx`
    ])
  })

  it('has exactly this content security policy', () => {
    const page = read('src/renderer/unified.html')
    const policies = [...page.matchAll(/Content-Security-Policy"\s+content="([^"]+)"/gu)]
    expect(policies.map((match) => match[1]!.split(';').map((rule) => rule.trim()))).toEqual([
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'"
      ]
    ])
    expect(page).toContain('<html lang="zh-CN">')
  })
})
