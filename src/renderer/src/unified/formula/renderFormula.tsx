import { useState } from 'react'
import type { RenderFormula } from '../../reading/SafeMarkdownBlocks'
import { Formula } from './Formula'
import { typesetFormula, type FormulaElement } from './typesetFormula'

/** What the text of one open document can have; later formulas stay as they are written. */
export const MAX_DOCUMENT_FORMULAS = 2_000
export const MAX_DOCUMENT_ELEMENTS = 40_000
/** Also counts formulas that cannot be typeset, because the library reads those too. */
export const MAX_DOCUMENT_TEX = 60_000

const countElements = (formula: FormulaElement): number =>
  formula.children.reduce<number>(
    (sum, child) => sum + (typeof child === 'string' ? 0 : countElements(child)),
    1
  )

/**
 * Draws the formulas of one document within one limit for all its parts. The decision for a place is
 * kept, so drawing the same text again changes nothing and costs nothing. The first formula beyond
 * a limit ends the typesetting; what follows it is text.
 */
export function createFormulaRenderer(): RenderFormula {
  const decided = new Map<string, FormulaElement | null>()
  let formulas = 0
  let elements = 0
  let length = 0
  let full = false
  return (tex, display, place, source) => {
    let formula = decided.get(place)
    if (formula === undefined) {
      length += tex.length
      full ||= ++formulas > MAX_DOCUMENT_FORMULAS || length > MAX_DOCUMENT_TEX
      if (full) return null
      formula = typesetFormula(tex, display)
      elements += formula ? countElements(formula) : 1
      if (elements > MAX_DOCUMENT_ELEMENTS) {
        full = true
        return null
      }
      decided.set(place, formula)
    }
    return <Formula key={place} tex={tex} source={source} display={display} formula={formula} />
  }
}

/** One renderer for as long as the document stays the same. `sources` are all texts it draws. */
export function useFormulaRenderer(...sources: readonly string[]): RenderFormula {
  const [current, setCurrent] = useState(() => ({ sources, render: createFormulaRenderer() }))
  if (sources.every((source, index) => source === current.sources[index])) return current.render
  const next = { sources, render: createFormulaRenderer() }
  setCurrent(next)
  return next.render
}
