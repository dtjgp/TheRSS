import temml from 'temml'

/**
 * Turns untrusted TeX into a small tree of MathML elements. The library builds the tree; everything
 * that is not listed here is left out or refused, so its result is never trusted as a whole. Null
 * means that the caller shows the source.
 */

export const MAX_FORMULA_CHARS = 2_000
export const MAX_FORMULA_DEPTH = 16
const MAX_ELEMENTS = 6_000
const MAX_EXPANSIONS = 500
/** The library fills short rows with empty cells, so this counts rows times columns. */
const MAX_CELLS = 600
/** Of the elements. One level of the source can be up to four, such as a matrix. */
const MAX_TREE_DEPTH = 80
/** In em: large enough for every normal space and line, too small to reach other text. */
const MAX_LENGTH = 30

export interface FormulaElement {
  readonly tag: string
  readonly props: Readonly<Record<string, string | Readonly<Record<string, string>>>>
  readonly children: readonly FormulaNode[]
}
export type FormulaNode = string | FormulaElement

/**
 * Refused before the library sees them: definitions, because their expansion grows without a useful
 * limit, and commands whose output doubles at each level of nesting. The tests contain both groups.
 */
const REFUSED_COMMANDS = new Set(
  (
    'def gdef edef xdef let futurelet global long newcommand renewcommand providecommand ' +
    'definecolor llap mathllap cancelto equilibriumLeft equilibriumRight bordermatrix'
  ).split(' ')
)

/**
 * The only environments that the library may see. `alignedat`, `alignat` and `alignat*` are not here,
 * because the library counts up to the number in their argument.
 */
const ENVIRONMENTS = new Set(
  (
    'array darray matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix matrix* pmatrix* bmatrix* ' +
    'Bmatrix* vmatrix* Vmatrix* smallmatrix subarray cases dcases rcases drcases align align* ' +
    'aligned split gather gather* gathered equation equation* multline multline*'
  ).split(' ')
)

const ELEMENTS = new Set(
  (
    'math mrow mi mn mo mtext mspace mfrac msqrt mroot mstyle msub msup msubsup munder mover ' +
    'munderover mmultiscripts mprescripts mtable mtr mtd mpadded mphantom menclose'
  ).split(' ')
)
const ATTRIBUTES = new Set(
  (
    'display stretchy form fence separator lspace rspace width height depth voffset accent ' +
    'accentunder symmetric minsize maxsize scriptlevel displaystyle mathvariant linethickness ' +
    'largeop movablelimits'
  ).split(' ')
)
/** Each of these has a rule in `formula.css`. */
const CLASSES = new Set(
  (
    'tml-prime tml-sml-pad tml-med-pad tml-lrg-pad chr-sml chr-med chr-lrg tml-vec tml-overline ' +
    'tml-underline tml-cancel upstrike downstrike sout tml-xcancel tml-fbox tml-left tml-right ' +
    'tml-jot tml-small tml-hat-1 tml-hat-2 tml-hat-3 tml-hat-4 tml-tilde-2 tml-tilde-3 ' +
    'tml-tilde-4 mathscr'
  ).split(' ')
)
const STYLES = new Set(
  (
    'mathDepth padding paddingLeft paddingRight marginLeft textAlign fontWeight fontStyle ' +
    'justifyContent width border borderBottom borderRight transform'
  ).split(' ')
)
const ATTRIBUTE_VALUE = /^[-+.%a-z0-9]{1,24}$/u
const STYLE_VALUE = /^(?:scaleX\(-1\)|[-+.%a-z0-9 ]{1,40})$/u
const EM_PER_UNIT: Readonly<Record<string, number>> = {
  em: 1,
  ex: 0.5,
  pt: 1 / 12,
  px: 1 / 16,
  mm: 0.24,
  cm: 2.4,
  in: 6
}

class Refused extends Error {}

/**
 * The parts of the source that count, in the order in which the lexer of the library takes them:
 * verbatim text, commands with the name of an environment, other escapes and signs.
 */
const PARTS =
  /\\verb(?:\*(.)|([^*a-zA-Z])).*?(?:\1\2)|\\([A-Za-z@]+)(?:(?<=\\begin)\{([A-Za-z]+\*?)\})?|\\.|[{}&%]/gsu

const OPENING = new Set(['left', 'begin', 'bgroup', 'begingroup', 'toggle'])
const CLOSING = new Set(['right', 'end', 'egroup', 'endgroup', 'endtoggle'])

/** One pass over the source before the library sees it, because the library has none of these limits. */
function isAcceptable(tex: string): boolean {
  if (!tex.trim() || tex.length > MAX_FORMULA_CHARS) return false
  let depth = 0
  let cells = 0
  // The last one is the table that is open; the first one stands for the formula itself.
  const tables = [{ depth: 0, rows: 1, columns: 1, column: 1 }]
  for (const [part, , , command, environment] of tex.matchAll(PARTS)) {
    // The library would not show what follows this sign.
    if (part === '%') return false
    const table = tables.at(-1)!
    if (part === '{' || OPENING.has(command!)) depth++
    else if (part === '}' || CLOSING.has(command!)) depth--
    if (depth < 0 || depth > MAX_FORMULA_DEPTH) return false
    if (command && (command.includes('@') || REFUSED_COMMANDS.has(command))) return false
    if (command === 'begin') {
      if (!environment || !ENVIRONMENTS.has(environment)) return false
      tables.push({ depth, rows: 1, columns: 1, column: 1 })
    } else if (command === 'end') {
      cells += table.rows * table.columns
      if (tables.length === 1 || cells > MAX_CELLS) return false
      tables.pop()
    } else if (depth !== table.depth) {
      // A row or column sign in brackets does not belong to the table around them.
      continue
    } else if (part === '&') {
      table.column++
      table.columns = Math.max(table.columns, table.column)
    } else if (part === '\\\\' || command === 'cr') {
      table.rows++
      table.column = 1
    }
  }
  return true
}

function checkLengths(value: string): void {
  for (const [, number, unit] of value.matchAll(/([-+]?[\d.]+)(em|ex|pt|px|mm|cm|in)\b/gu))
    if (!(Math.abs(Number(number)) * EM_PER_UNIT[unit!]! <= MAX_LENGTH)) throw new Refused()
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function readProps(node: Record<string, unknown>): FormulaElement['props'] {
  const props: Record<string, string | Record<string, string>> = {}
  const attributes = isObject(node.attributes) ? node.attributes : {}
  for (const [name, raw] of Object.entries(attributes)) {
    const value = String(raw)
    if (!ATTRIBUTES.has(name) || !ATTRIBUTE_VALUE.test(value)) continue
    checkLengths(value)
    props[name] = value
  }
  const classes = Array.isArray(node.classes)
    ? node.classes.filter((name) => CLASSES.has(name))
    : []
  if (classes.length > 0) props.className = classes.join(' ')

  const style: Record<string, string> = {}
  for (const [name, raw] of Object.entries(isObject(node.style) ? node.style : {})) {
    const key = name.replace(/-([a-z])/gu, (_match, letter: string) => letter.toUpperCase())
    // Colors are left out: they could be unreadable on one of the two themes.
    const value = key === 'border' ? String(raw).replace(/ solid .*$/u, ' solid') : String(raw)
    const known = STYLES.has(key) || (key === 'display' && value === 'flex')
    if (!known || !STYLE_VALUE.test(value)) continue
    checkLengths(value)
    style[key] = value
  }
  if (attributes.style === 'font-weight:bold') style.fontWeight = 'bold'
  // The only element that is nothing but its background is a rule.
  if (node.type === 'mspace' && 'mathbackground' in attributes)
    style.backgroundColor = 'currentColor'
  if (Object.keys(style).length > 0) props.style = style
  return props
}

function readTree(root: unknown): FormulaElement {
  let elements = 0
  const read = (node: unknown, depth: number): FormulaNode[] => {
    if (!isObject(node) || depth > MAX_TREE_DEPTH) throw new Refused()
    if (typeof node.text === 'string') return [node.text]
    const children = Array.isArray(node.children) ? node.children : []
    const readChildren = () => children.flatMap((child) => read(child, depth + 1))
    if (typeof node.type !== 'string') {
      // An empty box marks where automatic numbers and labels would be; links and images also end
      // here, but they have an address.
      if ('href' in node || 'src' in node) throw new Refused()
      return readChildren()
    }
    if (!ELEMENTS.has(node.type) || ++elements > MAX_ELEMENTS) throw new Refused()
    return [{ tag: node.type, props: readProps(node), children: readChildren() }]
  }
  const [first, ...others] = read(root, 0)
  if (others.length > 0 || typeof first !== 'object' || first.tag !== 'math') throw new Refused()
  return first
}

export function typesetFormula(tex: string, display: boolean): FormulaElement | null {
  if (!isAcceptable(tex)) return null
  try {
    return readTree(
      temml.__renderToMathMLTree(tex, {
        displayMode: display,
        throwOnError: true,
        trust: false,
        maxExpand: MAX_EXPANSIONS
      })
    )
  } catch {
    // An unknown command, a mistake in the formula or a refused part: the reader sees the source.
    return null
  }
}
