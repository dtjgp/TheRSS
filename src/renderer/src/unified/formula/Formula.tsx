import { createElement, memo, type ReactNode } from 'react'
import type { FormulaElement, FormulaNode } from './typesetFormula'

const draw = (node: FormulaNode, key: number): ReactNode =>
  typeof node === 'string'
    ? node
    : createElement(node.tag, { key, ...node.props }, ...node.children.map(draw))

/**
 * One typeset formula, or `source` when `formula` is null. A copy gives `data-tex` of a typeset
 * formula and the text itself of the other one.
 */
export const Formula = memo(function Formula({
  tex,
  source,
  display,
  formula
}: {
  readonly tex: string
  readonly source: string
  readonly display: boolean
  readonly formula: FormulaElement | null
}) {
  const block = display ? '' : undefined
  if (!formula) {
    const kind = display ? ' tr-formula-source--display' : ''
    return (
      <code className={`tr-formula-source${kind}`} data-display={block}>
        {source}
      </code>
    )
  }
  return (
    <span
      className={display ? 'tr-formula tr-formula--display' : 'tr-formula'}
      data-tex={tex}
      data-display={block}
    >
      {draw(formula, 0)}
    </span>
  )
})
