import type { ClipboardEvent } from 'react'

/** The number of line ends around these elements; every other element is part of its line. */
const LINE_ENDS: Readonly<Record<string, number>> = Object.fromEntries([
  ...['P', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'TABLE', 'PRE', 'BLOCKQUOTE', 'HR'].map((tag) => [
    tag,
    2
  ]),
  ...['DIV', 'SECTION', 'LI', 'TR', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD'].map((tag) => [tag, 1])
])

/** Plain text of a selected part of the article, with TeX in place of the formulas. */
function plainText(root: Node): string {
  let text = ''
  let pending = 0
  const add = (value: string) => {
    if (!value) return
    if (text) text += '\n'.repeat(pending)
    pending = 0
    text += value
  }
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) add(node.nodeValue ?? '')
    if (!(node instanceof Element)) {
      if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) node.childNodes.forEach(visit)
      return
    }
    const tex = node.getAttribute('data-tex')
    const display = node.hasAttribute('data-display')
    const lineEnds = display ? 2 : (LINE_ENDS[node.tagName] ?? 0)
    pending = Math.max(pending, lineEnds)
    if (tex !== null) add(display ? `$$\n${tex}\n$$` : `$${tex}$`)
    else if (node.tagName === 'DETAILS' && !node.hasAttribute('open'))
      node.querySelectorAll(':scope > summary').forEach(visit)
    else if (node.tagName !== 'BUTTON') node.childNodes.forEach(visit)
    if (/^T[DH]$/u.test(node.tagName) && node.nextElementSibling) add('\t')
    pending = Math.max(pending, lineEnds)
  }
  visit(root)
  return text
}

const formulaAround = (node: Node): Element | null =>
  (node instanceof Element ? node : node.parentElement)?.closest('[data-tex]') ?? null

/**
 * Copies the TeX source of the selected formulas; the characters of a typeset formula alone lose its
 * structure. A selection without formulas is copied by the browser as usual.
 */
export function copyWithFormulas(event: ClipboardEvent): void {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0).cloneRange()
  const first = formulaAround(range.startContainer)
  const last = formulaAround(range.endContainer)
  if (first) range.setStartBefore(first)
  if (last) range.setEndAfter(last)
  const selected = range.cloneContents()
  if (!selected.querySelector('[data-tex]')) return
  event.clipboardData.setData('text/plain', plainText(selected))
  event.preventDefault()
}
