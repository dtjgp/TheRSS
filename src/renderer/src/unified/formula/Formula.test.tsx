// @vitest-environment jsdom

import { fireEvent, render } from '@testing-library/react'
import temml from 'temml'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SafeMarkdownBlocks } from '../../reading/SafeMarkdownBlocks'
import { readingCopy } from '../copy/common'
import { copyWithFormulas } from './copyFormulas'
import { ReportPane } from '../paper/ReportPane'
import {
  createFormulaRenderer,
  MAX_DOCUMENT_ELEMENTS,
  MAX_DOCUMENT_FORMULAS
} from './renderFormula'

afterEach(() => vi.restoreAllMocks())

const MATHML = 'http://www.w3.org/1998/Math/MathML'
const show = (content: string) =>
  render(
    <article onCopy={copyWithFormulas}>
      <SafeMarkdownBlocks
        labels={readingCopy.markdown}
        content={content}
        renderFormula={createFormulaRenderer()}
      />
    </article>
  ).container

/** What a copy of the range puts on the clipboard; null when the browser does it alone. */
function copied(container: HTMLElement, select: (range: Range) => void): string | null {
  const range = document.createRange()
  select(range)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  let text: string | null = null
  const clipboardData = {
    setData: (type: string, value: string) => {
      expect(type).toBe('text/plain')
      text = value
    }
  }
  const handled = !fireEvent.copy(container.querySelector('article')!, { clipboardData })
  expect(handled).toBe(text !== null)
  return text
}

describe('formulas in the reading text', () => {
  it('draws MathML elements inside Chinese text', () => {
    const container = show('其中 $s_l$ 是敏感度。\n\n$$ \\sum_{l=1}^{L} k_l $$')
    const [inline, display] = container.querySelectorAll('math')
    expect(inline!.namespaceURI).toBe(MATHML)
    expect(inline!.querySelector('msub')!.namespaceURI).toBe(MATHML)
    expect(inline!.closest('p')).toHaveTextContent(/^其中 .+ 是敏感度。$/u)
    expect(display!.closest('.tr-formula--display')).not.toBeNull()
    expect(container).not.toHaveTextContent('\\sum')
  })

  it('draws formulas in lists, tables, headings, quotations and emphasis', () => {
    const container = show(
      [
        '## 预算 $k_l$',
        '',
        '- $L$ 是层数',
        '',
        '1. $N$',
        '',
        '| 项 $a$ | 值 |',
        '|---|---|',
        '| $b$ | 1 |',
        '',
        '> 引用 $c$',
        '',
        '**重点 $x^*$** 和 *斜体 $y$*'
      ].join('\n')
    )
    for (const place of ['h3', 'ul', 'ol', 'th', 'td', 'blockquote', 'strong', 'em'])
      expect(container.querySelector(`${place} math`), place).not.toBeNull()
    expect(container).not.toHaveTextContent('$')
  })

  it('shows the source of a formula that cannot be typeset and keeps the rest', () => {
    const container = show('前 $\\frac{a}{$ 后 $b$\n\n$$ \\unknown{x} $$\n\n## 下一节')
    const sources = [...container.querySelectorAll('.tr-formula-source')]
    expect(sources.map((element) => element.textContent)).toEqual([
      '$\\frac{a}{$',
      '$$ \\unknown{x} $$'
    ])
    expect(container.querySelectorAll('math')).toHaveLength(1)
    expect(container.querySelector('h3')).toHaveTextContent('下一节')
    expect(container).not.toHaveTextContent(/error|expected|undefined|position/iu)
  })

  it.each([
    ['乘积 $2*3*5%$', []],
    ['误差 $90%$±$\\sigma$', ['\\sigma']],
    ['值 $$90%$$ 与 $$x$$', ['x']],
    // The same rule for every reason: unknown command, mistake, refused command, environment, size.
    ['共 $\\bad *a* `b [c](d)$ 和 *$x$*', ['x']],
    ['共 \\(\\frac{*a*}{\\)、\\[ \\href{u}{*a*} \\]±$x$', ['x']],
    ['共 $\\begin{alignat}{1}*a*\\end{alignat}$±$x$', ['x']],
    [`共 $${'*a*'.repeat(700)}$±$x$`, ['x']],
    ['**$2*3*5%$** 和 [$*a*%$](u)', []]
  ])('shows a formula that stays text with its signs, and nothing in it: %s', (source, typeset) => {
    const container = show(source)
    const formulas = [...container.querySelectorAll('[data-tex]')]
    expect(formulas.map((formula) => formula.getAttribute('data-tex'))).toEqual(typeset)
    // Without the typeset formulas, only the emphasis and the link around formulas differ.
    for (const formula of formulas) formula.replaceWith(`$${formula.getAttribute('data-tex')!}$`)
    const written = source
      .replace('*$x$*', '$x$')
      .replace('$$x$$', '$x$')
      .replace('**$2*3*5%$**', '$2*3*5%$')
      .replace('[$*a*%$](u)', '$*a*%$ (u)')
    expect(container.querySelector('p')!.textContent).toBe(written)
  })

  it('leaves amounts of money and code alone', () => {
    const container = show('价格 $5 和 $10，运行 `echo $HOME$`。\n\n```\n$$ x $$\n```')
    expect(container.querySelector('math, .tr-formula-source')).toBeNull()
    expect(container).toHaveTextContent('价格 $5 和 $10，运行 echo $HOME$。')
  })

  it('creates no link, image, request or handler from a formula', () => {
    const container = show(
      [
        '$\\href{javascript:alert(1)}{x}$',
        '$\\includegraphics{https://evil.example/a.png}$',
        '$\\style{background:url(https://evil.example)}{x}$',
        '$\\class{tr-main}{x}$',
        '$\\text{<img src=x onerror=alert(1)>}$'
      ].join('\n\n')
    )
    expect(container.querySelector('a, img, script, .tr-main, [onerror], [href]')).toBeNull()
    expect(container.querySelectorAll('.tr-formula-source')).toHaveLength(4)
    expect(container.querySelector('mtext')).toHaveTextContent(/<img/u)
  })

  it('draws nothing else when the library gives something unexpected', () => {
    const node = (type: string, more: object) => ({ type, attributes: {}, children: [], ...more })
    const tree = (child: object) => ({ type: 'math', attributes: {}, children: [child] })
    const library = vi.spyOn(temml, '__renderToMathMLTree')
    library.mockReturnValue(tree(node('script', { children: [{ text: 'alert(1)' }] })) as never)
    expect(show('$x$').querySelector('script')).toBeNull()
    library.mockReturnValue(
      tree(
        node('mi', {
          classes: ['tr-main'],
          attributes: { onclick: 'alert(1)', href: 'https://evil.example', id: 'root' }
        })
      ) as never
    )
    const container = show('$x$')
    expect(container.querySelector('mi')!.attributes).toHaveLength(0)
  })
})

describe('the limits of a document', () => {
  const texts = (container: HTMLElement) => container.querySelector('article')!.textContent

  it('keeps formulas beyond the number as text with their signs', () => {
    const container = show(Array.from({ length: 5_000 }, () => '$x$').join('\n'))
    expect(container.querySelectorAll('math')).toHaveLength(MAX_DOCUMENT_FORMULAS)
    expect(texts(container)!.match(/\$x\$/gu)).toHaveLength(5_000 - MAX_DOCUMENT_FORMULAS)
    // No element for each of them.
    expect(container.querySelectorAll('article *').length).toBeLessThan(
      MAX_DOCUMENT_FORMULAS * 3 + 10
    )
    expect(container.querySelector('.reader-math-inline')).toBeNull()
  })

  it('limits the elements of all formulas together', () => {
    const sum = `${'x+'.repeat(900)}x`
    const container = show(Array.from({ length: 30 }, () => `$$ ${sum} $$`).join('\n\n'))
    const drawn = container.querySelectorAll('math').length
    expect(drawn).toBeGreaterThan(10)
    expect(container.querySelectorAll('math, math *').length).toBeLessThanOrEqual(
      MAX_DOCUMENT_ELEMENTS
    )
    const rest = container.querySelectorAll('.reader-math-equation')
    expect(rest).toHaveLength(30 - drawn)
    expect(rest[0]!.textContent).toBe(`$$ ${sum} $$`)
  })

  it('shows formulas beyond the limit as they are written', () => {
    const container = show(`${'$x$ '.repeat(MAX_DOCUMENT_FORMULAS)}\n\n\\(a*b*c\\)±$d*e*f$`)
    expect(container.querySelector('p:last-child')!.textContent).toBe('\\(a*b*c\\)±$d*e*f$')
  })

  it('counts formulas that cannot be typeset', () => {
    const library = vi.spyOn(temml, '__renderToMathMLTree')
    show(Array.from({ length: 100 }, () => `$\\bad ${'x'.repeat(1_900)}$`).join('\n\n'))
    expect(library.mock.calls.length).toBeLessThan(40)
  })

  it('has one limit for all texts that share a renderer', () => {
    const renderFormula = createFormulaRenderer()
    const part = Array.from({ length: 1_500 }, () => '$x$').join('\n')
    const { container } = render(
      <article>
        <SafeMarkdownBlocks
          labels={readingCopy.markdown}
          content={part}
          renderFormula={renderFormula}
          place="a-"
        />
        <SafeMarkdownBlocks
          labels={readingCopy.markdown}
          content={part}
          renderFormula={renderFormula}
          place="b-"
        />
      </article>
    )
    expect(container.querySelectorAll('math')).toHaveLength(MAX_DOCUMENT_FORMULAS)
  })

  it('does not count again when the same document is drawn again', () => {
    const body = Array.from({ length: 1_500 }, () => '$x$').join('\n')
    const pane = (text: string, focusMode: boolean) => (
      <StrictMode>
        <ReportPane
          date="2026-12-20"
          body={text}
          focusMode={focusMode}
          onToggleFocus={() => undefined}
          onClose={() => undefined}
        />
      </StrictMode>
    )
    const { container, rerender } = render(pane(body, false))
    const library = vi.spyOn(temml, '__renderToMathMLTree')
    for (const focusMode of [true, false, true]) rerender(pane(body, focusMode))
    expect(container.querySelectorAll('math')).toHaveLength(1_500)
    expect(library).not.toHaveBeenCalled()
    // Another document starts with the whole limit again.
    rerender(pane(`${body}\n$y$`, false))
    expect(container.querySelectorAll('math')).toHaveLength(1_501)
  })
})

describe('copying', () => {
  const TEXT = '权重 $w_i$ 之和\n\n$$ \\sum_i w_i $$\n\n- 项 $a$\n- 二'

  it('puts the TeX source in place of the formulas', () => {
    const container = show(TEXT)
    expect(copied(container, (range) => range.selectNodeContents(container))).toBe(
      '权重 $w_i$ 之和\n\n$$\n\\sum_i w_i\n$$\n\n项 $a$\n二'
    )
  })

  it('copies a formula that stays text as it is written', () => {
    const container = show('甲 $x$\n\n$$ 2*3% $$\n\n\\[ \\bad \\]\n\n乙 \\(\\bad\\)')
    expect(copied(container, (range) => range.selectNodeContents(container))).toBe(
      '甲 $x$\n\n$$ 2*3% $$\n\n\\[ \\bad \\]\n\n乙 \\(\\bad\\)'
    )
  })

  it('copies a formula as a whole when only a part of it is selected', () => {
    const container = show(TEXT)
    const part = container.querySelector('msub')!
    expect(copied(container, (range) => range.selectNodeContents(part))).toBe('$w_i$')
    expect(
      copied(container, (range) => {
        range.setStart(part.firstChild!, 0)
        range.setEndAfter(part.closest('p')!.lastChild!)
      })
    ).toBe('$w_i$ 之和')
  })

  it('leaves a selection without formulas to the browser', () => {
    const container = show(TEXT)
    const item = container.querySelectorAll('li')[1]!
    expect(copied(container, (range) => range.selectNodeContents(item))).toBeNull()
    expect(copied(container, (range) => range.setStart(item, 0))).toBeNull()
  })

  it('separates table cells and leaves out closed parts and buttons', () => {
    const { container } = render(
      <article onCopy={copyWithFormulas}>
        <button type="button">Button</button>
        <SafeMarkdownBlocks
          labels={readingCopy.markdown}
          content={'| $a$ | b |\n|---|---|\n| 1 | 2 |'}
          renderFormula={createFormulaRenderer()}
        />
        <details>
          <summary>Source</summary>
          <p>Hidden</p>
        </details>
      </article>
    )
    expect(copied(container, (range) => range.selectNodeContents(container))).toBe(
      '$a$\tb\n1\t2\n\nSource'
    )
  })
})
