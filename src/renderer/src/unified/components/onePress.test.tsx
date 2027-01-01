// @vitest-environment jsdom

import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pressNo } from '../today/press.testSupport'
import { useOnePress } from './onePress'

const pressed = vi.fn<(name: string) => void>()

/** A button that switches something, and one that does something, in one list. */
function List({ subject, isGone = false }: { subject?: string; isGone?: boolean }) {
  const onePress = useOnePress(subject)
  const [isOn, setOn] = useState(false)
  return (
    <div {...onePress}>
      {!isGone && <button onClick={() => pressed('action')}>action</button>}
      <button
        aria-pressed={isOn}
        onClick={() => {
          setOn(!isOn)
          pressed('one')
        }}
      >
        one
      </button>
      <button aria-pressed={false} onClick={() => pressed('two')}>
        <span>two</span>
      </button>
      <p onClick={() => pressed('words')}>words</p>
      <input aria-label="field" onClick={() => pressed('field')} />
    </div>
  )
}
/** Beside the list there is a menu, which knows nothing about this rule. */
const page = (list: { subject?: string; isGone?: boolean } = {}) => (
  <>
    <button onClick={(event) => event.stopPropagation()}>menu</button>
    <p>text</p>
    <List {...list} />
  </>
)
const click = (name: string, detail: number) => fireEvent.click(screen.getByText(name), { detail })
const names = () => pressed.mock.calls.map(([name]) => name)

beforeEach(() => void pressed.mockClear())

describe('the clicks of one series', () => {
  it('all switch the button where the series began', () => {
    render(page())
    for (const detail of [1, 2, 3, 4]) click('one', detail)
    expect(names()).toEqual(['one', 'one', 'one', 'one'])
    expect(screen.getByText('one')).toHaveAttribute('aria-pressed', 'false')
  })

  it('do something only once', () => {
    render(page())
    for (const detail of [1, 2, 3]) click('action', detail)
    expect(names()).toEqual(['action'])
  })

  it.each(['menu', 'text', 'action', 'two'])(
    'that began at “%s” do not switch another button',
    (from) => {
      render(page())
      click(from, 1)
      pressed.mockClear()
      // The third click has the same button as the second one, but the series is still the old one.
      click('one', 2)
      click('one', 3)
      expect(names()).toEqual([])
      click('one', 1)
      click('one', 2)
      expect(names()).toEqual(['one', 'one'])
    }
  )

  it('do not switch a button again after another place was hit', () => {
    render(page())
    click('one', 1)
    click('text', 2)
    click('one', 3)
    expect(names()).toEqual(['one'])
  })

  it('do not count when the page did not see where they began', () => {
    render(page())
    click('menu', 1)
    click('two', 2)
    expect(names()).toEqual([])
  })

  it('do not switch another subject with the same button', () => {
    const view = render(page({ subject: 'A' }))
    const button = screen.getByText('one')
    click('one', 1)
    view.rerender(page({ subject: 'B' }))
    expect(screen.getByText('one')).toBe(button)
    click('one', 2)
    click('one', 3)
    expect(names()).toEqual(['one'])
    click('one', 1)
    click('one', 2)
    expect(names()).toEqual(['one', 'one', 'one'])
  })
})

describe('the focus during a series of clicks', () => {
  const at = (name: string) =>
    name === 'field'
      ? screen.getByRole('textbox', { name })
      : (screen.getByText(name).closest('button') ?? screen.getByText(name))
  const goTo = (name: string) => act(() => at(name).focus())

  it.each([
    ['menu', 'one'],
    ['menu', 'action'],
    ['menu', 'two'],
    ['menu', 'words'],
    ['menu', 'field'],
    ['action', 'one'],
    ['action', 'words'],
    ['one', 'action'],
    ['text', 'one'],
    ['words', 'two'],
    ['field', 'action']
  ])('stays where the click on “%s” has put it, also over “%s”', (from, to) => {
    render(page())
    pressNo(1, at(from))
    // What the first click did has chosen another place.
    goTo('one')
    pressed.mockClear()
    for (const detail of [2, 3]) {
      pressNo(detail, at(to))
      expect(at('one')).toHaveFocus()
    }
    expect(names()).toEqual([])
    pressNo(1, at(to))
    expect(names()).toEqual(to === 'menu' ? [] : [to])
  })

  it.each([1, 2, 3])('goes to the button that is switched by click %i', (detail) => {
    render(page())
    for (let count = 1; count < detail; count++) pressNo(count, at('one'))
    goTo('two')
    expect(pressNo(detail, at('one'))).toBe(true)
    expect(at('one')).toHaveFocus()
    expect(names()).toHaveLength(detail)
  })

  it('does not follow a button that stands for another subject by now', () => {
    const view = render(page({ subject: 'A' }))
    pressNo(1, at('one'))
    goTo('two')
    view.rerender(page({ subject: 'B' }))
    pressNo(2, at('one'))
    expect(at('two')).toHaveFocus()
    pressNo(1, at('one'))
    expect(at('one')).toHaveFocus()
  })

  it.each(['words', 'field'])('lets a double click in “%s” select a word', (name) => {
    render(page())
    for (const detail of [1, 2, 3]) expect(pressNo(detail, at(name))).toBe(true)
    expect(names()).toEqual([name, name, name])
  })

  it('goes to every button that is pressed by itself, and with another mouse button', () => {
    render(page())
    for (const name of ['action', 'two', 'one']) {
      expect(pressNo(1, at(name))).toBe(true)
      expect(at(name)).toHaveFocus()
    }
    // The menu of a row begins like this, right after a click on another place.
    expect(pressNo(2, at('action'), 2)).toBe(true)
  })
})

describe('a click of its own', () => {
  it('always counts, also right after another one and without a mouse', () => {
    render(page())
    click('menu', 1)
    click('one', 1)
    click('two', 1)
    click('one', 0)
    click('action', 0)
    expect(names()).toEqual(['one', 'two', 'one', 'action'])
  })
})

describe('a key that stays down', () => {
  const press = (name: string, key: string, repeat = false) =>
    fireEvent.keyDown(screen.getByText(name), { key, repeat })

  it.each(['Enter', ' '])('does nothing more with %j on any button', (key) => {
    render(page())
    expect(press('one', key)).toBe(true)
    expect(press('one', key, true)).toBe(false)
    expect(press('two', key, true)).toBe(false)
    expect(press('two', key)).toBe(true)
    expect(press('two', 'ArrowDown', true)).toBe(true)
  })
})
