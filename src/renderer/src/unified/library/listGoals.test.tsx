// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryPage, Reply } from '../../../../shared/library'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { emptyCopy, TYPE_NAMES, workListCopy } from '../copy/library'
import { listCopy, messageCopy, readerCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeReader.testSupport'
import {
  button,
  choose,
  current,
  end,
  fill,
  inPane,
  inRow,
  keyOf,
  newReader,
  pane,
  put,
  putFirst,
  reader,
  region,
  rowOf,
  settle,
  show,
  shownKeys
} from './libraryPage.testSupport'
import { WorkList } from './WorkList'

beforeEach(newReader)

const moreButton = () => region().querySelector<HTMLButtonElement>('.tr-list-end button')!
const more = async () => {
  fireEvent.click(moreButton())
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
const filter = async (name: string) => {
  fireEvent.click(button(name))
  await settle()
}
const retry = async () => {
  fireEvent.click(screen.getAllByRole('button', { name: workListCopy.retry })[0]!)
  await settle()
}
const answerWith = async (answer: () => void) => {
  await act(async () => {
    answer()
    await flush()
  })
  await settle()
}

/** After a change of the filter, its page number `page` is read, and its reply is on the way. */
async function filterAndHold(page: number) {
  const { list } = reader.library
  const answer = list.auto!
  const since = list.count
  if (page === 1) list.auto = null
  else
    list.auto = (request) => {
      if (list.count - since === page - 1) list.auto = null
      return answer(request)
    }
  await filter(TYPE_NAMES.paper)
  const held = list.last
  const reply = await answer(held.args)
  list.auto = answer
  return () => answerWith(() => held.reply(reply))
}
type End = 'stored' | 'refused' | 'lost'
/** Removes the open work in the reader. The returned function ends the write. */
async function remove(name: string, how: End) {
  const { library } = reader
  const { auto } = library.change
  if (how !== 'stored') library.change.auto = null
  await press(name)
  library.change.auto = auto
  const write = library.change.last
  return () =>
    how === 'stored'
      ? settle()
      : answerWith(() =>
          how === 'lost'
            ? write.fail()
            : write.reply(library.reply({ result: 'failed', problem: 'storage' } as const))
        )
}
const expectNoWay = () => {
  expect(inPane(readerCopy.previous)).toBeDisabled()
  expect(inPane(readerCopy.next)).toBeDisabled()
}

describe('the open work that the user removes before it is found', () => {
  describe.each([
    { works: 51, open: 51, page: 1 },
    { works: 105, open: 103, page: 2 }
  ])('$open of $works, with page $page on the way', ({ works, open, page }) => {
    const start = async () => {
      fill(works, { saved: true })
      await show('saved')
      while (moreButton()) await more()
      await openRow(open)
      return filterAndHold(page)
    }

    it('keeps its reader and is not counted', async () => {
      const release = await start()
      await remove(listCopy.unsave, 'stored')
      await release()
      expect(pane()).not.toBeNull()
      expect(current()).toBeUndefined()
      expectNoWay()
      expect(end()).toContain(works === 51 ? workListCopy.all(50) : workListCopy.shown(50, 104))
    })

    it.each(['refused', 'lost'] as const)('is found after its write was %s', async (how) => {
      const release = await start()
      const finish = await remove(listCopy.unsave, how)
      await release()
      expect(pane()).not.toBeNull()
      await finish()
      expect(pane()).not.toBeNull()
      expect(reader.library.marks(keyOf(open)).saved).toBe(true)
      expect(current()).toBe(keyOf(open))
      expect(end()).toBe(workListCopy.all(works))
    })

    it('is found after its removal was taken back', async () => {
      const release = await start()
      await remove(listCopy.unsave, 'stored')
      await release()
      fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
      await settle()
      expect(current()).toBe(keyOf(open))
      expect(end()).toBe(workListCopy.all(works))
    })
  })

  it('is found when it was taken back before the pages came', async () => {
    fill(105, { saved: true })
    await show('saved')
    await more()
    await more()
    await openRow(103)
    const release = await filterAndHold(2)
    await remove(listCopy.unsave, 'stored')
    fireEvent.click(screen.getByRole('button', { name: messageCopy.undo }))
    await settle()
    await release()
    expect(current()).toBe(keyOf(103))
    expect(end()).toBe(workListCopy.all(105))
  })

  it('is looked for from the start when the user marks it again', async () => {
    fill(105, { saved: true })
    await show('saved')
    await more()
    await more()
    await openRow(103)
    const release = await filterAndHold(1)
    await remove(listCopy.unsave, 'stored')
    // The library has it at another place now, where the list that is being read does not have it.
    const { library } = reader
    const { list } = library
    const answer = list.auto!
    let begun = 0
    list.auto = (request) => {
      if (request.cursor === null) begun += 1
      const reply = answer(request) as Reply<LibraryPage>
      if (begun > 1 || reply.value === null) return reply
      const entries = reply.value.entries.filter(({ state }) => state.key !== keyOf(103))
      return { ...reply, value: { ...reply.value, entries } }
    }
    await press(listCopy.save)
    await release()
    expect(pane()).not.toBeNull()
    expect(current()).toBe(keyOf(103))
    expect(begun).toBe(2)
  })

  it('is found when the user marks it again after the search has ended', async () => {
    fill(105, { saved: true })
    await show('saved')
    await more()
    await more()
    await openRow(103)
    const release = await filterAndHold(2)
    await remove(listCopy.unsave, 'stored')
    await release()
    expectNoWay()
    await press(listCopy.save)
    expect(current()).toBe(keyOf(103))
    expect(end()).toBe(workListCopy.all(105))
  })

  it('is counted again after the next mark, when the list was read without it', async () => {
    fill(60, { saved: true })
    await show('saved')
    await openRow(3)
    await press(listCopy.unsave)
    reader.library.changeOutside()
    fireEvent.focus(window)
    await settle()
    expect(end()).toContain('/ 59')
    await press(listCopy.save)
    expect(current()).toBe(keyOf(3))
    expect(end()).toContain('/ 60')
  })

  it('is found when the user marks it again at once, while the list is read', async () => {
    fill(105, { saved: true })
    await show('saved')
    await more()
    await more()
    await openRow(103)
    // The library has the removal, but its receipt and the second write are on the way.
    const { library } = reader
    const { auto } = library.change
    library.change.auto = null
    fireEvent.click(inPane(listCopy.unsave))
    const removal = library.change.last
    const receipt = library.commit(removal.args)
    fireEvent.click(inPane(listCopy.save))
    await filter(TYPE_NAMES.paper)
    library.change.auto = auto
    await answerWith(() => removal.reply(receipt))
    expect(pane()).not.toBeNull()
    expect(current()).toBe(keyOf(103))
    expect(end()).toBe(workListCopy.all(105))
  })

  it('is counted again when the list was read between its removal and the next mark', async () => {
    fill(60, { saved: true })
    await show('saved')
    await openRow(3)
    const { library } = reader
    const { auto } = library.change
    library.change.auto = null
    fireEvent.click(inPane(listCopy.unsave))
    const removal = library.change.last
    const receipt = library.commit(removal.args)
    fireEvent.click(inPane(listCopy.save))
    library.changeOutside()
    fireEvent.focus(window)
    await settle()
    library.change.auto = auto
    await answerWith(() => removal.reply(receipt))
    expect(library.marks(keyOf(3)).saved).toBe(true)
    expect(current()).toBe(keyOf(3))
    expect(end()).toContain(workListCopy.shown(50, 60))
  })

  it('keeps its reader in the list of the works to read', async () => {
    fill(51)
    await show()
    await more()
    await openRow(51)
    const release = await filterAndHold(1)
    await remove(listCopy.unqueue, 'stored')
    await release()
    expect(pane()).not.toBeNull()
    expect(end()).toBe(workListCopy.all(50))
  })

  it('keeps its reader in a project, and is found when it could not be taken out', async () => {
    const { library } = reader
    const project = library.putProject('A')
    for (let index = 1; index <= 51; index += 1) {
      put(index, {})
      library.put(keyOf(index), { projectIds: [project.id] })
    }
    const { services } = renderWithServices(
      <WorkList
        view={{ projectId: project.id }}
        label={workListCopy.list}
        titleRef={{ current: null }}
        empty={emptyCopy.saved}
        header={null}
      />,
      fakeApi(reader)
    )
    act(() => services.library.start())
    await settle()
    await more()
    await openRow(51)
    const takeOut = () => {
      const work = { key: keyOf(51), origin: { kind: 'work' }, label: '' } as const
      act(() => services.library.setMember(work, project, false))
      return settle()
    }
    let release = await filterAndHold(1)
    const { auto } = library.change
    library.change.auto = null
    await takeOut()
    await release()
    expect(pane()).not.toBeNull()
    await answerWith(() =>
      library.change.last.reply(library.reply({ result: 'failed', problem: 'storage' } as const))
    )
    expect(current()).toBe(keyOf(51))
    expect(end()).toBe(workListCopy.all(51))

    library.change.auto = auto
    await filter(TYPE_NAMES.all)
    release = await filterAndHold(1)
    await takeOut()
    await release()
    expect(pane()).not.toBeNull()
    expect(end()).toBe(workListCopy.all(50))
  })

  it('keeps its reader after the search has failed, and is found when the write fails', async () => {
    fill(105, { saved: true })
    await show('saved')
    await more()
    await more()
    await openRow(103)
    const { list } = reader.library
    const answer = list.auto!
    const since = list.count
    list.auto = (request) => (list.count - since <= 1 ? answer(request) : refuse())
    await filter(TYPE_NAMES.paper)
    expect(region()).toHaveTextContent(workListCopy.notLocated)
    list.auto = answer
    const finish = await remove(listCopy.unsave, 'refused')
    expect(pane()).not.toBeNull()
    // There is nothing to look for as long as it is not in the list.
    expect(region()).not.toHaveTextContent(workListCopy.notLocated)
    await finish()
    expect(region()).toHaveTextContent(workListCopy.notLocated)
    await retry()
    expect(current()).toBe(keyOf(103))

    await filter(TYPE_NAMES.all)
    await remove(listCopy.unsave, 'stored')
    expect(pane()).not.toBeNull()
    expect(end()).toBe(workListCopy.all(104))
  })

  it('keeps its reader after a later change of the filter', async () => {
    fill(60, { saved: true })
    await show('saved')
    await openRow(2)
    await remove(listCopy.unsave, 'stored')
    await filter(TYPE_NAMES.paper)
    expect(pane()).not.toBeNull()
    expectNoWay()
    expect(end()).toContain(workListCopy.shown(50, 59))
  })
})

describe('the open work that does not fit the filter', () => {
  it('closes its reader only when the whole list was read', async () => {
    fill(60)
    for (let index = 61; index <= 180; index += 1)
      reader.library.put(keyOf(index), {
        marks: { queued: true },
        entry: { itemKind: 'article', title: { text: `Work ${index}`, from: 'item' } }
      })
    await show()
    await openRow(3)
    const { list } = reader.library
    const answer = list.auto!
    const since = list.count
    list.auto = (request) => {
      if (list.count - since === 2) list.auto = null
      return answer(request)
    }
    await filter(TYPE_NAMES.article)
    expect(pane()).not.toBeNull()
    list.auto = answer
    const held = list.last
    await answerWith(() => held.reply(answer(held.args) as never))
    expect(pane()).toBeNull()
    expect(end()).toContain(workListCopy.shown(50, 120))
  })

  it('stays when somebody else has removed it, also before its new state is known', async () => {
    fill(60)
    await show()
    await openRow(3)
    const { states } = reader.library
    const answer = states.auto!
    reader.library.changeOutside(() => put(3, { queued: false }))
    states.auto = null
    const since = states.count
    await filter(TYPE_NAMES.paper)
    expect(pane()).not.toBeNull()
    states.auto = answer
    await answerWith(() => {
      for (const { args, reply } of states.calls.slice(since))
        void Promise.resolve(answer(args)).then(reply)
    })
    expect(pane()).not.toBeNull()
    expect(end()).toContain('/ 59')
  })
})

describe('a list that somebody else changes all the time', () => {
  /** Each of the next `times` requests for a following page comes after a change by somebody else. */
  const changeAllTheTime = (times = 12) => {
    const { library } = reader
    const { list } = library
    const answer = list.auto!
    const seen = { changes: 0 }
    list.auto = (request) => {
      if (request.cursor !== null && seen.changes < times) {
        seen.changes += 1
        library.changeOutside()
      }
      return answer(request)
    }
    return { seen, end: () => (list.auto = answer) }
  }
  const comeBack = async (times?: number) => {
    fill(61)
    const { command, user } = await show()
    await openRow(40)
    act(() => command('show-today'))
    await settle()
    putFirst(62, 161)
    const others = changeAllTheTime(times)
    act(() => command('show-saved'))
    await settle()
    await settle()
    return { ...others, command, user }
  }

  it('is given up after a few times, with the old rows and the reader', async () => {
    const { seen } = await comeBack()
    expect(seen.changes).toBeLessThan(6)
    expect(shownKeys()).toEqual(Array.from({ length: 50 }, (_, index) => keyOf(index + 1)))
    expect(current()).toBe(keyOf(40))
    expect(region()).toHaveTextContent(workListCopy.stale)
    expect(end()).not.toMatch(/\d+ \/ \d+/u)
    // The next change by somebody else does not begin it again.
    const { count } = reader.library.list
    reader.library.changeOutside()
    fireEvent.focus(window)
    await settle()
    expect(reader.library.list.count).toBe(count)
  })

  it('is complete after “retry”, and the next change counts from the start', async () => {
    const { end: stop, command } = await comeBack()
    stop()
    await retry()
    expect(region()).not.toHaveTextContent(workListCopy.stale)
    expect(shownKeys().indexOf(keyOf(40))).toBe(139)
    expect(end()).toContain('/ 161')
    const { seen, end: stopAgain } = changeAllTheTime(2)
    act(() => command('show-today'))
    act(() => command('show-saved'))
    await settle()
    expect(seen.changes).toBe(2)
    expect(region()).not.toHaveTextContent(workListCopy.stale)
    stopAgain()
  })

  it('is read again after every single change', async () => {
    fill(60)
    await show()
    await openRow(40)
    for (let index = 61; index <= 66; index += 1) {
      reader.library.changeOutside(() => putFirst(index, index))
      fireEvent.focus(window)
      await settle()
      expect(region()).not.toHaveTextContent(workListCopy.stale)
      expect(end()).toContain(`/ ${index}`)
    }
  })

  it('is given up again when the changes go on after “retry”', async () => {
    const { seen } = await comeBack()
    const first = seen.changes
    await retry()
    expect(seen.changes).toBe(2 * first)
    expect(region()).toHaveTextContent(workListCopy.stale)
    expect(pane()).not.toBeNull()
  })

  it('is read again when the user comes back to the page', async () => {
    const { end: stop, command } = await comeBack()
    stop()
    act(() => command('show-today'))
    act(() => command('show-saved'))
    await settle()
    expect(shownKeys().indexOf(keyOf(40))).toBe(139)
    expect(region()).not.toHaveTextContent(workListCopy.stale)
  })

  it('ends the search after a change of the filter, and “retry” finds the work', async () => {
    fill(105)
    await show()
    await more()
    await more()
    await openRow(103)
    const { seen, end: stop } = changeAllTheTime()
    await filter(TYPE_NAMES.paper)
    await settle()
    expect(seen.changes).toBeLessThan(6)
    expect(pane()).not.toBeNull()
    expectNoWay()
    expect(shownKeys()).toHaveLength(50)
    expect(end()).not.toMatch(/\d+ \/ \d+/u)
    stop()
    await retry()
    expect(current()).toBe(keyOf(103))
    expect(end()).toBe(workListCopy.all(105))
  })

  it('ends the wait for the next work, and “next” leads there afterwards', async () => {
    fill(110)
    await show()
    await openRow(50)
    const { seen, end: stop } = changeAllTheTime()
    await press(readerCopy.next)
    await settle()
    expect(seen.changes).toBeLessThan(6)
    expect(current()).toBe(keyOf(50))
    stop()
    await press(readerCopy.next)
    expect(current()).toBe(keyOf(51))
  })

  it('ends the wait for the next page, and “retry” still leads to its first row', async () => {
    fill(110)
    await show()
    act(() => moreButton().focus())
    const { seen, end: stop } = changeAllTheTime()
    await more()
    await settle()
    expect(seen.changes).toBeLessThan(6)
    expect(shownKeys()).toHaveLength(50)
    expect(region()).toHaveTextContent(workListCopy.moreFailed)
    stop()
    await more()
    expect(rowOf(51)).toHaveFocus()
  })

  it('is read again after another work was open, but not for the same one', async () => {
    fill(170)
    await show()
    await openRow(50)
    const { end: stop } = changeAllTheTime()
    await press(readerCopy.next)
    await settle()
    stop()
    const change = async () => {
      reader.library.changeOutside()
      fireEvent.focus(window)
      await settle()
    }
    await openRow(50)
    await change()
    expect(region()).toHaveTextContent(workListCopy.stale)
    await openRow(5)
    await openRow(50)
    await change()
    expect(region()).not.toHaveTextContent(workListCopy.stale)
    expect(current()).toBe(keyOf(50))
    expect(end()).toContain(workListCopy.shown(50, 170))
  })

  it('has nothing to do with another tab', async () => {
    fill(110, { queued: true, saved: true })
    const { user } = await show()
    const { end: stop } = changeAllTheTime()
    await more()
    await settle()
    stop()
    await choose(user, 'saved')
    expect(shownKeys()).toHaveLength(50)
    expect(end()).toContain(workListCopy.shown(50, 110))
    await choose(user, 'queued')
    // The request for the next page belonged to the list before.
    expect(shownKeys()).toHaveLength(50)
    expect(region()).not.toHaveTextContent(workListCopy.stale)
  })
})

describe('“show 50 more” in a list that has changed', () => {
  it.each([0, 49, 50, 51, 60, 100])('leads to the next work after %i new ones', async (count) => {
    fill(110)
    await show()
    act(() => moreButton().focus())
    if (count > 0) reader.library.changeOutside(() => putFirst(111, 110 + count))
    await more()
    expect(rowOf(51)).toHaveFocus()
  })

  it('leads on from the nearest earlier row when the last ones have gone', async () => {
    fill(110)
    await show()
    act(() => moreButton().focus())
    reader.library.changeOutside(() => {
      putFirst(111, 170)
      for (const index of [48, 49, 50, 51]) put(index, { queued: false })
    })
    await more()
    expect(shownKeys()).toContain(keyOf(47))
    expect(rowOf(52)).toHaveFocus()
  })

  it('leads on when the user has removed the last row, also before that is stored', async () => {
    fill(110)
    await show()
    const { change } = reader.library
    change.auto = null
    fireEvent.click(inRow(50, listCopy.unqueue))
    await settle()
    act(() => moreButton().focus())
    reader.library.changeOutside(() => putFirst(111, 160))
    await more()
    expect(shownKeys()).not.toContain(keyOf(50))
    expect(rowOf(51)).toHaveFocus()
  })
})

describe('the step to the next work', () => {
  /** Removes the open work 50, the last one on screen. The list then has 49 of them. */
  const removeLast = async () => {
    fill(110)
    const view = await show()
    await openRow(50)
    await press(listCopy.unqueue)
    expect(end()).toContain(workListCopy.shown(49, 109))
    return view
  }

  it('leads on from the open work when somebody else has put it back', async () => {
    await removeLast()
    reader.library.changeOutside(() => put(50))
    await press(readerCopy.next)
    expect(current()).toBe(keyOf(51))
    expect(end()).toContain(workListCopy.shown(100, 110))
  })

  it.each([0, 49, 50, 51])(
    'leads on from it before the receipt of an undo comes, after %i new ones',
    async (count) => {
      const { command } = await removeLast()
      const { undo } = reader.library
      const answer = undo.auto!
      undo.auto = null
      act(() => command('undo'))
      await settle()
      const held = undo.last
      const receipt = await answer(held.args)
      undo.auto = answer
      if (count > 0) reader.library.changeOutside(() => putFirst(111, 110 + count))
      await press(readerCopy.next)
      expect(current()).toBe(keyOf(51))
      await answerWith(() => held.reply(receipt))
      expect(current()).toBe(keyOf(51))
    }
  )

  it('leads on from it when “show 50 more” was pressed before', async () => {
    await removeLast()
    const { library } = reader
    const { list } = library
    const answer = list.auto!
    list.auto = null
    await more()
    library.changeOutside(() => put(50))
    list.auto = answer
    const held = list.last
    await press(readerCopy.next)
    await answerWith(() => held.reply(answer(held.args) as never))
    expect(current()).toBe(keyOf(51))
  })

  it.each(['undo', 'outside', 'same row', 'other row', 'page'] as const)(
    'ends when it has failed, and nothing goes on by itself: %s',
    async (then) => {
      fill(110)
      const { command } = await show()
      await openRow(50)
      await press(listCopy.save)
      const { library } = reader
      const answer = library.list.auto!
      library.list.auto = refuse
      await press(readerCopy.next)
      expect(screen.getAllByText(workListCopy.moreFailed).length).toBeGreaterThan(1)
      library.list.auto = answer
      if (then === 'undo') act(() => command('undo'))
      else if (then === 'page') {
        act(() => command('show-today'))
        await settle()
        act(() => command('show-saved'))
      } else {
        if (then === 'same row') await openRow(50)
        if (then === 'other row') await openRow(12)
        library.changeOutside()
        fireEvent.focus(window)
      }
      await settle()
      const open = then === 'other row' ? 12 : 50
      expect(current()).toBe(keyOf(open))
      // The page that only the step wanted is not read either.
      expect(end()).toContain(workListCopy.shown(50, 110))
      await openRow(50)
      await press(readerCopy.next)
      expect(current()).toBe(keyOf(51))
    }
  )

  it('is not taken when the user only reads more after it has failed', async () => {
    fill(110)
    await show()
    await openRow(50)
    const { list } = reader.library
    const answer = list.auto!
    list.auto = refuse
    await press(readerCopy.next)
    list.auto = answer
    await more()
    expect(end()).toContain(workListCopy.shown(100, 110))
    expect(current()).toBe(keyOf(50))
  })

  it.each([
    ['of the step', 'another work', 50],
    ['of the step', 'another page', 50],
    ['of “show 50 more”', 'another work', 100],
    ['of “show 50 more”', 'another page', 100]
  ] as const)(
    'ends with its work and its page, but “show 50 more” does not: %s, %s, %i rows',
    async (of, then, rows) => {
      fill(110)
      const { command } = await show()
      await openRow(50)
      const { list } = reader.library
      const answer = list.auto!
      list.auto = null
      if (of === 'of the step') await press(readerCopy.next)
      else await more()
      const open = then === 'another work' ? 12 : 50
      if (then === 'another work') await openRow(open)
      else {
        act(() => command('show-today'))
        await settle()
      }
      list.auto = answer
      reader.library.changeOutside()
      if (then === 'another page') act(() => command('show-saved'))
      fireEvent.focus(window)
      await settle()
      expect(current()).toBe(keyOf(open))
      expect(end()).toContain(workListCopy.shown(rows, 110))
    }
  )

  it('ends without a neighbour that is still there, and opens nothing', async () => {
    fill(51)
    await show()
    await openRow(50)
    reader.library.changeOutside(() => {
      for (let index = 1; index <= 50; index += 1) put(index, { queued: false })
      putFirst(52, 106)
    })
    await press(readerCopy.next)
    await settle()
    expect(pane()).not.toBeNull()
    expect(current()).toBeUndefined()
    expectNoWay()
  })
})
