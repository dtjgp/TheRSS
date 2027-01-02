import { Fragment, type ReactNode } from 'react'
import { findCodeSpans, findInlineMath } from '../../../../shared/readerMath'
import { useFormulaRenderer } from '../formula/renderFormula'

/**
 * Plain text with typeset formulas. Everything else is shown exactly as it is written, with its
 * spaces and line ends: a saved note or an abstract is not Markdown.
 */
export function FormulaText({ text }: { readonly text: string }) {
  const renderFormula = useFormulaRenderer(text)
  const parts: ReactNode[] = []
  let shown = 0
  for (const { start, end, tex, display } of findInlineMath(text, findCodeSpans(text))) {
    const source = text.slice(start, end)
    parts.push(
      <Fragment key={start}>
        {text.slice(shown, start)}
        {renderFormula(tex, display, String(start), source) ?? source}
      </Fragment>
    )
    shown = end
  }
  return (
    <div className="tr-formula-text">
      {parts}
      {text.slice(shown)}
    </div>
  )
}
