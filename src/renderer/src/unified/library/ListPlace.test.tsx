// @vitest-environment jsdom

import { render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkKey } from '../../../../shared/library'
import { ListPlace, type ListPlaceProps } from './ListPlace'

/** jsdom has no layout. Every row is 100 points high here, and the list shows 250 points. */
const ROW = 100
/** In a narrow window the reader hides the list. */
let isNarrow = false
const isHidden = () => isNarrow && screen.queryByRole('button', { name: 'reader' }) !== null
const property = (name: string, get: (element: HTMLElement) => number) =>
  vi.spyOn(HTMLElement.prototype, name as 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return get(this)
  })
beforeEach(() => {
  isNarrow = false
  property('offsetTop', (element) => [...element.parentElement!.children].indexOf(element) * ROW)
  property('offsetHeight', () => ROW)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() =>
    isHidden() ? 0 : 250
  )
})
afterEach(() => vi.restoreAllMocks())

type State = Partial<Omit<ListPlaceProps, 'rowKeys' | 'orderKeys'>> & {
  readonly rows: string
  readonly order?: string
  readonly control?: boolean
}
const titleRef = createRef<HTMLHeadingElement>()
const moreRef = createRef<HTMLButtonElement>()
const controlRef = createRef<HTMLButtonElement>()
const nextRef = createRef<HTMLButtonElement>()
function List({ rows, order = rows, control = false, openKey = null, ...props }: State) {
  const keys = [...rows] as unknown as WorkKey[]
  return (
    <main>
      <section>
        <h1 ref={titleRef} tabIndex={-1}>
          Title
        </h1>
        <button ref={nextRef}>next</button>
        {control && <button ref={controlRef}>control</button>}
        <ListPlace
          listId="list"
          rowKeys={keys}
          orderKeys={[...order] as unknown as WorkKey[]}
          openKey={openKey}
          isReadingMore={false}
          isShown
          titleRef={titleRef}
          moreRef={moreRef}
          successors={[[controlRef, () => nextRef.current]]}
          {...props}
        >
          <ul>
            {keys.map((key) => (
              <li key={key}>
                <button data-work={key}>{key}</button>
              </li>
            ))}
          </ul>
          <button ref={moreRef}>more</button>
        </ListPlace>
      </section>
      {openKey && <button>reader</button>}
    </main>
  )
}
function show(state: State) {
  const view = render(<List {...state} />)
  const scroller = view.container.querySelector<HTMLElement>('.tr-scroll')!
  return { scroller, update: (next: State) => view.rerender(<List {...next} />) }
}
const at = (name: string) => screen.getByRole('button', { name })

describe('the place of the rows', () => {
  it('stays when rows come and go above it', () => {
    const { scroller, update } = show({ rows: 'abcdefgh' })
    scroller.scrollTop = 320
    update({ rows: 'xyabcdefgh' })
    expect(scroller.scrollTop).toBe(520)
    update({ rows: 'bcdefgh' })
    expect(scroller.scrollTop).toBe(220)
  })

  it('is the nearest that is left when the same list has become shorter', () => {
    const { scroller, update } = show({ rows: 'abcdefgh' })
    scroller.scrollTop = 520
    // The rows of another wiki are read, and until then there are none.
    update({ rows: '' })
    scroller.scrollTop = 0
    update({ rows: 'abcd' })
    expect(scroller.scrollTop).toBe(320)
  })

  it('is the same distance from the top when no row is left of the same list', () => {
    const { scroller, update } = show({ rows: 'abcdefgh' })
    scroller.scrollTop = 520
    update({ rows: '' })
    scroller.scrollTop = 0
    // While nothing is there, the place is only remembered.
    update({ rows: '' })
    expect(scroller.scrollTop).toBe(0)
    update({ rows: 'pqrstuvw' })
    expect(scroller.scrollTop).toBe(520)
    // Another choice of the user starts at the top.
    update({ rows: '', listId: 'other' })
    update({ rows: 'abcdefgh', listId: 'other' })
    expect(scroller.scrollTop).toBe(0)
  })

  it('goes to the next row when the one at the top has gone', () => {
    const { scroller, update } = show({ rows: 'abcdefgh' })
    scroller.scrollTop = 320
    update({ rows: 'abcefgh' })
    expect(scroller.scrollTop).toBe(320)
    // Two rows before it have gone as well.
    update({ rows: 'cfgh' })
    expect(scroller.scrollTop).toBe(120)
  })

  it('stays at the very top, where new rows are seen, and at the end without a next row', () => {
    const { scroller, update } = show({ rows: 'abcdef' })
    update({ rows: 'xabcdef' })
    expect(scroller.scrollTop).toBe(0)
    scroller.scrollTop = 550
    update({ rows: 'xabcd' })
    expect(scroller.scrollTop).toBe(550)
  })

  it('comes back after the list was hidden, and starts again for another list', () => {
    const { scroller, update } = show({ rows: 'abcdefgh' })
    scroller.scrollTop = 320
    isNarrow = true
    update({ rows: 'abcdefgh', openKey: 'd' as WorkKey })
    scroller.scrollTop = 0
    update({ rows: 'xabcdefgh', openKey: 'e' as WorkKey })
    update({ rows: 'xabcdefgh', openKey: null })
    expect(scroller.scrollTop).toBe(420)
    nextRef.current!.focus()
    update({ rows: 'abc', listId: 'other' })
    expect(scroller.scrollTop).toBe(0)
  })

  it('moves only so far that the open row is seen', () => {
    const { scroller, update } = show({ rows: 'abcdefgh' })
    scroller.scrollTop = 100
    update({ rows: 'abcdefgh', openKey: 'c' as WorkKey })
    expect(scroller.scrollTop).toBe(100)
    update({ rows: 'abcdefgh', openKey: 'e' as WorkKey })
    expect(scroller.scrollTop).toBe(250)
    update({ rows: 'abcdefgh', openKey: 'b' as WorkKey })
    expect(scroller.scrollTop).toBe(100)
  })

  it('shows an open row that was found later, unless the user has scrolled', () => {
    const { scroller, update } = show({ rows: 'abc', openKey: 'g' as WorkKey })
    scroller.scrollTop = 50
    update({ rows: 'abcdefgh', openKey: 'g' as WorkKey })
    expect(scroller.scrollTop).toBe(50)
    update({ rows: 'abc', openKey: 'g' as WorkKey })
    scroller.scrollTop = 0
    update({ rows: 'abc', openKey: 'g' as WorkKey })
    update({ rows: 'abcdefgh', openKey: 'g' as WorkKey })
    expect(scroller.scrollTop).toBe(450)
  })
})

describe('the focus', () => {
  it('goes to the next row, to the one before, and then to the title', () => {
    const { update } = show({ rows: 'abc' })
    at('b').focus()
    update({ rows: 'ac' })
    expect(at('c')).toHaveFocus()
    update({ rows: 'a' })
    expect(at('a')).toHaveFocus()
    update({ rows: '' })
    expect(titleRef.current).toHaveFocus()
  })

  it('stays on a row that gets another place', () => {
    const { update } = show({ rows: 'abcd' })
    at('a').focus()
    update({ rows: 'dabc' })
    expect(at('a')).toHaveFocus()
  })

  it('comes back from the reader, but only when nobody else has it', () => {
    const { update } = show({ rows: 'abc', openKey: 'b' as WorkKey })
    at('reader').focus()
    update({ rows: 'abc' })
    expect(at('b')).toHaveFocus()
    update({ rows: 'abc', openKey: 'b' as WorkKey })
    at('a').focus()
    update({ rows: 'ac' })
    expect(at('a')).toHaveFocus()
  })

  it('comes back to the neighbour of an open work without a row', () => {
    const { update } = show({ rows: 'ac', order: 'abc', openKey: 'b' as WorkKey })
    at('reader').focus()
    update({ rows: 'ac' })
    expect(at('c')).toHaveFocus()
  })

  it('waits until the list can be seen again', () => {
    const { update } = show({ rows: 'abc', openKey: 'b' as WorkKey, isShown: false })
    at('reader').focus()
    update({ rows: 'ac', isShown: false })
    expect(document.body).toHaveFocus()
    update({ rows: 'ac' })
    expect(at('c')).toHaveFocus()
  })

  it('goes from the button to the first new row, and stays there without one', () => {
    const { update } = show({ rows: 'ab' })
    at('more').focus()
    update({ rows: 'ab', isReadingMore: true })
    update({ rows: 'ab' })
    expect(at('more')).toHaveFocus()
    update({ rows: 'ab', isReadingMore: true })
    update({ rows: 'abcd' })
    expect(at('c')).toHaveFocus()
  })

  it('goes from a control that has gone to its successor', () => {
    const { update } = show({ rows: 'ab', control: true })
    at('control').focus()
    update({ rows: 'ab' })
    expect(nextRef.current).toHaveFocus()
  })
})
