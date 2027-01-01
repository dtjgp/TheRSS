/**
 * Finds TeX formulas in Markdown. Only the unified interface asks for this; the older interfaces
 * keep the simpler rules in `readerMarkdown.ts`. The text is untrusted, so all searches are linear.
 */

export interface MathSpan {
  readonly start: number
  readonly end: number
  readonly tex: string
  readonly display: boolean
}

/** Inline code with the positions of its backticks, which are not part of `code`. */
export interface CodeSpan {
  readonly start: number
  readonly end: number
  readonly code: string
}

/** Searches forward only: positions never decrease, so all searches together read the text once. */
function forward(source: string, pattern: RegExp): (from: number) => number {
  let found = -2
  return (from) => {
    if (found !== -1 && found < from) {
      pattern.lastIndex = from
      found = pattern.exec(source)?.index ?? -1
    }
    return found
  }
}

/** Inline code ends at the next run of equally many backticks, on the same line. */
export function findCodeSpans(source: string): readonly CodeSpan[] {
  const runs = [...source.matchAll(/`+/gu)].map(({ 0: run, index }) => ({
    index,
    length: run.length
  }))
  const partners: number[] = []
  const nextWithLength = new Map<number, number>()
  for (let run = runs.length - 1; run >= 0; run--) {
    partners[run] = nextWithLength.get(runs[run]!.length) ?? -1
    nextWithLength.set(runs[run]!.length, run)
  }
  const spans: CodeSpan[] = []
  const nextNewline = forward(source, /\n/gu)
  for (let run = 0; run < runs.length; run++) {
    const { index: start, length } = runs[run]!
    const close = runs[partners[run]!]
    const newline = nextNewline(start)
    if (!close || (newline !== -1 && newline < close.index)) continue
    const inner = source.slice(start + length, close.index)
    // Longer runs need these spaces when the code itself starts or ends with a backtick.
    const spaced = length > 1 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim() !== ''
    const code = spaced ? inner.slice(1, -1) : inner
    spans.push({ start, end: close.index + length, code })
    run = partners[run]!
  }
  return spans
}

const HAN = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u
const HAN_PUNCTUATION = /[\u3001\u3002\uff01\uff0c\uff1a\uff1b\uff1f]/u
const OUTER_SPACE_OR_PUNCTUATION = /^[\s\u3001\u3002\uff00-\uffef]|[\s\u3001\u3002\uff00-\uffef]$/u
/** Without one of these, Chinese text between two signs is text and not a part of a formula. */
const OPERATION = /[\\^=<>+]/u
/** `5 per month` or `5/month`; `2ab` and `3/4` are formulas. */
const NUMBER_WITH_UNIT = /^[\d.,]+(?:\s*\/\s*|\s+)[A-Za-z]{2}/u
/** The start of `HOME/bin` or `{HOME}`; a name of one letter is more often a variable of a formula. */
const NAME = /^\{?(?:[A-Za-z]{2}|_[A-Za-z])/u
/** An operator or an opening bracket: `5/h+` cannot end a formula, but `R^+` can. */
const UNFINISHED = /[^\\^_][-+*/=<>~@:;.,([\u00b1\u00b7\u00d7\u00f7\u2013\u2014\u2212\uff5e]$/u

/**
 * The rules of Pandoc, and more: what could also be an amount of money or the name of a variable of
 * the shell is text, because a formula in its place would hide the signs. The search then goes on
 * after the first sign, so the second one can start a formula.
 */
function isDollarFormula(source: string, start: number, close: number): boolean {
  const tex = source.slice(start + 1, close)
  const outside = tex.replace(/\{[^{}]*\}/gu, '')
  const before = source[start - 1] ?? ''
  const after = source[close + 1] ?? ''
  if (OUTER_SPACE_OR_PUNCTUATION.test(tex) || tex.includes('\n')) return false
  // The first sign belongs to an amount of money, also in `US$5`.
  const isAmount = /[A-Za-z]/u.test(before) || HAN.test(outside) || NUMBER_WITH_UNIT.test(tex)
  if (/^\d/u.test(tex) && isAmount) return false
  // The second sign belongs to what follows it: an amount, a formula or a name.
  if (/\d/u.test(after)) return false
  if (/[A-Za-z\p{Script=Greek}_{(\\|+-]/u.test(after) && UNFINISHED.test(tex)) return false
  if (/[A-Za-z_{]/u.test(after) && NAME.test(tex)) return false
  return !HAN.test(outside) || (OPERATION.test(outside) && !HAN_PUNCTUATION.test(outside))
}

const REFERENCES = /^[A-Za-z]?\d+(?:\s*[-\u2013\u2014,;\uff0c\uff1b\u3001]\s*[A-Za-z]?\d+)*$/u
const FOOTNOTE = /^\^[\p{L}\p{N}_-]+$/u
const FORMULA_SIGN = /[\\^_=<>+]/u
const WORD_OR_HAN = /[A-Za-z]{2}|[\p{Script=Han}]/u
/** `KL(p,q)` with all that is in its brackets, but not `Smith(2020)`. */
const CALL = /(?<![A-Za-z])[A-Za-z]+\((?!\d{4}[a-z]?\))\S*\)/gu
/** The names in `AB/CD`, but not the words in `and/or`. */
const QUANTITY = /[A-Z]{2,}(?=[/*])|(?<=[/*])[A-Z]{2,}/gu
/** Text in brackets is short when it has no sign of a formula, and the patterns above stay fast. */
const MAX_PLAIN_CHARS = 200

/**
 * Brackets are often only escaped, as in `\[12\]`, `\[^1\]`, `\[sic\]` or `\[x\](address)`. A formula
 * has a sign of its own, or no word other than the names of functions and quantities.
 */
function isBracketFormula(text: string, after: string): boolean {
  const tex = text.trim()
  if (REFERENCES.test(tex) || FOOTNOTE.test(tex) || after.startsWith('(')) return false
  if (FORMULA_SIGN.test(tex)) return true
  if (tex.length > MAX_PLAIN_CHARS) return false
  const joined = tex.replace(/\s*([(),/*|])\s*/gu, '$1')
  const rest = joined.replace(CALL, 'f').replace(QUANTITY, 'x')
  return /[\p{L}\p{N}]/u.test(rest) && !WORD_OR_HAN.test(rest)
}

/**
 * Formulas in one line of text, outside link addresses, in their order. Code comes first: a formula
 * that would contain a part of `code` is text. Whether a formula can be typeset does not matter here:
 * its signs always belong together, so its end can never start the next one.
 */
export function findInlineMath(source: string, code: readonly CodeSpan[]): readonly MathSpan[] {
  const spans: MathSpan[] = []
  const nextStart = forward(source, /[$\\\]]/gu)
  const nextNewline = forward(source, /\n/gu)
  const nextDollar = forward(source, /(?<!\\)\$/gu)
  const nextDollars = forward(source, /(?<!\\)\$\$/gu)
  const nextRound = forward(source, /\\\)/gu)
  const nextRoundStart = forward(source, /(?<!\\)\\\(/gu)
  const nextSquare = forward(source, /\\\]/gu)
  const nextSquareStart = forward(source, /(?<!\\)\\\[/gu)
  const nextParenthesis = forward(source, /\)/gu)
  const nextSpace = forward(source, /\s/gu)
  let codeIndex = 0

  let pos = nextStart(0)
  while (pos !== -1) {
    while (codeIndex < code.length && code[codeIndex]!.end <= pos) codeIndex++
    const codeStart = code[codeIndex]?.start ?? source.length
    if (codeStart <= pos) {
      pos = nextStart(code[codeIndex]!.end)
      continue
    }
    /** Whether a formula can end here. Only this is checked before the text itself is read. */
    const reaches = (close: number, nextOpening: number): boolean => {
      const newline = nextNewline(pos)
      return (
        close !== -1 &&
        close < codeStart &&
        (newline === -1 || close < newline) &&
        (nextOpening === -1 || close < nextOpening)
      )
    }
    /** Adds the formula and returns the position after it, or 0 when there is none. */
    const add = (close: number, display: boolean): number => {
      const tex = source.slice(pos + 2, close).trim()
      if (!tex) return 0
      spans.push({ start: pos, end: close + 2, tex, display })
      return close + 2
    }

    const pair = source.slice(pos, pos + 2)
    let next = 0
    if (pair === '](') {
      const close = nextParenthesis(pos + 2)
      const space = nextSpace(pos + 2)
      if (close !== -1 && (space === -1 || close < space)) next = close + 1
    } else if (pair === '\\(') {
      const close = nextRound(pos + 2)
      if (reaches(close, nextRoundStart(pos + 2))) next = add(close, false)
    } else if (pair === '\\[') {
      const close = nextSquare(pos + 2)
      if (
        reaches(close, nextSquareStart(pos + 2)) &&
        isBracketFormula(source.slice(pos + 2, close), source.slice(close + 2, close + 3))
      )
        next = add(close, true)
    } else if (pair === '\\$' || pair === '\\\\') {
      next = pos + 2
    } else if (pair === '$$') {
      const close = nextDollars(pos + 2)
      next = (reaches(close, -1) && add(close, true)) || pos + 2
    } else if (pair[0] === '$') {
      const close = nextDollar(pos + 1)
      if (reaches(close, -1) && isDollarFormula(source, pos, close)) {
        spans.push({
          start: pos,
          end: close + 1,
          tex: source.slice(pos + 1, close),
          display: false
        })
        next = close + 1
      }
    }
    pos = nextStart(next || pos + 1)
  }
  return spans
}

/** Hides formulas or code from the search for other signs without moving any position. */
export function maskSpans(
  source: string,
  spans: readonly { readonly start: number; readonly end: number }[]
): string {
  const parts: string[] = []
  let end = 0
  for (const span of spans) {
    parts.push(source.slice(end, span.start), 'x'.repeat(span.end - span.start))
    end = span.end
  }
  parts.push(source.slice(end))
  return parts.join('')
}

export type MathBlock =
  | {
      readonly kind: 'math'
      readonly expr: string
      /** The formula as it is written, with its signs. */
      readonly source: string
      readonly rest: string
      readonly next: number
    }
  /** These lines are shown as they are written. */
  | { readonly kind: 'source'; readonly next: number }

/** An empty line, a code block or a section. */
const OTHER_BLOCK = /^\s*(?:$|```|#{1,4}\s)/u
/** Another formula, by the sign that ends the open one. `\\[2pt]` is a line break of TeX. */
const OTHER_FORMULA = {
  $$: /^\s*\$\$.*\$\$|(?<!\\)\\\[/u,
  '\\]': /(?<!\\)(?:\\\[|\$\$)/u
} as const

/**
 * Reads a formula that starts on this line. Null means that the line is ordinary text, perhaps with
 * a formula in it. The formula ends at its sign. It has no end when inline code, another formula or
 * another block comes first, so it cannot take what follows with it, and the search
 * of a whole document stays linear.
 */
export function readMathBlock(lines: readonly string[], start: number): MathBlock | null {
  const first = lines[start]!.trim()
  const close = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\]' : null
  if (!close) return null
  const body: string[] = []
  let index = start
  for (; index < lines.length; index++) {
    const line = index === start ? first.slice(2) : lines[index]!
    if (index > start && OTHER_BLOCK.test(line)) break
    const code = findCodeSpans(line)[0]?.start ?? line.length
    const other = line.search(OTHER_FORMULA[close])
    const stop = other === -1 ? code : Math.min(code, other)
    const end = line.indexOf(close)
    const part = line.slice(0, end === -1 ? undefined : end)
    if (part.trim()) body.push(index === start ? part.trim() : part.trimEnd())
    if (end !== -1 && end < stop) {
      const after = line.slice(end + 2)
      const expr = body.join('\n')
      const isFormula = close === '$$' ? expr !== '' : isBracketFormula(expr, after)
      // On the first line, a formula with text after it is a part of a paragraph.
      if (!isFormula || (index === start && after.trim())) return null
      const last = line.slice(0, end + 2)
      const source =
        index === start
          ? first.slice(0, 2) + last
          : [first, ...lines.slice(start + 1, index), last].join('\n')
      return { kind: 'math', expr, source, rest: after.trim(), next: index + 1 }
    }
    if (stop < line.length) break
  }
  return close === '$$' && index > start ? { kind: 'source', next: index } : null
}
