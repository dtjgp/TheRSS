// @vitest-environment jsdom

import { act, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fullDate, listCopy } from '../copy/common'
import { DateStrip } from './DateStrip'

const DATES = ['2026-12-20', '2026-12-19', '2026-12-18', '2026-12-17', '2026-11-10']

/** jsdom has no layout: here the line holds this many days, and more of them wrap below it. */
let capacity = 5
let resized: () => void
let titleWidth = 90

beforeEach(() => {
  capacity = 5
  titleWidth = 90
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.querySelectorAll('.tr-day').length > capacity ? 40 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(32)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => titleWidth)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const show = (dates: readonly string[] = DATES, active = dates[0]!) => {
  const onSelect = vi.fn()
  const strip = (date: string) => (
    <div>
      <h1>Title</h1>
      <DateStrip dates={dates} active={date} onSelect={onSelect} />
    </div>
  )
  const { rerender } = render(strip(active))
  return { onSelect, choose: (date: string) => rerender(strip(date)) }
}
const days = () =>
  screen
    .getAllByRole('button')
    .filter((button) => button.className === 'tr-day')
    .map((button) => button.getAttribute('aria-label'))
const more = () => screen.queryByRole('button', { name: listCopy.moreDates })

it('shows no menu while every date is on the line', () => {
  show()
  expect(days()).toEqual([...DATES].reverse().map(fullDate))
  expect(more()).toBeNull()
})

it('leaves out days that would wrap, and lists them in the menu', async () => {
  capacity = 3
  const { onSelect } = show()
  expect(days()).toEqual(['2026-12-18', '2026-12-19', '2026-12-20'].map(fullDate))
  const user = userEvent.setup()
  await user.click(more()!)
  expect(screen.getAllByRole('menuitemradio')).toHaveLength(5)
  await user.click(screen.getByRole('menuitemradio', { name: fullDate('2026-11-10') }))
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('2026-11-10')
})

it('always keeps the chosen day', () => {
  capacity = 0
  const { choose } = show()
  expect(days()).toEqual([fullDate('2026-12-20')])
  choose('2026-11-10')
  expect(days()).toEqual([fullDate('2026-11-10')])
})

it('uses the space again when the line grows', () => {
  capacity = 2
  show()
  expect(days()).toHaveLength(2)
  capacity = 4
  titleWidth = 91
  act(() => resized())
  expect(days()).toHaveLength(4)
})
