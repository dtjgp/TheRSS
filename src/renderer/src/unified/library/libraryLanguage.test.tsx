// @vitest-environment jsdom

import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyCopy, TAB_NAMES, workListCopy, type LibraryTab } from '../copy/library'
import { setLanguage } from '../copy/language'
import { roundTrip, toEnglish } from '../copy/roundTrip.testSupport'
import { refuse } from '../today/fakeReader.testSupport'
import {
  button,
  choose,
  end,
  fill,
  newReader,
  reader,
  settle,
  show
} from './libraryPage.testSupport'

/** LA6 and LA8 for the library: every state changes its language while it is on screen. */
beforeEach(() => {
  setLanguage('zh')
  newReader()
})
afterEach(() => setLanguage('zh'))

describe('the library', () => {
  it.each(Object.keys(TAB_NAMES) as LibraryTab[])('changes its empty tab: %s', async (tab) => {
    await show(tab)
    expect(screen.getByText(emptyCopy[tab].text)).toBeVisible()
    roundTrip(() => {
      expect(screen.getAllByRole('tab').map(({ textContent }) => textContent)).toEqual([
        ...['Read later', 'Saved', 'Analyzed', 'Dismissed']
      ])
      expect(screen.getByRole('heading', { name: 'Nothing here yet' })).toBeVisible()
      expect(screen.getByRole('option', { name: 'Not in it or not confirmed' })).toBeInTheDocument()
    })
  })

  it('changes its numbers, and a list that a filter has emptied', async () => {
    fill(51)
    const { user } = await show()
    roundTrip(() => expect(end()).toBe('Show 50 moreShowing 50 of 51'))
    await user.click(button('文章'))
    await settle()
    expect(screen.getByText(workListCopy.noMatch)).toBeVisible()
    roundTrip(() => {
      expect(screen.getByText('Nothing matches the filters')).toBeVisible()
      expect(button('Articles')).toHaveAttribute('aria-pressed', 'true')
    })
  })

  it('stays on its tab and keeps its filter for the next reading', async () => {
    fill(3)
    const { user } = await show('saved')
    toEnglish()
    expect(screen.getByRole('tab', { name: 'Saved' })).toHaveAttribute('aria-selected', 'true')
    await choose(user, 'queued')
    expect(end()).toBe('3 items')
  })

  it('changes a failure of the whole list', async () => {
    reader.library.list.auto = refuse
    await show()
    expect(button(workListCopy.retry)).toBeVisible()
    roundTrip(() => expect(button('Try again')).toBeVisible())
  })

  it('says in the new language that the rest of a list was not read', async () => {
    fill(51)
    const { user } = await show()
    await user.click(button(/^Work 50/u))
    await settle()
    reader.library.list.auto = refuse
    const next = screen.getByRole('button', { name: '下一篇' })
    await user.click(next)
    await settle()
    const said = () =>
      screen
        .getAllByRole('status')
        .filter((one) => one.textContent?.includes(workListCopy.moreFailed))
    expect(said()).toHaveLength(2)
    roundTrip(() => expect(said()).toHaveLength(2))
  })
})
