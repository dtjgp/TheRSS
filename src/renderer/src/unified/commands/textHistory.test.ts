// @vitest-environment jsdom

import { expect, it } from 'vitest'
import { guardTextHistory } from './textHistory'

it.each(['historyUndo', 'historyRedo'])(
  'lets the menu change only the field with the focus: %s',
  (inputType) => {
    const stop = guardTextHistory()
    const mine = document.body.appendChild(document.createElement('input'))
    const other = document.body.appendChild(document.createElement('textarea'))
    const button = document.body.appendChild(document.createElement('button'))
    const allowed = (target: Element, type = inputType) =>
      target.dispatchEvent(
        new InputEvent('beforeinput', { inputType: type, bubbles: true, cancelable: true })
      )
    mine.focus()
    expect(allowed(mine)).toBe(true)
    expect(allowed(other)).toBe(false)
    button.focus()
    expect(allowed(mine)).toBe(false)
    button.blur()
    expect(allowed(mine)).toBe(false)
    expect(allowed(mine, 'insertText')).toBe(true)
    stop()
    expect(allowed(mine)).toBe(true)
    for (const element of [mine, other, button]) element.remove()
  }
)
