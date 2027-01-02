// @vitest-environment jsdom

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MAX_DOCUMENT_FORMULAS } from '../formula/renderFormula'
import { FormulaText } from './FormulaText'

/** What a reader sees, with the source of every typeset formula in its place. */
function show(text: string) {
  const { container } = render(<FormulaText text={text} />)
  const typeset = [...container.querySelectorAll('[data-tex]')]
  const formulas = typeset.map((element) => [
    element.getAttribute('data-tex'),
    element.hasAttribute('data-display')
  ])
  const copy = container.cloneNode(true) as HTMLElement
  for (const element of copy.querySelectorAll('[data-tex]')) element.replaceWith('\u25a1')
  return { container, formulas, rest: copy.textContent }
}

describe('FormulaText', () => {
  it.each([
    ['代价 $x$ 很小', [['x', false]], '代价 □ 很小'],
    ['代价 \\(x\\) 很小', [['x', false]], '代价 □ 很小'],
    ['代价 $$x$$ 很小', [['x', true]], '代价 □ 很小'],
    [
      '$a$ 和 $b$',
      [
        ['a', false],
        ['b', false]
      ],
      '□ 和 □'
    ]
  ])('typesets the formulas of %s', (text, formulas, rest) => {
    expect(show(text)).toMatchObject({ formulas, rest })
  })

  it.each([
    '# 标题',
    '- 项目\n- 项目',
    '1. 第一\n2. 第二',
    '*星号* 和 **两个** _下划线_',
    '[链接](https://example.org/a_b)',
    '行内 `$x$` 代码',
    '$5 到 $10',
    '两个  空格\t和制表符  ',
    '第一行\n\n\n第四行\n',
    '跨行 $$\nx + y\n$$ 公式',
    '<script>alert(1)</script> &amp;',
    ''
  ])('shows %j exactly as it is written', (text) => {
    const { container, formulas, rest } = show(text)
    expect(formulas).toEqual([])
    expect(rest).toBe(text)
    expect(container.querySelector('a, h1, ul, ol, em, strong, script')).toBeNull()
  })

  it('shows a formula with a mistake with its signs', () => {
    const text = '前 $\\href{https://example.org}{x}$ 后'
    const { formulas, rest } = show(text)
    expect(formulas).toEqual([])
    expect(rest).toBe(text)
  })

  it('shows the source of the formulas after the limit', () => {
    const more = 3
    const { formulas, rest } = show('$x$ '.repeat(MAX_DOCUMENT_FORMULAS + more))
    expect(formulas).toHaveLength(MAX_DOCUMENT_FORMULAS)
    expect(rest!.endsWith('□ ' + '$x$ '.repeat(more))).toBe(true)
  })
})
