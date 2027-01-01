export interface Residue {
  readonly text: string
  /** Where it is: the text of an element, or an attribute that a person reads or hears. */
  readonly place: string
}

const READ = ['aria-label', 'aria-description', 'aria-valuetext', 'title', 'placeholder', 'alt']

/**
 * The Chinese letters that are left below `root`, without the name of the language itself. What was
 * read aloud keeps its words, because a change would be read again (`MessageBar.tsx`).
 */
export function chineseIn(root: Element): readonly Residue[] {
  const found: Residue[] = []
  const check = (text: string | null, place: string) => {
    if (text && /\p{Script=Han}/u.test(text)) found.push({ text: text.trim(), place })
  }
  const nameOf = (element: Element) =>
    `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(' ')[0]}` : ''}`
  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (element.matches('option[lang="zh-CN"], .tr-messages [aria-live="polite"] *')) continue
    for (const name of READ) check(element.getAttribute(name), `${nameOf(element)}[${name}]`)
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
      check(element.value, `${nameOf(element)}[value]`)
    for (const node of element.childNodes)
      if (node.nodeType === Node.TEXT_NODE) check(node.textContent, nameOf(element))
  }
  return found
}
