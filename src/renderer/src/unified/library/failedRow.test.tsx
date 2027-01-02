// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { currentSelection } from '../app/selection'
import { itemCopy, listCopy, readerCopy } from '../copy/common'
import { refuse } from '../today/fakeReader.testSupport'
import {
  id,
  inPane,
  inRow,
  keyOf,
  newReader,
  put,
  reader,
  settle,
  show,
  title
} from './libraryPage.testSupport'

/**
 * The open work could not be read. Its row, its menu, the commands and the reader have one state;
 * the other works stay as they are. Contract: M3_CONTRACT.md, section 8.
 */
const withText = (index: number, summary: string | null = `Abstract ${index}`) => {
  const number = `${id(index)}v1`
  put(index)
  reader.library.put(keyOf(index), {
    versions: [
      {
        ...{ itemId: `arxiv:${number}`, source: 'arxiv', externalId: number },
        ...{ title: `Work ${index}`, authors: [], summary, url: `https://arxiv.org/abs/${number}` },
        ...{ publishedAt: '2026-12-17T00:00:00.000Z', obtainedAt: '2026-12-28T14:05:00.000Z' },
        ...{ about: false, saved: false }
      }
    ]
  })
}
const press = async (user: Awaited<ReturnType<typeof show>>['user'], control: HTMLElement) => {
  await user.click(control)
  await settle()
}
const NAMES = [listCopy.save, listCopy.unqueue, readerCopy.joinProjectEntry, readerCopy.dismiss]
/** Which entries of the menu of a row can not be used. */
const locked = async (user: Awaited<ReturnType<typeof show>>['user'], index: number) => {
  fireEvent.contextMenu(title(index))
  await settle()
  const result = NAMES.map((name) =>
    screen.getByRole('menuitem', { name }).matches(':disabled, [aria-disabled="true"]')
  )
  await user.keyboard('{Escape}')
  return result
}
const ALL = [true, true, true, true]
const NONE = [false, false, false, false]

beforeEach(() => {
  newReader()
  withText(1)
  withText(2)
})

describe('P2: a work that could not be read', () => {
  it('has the same state in its row, its menu, the commands and the reader', async () => {
    const { work } = reader.library
    const { auto } = work
    work.auto = refuse
    const { user } = await show('queued')
    await press(user, title(1))
    const isLocked = async () => {
      expect(inPane(listCopy.save)).toBeDisabled()
      for (const name of [listCopy.save, listCopy.unqueue, readerCopy.dismiss])
        expect(inRow(1, name)).toBeDisabled()
      expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
      expect(await locked(user, 1)).toEqual(ALL)
    }
    await isLocked()
    expect(inRow(2, listCopy.save)).toBeEnabled()
    expect(await locked(user, 2)).toEqual(NONE)

    work.auto = null
    await press(user, inPane(itemCopy.retry))
    await isLocked()
    expect(reader.library.changes()).toEqual([])

    work.auto = auto
    act(() => work.calls.forEach(({ args, reply }) => reply(reader.library.recordReply(args))))
    await settle()
    expect(inRow(1, listCopy.save)).toBeEnabled()
    expect(await locked(user, 1)).toEqual(NONE)
    expect(reader.library.changes()).toMatchObject([
      { mark: 'read', key: keyOf(1), value: true, by: 'opening' }
    ])
  })

  it('that is dismissed cannot be restored in its row', async () => {
    put(3, { dismissed: true })
    reader.library.work.auto = refuse
    const { user } = await show('dismissed')
    expect(inRow(3, readerCopy.restore)).toBeEnabled()
    await press(user, title(3))
    expect(inRow(3, readerCopy.restore)).toBeDisabled()
  })
})

describe('P3: another paper ends the opening', () => {
  it.each(['refused', 'unanswered'])('also one whose reading is %s', async (how) => {
    const { work } = reader.library
    const { auto } = work
    const { user } = await show('queued')
    const reads = (index: number) =>
      reader.library
        .changes()
        .filter(
          (change) =>
            change.kind === 'mark' && change.by === 'opening' && change.key === keyOf(index)
        ).length
    await press(user, title(1))
    expect(reads(1)).toBe(1)
    await press(user, inPane(readerCopy.more))
    await press(user, screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    expect(reader.library.marks(keyOf(1)).read).toBe(false)

    work.auto = how === 'refused' ? refuse : null
    await press(user, title(2))
    work.auto = auto
    await press(user, title(1))
    expect(reads(1)).toBe(2)
    expect(reads(2)).toBe(0)
    expect(reader.library.marks(keyOf(1)).read).toBe(true)
  })
})
