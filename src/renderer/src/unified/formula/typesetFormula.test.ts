import temml from 'temml'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  parseInlineMarkdownTokens,
  parseReaderMarkdownBlocks
} from '../../../../shared/readerMarkdown'
import {
  MAX_FORMULA_CHARS,
  MAX_FORMULA_DEPTH,
  typesetFormula,
  type FormulaElement,
  type FormulaNode
} from './typesetFormula'

const text = (node: FormulaNode): string =>
  typeof node === 'string' ? node : node.children.map(text).join('')
const all = (node: FormulaNode): FormulaElement[] =>
  typeof node === 'string' ? [] : [node, ...node.children.flatMap(all)]
const tags = (tex: string, display = true) => {
  const formula = typesetFormula(tex, display)
  expect(formula, tex).not.toBeNull()
  return all(formula!).map(({ tag }) => tag)
}

afterEach(() => vi.restoreAllMocks())

describe('formulas that reports use', () => {
  it.each([
    ['\\sum_{l=1}^{L} k_l', ['munderover', 'msub']],
    ['\\frac{b}{8} \\cdot 2d', ['mfrac']],
    ['x_i^2 + \\sqrt[3]{y}', ['msubsup', 'mroot']],
    ['\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}', ['mtable', 'mtr', 'mtd']],
    ['\\begin{aligned} L &= a \\\\ &+ b \\end{aligned}', ['mtable']],
    ['\\begin{align} L &= a \\\\ &+ b \\end{align}', ['mtable']],
    ['f(x) = \\begin{cases} 1 & x > 0 \\\\ 0 & \\text{否则} \\end{cases}', ['mtable', 'mtext']],
    ['\\hat{y} = \\operatorname*{arg\\,min}_\\theta \\mathbb{E}[\\ell]', ['mover', 'munder']],
    ['\\underbrace{a + b}_{n} \\tag{3}', ['munder', 'mtable']],
    ['\\lVert W \\rVert_2 \\le \\left( \\frac{1}{2} \\right)', ['mfrac', 'mo']]
  ])('typesets %s', (tex, expected) => {
    expect(tags(tex)).toEqual(expect.arrayContaining(['math', ...expected]))
  })

  it.each([
    'x',
    'n=5',
    '5\\%',
    '10^{-3}',
    '3.2\\times',
    'O(n\\log n)',
    '\\mathbb{R}^{d}',
    'k',
    'KL',
    'Acc_{top1}',
    '2',
    'B'
  ])('finds and typesets the common formula %s in a sentence', (tex) => {
    for (const source of [`测试$${tex}$-NN。`, `用 $${tex}$ 和 $y$`, `the $${tex}$, $y$`]) {
      const found = parseInlineMarkdownTokens(source, true, 'tex').find(
        ({ kind }) => kind === 'math'
      )
      expect(found).toEqual({ kind: 'math', value: tex, source: `$${tex}$` })
    }
    expect(typesetFormula(tex, false)).not.toBeNull()
  })

  it.each([
    ['cases', '1 & x>0 \\\\ 0 & x\\le 0'],
    ['array', '{cc} a & b \\\\ c & d'],
    ['split', 'f(x)&=a+b \\\\ &=c'],
    ['gather', 'a=b \\\\ c=d'],
    ['bmatrix', '1&2\\\\3&4']
  ])('finds and typesets the two lines of %s', (name, content) => {
    const tex = `\\begin{${name}}${content}\\end{${name}}`
    for (const source of [`$$ ${tex} $$`, `$$\n${tex}\n$$`, `\\[\n${tex}\n\\]`])
      expect(parseReaderMarkdownBlocks(source, 'tex')).toEqual({
        kind: 'blocks',
        blocks: [{ kind: 'math', expr: tex, source }]
      })
    expect(tags(tex).filter((tag) => tag === 'mtr')).toHaveLength(2)
  })

  it('keeps Greek and Chinese characters', () => {
    expect(text(typesetFormula('\\alpha + \\Delta + \\text{准确率}', false)!)).toMatch(
      /^[\u{1d6fc}α].*Δ.*准确率$/u
    )
  })

  it('tells inline and displayed formulas apart', () => {
    expect(typesetFormula('x', false)!.props).not.toHaveProperty('display')
    expect(typesetFormula('x', true)!.props).toHaveProperty('display', 'block')
  })
})

describe('untrusted formulas', () => {
  it.each([
    '\\href{https://evil.example}{x}',
    '\\url{https://evil.example}',
    '\\includegraphics{https://evil.example/a.png}',
    '\\class{tr-main}{x}',
    '\\id{root}{x}',
    '\\style{position:fixed;inset:0}{x}',
    '\\data{x=y}{x}',
    '\\ref{x}',
    '\\def\\a{x}\\a',
    '\\gdef\\a{x}\\a',
    '\\let\\a=x \\a',
    '\\newcommand{\\a}{x}\\a',
    '\\renewcommand{\\frac}{x}\\frac',
    '\\definecolor{a}{HTML}{ffffff}x',
    '\\global\\def\\a{x}\\a',
    '\\@char{65}'
  ])('refuses %s', (tex) => {
    expect(typesetFormula(tex, true)).toBeNull()
  })

  it('refuses the commands that a line break only seems to start', () => {
    expect(typesetFormula('\\begin{matrix} a \\\\def \\end{matrix}', true)).not.toBeNull()
  })

  it('uses only known elements, classes and harmless properties', () => {
    const commands = [
      '\\color{red} x',
      '\\textcolor{#000000}{x}',
      '\\colorbox{black}{x}',
      '\\fcolorbox{red}{black}{x}',
      '\\boxed{x}',
      '\\cancel{x}',
      '\\pmb{x}',
      '\\label{root} x',
      '\\begin{equation} x \\label{root} \\end{equation}',
      '\\rule{1em}{1em}',
      '\\overline{x} + \\widehat{xyz}',
      '\\mathclap{x}'
    ]
    for (const tex of commands) {
      for (const { props } of all(typesetFormula(tex, true)!)) {
        expect(Object.keys(props), tex).not.toContain('id')
        const { style, className, ...attributes } = props
        expect(JSON.stringify(style ?? {}), tex).not.toMatch(/url|red|black|#|fixed|absolute/iu)
        expect(className ?? '', tex).not.toMatch(/tr-/u)
        for (const [name, value] of Object.entries(attributes)) {
          expect(name, tex).toMatch(/^[a-z]+$/u)
          expect(name, tex).not.toMatch(/^(?:on|href|src|style|class)/u)
          expect(value, tex).toMatch(/^[-+.%a-z0-9]+$/u)
        }
      }
    }
  })

  it.each(['\\kern-400em x', '\\hspace{9000px}', '\\raisebox{-90cm}{x}', '\\rule{1em}{500em}'])(
    'refuses the size in %s',
    (tex) => {
      expect(typesetFormula(tex, true)).toBeNull()
    }
  )

  it('does not let sizes multiply', () => {
    const tex = '\\Huge{'.repeat(10) + 'x' + '}'.repeat(10)
    for (const { props } of all(typesetFormula(tex, true)!))
      expect(props).not.toHaveProperty('mathsize')
  })
})

describe('a tree that the library should not give', () => {
  const math = (...children: unknown[]) => ({ type: 'math', attributes: {}, children })
  const node = (type: string, more: object = {}) => ({
    type,
    attributes: {},
    children: [],
    ...more
  })
  const from = (tree: unknown) => {
    vi.spyOn(temml, '__renderToMathMLTree').mockReturnValue(tree as never)
    return typesetFormula('x', true)
  }

  it.each(['script', 'a', 'img', 'annotation-xml', 'semantics', 'maction', 'style', 'mglyph'])(
    'refuses the element %s',
    (type) => {
      expect(from(math(node(type)))).toBeNull()
    }
  )

  it('drops unknown classes, properties and styles', () => {
    const formula = from(
      math(
        node('mi', {
          classes: ['tr-main', 'tml-prime', 'x onclick'],
          attributes: {
            onclick: 'alert(1)',
            href: 'https://evil.example',
            id: 'root',
            style: 'position:fixed',
            width: 'url(x)',
            mathvariant: 'normal'
          },
          style: { position: 'fixed', backgroundImage: 'url(x)', paddingLeft: '1em' }
        })
      )
    )
    expect(all(formula!)[1]!.props).toEqual({
      className: 'tml-prime',
      mathvariant: 'normal',
      style: { paddingLeft: '1em' }
    })
  })

  it('refuses links without an element, too many elements and too much depth', () => {
    expect(from(math({ href: 'https://evil.example', children: [node('mi')] }))).toBeNull()
    expect(from(math({ src: 'https://evil.example', children: [] }))).toBeNull()
    expect(from(math(...Array.from({ length: 5_999 }, () => node('mi'))))).not.toBeNull()
    expect(from(math(...Array.from({ length: 6_000 }, () => node('mi'))))).toBeNull()
    const nested = (depth: number): object =>
      depth === 0 ? node('mi') : node('mrow', { children: [nested(depth - 1)] })
    expect(from(math(nested(50)))).not.toBeNull()
    expect(from(math(nested(100)))).toBeNull()
  })
})

describe('limits', () => {
  it.each([
    ['an unknown command', '\\unknowncommand x'],
    ['a missing brace', '\\frac{a}{'],
    ['a missing end', '\\begin{matrix} a & b'],
    ['a missing delimiter', '\\left( x'],
    ['an empty formula', '  ']
  ])('refuses %s without a message', (_name, tex) => {
    const log = vi.spyOn(console, 'error')
    const warn = vi.spyOn(console, 'warn')
    expect(typesetFormula(tex, true)).toBeNull()
    expect(log).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('limits the length and the nesting', () => {
    const sum = (length: number) => 'x+'.repeat(length / 2 - 1) + 'xy'
    expect(typesetFormula(sum(MAX_FORMULA_CHARS), true)).not.toBeNull()
    expect(typesetFormula(sum(MAX_FORMULA_CHARS + 2), true)).toBeNull()
    const nested = (depth: number) => '\\sqrt{'.repeat(depth) + 'x' + '}'.repeat(depth)
    expect(typesetFormula(nested(MAX_FORMULA_DEPTH), true)).not.toBeNull()
    expect(typesetFormula(nested(MAX_FORMULA_DEPTH + 1), true)).toBeNull()
  })

  it('counts the real nesting', () => {
    const roots = (depth: number) => '\\sqrt{'.repeat(depth) + 'x' + '}'.repeat(depth)
    const refused = [
      `%${'}'.repeat(20)}\n${roots(19)}`,
      `${'}'.repeat(5)}${roots(19)}`,
      `\\verb|${'}'.repeat(20)}|${roots(19)}`,
      '\\displaystyle '.repeat(140) + 'x'
    ]
    for (const tex of refused) expect(typesetFormula(tex, true), tex.slice(0, 20)).toBeNull()
    expect(typesetFormula(`${roots(3)} \\% \\}`, true)).not.toBeNull()
  })

  it.each([
    '\\begin{alignedat}{1}x&=y\\end{alignedat}',
    '\\begin{alignat}{10000}x&=y\\end{alignat}',
    '\\begin{alignat*}{10000}x&=y\\end{alignat*}',
    '\\begin {alignedat}{10000}x&=y\\end{alignedat}',
    'a % b',
    'a \\\\% b',
    '%\u0300',
    '\\begin%\n{alignedat}{10000}x&=y\\end{alignedat}',
    '\\begin{CD} A @>>> B \\end{CD}',
    '\\begin{unknown} x \\end{unknown}'
  ])('refuses %s before the library reads it', (tex) => {
    const library = vi.spyOn(temml, '__renderToMathMLTree')
    expect(typesetFormula(tex, true)).toBeNull()
    expect(library).not.toHaveBeenCalled()
  })

  it.each([
    'matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix matrix* smallmatrix cases dcases rcases',
    'align align* aligned split gather gather* gathered equation equation*'
  ])('typesets the environments %s', (names) => {
    for (const name of names.split(' '))
      expect(typesetFormula(`\\begin{${name}} x \\end{${name}}`, true), name).not.toBeNull()
    expect(typesetFormula('\\begin{array}{l|r} a & b \\end{array}', true)).not.toBeNull()
  })

  it('refuses a table with many empty cells before the library fills them in', () => {
    const library = vi.spyOn(temml, '__renderToMathMLTree')
    const sparse = (columns: number, rows: number) =>
      `\\begin{matrix}${'&'.repeat(columns - 1)}x${'\\\\a'.repeat(rows - 1)}\\end{matrix}`
    expect(typesetFormula(sparse(65, 65), true)).toBeNull()
    expect(typesetFormula(sparse(65, 65).replace(/matrix/gu, 'aligned'), true)).toBeNull()
    expect(typesetFormula(sparse(65, 65).replaceAll('\\\\', '\\cr '), true)).toBeNull()
    expect(typesetFormula(sparse(12, 12).repeat(12), true)).toBeNull()
    // The line ends in brackets are not rows, so they must not hide the columns.
    const hidden = `\\begin{matrix}${'{\\\\}&'.repeat(100)}${'\\\\a'.repeat(100)}\\end{matrix}`
    expect(typesetFormula(hidden, true)).toBeNull()
    expect(library).not.toHaveBeenCalled()
    expect(typesetFormula(sparse(12, 12), true)).not.toBeNull()
  })

  // Each of these doubles the output, or more, at every level of the library that is used.
  it.each([
    ['\\llap{', '}'],
    ['\\mathllap{', '}'],
    ['\\cancelto{x}{', '}'],
    ['\\equilibriumRight{', '}'],
    ['\\equilibriumLeft{', '}'],
    ['\\bordermatrix{', '\\cr}'],
    ['\\begin{bordermatrix}', '\\end{bordermatrix}'],
    ['\\left(', '\\right)'],
    ['\\begin{matrix}', '\\end{matrix}'],
    ['\\text{$', '$}'],
    ['\\xrightarrow{', '}'],
    ['\\def\\a{\\a\\a}\\a', '']
  ])('answers quickly for nested %s', (open, close) => {
    const start = performance.now()
    for (const depth of [8, MAX_FORMULA_DEPTH, 60])
      typesetFormula(open.repeat(depth) + 'x' + close.repeat(depth), true)
    expect(performance.now() - start).toBeLessThan(300)
  })

  it('does not keep anything from one formula for the next', () => {
    typesetFormula('\\begin{align} a \\nonumber \\\\ b \\end{align}', true)
    typesetFormula('\\gdef\\frac{x}', true)
    expect(tags('\\frac{a}{b}')).toContain('mfrac')
  })
})
