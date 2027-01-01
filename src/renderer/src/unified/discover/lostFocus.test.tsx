// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { detailCopy } from '../copy/detail'
import { discoverCopy, KIND_FILTERS } from '../copy/discover'
import { listCopy, PAGE_NAMES, readerCopy, TAB_NAMES } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import { repositoryItem, resultItem, snapshotOf } from './discover.testSupport'
import {
  button,
  fake,
  resetPage,
  rows,
  services,
  settle,
  show,
  user
} from './discoverPage.testSupport'

/** A control goes away while it has the focus, although the user did not press it. */

const TOOL = 'github:tool'
const FOUND = snapshotOf('one', 'first question', [
  resultItem('2612.00001'),
  repositoryItem('tool'),
  resultItem('2612.00002')
])
const MANY = snapshotOf(
  'one',
  'first question',
  Array.from({ length: 25 }, (_, index) => resultItem(`2611.0${1000 + index}`))
)
const FIRST_KEY = arxivKey('2611.01000')

beforeEach(resetPage)

const title = () => screen.getByRole('heading', { level: 1, name: PAGE_NAMES.discover })
const row = (id: string) => document.querySelector<HTMLElement>(`[data-result="${id}"]`)!
const undo = async () => {
  await act(() => services.undo.run())
  await settle()
}
const outside = async (write?: () => void) => {
  fake.library.changeOutside(write)
  act(() => services.library.focused())
  await settle()
}
/** Shows only repositories, and dismisses the only one. */
async function nothingLeft(): Promise<HTMLElement> {
  await show(FOUND)
  await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), KIND_FILTERS.repository)
  await user.click(
    within(row(TOOL).closest('li')!).getByRole('button', { name: readerCopy.dismiss })
  )
  await settle()
  expect(rows()).toEqual([])
  return button(discoverCopy.clearFilters)
}

describe('a control with the focus that goes away on the page “discover”', () => {
  it('is “clear the filters”, when undo brings the result back', async () => {
    const clear = await nothingLeft()
    act(() => clear.focus())
    await undo()
    expect(rows()).toEqual([TOOL])
    expect(clear).not.toBeInTheDocument()
    expect(title()).toHaveFocus()
  })

  it('is “show more”, when the first answer about the marks hides a result', async () => {
    fake.library.put(FIRST_KEY, { marks: { dismissed: true } })
    fake.library.states.auto = null
    await show(MANY)
    const more = button(discoverCopy.showMore(null))
    act(() => more.focus())
    for (const call of fake.library.states.calls)
      call.reply(fake.library.reply(call.args.map(fake.library.stateOf)))
    await settle()
    expect(rows()).toHaveLength(24)
    expect(more).not.toBeInTheDocument()
    expect(title()).toHaveFocus()
  })

  it('is “show 1 more”, when another process dismissed a result', async () => {
    await show(MANY)
    const more = button(discoverCopy.showMore(1))
    act(() => more.focus())
    await outside(() => fake.library.put(FIRST_KEY, { marks: { dismissed: true } }))
    expect(rows()).toHaveLength(24)
    expect(more).not.toBeInTheDocument()
    expect(title()).toHaveFocus()
  })

  it('is “retry”, when the marks could be read', async () => {
    await show(FOUND)
    const answer = fake.library.states.auto!
    fake.library.states.auto = refuse
    await outside()
    const retry = button(listCopy.retry)
    fake.library.states.auto = answer
    await user.click(retry)
    await settle()
    expect(retry).not.toBeInTheDocument()
    expect(title()).toHaveFocus()
  })

  it('leaves the reader to its own rules, which wait for an answer', async () => {
    const key = arxivKey('2612.00001')
    fake.library.putNotes(key, ['one', 'two'])
    await show(FOUND)
    await user.click(row('arxiv:2612.00001v1'))
    await settle()
    await user.click(screen.getByRole('tab', { name: new RegExp(`^${TAB_NAMES.notes}`, 'u') }))
    await settle()
    await user.click(screen.getAllByRole('button', { name: detailCopy.notes.remove })[0]!)
    await settle()
    expect(fake.library.texts(key)).toEqual(['one'])
    expect(screen.getByRole('button', { name: detailCopy.notes.edit })).toHaveFocus()
  })

  it('leaves a focus alone that is still there', async () => {
    const clear = await nothingLeft()
    const question = screen.getByRole('textbox', { name: '研究问题' })
    act(() => clear.focus())
    act(() => question.focus())
    await undo()
    expect(clear).not.toBeInTheDocument()
    expect(question).toHaveFocus()
  })
})
