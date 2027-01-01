import { act } from '@testing-library/react'
import { expect } from 'vitest'
import { chineseIn } from './chineseIn.testSupport'
import { setLanguage } from './language'

const READ = ['aria-label', 'title', 'placeholder']
const elements = () => [...document.body.querySelectorAll('*')]
/** All that a person reads or hears, in the order of the page. */
const texts = () =>
  elements().flatMap((element) => [
    ...READ.map((name) => element.getAttribute(name)),
    ...[...element.childNodes].map((node) =>
      node.nodeType === Node.TEXT_NODE ? node.textContent : null
    )
  ])

/** Changes to English. Nothing Chinese stays, and `inEnglish` can look at the page. */
export function toEnglish(inEnglish: () => void = () => undefined): void {
  act(() => setLanguage('en'))
  expect(chineseIn(document.body)).toEqual([])
  inEnglish()
}

/** There and back: no text stays in the other language, and no element is made anew. */
export function roundTrip(inEnglish?: () => void): void {
  expect(chineseIn(document.body).length).toBeGreaterThan(0)
  const [before, shown] = [texts(), elements()]
  toEnglish(inEnglish)
  act(() => setLanguage('zh'))
  expect(texts()).toEqual(before)
  const now = elements()
  expect(now.filter((element, index) => element !== shown[index])).toEqual([])
}
