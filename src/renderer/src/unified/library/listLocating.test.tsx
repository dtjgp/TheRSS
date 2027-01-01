// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { TYPE_NAMES, workListCopy } from '../copy/library'
import { listCopy, readerCopy } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import {
  button,
  choose,
  current,
  end,
  fill,
  inPane,
  inRow,
  keyOf,
  lists,
  newReader,
  pane,
  put,
  putFirst,
  reader,
  region,
  rowOf,
  rows,
  settle,
  show,
  shownKeys
} from './libraryPage.testSupport'

beforeEach(newReader)

const more = async () => {
  fireEvent.click(region().querySelector('.tr-list-end button')!)
  await settle()
}
const press = async (name: string) => {
  fireEvent.click(inPane(name))
  await settle()
}
const openRow = async (index: number) => {
  fireEvent.click(rowOf(index))
  await settle()
}
/** Every following page waits. The first `pages` of them are answered at once. */
function holdListAfter(pages: number) {
  const { list } = reader.library
  const answer = list.auto!
  const since = list.count
  list.auto = (request) =>
    list.count - since <= pages ? answer(request) : (new Promise(() => undefined) as never)
  return {
    /** Everything is answered again. What waited is lost, as after a change of the page. */
    end: () => (list.auto = answer)
  }
}

describe('the open work after a change of the filters', () => {
  it('is looked for as far as it takes, and its reader stays', async () => {
    fill(400)
    await show()
    for (let page = 0; page < 7; page += 1) await more()
    await openRow(330)
    fireEvent.click(button(TYPE_NAMES.paper))
    await settle()
    expect(pane()).not.toBeNull()
    expect(current()).toBe(keyOf(330))
    expect(end()).toContain(workListCopy.shown(350, 400))
    await press(readerCopy.next)
    expect(current()).toBe(keyOf(331))
  })

  it('does not hold the first rows back, and cannot lead anywhere before it is found', async () => {
    fill(260)
    await show()
    for (let page = 0; page < 5; page += 1) await more()
    await openRow(230)
    const held = holdListAfter(2)
    fireEvent.click(button(TYPE_NAMES.paper))
    await settle()
    expect(rows()).toHaveLength(50)
    expect(end()).toContain(workListCopy.shown(50, 260))
    expect(pane()).not.toBeNull()
    expect(current()).toBeUndefined()
    expect(inPane(readerCopy.next)).toBeDisabled()
    expect(inPane(readerCopy.previous)).toBeDisabled()
    // The user can go on in the list meanwhile, and the search goes on with it.
    held.end()
    await more()
    expect(current()).toBe(keyOf(230))
    expect(shownKeys()).toHaveLength(250)
  })

  it('closes the reader when the whole list does not have it, and keeps only the first rows', async () => {
    fill(260)
    reader.library.recorded = new Set(
      Array.from({ length: 200 }, (_, index) => keyOf(index + 1).slice(6))
    )
    const { user } = await show()
    for (let page = 0; page < 5; page += 1) await more()
    await openRow(230)
    await user.selectOptions(screen.getByRole('combobox', { name: workListCopy.wiki }), '已收录')
    await settle()
    expect(pane()).toBeNull()
    expect(rows()).toHaveLength(50)
    expect(end()).toContain(workListCopy.shown(50, 200))
  })

  it('stays open when the search fails, says so, and is found after “retry”', async () => {
    fill(260)
    await show()
    for (let page = 0; page < 5; page += 1) await more()
    await openRow(230)
    const { list } = reader.library
    const answer = list.auto!
    const since = list.count
    list.auto = (request) => (list.count - since <= 2 ? answer(request) : refuse())
    fireEvent.click(button(TYPE_NAMES.paper))
    await settle()
    expect(rows()).toHaveLength(50)
    expect(pane()).not.toBeNull()
    expect(region()).toHaveTextContent(workListCopy.notLocated)
    list.auto = answer
    fireEvent.click(button(workListCopy.retry))
    await settle()
    expect(region()).not.toHaveTextContent(workListCopy.notLocated)
    expect(current()).toBe(keyOf(230))
  })

  it('is not looked for any more after a change of the tab or of the page', async () => {
    fill(260, { queued: true, saved: true })
    const { user, command } = await show()
    for (let page = 0; page < 5; page += 1) await more()
    await openRow(230)
    let held = holdListAfter(2)
    fireEvent.click(button(TYPE_NAMES.paper))
    await settle()
    held.end()
    await choose(user, 'saved')
    expect(pane()).toBeNull()
    expect(rows()).toHaveLength(50)
    expect(lists().filter(({ view, cursor }) => view === 'saved' && cursor !== null)).toEqual([])

    for (let page = 0; page < 5; page += 1) await more()
    await openRow(230)
    held = holdListAfter(2)
    fireEvent.click(button(TYPE_NAMES.all))
    await settle()
    act(() => command('show-today'))
    await settle()
    held.end()
    const count = reader.library.list.count
    await settle()
    expect(reader.library.list.count).toBe(count)
    act(() => command('show-saved'))
    await settle()
    expect(current()).toBe(keyOf(230))
  })
})

describe('the open work after new works came before it', () => {
  it('has its real place and its real neighbours, however many there are', async () => {
    fill(50)
    const { command } = await show()
    await openRow(40)
    act(() => command('show-today'))
    await settle()
    putFirst(51, 400)
    act(() => command('show-saved'))
    await settle()
    expect(shownKeys().indexOf(keyOf(40))).toBe(350 + 39)
    expect(current()).toBe(keyOf(40))
    expect(end()).toBe(workListCopy.all(400))
    await press(readerCopy.next)
    expect(current()).toBe(keyOf(41))
    await press(readerCopy.previous)
    await press(readerCopy.previous)
    expect(current()).toBe(keyOf(39))
  })

  it('leaves the rows as they were until it is found, without a number', async () => {
    fill(50)
    const { command } = await show()
    await openRow(40)
    act(() => command('show-today'))
    await settle()
    putFirst(51, 310)
    const held = holdListAfter(3)
    act(() => command('show-saved'))
    await settle()
    expect(shownKeys()).toEqual(Array.from({ length: 50 }, (_, index) => keyOf(index + 1)))
    expect(end()).toBe('')
    expect(current()).toBe(keyOf(40))
    // Its neighbours are the ones on screen.
    await press(readerCopy.next)
    expect(current()).toBe(keyOf(41))
    held.end()
    act(() => command('show-today'))
    act(() => command('show-saved'))
    await settle()
    expect(shownKeys().indexOf(keyOf(41))).toBe(260 + 40)
  })

  it('begins again when somebody else writes during the search', async () => {
    fill(50)
    const { command } = await show()
    await openRow(40)
    act(() => command('show-today'))
    await settle()
    putFirst(51, 310)
    const { list } = reader.library
    const answer = list.auto!
    const since = list.count
    list.auto = (request) => {
      if (list.count - since === 3) reader.library.changeOutside(() => putFirst(311, 360))
      return answer(request)
    }
    act(() => command('show-saved'))
    await settle()
    expect(shownKeys().indexOf(keyOf(40))).toBe(310 + 39)
    // No more pages than it takes, and no row of the first attempt.
    expect(new Set(shownKeys()).size).toBe(shownKeys().length)
    expect(end()).toContain(workListCopy.shown(350, 360))
  })

  it('counts what the user removes during the search', async () => {
    fill(50)
    const { command } = await show()
    await openRow(40)
    act(() => command('show-today'))
    await settle()
    putFirst(51, 310)
    const held = holdListAfter(3)
    act(() => command('show-saved'))
    await settle()
    held.end()
    fireEvent.click(inRow(3, listCopy.unqueue))
    await settle()
    act(() => command('show-today'))
    act(() => command('show-saved'))
    await settle()
    expect(shownKeys()).not.toContain(keyOf(3))
    expect(end()).toContain(workListCopy.shown(300, 309))
    expect(current()).toBe(keyOf(40))
  })

  it('stays beside its neighbour when somebody else has removed it', async () => {
    fill(120)
    const { command } = await show()
    await openRow(40)
    act(() => command('show-today'))
    await settle()
    reader.library.changeOutside(() => {
      putFirst(121, 420)
      put(40, { queued: false })
    })
    act(() => command('show-saved'))
    await settle()
    const keys = shownKeys()
    expect(keys[keys.indexOf(keyOf(40)) - 1]).toBe(keyOf(39))
    expect(end()).toContain('/ 419')
    await press(readerCopy.next)
    expect(current()).toBe(keyOf(41))
  })
})

describe('the place of the user after new works came before it', () => {
  it('is there again with the focus, also without an open work', async () => {
    fill(50)
    const { command } = await show()
    act(() => rowOf(30).focus())
    reader.library.changeOutside(() => putFirst(51, 210))
    fireEvent.focus(window)
    await settle()
    expect(shownKeys().indexOf(keyOf(30))).toBe(160 + 29)
    expect(rowOf(30)).toHaveFocus()
    expect(end()).toContain(workListCopy.shown(200, 210))
    act(() => command('show-today'))
  })
})

describe('“next” at the last row', () => {
  it('goes on after the list had to be read again and has the open work as its last row', async () => {
    fill(110)
    await show()
    await openRow(50)
    reader.library.changeOutside(() => putFirst(111, 160))
    await press(readerCopy.next)
    await settle()
    expect(current()).toBe(keyOf(51))
    expect(shownKeys()).toHaveLength(150)
  })

  it('goes on far behind new works, too', async () => {
    fill(110)
    await show()
    await openRow(50)
    reader.library.changeOutside(() => putFirst(111, 460))
    await press(readerCopy.next)
    await settle()
    expect(current()).toBe(keyOf(51))
  })

  it('stops at the end when nothing follows any more', async () => {
    fill(51)
    await show()
    await openRow(50)
    reader.library.changeOutside(() => put(51, { queued: false }))
    await press(readerCopy.next)
    await settle()
    expect(current()).toBe(keyOf(50))
    expect(inPane(readerCopy.next)).toBeDisabled()
    expect(end()).toBe(workListCopy.all(50))
  })

  it('says that it failed, also when the list had to be read again', async () => {
    fill(110)
    await show()
    await openRow(50)
    const { list } = reader.library
    const answer = list.auto!
    reader.library.changeOutside(() => putFirst(111, 160))
    const since = list.count
    list.auto = (request) => (list.count - since <= 2 ? answer(request) : refuse())
    await press(readerCopy.next)
    await settle()
    expect(current()).toBe(keyOf(50))
    expect(screen.getAllByText(workListCopy.moreFailed).length).toBeGreaterThan(0)
    list.auto = answer
    await press(readerCopy.next)
    await settle()
    expect(current()).toBe(keyOf(51))
  })

  it('is given up when the user opens another work or leaves the page', async () => {
    fill(110)
    const { command } = await show()
    await openRow(50)
    let held = holdListAfter(0)
    await press(readerCopy.next)
    await openRow(3)
    held.end()
    await more()
    expect(current()).toBe(keyOf(3))

    await openRow(50)
    held = holdListAfter(0)
    act(() => command('show-today'))
    held.end()
    act(() => command('show-saved'))
    await settle()
    expect(current()).toBe(keyOf(50))
  })
})

describe('the last works of a page', () => {
  it('can all leave, and the rest is still there', async () => {
    fill(51)
    await show()
    for (let index = 1; index <= 50; index += 1)
      fireEvent.click(
        rowOf(index).closest('li')!.querySelector(`[aria-label="${listCopy.unqueue}"]`)!
      )
    await settle()
    expect(rows()).toHaveLength(0)
    expect(end()).toContain(workListCopy.shown(0, 1))
    await more()
    expect(shownKeys()).toEqual([keyOf(51)])
    expect(end()).toBe(workListCopy.all(1))
  })
})
