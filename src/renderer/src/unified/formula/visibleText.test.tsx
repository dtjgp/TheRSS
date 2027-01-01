// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import temml from 'temml'
import { afterEach, expect, it, vi } from 'vitest'
import {
  parseInlineMarkdownTokens,
  parseReaderMarkdownBlocks,
  type InlineToken
} from '../../../../shared/readerMarkdown'
import { SafeMarkdownBlocks } from '../../reading/SafeMarkdownBlocks'
import { readingCopy } from '../copy/common'
import { createFormulaRenderer } from './renderFormula'
import { typesetFormula, type FormulaNode } from './typesetFormula'

const PARTS = [
  ...['$', '$', '$$', '$$', '\\[', '\\]', '\\(', '\\)', '\\', '\\\\', '%', '%', '\\%'],
  ...['`', '``', '```', '````', '\n', '\n', '\n\n', ' ', ' ', '+', '×', '/', '，', '。'],
  ...['x', 'y', '5', '90', '中文', 'Δ', 'KL(p,q)', 'AB/CD', 'x^2', '{', '}', '(', ')', '\n## '],
  ...['*', '*', '**', '_', '[', ']', '](']
]

/** Mulberry32, so that every run checks the same texts. */
function randomNumbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

const pick = (random: () => number, parts: readonly string[], count: number): string =>
  Array.from({ length: count }, () => parts[Math.floor(random() * parts.length)]).join('')

afterEach(() => vi.restoreAllMocks())

/**
 * Letters, digits, percent signs and some other signs. The signs of Markdown can disappear from
 * ordinary text, so only the next test compares those, in formulas.
 */
const readable = (text: string) => text.normalize('NFKC').replace(/[^\p{L}\p{N}%×,。]/gu, '')

const sorted = (text: string) => [...readable(text)].sort().join('')

const textOf = (node: FormulaNode): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('')

it('keeps the letters, digits and percent signs of random texts', () => {
  const library = vi.spyOn(temml, '__renderToMathMLTree')
  /** Without commands, a typeset formula must show all of its source; `x^2_i` has `i` first. */
  const formula = (tex: string, display: boolean): string => {
    const typeset = typesetFormula(tex, display)
    if (typeset && !tex.includes('\\')) expect(sorted(textOf(typeset)), tex).toBe(sorted(tex))
    return tex
  }
  const inline = (tokens: readonly InlineToken[]): string =>
    tokens
      .map((token) => {
        if (token.kind === 'link') return inline(token.label) + token.url
        if (token.kind === 'math') return formula(token.value, token.display === true)
        const nested = token.kind === 'bold' || token.kind === 'italic'
        return nested ? inline(parseInlineMarkdownTokens(token.value, false, 'tex')) : token.value
      })
      .join('')
  const sentence = (source: string) => inline(parseInlineMarkdownTokens(source, true, 'tex'))
  const document = (source: string): string => {
    const parsed = parseReaderMarkdownBlocks(source, 'tex')
    if (parsed.kind !== 'blocks') throw new Error('Expected blocks')
    return parsed.blocks
      .map((block) => {
        if (block.kind === 'math') return formula(block.expr, true)
        // The interface does not show `lang`, which is only the name of a language.
        if (block.kind === 'code') return block.lang + block.code
        if (block.kind === 'literal-block') return block.text
        if (block.kind === 'heading' || block.kind === 'paragraph') return sentence(block.text)
        if (block.kind === 'ul')
          return block.items.map((item) => (item.checked ? 'x' : '') + sentence(item.text)).join('')
        if (block.kind === 'hr') return ''
        throw new Error(`Unexpected ${block.kind}`)
      })
      .join('')
  }

  const random = randomNumbers(20_261_227)
  for (let count = 0; count < 20_000; count++) {
    const source = pick(random, PARTS, 1 + Math.floor(random() * 14))
    expect(readable(document(source)), JSON.stringify(source)).toBe(readable(source))
  }
  expect(library.mock.calls.length).toBeGreaterThan(1_000)
  for (const [tex] of library.mock.calls)
    expect(tex.replace(/\\[^]/gu, ''), JSON.stringify(tex)).not.toContain('%')
})

it('shows formulas that stay text exactly as they are written', () => {
  const inside = ['*', '*', '**', '_', '[', ']', '](', '(', ')', 'x', '2', '+', ' ', '中']
  // Each of these makes the formula stay text for another reason.
  const reasons = ['%', '\\bad', '\\frac{', '\\href{u}{x}', '\\begin{CD}\\end{CD}', '}']
  const signs = ['$ $', '$$ $$', '\\( \\)', '\\[ \\]'].map((pair) => pair.split(' '))
  const random = randomNumbers(4_711)
  const one = (parts: readonly string[]) => pick(random, parts, 1)
  const many = () => pick(random, inside, 1 + Math.floor(random() * 6))
  const formula = (sign = ''): string => {
    const [open, close] = signs[Math.floor(random() * signs.length)]!
    return `${open}x^1${many()}${sign}${many()}${one(reasons)}y${close}`
  }
  // Two backticks in one line would be code, which wins over formulas.
  const inline = () => {
    const between = one(['±', '，', ' 与 ', '、', '_', '['])
    return ['前 ', formula('`'), between, formula(), between, formula(), ' 后'].join('')
  }
  const block = () => {
    const [open, close] = signs[random() < 0.5 ? 1 : 3]!
    const line = () => `x^1${many()}${one(['`', ''])}${many()}`
    return [open, line(), `${line()}${one(reasons)}y`, close].join(one(['\n', '\n  ']))
  }
  for (let count = 0; count < 100; count++) {
    const sources = Array.from({ length: 20 }, () => (random() < 0.7 ? inline() : block()))
    const { container } = render(
      <SafeMarkdownBlocks
        labels={readingCopy.markdown}
        content={sources.join('\n\n')}
        renderFormula={createFormulaRenderer()}
      />
    )
    const shown = [...container.firstElementChild!.children].map((block) => block.textContent)
    expect(shown).toEqual(sources)
    expect(container.querySelector('em, strong, math, .reader-safe-link')).toBeNull()
    cleanup()
  }
})

it('shows all signs of the text after the end of a formula', () => {
  const starts = [
    ...['>', '> ', '- ', '+ ', '* ', '- [x] ', '1. ', '2025. ', '# ', '## ', '#### '],
    ...['---', '***', '___', '```', '```sh', '````md ', '| a | b |', '']
  ]
  const words = ['5', '%', ' = ', 'x', '（基线）', ' > ', ' - ', ' + ', ' # ', ' | ', '中', ' 2. ']
  const formulas = ['x^2', 'a\n+ b', '90%', '2*3*5%\n`y', '\\bad *a*']
  const random = randomNumbers(815)
  const one = (parts: readonly string[]) => pick(random, parts, 1)
  for (let count = 0; count < 100; count++) {
    const cases = Array.from({ length: 20 }, () => {
      const [open, close] = random() < 0.5 ? ['$$', '$$'] : ['\\[', '\\]']
      const formula = `${open}\n${one(formulas)}${one(['\n', ' '])}${close}`
      const after = `${one(starts)}${pick(random, words, Math.floor(random() * 6))}。`.trimStart()
      return { formula, after, source: `${formula}${one(['', ' '])}${after}` }
    })
    const { container } = render(
      <SafeMarkdownBlocks
        labels={readingCopy.markdown}
        content={cases.map(({ source }) => source).join('\n\n')}
        renderFormula={createFormulaRenderer()}
      />
    )
    const shown = [...container.firstElementChild!.children]
    expect(shown).toHaveLength(2 * cases.length)
    cases.forEach(({ formula, after }, index) => {
      const drawn = shown[2 * index]!
      const isTypeset = /x\^2|a\n/u.test(formula)
      if (isTypeset) expect(drawn.querySelector('math'), formula).not.toBeNull()
      else expect(drawn.textContent).toBe(formula)
      expect(shown[2 * index + 1]!.tagName).toBe('P')
      expect(shown[2 * index + 1]!.textContent).toBe(after)
    })
    cleanup()
  }
})
