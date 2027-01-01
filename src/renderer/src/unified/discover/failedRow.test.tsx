// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { currentSelection } from '../app/selection'
import { itemCopy, listCopy, readerCopy, TAB_NAMES } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import { resultItem, snapshotOf } from './discover.testSupport'
import { fake, resetPage, services, settle, show, user } from './discoverPage.testSupport'

/**
 * The open result could not be read again. Its row, its menu, the commands and the reader have one
 * state; the other results stay as they are. Contract: M3_CONTRACT.md, section 8.
 */
const ONE = resultItem('2612.00001')
const TWO = resultItem('2612.00002')
const KEY = arxivKey('2612.00001')

beforeEach(resetPage)

const row = (id: string) =>
  within(document.querySelector<HTMLElement>(`[data-result="${id}"]`)!.closest('li')!)
const pane = () => within(screen.getByRole('region', { name: readerCopy.paperRegion }))
const save = { name: listCopy.save }
const changes = () => fake.library.changes()
const openAnalysis = async () => {
  act(() => row(ONE.id).getByRole('button', { name: ONE.title }).focus())
  act(() => currentSelection()!.analyze!())
  await settle()
}
const readAgain = async () => {
  fake.library.changeOutside()
  act(() => services.library.focused())
  await settle()
}
const toTab = async (name: keyof typeof TAB_NAMES) => {
  await user.click(pane().getByRole('tab', { name: new RegExp(`^${TAB_NAMES[name]}`, 'u') }))
  await settle()
}
const menuEntries = async (id: string, names: readonly string[]) => {
  fireEvent.contextMenu(row(id).getAllByRole('button')[0]!)
  await settle()
  const disabled = names.map((name) =>
    screen.getByRole('menuitem', { name }).matches(':disabled, [aria-disabled="true"]')
  )
  await user.keyboard('{Escape}')
  return disabled
}
const NAMES = [listCopy.save, listCopy.queue, readerCopy.joinProjectEntry, readerCopy.dismiss]

describe.each(['library.work', 'getLocalResearch'] as const)('when %s fails', (method) => {
  const failing = () => (method === 'library.work' ? fake.library.work : fake.local)
  const answer = () => {
    const { library, local } = fake
    library.work.auto = (key) => library.recordReply(key)
    local.auto = () => null
    library.work.calls.forEach(({ args, reply }) => reply(library.recordReply(args)))
    local.calls.forEach(({ reply }) => reply(null))
  }

  it('nothing of this result can be changed, also during a retry; the other one can', async () => {
    await show(snapshotOf('one', 'first question', [ONE, TWO]))
    await openAnalysis()
    const before = changes().length
    failing().auto = refuse
    await readAgain()

    const isLocked = async () => {
      expect(pane().getByRole('button', save)).toBeDisabled()
      for (const name of [listCopy.save, listCopy.queue, readerCopy.dismiss])
        expect(row(ONE.id).getByRole('button', { name })).toBeDisabled()
      expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
      expect(await menuEntries(ONE.id, NAMES)).toEqual([true, true, true, true])
    }
    await isLocked()
    expect(row(TWO.id).getByRole('button', save)).toBeEnabled()

    failing().auto = null
    await toTab('reading')
    await user.click(pane().getByRole('button', { name: itemCopy.retry }))
    await settle()
    await isLocked()
    expect(changes()).toHaveLength(before)

    answer()
    await settle()
    expect(row(ONE.id).getByRole('button', save)).toBeEnabled()
    expect(pane().getByRole('button', save)).toBeEnabled()
    // Its text is seen now, and nothing that was pressed before is done later.
    expect(changes().slice(before)).toMatchObject([
      { kind: 'mark', key: KEY, mark: 'read', value: true, by: 'opening' }
    ])
  })
})

it.each(['library.work', 'getLocalResearch'] as const)(
  'P1: its text can be old when %s fails, so it is read only after a good answer',
  async (method) => {
    await show(snapshotOf('one', 'first question', [ONE]))
    await openAnalysis()
    const { library, local } = fake
    if (method === 'library.work') library.work.auto = refuse
    else local.auto = refuse
    await readAgain()
    await toTab('reading')
    expect(pane().getByRole('button', { name: itemCopy.retry })).toBeVisible()
    expect(changes()).toEqual([])
    library.work.auto = (key) => library.recordReply(key)
    local.auto = () => null
    await user.click(pane().getByRole('button', { name: itemCopy.retry }))
    await settle()
    expect(changes()).toMatchObject([{ kind: 'mark', key: KEY, mark: 'read', by: 'opening' }])
  }
)

it('the other result keeps its menu, and closing the reader gives the row back', async () => {
  await show(snapshotOf('one', 'first question', [ONE, TWO]))
  await openAnalysis()
  const { auto } = fake.library.work
  fake.library.work.auto = (key) => (key === KEY ? refuse() : auto!(key))
  await readAgain()
  expect(await menuEntries(ONE.id, NAMES)).toEqual([true, true, true, true])
  expect(await menuEntries(TWO.id, NAMES)).toEqual([false, false, false, false])
  await user.click(pane().getByRole('button', { name: readerCopy.close }))
  await settle()
  expect(row(ONE.id).getByRole('button', save)).toBeEnabled()
})

it('P4: a result without a text is not read, and one with a text is', async () => {
  const blank = resultItem('2612.00003', { summary: ' \n ' })
  await show(snapshotOf('one', 'first question', [blank, TWO]))
  await user.click(row(blank.id).getByRole('button', { name: blank.title }))
  await settle()
  expect(screen.getByText(itemCopy.noSummary)).toBeVisible()
  expect(pane().getByRole('button', save)).toBeEnabled()
  expect(changes()).toEqual([])
  await user.click(row(TWO.id).getByRole('button', { name: TWO.title }))
  await settle()
  expect(changes()).toMatchObject([{ mark: 'read', key: arxivKey('2612.00002'), by: 'opening' }])
})
