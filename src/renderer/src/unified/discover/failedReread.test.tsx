// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { discoverCopy, KIND_FILTERS } from '../copy/discover'
import { libraryCopy, listCopy, readerCopy } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import { repositoryItem, resultItem, snapshotOf, summaryOf } from './discover.testSupport'
import {
  button,
  fake,
  resetPage,
  rows,
  services,
  settle,
  show,
  text,
  user
} from './discoverPage.testSupport'

/**
 * Another process has written, and the marks cannot be read again. The results and their numbers
 * stay as they were confirmed last, but nothing can be written from them.
 */

const ONE = 'arxiv:2612.00001v1'
const TWO = 'arxiv:2612.00002v1'
const TOOL = 'github:tool'
const KEY = arxivKey('2612.00001')
const ITEMS = [resultItem('2612.00001'), repositoryItem('tool'), resultItem('2612.00002')]
const FOUND = snapshotOf('one', 'first question', ITEMS)

beforeEach(resetPage)

const row = (id: string) => document.querySelector<HTMLElement>(`[data-result="${id}"]`)!
const item = (id: string) => within(row(id).closest('li')!)
const count = () => screen.queryByRole('heading', { name: /条结果$|^显示/u })
const answers = () => {
  const { library } = fake
  library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
}
const outside = async (write?: () => void) => {
  fake.library.changeOutside(write)
  act(() => services.library.focused())
  await settle()
}
const retry = async () => {
  await user.click(button(listCopy.retry))
  await settle()
}
/** One result is dismissed already. */
async function open(): Promise<void> {
  fake.library.put(KEY, { marks: { dismissed: true } })
  await show(FOUND)
  expect(rows()).toEqual([TOOL, TWO])
  expect(count()).toHaveTextContent('2 条结果')
}

describe('marks that cannot be read again', () => {
  it.each([1, Infinity])(
    'keep the results and their number when %d reads fail',
    async (failures) => {
      await open()
      let left = failures
      fake.library.states.auto = (keys) =>
        left-- > 0 ? refuse() : fake.library.reply(keys.map(fake.library.stateOf))
      await outside()
      const expectLastConfirmed = () => {
        expect(rows()).toEqual([TOOL, TWO])
        expect(count()).toHaveTextContent('2 条结果')
        expect(text(listCopy.stateFailed)).toBeVisible()
        for (const id of [TOOL, TWO])
          for (const name of [libraryCopy.unknownMarks.saved, libraryCopy.unknownMarks.queued])
            expect(item(id).getByRole('button', { name })).toBeDisabled()
      }
      expectLastConfirmed()
      // Another filter counts the same results.
      await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), '论文')
      expect(rows()).toEqual([TWO])
      expect(count()).toHaveTextContent('显示 1 / 2 条')
      await user.selectOptions(screen.getByRole('combobox', { name: '类型' }), KIND_FILTERS.all)
      if (failures > 1) {
        await retry()
        expectLastConfirmed()
      }
      answers()
      await retry()
      expect(rows()).toEqual([TOOL, TWO])
      expect(text(listCopy.stateFailed)).toBeNull()
      expect(item(TWO).getByRole('button', { name: listCopy.save })).toBeEnabled()
    }
  )

  it('keep the number of the results that are not shown yet', async () => {
    const many = Array.from({ length: 30 }, (_, index) => resultItem(`2611.0${1000 + index}`))
    fake.library.put(arxivKey('2611.01000'), { marks: { dismissed: true } })
    await show(snapshotOf('one', 'first question', many))
    fake.library.states.auto = refuse
    await outside()
    expect(count()).toHaveTextContent('显示 24 / 29 条')
    await user.click(button('再显示 5 条'))
    expect(rows()).toHaveLength(29)
    expect(count()).toHaveTextContent('29 条结果')
  })

  it('are not kept for another search, nor when the first one comes back', async () => {
    const other = snapshotOf('two', 'second question', ITEMS)
    fake.recent.auto = () => [summaryOf(FOUND), summaryOf(other)]
    fake.local.auto = (target) => ({
      kind: 'discover',
      snapshot: 'sessionId' in target && target.sessionId === 'one' ? FOUND : other,
      itemId: ONE
    })
    await open()
    fake.library.states.auto = refuse
    await outside()
    for (const question of ['second question', 'first question']) {
      await user.click(button(question))
      await settle()
      expect(rows()).toEqual([ONE, TOOL, TWO])
      expect(count()).toBeNull()
    }
    answers()
    await retry()
    expect(rows()).toEqual([TOOL, TWO])
    expect(count()).toHaveTextContent('2 条结果')
  })

  it('are not kept when a retry of the search finds something else', async () => {
    const partial = { ...FOUND, status: 'partial' as const }
    partial.sourceOutcomes = {
      ...FOUND.sourceOutcomes,
      github: { status: 'failed', resultCount: 0, error: null }
    }
    fake.library.put(KEY, { marks: { dismissed: true } })
    await show(partial)
    fake.library.states.auto = refuse
    await outside()
    expect(rows()).toEqual([TOOL, TWO])
    await user.click(button(discoverCopy.retrySources))
    fake.retry.last.reply({ ...FOUND, items: [...ITEMS, resultItem('2612.00003')] })
    await settle()
    expect(rows()).toHaveLength(4)
    expect(count()).toBeNull()
  })

  it('are not a choice that was only on screen and that nobody could confirm', async () => {
    await open()
    fake.library.change.auto = null
    await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
    expect(rows()).toEqual([TOOL])
    fake.library.states.auto = refuse
    fake.library.change.last.fail()
    await settle()
    await settle()
    expect(rows()).toEqual([TOOL, TWO])
    expect(count()).toBeNull()
    expect(text(listCopy.stateFailed)).toBeVisible()
  })

  it.each([true, false])(
    'do not count a dismissal without an answer; stored: %s',
    async (isStored) => {
      await open()
      const { library } = fake
      library.change.auto = (change) => {
        if (isStored) library.commit(change)
        return refuse()
      }
      library.states.auto = refuse
      await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
      await settle()
      await settle()
      expect(library.marks(arxivKey('2612.00002')).dismissed).toBe(isStored)
      const expectUnknown = () => {
        // The first one was confirmed before and stays away.
        expect(rows()).toEqual([TOOL, TWO])
        expect(count()).toBeNull()
        expect(text(listCopy.stateFailed)).toBeVisible()
        for (const name of [libraryCopy.unknownMarks.saved, libraryCopy.unknownMarks.queued])
          expect(item(TWO).getByRole('button', { name })).toBeDisabled()
        expect(item(TWO).getAllByRole('button').at(-1)).toBeDisabled()
      }
      expectUnknown()
      await retry()
      expectUnknown()
      expect(library.change.count).toBe(1)

      answers()
      await retry()
      expect(text(listCopy.stateFailed)).toBeNull()
      expect(rows()).toEqual(isStored ? [TOOL] : [TOOL, TWO])
      expect(count()).toHaveTextContent(isStored ? '1 条结果' : '2 条结果')
    }
  )
})
