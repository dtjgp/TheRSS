import ts from 'typescript'

/**
 * J01: finds the statements that write an old table in the syntax tree, with the function that has
 * them. The form of the statement does not matter: letters, quotes, a database name, an `OR`, or a
 * table name that is only known at run time, which appears as `?`.
 */
const OLD_TABLE = 'discovery_item|reader_paper_state'
const WRITE = new RegExp(
  '\\b(?:(?:insert|replace)(?: or \\w+)? into|update(?: or \\w+)?|delete from' +
    `|(?:drop|alter) table(?: if exists)?) (?:\\w+\\.|\\?\\.)?(${OLD_TABLE}|\\?)(?![\\w])`,
  'gu'
)
const tablesIn = (sql: string): string[] => {
  const plain = sql
    .replace(/--[^\n]*|\/\*[\s\S]*?\*\//gu, ' ')
    .replace(/["'`[\]]/gu, '')
    .replace(/\s*\.\s*/gu, '.')
    .replace(/\s+/gu, ' ')
    .toLowerCase()
  return [...plain.matchAll(WRITE)].map(([, table]) => String(table))
}

/** The text of a string, a template or a sum of them. Null for any other expression. */
function textOf(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map(({ literal }) => `?${literal.text}`).join('')
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [left, right] = [textOf(node.left), textOf(node.right)]
    return left === null && right === null ? null : (left ?? '?') + (right ?? '?')
  }
  return null
}

export interface Code {
  readonly file: string
  readonly name: string
  readonly tables: Set<string>
  /** The names of all functions that it calls or passes on. */
  readonly uses: Set<string>
  isGuarded: boolean
}

function nameOf(node: ts.Node): string | null {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node))
    return node.name?.getText() ?? null
  if (ts.isGetAccessor(node) || ts.isSetAccessor(node)) return node.name.getText()
  if (ts.isConstructorDeclaration(node)) return 'constructor'
  const isOwn = ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)
  return isOwn && !isInFunction(node) ? node.name.getText() : null
}
function isInFunction(node: ts.Node): boolean {
  for (let above = node.parent; above; above = above.parent)
    if (ts.isFunctionLike(above)) return true
  return false
}

/** Every function, method and constant of the module that has a write or uses another one. */
export function readCode(file: string, text: string): Code[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const all: Code[] = []
  const visit = (node: ts.Node, owner: Code): void => {
    if (ts.isImportDeclaration(node)) return
    const name = nameOf(node)
    if (name !== null) {
      owner = { file, name, tables: new Set(), uses: new Set(), isGuarded: false }
      all.push(owner)
    }
    const sql = textOf(node)
    if (sql !== null) for (const table of tablesIn(sql)) owner.tables.add(table)
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) owner.uses.add(node.text)
    if (ts.isCallExpression(node) && node.expression.getText() === 'this.#guard')
      owner.isGuarded = true
    ts.forEachChild(node, (child) => visit(child, owner))
  }
  const top = { file, name: 'module', tables: new Set<string>(), uses: new Set<string>() }
  const module: Code = { ...top, isGuarded: false }
  all.push(module)
  visit(source, module)
  return all
}

const title = ({ file, name }: Code): string => `${file}: ${name}`

/** The places of all statements, and the functions of `among` that reach one without a guard. */
export function findOldWrites(code: readonly Code[], among: (file: string) => boolean) {
  const statements = code
    .filter(({ tables }) => tables.size > 0)
    .map((entry) => `${title(entry)} (${[...entry.tables].sort().join(', ')})`)
  const old = code.filter(({ file }) => among(file))
  const open = new Set(old.filter(({ tables, isGuarded }) => tables.size > 0 && !isGuarded))
  for (let size = -1; size !== open.size;) {
    size = open.size
    const names = new Set([...open].map(({ name }) => name))
    for (const entry of old)
      if (!entry.isGuarded && [...entry.uses].some((name) => names.has(name))) open.add(entry)
  }
  return {
    statements: statements.sort(),
    open: [...open].map(title).sort(),
    guarded: old
      .filter(({ isGuarded }) => isGuarded)
      .map(title)
      .sort()
  }
}
