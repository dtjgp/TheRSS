import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * Z1: no component of the unified interface has a text of its own, and no Chinese text has English
 * words, except the names below. This reads the source, so it also finds texts of states that no
 * other test opens. The English texts in `copy/en/` are not read here; step M5-0d checks them.
 */

const UNIFIED = join(process.cwd(), 'src/renderer/src/unified')

/** Names of products, files, formats and commands. They are written in the same way in Chinese. */
const NAMES = [
  ...['TheRSS', 'Obsidian', 'arXiv', 'GitHub', 'Hugging Face', 'OpenAI', 'Anthropic', 'Mac'],
  ...['Codex', 'Claude Code', 'MCP', 'AI', '6G'],
  ...['PDF', 'JSON', 'Markdown', 'KB', 'MB', 'https', 'http'],
  // A folder of the wiki.
  'Inbox',
  ...['AGENTS.md', '_schema.md', 'raw/paper_records', 'Literature/Paper_Notes'],
  'THERSS_LLM_WIKI_PATH',
  '~/Library/Application Support/therss-unified-test',
  '~/Library/Application Support/therss',
  ...['list_today_items', 'get_item', 'get_analysis_context'],
  'npm run build:mcp',
  'codex mcp add therss -- node <源代码文件夹>/out/mcp/stdio.js',
  'claude mcp add --transport stdio --scope user therss -- node <源代码文件夹>/out/mcp/stdio.js'
].sort((one, other) => other.length - one.length)
/** ⌘ and the letter of the key, as the menu of the system writes them. */
const KEYS = /⌘ ?[A-Z]/gu
/** A part of a longer word is not a name. */
const NAME = new RegExp(
  NAMES.map(
    (name) => `(?<![A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![A-Za-z])`
  ).join('|'),
  'gu'
)
/** The page of the old interface, only where a sentence tells about its old records. */
const OLD_TODAY = /(?<=旧版?[ “]?)Today(?=[ ”]?(?:功能|的数据))/gu
const hasEnglish = (text: string): boolean =>
  /[A-Za-z]/u.test(text.replace(KEYS, '').replace(OLD_TODAY, '').replace(NAME, ''))

const isText = (node: ts.Node): node is ts.LiteralLikeNode =>
  ts.isStringLiteralLike(node) ||
  ts.isTemplateHead(node) ||
  ts.isTemplateMiddleOrTemplateTail(node) ||
  ts.isJsxText(node)

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.InKeyword
])
const AND = ts.SyntaxKind.AmpersandAmpersandToken
/** Code that uses a string and never returns it: a type, a key, a comparison, a pattern, a locale. */
function isInternal(node: ts.Node): boolean {
  if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    return true
  if (ts.isTaggedTemplateExpression(node)) return true
  const { parent } = node
  if (ts.isPropertyAssignment(parent)) return parent.name === node
  if (ts.isCaseClause(parent)) return parent.expression === node
  if (ts.isBinaryExpression(parent)) return COMPARISONS.has(parent.operatorToken.kind)
  if (ts.isNewExpression(parent)) return /^(?:RegExp|Intl\.\w+)$/u.test(parent.expression.getText())
  return ts.isCallExpression(parent) && parent.expression.getText().endsWith('.toLocaleString')
}

/**
 * The code beside the texts in the files that join them: the code of a language, the name that picks
 * a text (`words['late']`), and the names that stand after their pattern in a list.
 */
function isName(node: ts.Node): boolean {
  if (ts.isStringLiteral(node) && /^(?:zh|en|zh-CN)$/u.test(node.text)) return true
  const { parent } = node
  if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === node
  if (!ts.isArrayLiteralExpression(parent)) return false
  const [first] = parent.elements
  return (
    first !== undefined &&
    first !== node &&
    (ts.isRegularExpressionLiteral(first) ||
      (ts.isNewExpression(first) && first.expression.getText() === 'RegExp'))
  )
}

/** Attributes whose value a person reads or hears. */
const READ =
  /^(?:aria-(?:label|description|roledescription|valuetext|placeholder)|title|placeholder|alt|label|text|hint)$/u
/**
 * What a component does with its other attributes is not known here, so each one can be a text. Only
 * these are names for the code: of an icon, a place, a choice, a group or an item.
 */
const CODE = new Set([
  ...['id', 'key', 'className', 'aria-hidden', 'role', 'icon', 'kind', 'place', 'align', 'value'],
  ...['group', 'item', 'absent', 'initialTab', 'provenance', 'filter', 'shown', 'summaryId']
])
function isRead(attribute: ts.JsxAttribute): boolean {
  const name = attribute.name.getText()
  const tag = attribute.parent.parent.tagName.getText()
  if (READ.test(name) || isFieldText(attribute)) return true
  return /^[A-Z]/u.test(tag) && !CODE.has(name) && !(tag === 'Icon' && name === 'name')
}
/** The value of a native field stands in it as a text, unless the field hides it or has none. */
const NO_TEXT = /^(?:password|checkbox|radio|hidden|range|file|color)$/u
function isFieldText({ name, parent }: ts.JsxAttribute): boolean {
  if (name.getText() !== 'value') return false
  const tag = parent.parent.tagName.getText()
  if (tag !== 'input') return tag === 'textarea'
  const type = parent.properties.find(
    (one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText() === 'type'
  )?.initializer
  return !(type && ts.isStringLiteral(type) && NO_TEXT.test(type.text))
}
/** The name of a choice, wherever the list of the choices is made. */
const isOptionLabel = (node: ts.Node): node is ts.PropertyAssignment =>
  ts.isPropertyAssignment(node) && node.name.getText() === 'label'
/** What a scope says about a name: its declaration, or null when the scope does not have it. */
function declaredIn(scope: ts.Node, name: string): ts.Node | null {
  const has = (binding: ts.BindingName): boolean =>
    ts.isIdentifier(binding)
      ? binding.text === name
      : binding.elements.some((one) => ts.isBindingElement(one) && has(one.name))
  if (ts.isFunctionLike(scope)) return scope.parameters.find((one) => has(one.name)) ?? null
  if (!ts.isSourceFile(scope) && !ts.isBlock(scope)) return null
  for (const statement of scope.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const found = statement.declarationList.declarations.find((one) => has(one.name))
    if (found) return found
  }
  return null
}
/** The value of a constant of this file. A parameter with the same name hides it. */
function constantOf(name: ts.Identifier): ts.Expression | null {
  for (let scope: ts.Node = name.parent; scope; scope = scope.parent) {
    const found = declaredIn(scope, name.text)
    if (!found) continue
    if (!ts.isVariableDeclaration(found) || !ts.isIdentifier(found.name)) return null
    return found.parent.flags & ts.NodeFlags.Const ? (found.initializer ?? null) : null
  }
  return null
}
const withoutType = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
    ? withoutType(node.expression)
    : node
/** The text of a fixed index: `'failed'` or `0`. */
const fixedIndex = (index: ts.Node): string | null =>
  ts.isStringLiteralLike(index) || ts.isNumericLiteral(index) ? index.text : null
const keyOf = (name: ts.PropertyName): string | null =>
  ts.isIdentifier(name) ? name.text : fixedIndex(name)
/** The parts of a constant object or list that `HINTS.failed`, `HINTS[state]` or `LIST[0]` can be. */
function partsOf(
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  seen: ReadonlySet<ts.Node>
): readonly ts.Expression[] {
  const picked = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : fixedIndex(node.argumentExpression)
  // An index that is not fixed can pick every part.
  const isPicked = (key: string | null) => picked === null || key === picked
  return valuesOf(node.expression, seen).flatMap((whole) => {
    if (ts.isArrayLiteralExpression(whole))
      return whole.elements.filter((_part, place) => isPicked(String(place)))
    if (!ts.isObjectLiteralExpression(whole)) return []
    return whole.properties.flatMap((one) => {
      if (ts.isShorthandPropertyAssignment(one)) return isPicked(one.name.text) ? [one.name] : []
      return ts.isPropertyAssignment(one) && isPicked(keyOf(one.name)) ? [one.initializer] : []
    })
  })
}
/** An expression, or what the constants of this file say that it is. */
function valuesOf(
  written: ts.Expression,
  seen: ReadonlySet<ts.Node> = new Set()
): readonly ts.Expression[] {
  const node = withoutType(written)
  if (seen.has(node)) return []
  const next = new Set([...seen, node])
  if (ts.isIdentifier(node)) {
    const value = constantOf(node)
    return value ? valuesOf(value, next) : [node]
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
    return partsOf(node, next).flatMap((part) => valuesOf(part, next))
  return [node]
}
/** The expressions that become the text, without the conditions that choose them. */
function resultsOf(written: ts.Expression): readonly ts.Node[] {
  return valuesOf(written).flatMap((node) => {
    if (ts.isConditionalExpression(node))
      return [...resultsOf(node.whenTrue), ...resultsOf(node.whenFalse)]
    if (ts.isTemplateExpression(node))
      return [
        node.head,
        ...node.templateSpans.flatMap(({ expression, literal }) => [
          ...resultsOf(expression),
          literal
        ])
      ]
    // Before `&&` stands only the condition.
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === AND) return resultsOf(node.right)
    if (ts.isBinaryExpression(node) && !COMPARISONS.has(node.operatorToken.kind))
      return [...resultsOf(node.left), ...resultsOf(node.right)]
    return [node]
  })
}

/** The English texts of one file that can appear in the window, with their lines. */
function englishIn(name: string, source: string): readonly string[] {
  const file = ts.createSourceFile(
    ...([name, source, ts.ScriptTarget.Latest, true] as const),
    name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const isCopy = name.startsWith('copy/')
  const joinsTexts = isCopy && !name.startsWith('copy/zh/')
  const found: string[] = []
  const checked = new Set<ts.Node>()
  const check = (node: ts.Node) => {
    if (checked.has(node) || !isText(node) || !hasEnglish(node.text)) return
    checked.add(node)
    const { line } = file.getLineAndCharacterOfPosition(node.getStart())
    found.push(`${name}:${line + 1} ${node.text.trim()}`)
  }
  const visit = (node: ts.Node): void => {
    if (isInternal(node) || (joinsTexts && isName(node))) return
    if (isCopy || ts.isJsxText(node)) check(node)
    else if (isOptionLabel(node)) resultsOf(node.initializer).forEach(check)
    else if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'label')
      resultsOf(node.name).forEach(check)
    else if (ts.isJsxExpression(node) && node.expression) {
      if (!ts.isJsxAttribute(node.parent) || isRead(node.parent))
        resultsOf(node.expression).forEach(check)
    } else if (ts.isJsxAttribute(node) && isRead(node) && node.initializer) check(node.initializer)
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(file, visit)
  return found
}

const isEnglishCopy = (name: string): boolean => name.startsWith('copy/en/')
const files = readdirSync(UNIFIED, { recursive: true, encoding: 'utf8' }).filter(
  (name) =>
    /\.tsx?$/u.test(name) && !/\.(?:test|testSupport)\.tsx?$/u.test(name) && !isEnglishCopy(name)
)

describe('the words of the interface (Z1)', () => {
  it('finds English texts where it has to look for them', () => {
    const page = `const SIZES = [{ value: 'big', label: 'Big' }]
      const Page = () => (
      <p title="Close" className="tr-page">
        <SettingRow name="Theme" text={isDark ? 'Dark' : copy.light} group="wiki" />
        Loading
        {isOpen ? 'Open' : copy.closed}
        {state === 'failed' && <b aria-label={\`Retry \${name}\`}>{copy.retry}</b>}
        <Icon name="check" />
        <IconButton icon="close" label={copy.close} />
        <Select label={copy.theme} options={THEMES.map((value) => ({ value, label: 'Blue' }))} />
        <Select options={[{ value: 'dark', label: isNew ? 'New' : copy.old, icon: 'moon' }]} />
        <input type="search" value="Find" onChange={change} />
        <input value={isEmpty ? 'Empty' : text} />
        <textarea value="Area" />
        <input type="password" value="masked" />
        <input type="checkbox" value="choice" />
        <option value="light">{copy.light}</option>
      </p>)`
    expect(englishIn('Page.tsx', page).map((line) => line.replace(/^\S+ /u, ''))).toEqual([
      ...['Big', 'Close', 'Theme', 'Dark', 'Loading', 'Open', 'Retry'],
      ...['Blue', 'New', 'Find', 'Empty', 'Area']
    ])
    const copy = `export const copy = {
      'not-found': 'Not found',
      busy: '另一个 TheRSS 正在使用数据库',
      folder: 'TheRSSes',
      text: (kind: 'a' | 'b') => (kind === 'a' ? \`\${kind} of 3\` : '⌘W')
    }`
    expect(englishIn('copy/zh/page.ts', copy).map((line) => line.replace(/^\S+ /u, ''))).toEqual([
      ...['Not found', 'TheRSSes', 'of 3']
    ])
  })

  it('finds them in the files that join the texts of the two languages, too (R1-05)', () => {
    const joined = `import { live } from './language'
      export * from './constants'
      export { FOLDER_VARIABLE } from './constants'
      export const { pageCopy } = live(zh, en)
      const NAMES = [[/^Title matches “(.+)”$/u, 'title']]
      const toggle = 'Toggle navigation'
      export const labels = { close: 'Close', ofPage: () => \`Page \${toggle}\` }
      export const sentence = (words) => words[NAMES[0]?.[1] ?? 'unknown']
      let language = 'zh'
      document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'`
    for (const name of ['copy/clock.ts', 'copy/newPage.ts'])
      expect(englishIn(name, joined).map((line) => line.replace(/^\S+ /u, ''))).toEqual([
        ...['Toggle navigation', 'Close', 'Page']
      ])
  })

  it('follows a name to the constant of the same file (review R1-04)', () => {
    const page = `const failureHint = 'Reload research background'
      const HINTS = { failed: 'Failed hint', done: copy.done, other: 'Other hint' }
      const LIST = ['First', 'Second'] as const
      const again = failureHint
      const size = 'Outer size'
      const label = 'Short label'
      const unused = 'Never shown'
      const mode = 'dark mode'
      const own = own2
      const own2 = own
      function Page({ phase, given }) {
        const size = isBig ? 'Big size' : copy.small
        const given2 = given
        return (
          <p title={failureHint} className={mode}>
            {phase === 'failed' && HINTS.failed}
            <i aria-label={HINTS[phase]}>{LIST[0]}</i>
            <b title={size}>{again}{own}{given2}</b>
            <Select options={[{ value: 'one', label }]} />
            {isOpen ? \`Now \${failureHint}\` : null}
          </p>
        )
      }
      const Other = ({ failureHint }) => <p title={failureHint}>{copy.title}</p>`
    expect(englishIn('Page.tsx', page).map((line) => line.replace(/^\S+ /u, ''))).toEqual([
      ...['Reload research background', 'Failed hint', 'Other hint', 'First'],
      ...['Big size', 'Short label', 'Now']
    ])
    // The name of a parameter is not the constant with the same name.
    const hidden = `const text = 'Constant'
      const Page = ({ text }) => <p>{text}</p>`
    expect(englishIn('Page.tsx', hidden)).toEqual([])
  })

  it('knows a short property, a name in quotes and the one place that a fixed index picks (review R2-02)', () => {
    const lines = [
      // The mutation of round 2, and the same with the other ways to write a name.
      ["const hint = 'Reload'; const all = { hint }", 'title={all.hint}', 'Reload'],
      ["const hint = 'Reload'; const all = { hint }", 'title={all[state]}', 'Reload'],
      ["const all = { 'hint': 'Reload', id: 'internal' }", "title={all['hint']}", 'Reload'],
      ["const pair = ['internal', 'Reload'] as const", 'title={pair[1]}', 'Reload'],
      ["const pair = ['internal', copy.retry] as const", 'title={pair[1]}'],
      ["const all = { id: 'internal', hint: copy.retry }", "title={all['hint']}"],
      ["const all = { id: 'internal', hint: copy.retry }", 'title={all.hint}']
    ] as const
    for (const [before, attribute, ...found] of lines)
      expect(
        englishIn('Page.tsx', `${before}\nconst Page = () => <p ${attribute} />`).map((line) =>
          line.replace(/^\S+ /u, '')
        ),
        `${before} ${attribute}`
      ).toEqual(found)
  })

  it('knows “Today” only as the old feature (review R1-03)', () => {
    const texts = [
      ...['这是旧版“Today”功能返回的数量', '列出旧版 Today 的数据', '旧 Today 功能的数据'],
      ...['Today', '打开 Today', '旧版本 Today']
    ]
    expect(texts.filter(hasEnglish)).toEqual(['Today', '打开 Today', '旧版本 Today'])
  })

  it('are Chinese in every component and every file of texts', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files.filter((name) => name.startsWith('copy/zh/')).length).toBeGreaterThan(15)
    expect(
      files.flatMap((name) => englishIn(name, readFileSync(join(UNIFIED, name), 'utf8')))
    ).toEqual([])
  })

  it('have no text of a page that is not built yet', () => {
    // The texts of the placeholders of step M4-0.
    const waiting = /This page is not built yet|设置正在准备。|preparing: '正在准备'/u
    expect(files.filter((name) => waiting.test(readFileSync(join(UNIFIED, name), 'utf8')))).toEqual(
      []
    )
  })
})
