import { findCodeSpans, findInlineMath, maskSpans, readMathBlock } from './readerMath'

export const MAX_TABLE_COLS = 16
export const MAX_TABLE_CELLS = 1024
export const MAX_MARKDOWN_LINES = 6000
/** Single inline strings longer than this skip delimiter formatting and stay verbatim text. */
export const MAX_INLINE_PARSE_CHARS = 32_768

/** `tex` reads formulas by the rules of `readerMath.ts`; `basic` keeps the older interfaces as they are. */
export type MathSyntax = 'basic' | 'tex'

export type InlineToken =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'code'; readonly value: string }
  /** `source` is the formula as it is written, with its signs; only `tex` gives it. */
  | {
      readonly kind: 'math'
      readonly value: string
      readonly display?: true
      readonly source?: string
    }
  | { readonly kind: 'bold'; readonly value: string }
  | { readonly kind: 'italic'; readonly value: string }
  | { readonly kind: 'link'; readonly label: readonly InlineToken[]; readonly url: string }

export type MarkdownBlock =
  | { readonly kind: 'code'; readonly lang: string; readonly code: string }
  | { readonly kind: 'math'; readonly expr: string; readonly source?: string }
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3 | 4; readonly text: string }
  | { readonly kind: 'hr' }
  | {
      readonly kind: 'table'
      readonly headers: readonly string[]
      readonly rows: readonly (readonly string[])[]
    }
  | { readonly kind: 'table-fallback'; readonly ragged: boolean; readonly literal: string }
  | { readonly kind: 'blockquote'; readonly text: string }
  | {
      readonly kind: 'ul'
      readonly items: readonly { readonly text: string; readonly checked?: boolean }[]
    }
  | { readonly kind: 'ol'; readonly items: readonly string[] }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'literal-block'; readonly text: string }

export type ParsedMarkdownDocument =
  | { readonly kind: 'truncated-document'; readonly text: string; readonly maxLines: number }
  | { readonly kind: 'blocks'; readonly blocks: readonly MarkdownBlock[] }

/**
 * Strictly linear O(N) inline Markdown tokenizer.
 * Monotonic search pointers prevent quadratic rescans on long sequences of unclosed delimiters,
 * and oversized inline inputs fall back losslessly to literal text.
 */
export function parseInlineMarkdownTokens(
  source: string,
  allowLinks = true,
  syntax: MathSyntax = 'basic'
): readonly InlineToken[] {
  if (source.length === 0) return []
  if (source.length > MAX_INLINE_PARSE_CHARS) {
    return [{ kind: 'text', value: source }]
  }

  const codeSpans = syntax === 'tex' ? findCodeSpans(source) : []
  const formulas = syntax === 'tex' ? findInlineMath(source, codeSpans) : []
  // Signs are searched here and values are taken from `source`, so these cannot hold a sign.
  const signs = maskSpans(maskSpans(source, formulas), codeSpans)
  let nextFormula = 0
  let nextCode = 0

  const tokens: InlineToken[] = []
  let textStart = 0
  let pos = 0

  let nextBacktick = -2
  let nextNewline = -2
  let nextDollar = -2
  let nextCloseBracket = -2
  let nextCloseParen = -2
  let nextWhitespace = 0
  let nextDoubleStar = -2
  let nextStar = -2

  const flushText = (end: number) => {
    if (end > textStart) {
      tokens.push({ kind: 'text', value: source.slice(textStart, end) })
    }
  }

  const advance = (cached: number, needle: string, from: number): number =>
    cached === -1 || cached >= from ? cached : signs.indexOf(needle, from)

  const findWhitespaceFrom = (from: number): number => {
    let idx = Math.max(nextWhitespace, from)
    while (idx < source.length) {
      const code = source.charCodeAt(idx)
      if (code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11) {
        break
      }
      idx++
    }
    nextWhitespace = idx
    return idx
  }

  while (pos < source.length) {
    while (nextFormula < formulas.length && formulas[nextFormula]!.start < pos) nextFormula++
    const formula = formulas[nextFormula]
    if (formula?.start === pos) {
      flushText(pos)
      tokens.push({
        kind: 'math',
        value: formula.tex,
        source: source.slice(formula.start, formula.end),
        ...(formula.display ? { display: true as const } : {})
      })
      pos = formula.end
      textStart = pos
      continue
    }

    while (nextCode < codeSpans.length && codeSpans[nextCode]!.start < pos) nextCode++
    const code = codeSpans[nextCode]
    if (code?.start === pos) {
      flushText(pos)
      tokens.push({ kind: 'code', value: code.code })
      pos = code.end
      textStart = pos
      continue
    }

    const ch = signs[pos]!

    if (syntax === 'tex' && ch === '\\' && signs[pos + 1] === '$') {
      flushText(pos)
      textStart = pos + 1
      pos += 2
      continue
    }

    if (ch === '`' && syntax === 'basic') {
      nextBacktick = advance(nextBacktick, '`', pos + 1)
      nextNewline = advance(nextNewline, '\n', pos + 1)
      if (nextBacktick > pos + 1 && (nextNewline === -1 || nextBacktick < nextNewline)) {
        flushText(pos)
        tokens.push({ kind: 'code', value: source.slice(pos + 1, nextBacktick) })
        pos = nextBacktick + 1
        textStart = pos
        continue
      }
      pos++
      continue
    }

    if (ch === '[' && allowLinks) {
      nextCloseBracket = advance(nextCloseBracket, ']', pos + 1)
      if (nextCloseBracket > pos + 1 && source[nextCloseBracket + 1] === '(') {
        const urlStart = nextCloseBracket + 2
        nextCloseParen = advance(nextCloseParen, ')', urlStart)
        if (nextCloseParen > urlStart) {
          const ws = findWhitespaceFrom(urlStart)
          if (nextCloseParen < ws) {
            flushText(pos)
            const label = source.slice(pos + 1, nextCloseBracket)
            const url = source.slice(urlStart, nextCloseParen)
            tokens.push({
              kind: 'link',
              label: parseInlineMarkdownTokens(label, false, syntax),
              url
            })
            pos = nextCloseParen + 1
            textStart = pos
            continue
          }
        }
      }
      pos++
      continue
    }

    if (ch === '$' && syntax === 'basic') {
      nextDollar = advance(nextDollar, '$', pos + 1)
      nextNewline = advance(nextNewline, '\n', pos + 1)
      if (nextDollar > pos + 1 && (nextNewline === -1 || nextDollar < nextNewline)) {
        flushText(pos)
        tokens.push({ kind: 'math', value: source.slice(pos + 1, nextDollar) })
        pos = nextDollar + 1
        textStart = pos
        continue
      }
      pos++
      continue
    }

    if (ch === '*') {
      if (signs[pos + 1] === '*') {
        nextDoubleStar = advance(nextDoubleStar, '**', pos + 2)
        nextStar = advance(nextStar, '*', pos + 2)
        if (nextDoubleStar > pos + 2 && nextStar === nextDoubleStar) {
          flushText(pos)
          tokens.push({ kind: 'bold', value: source.slice(pos + 2, nextDoubleStar) })
          pos = nextDoubleStar + 2
          textStart = pos
          continue
        }
        pos++
        continue
      }
      nextStar = advance(nextStar, '*', pos + 1)
      if (nextStar > pos + 1) {
        flushText(pos)
        tokens.push({ kind: 'italic', value: source.slice(pos + 1, nextStar) })
        pos = nextStar + 1
        textStart = pos
        continue
      }
      pos++
      continue
    }

    pos++
  }

  flushText(source.length)
  return tokens
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string, expectedCols: number): boolean {
  const cells = splitTableRow(line)
  if (cells.length !== expectedCols || cells.length === 0) return false
  return cells.every((cell) => /^:?-{3,}:?$/u.test(cell))
}

/** With `tex`, the text after a fence cannot have backticks; that is code in a line. */
function openingFence(text: string, syntax: MathSyntax): string | undefined {
  if (syntax === 'tex') return /^(`{3,})[^`]*$/u.exec(text)?.[1]
  return text.startsWith('```') ? '```' : undefined
}

/** With `tex`, a block can contain shorter fences and lines that only start with a fence. */
function closesFence(text: string, fence: string, syntax: MathSyntax): boolean {
  return text.startsWith(fence) && (syntax === 'basic' || /^`+$/u.test(text))
}

/** Parses bounded Markdown blocks. */
export function parseReaderMarkdownBlocks(
  markdown: string,
  syntax: MathSyntax = 'basic'
): ParsedMarkdownDocument {
  const normalized = markdown.replace(/\r\n?/gu, '\n')
  const lines = normalized.split('\n')
  if (lines.length > MAX_MARKDOWN_LINES) {
    return { kind: 'truncated-document', text: normalized, maxLines: MAX_MARKDOWN_LINES }
  }

  const blocks: MarkdownBlock[] = []
  let i = 0
  let totalTableCells = 0

  const endsParagraph = (index: number): boolean => {
    const text = lines[index]!.trim()
    if (/^(?:#{1,4}\s+|>|[-*+]\s+|\d+\.\s+|-{3,}$)/u.test(text)) return true
    if (openingFence(text, syntax)) return true
    return syntax === 'tex' ? readMathBlock(lines, index) !== null : text.startsWith('$$')
  }
  /** Adds the lines before the next block to `para`, which has the text before them. */
  const readParagraph = (para: string[]): void => {
    while (i < lines.length && lines[i]!.trim().length > 0 && !endsParagraph(i)) {
      para.push(lines[i]!.trim())
      i++
    }
    if (para.length) blocks.push({ kind: 'paragraph', text: para.join(' ') })
    else i++
  }

  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (!trimmed) {
      i++
      continue
    }

    // Fenced code block
    const fence = openingFence(trimmed, syntax)
    if (fence) {
      const info = trimmed.slice(fence.length).trim()
      // The interface does not show the language, so with `tex` other text goes into the code.
      const isLanguage = syntax === 'basic' || /^[\w+#.-]{0,32}$/u.test(info)
      const lang = isLanguage ? info.slice(0, 32) : ''
      const codeLines: string[] = isLanguage ? [] : [info]
      i++
      while (i < lines.length && !closesFence(lines[i]!.trim(), fence, syntax)) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') })
      continue
    }

    if (syntax === 'tex') {
      const formula = readMathBlock(lines, i)
      if (formula?.kind === 'math') {
        blocks.push({ kind: 'math', expr: formula.expr, source: formula.source })
        i = formula.next
        // The text after the formula is not at the start of a line, so its signs start no block.
        if (formula.rest) readParagraph([formula.rest])
        continue
      }
      if (formula) {
        blocks.push({ kind: 'literal-block', text: lines.slice(i, formula.next).join('\n') })
        i = formula.next
        continue
      }
    }

    // Display math block $$ ... $$ (preserves opening line and keeps unclosed content verbatim)
    if (syntax === 'basic' && trimmed.startsWith('$$')) {
      if (trimmed.length >= 4 && trimmed.endsWith('$$')) {
        blocks.push({ kind: 'math', expr: trimmed.slice(2, -2).trim() })
        i++
        continue
      }
      let j = i + 1
      while (j < lines.length && !lines[j]!.trim().endsWith('$$')) {
        j++
      }
      if (j < lines.length) {
        const mathLines: string[] = []
        const opening = trimmed.slice(2).trim()
        if (opening) mathLines.push(opening)
        for (let k = i + 1; k < j; k++) mathLines.push(lines[k]!)
        const closing = lines[j]!.trim().slice(0, -2).trim()
        if (closing) mathLines.push(closing)
        blocks.push({ kind: 'math', expr: mathLines.join('\n') })
        i = j + 1
        continue
      }
      // Unclosed $$: preserve the opening line, operators, and all remaining lines verbatim.
      blocks.push({ kind: 'literal-block', text: lines.slice(i).join('\n') })
      i = lines.length
      continue
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/u.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4
      blocks.push({ kind: 'heading', level, text: headingMatch[2]! })
      i++
      continue
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/u.test(trimmed)) {
      blocks.push({ kind: 'hr' })
      i++
      continue
    }

    // Bounded table
    if (line.includes('|') && i + 1 < lines.length) {
      const headers = splitTableRow(line)
      if (
        headers.length >= 2 &&
        headers.length <= MAX_TABLE_COLS &&
        isTableSeparator(lines[i + 1]!, headers.length)
      ) {
        const tableRows: string[][] = []
        let j = i + 2
        let ragged = false
        while (j < lines.length && lines[j]!.includes('|') && lines[j]!.trim().length > 0) {
          const rowCells = splitTableRow(lines[j]!)
          if (rowCells.length !== headers.length) {
            ragged = true
            break
          }
          tableRows.push(rowCells)
          j++
        }
        const cellCount = headers.length * (tableRows.length + 1)
        if (!ragged && totalTableCells + cellCount <= MAX_TABLE_CELLS) {
          totalTableCells += cellCount
          blocks.push({ kind: 'table', headers, rows: tableRows })
          i = j
          continue
        }
        let end = i + 2
        while (end < lines.length && lines[end]!.includes('|') && lines[end]!.trim().length > 0) {
          end++
        }
        blocks.push({ kind: 'table-fallback', ragged, literal: lines.slice(i, end).join('\n') })
        i = end
        continue
      }
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/u, ''))
        i++
      }
      blocks.push({ kind: 'blockquote', text: quoteLines.join(' ') })
      continue
    }

    // Unordered or checklist list
    if (/^[-*+]\s+/u.test(trimmed)) {
      const items: { readonly text: string; readonly checked?: boolean }[] = []
      while (i < lines.length && /^[-*+]\s+/u.test(lines[i]!.trim())) {
        const rawItem = lines[i]!.trim().replace(/^[-*+]\s+/u, '')
        const task = /^\[([ xX])\]\s+(.+)$/u.exec(rawItem)
        if (task) {
          items.push({ text: task[2]!, checked: task[1]!.toLowerCase() === 'x' })
        } else {
          items.push({ text: rawItem })
        }
        i++
      }
      blocks.push({ kind: 'ul', items })
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/u.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/u.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/u, ''))
        i++
      }
      blocks.push({ kind: 'ol', items })
      continue
    }

    readParagraph([])
  }

  return { kind: 'blocks', blocks }
}
