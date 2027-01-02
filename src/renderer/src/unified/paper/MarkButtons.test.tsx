// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkMark } from '../../../../shared/library'
import { OTHER, PAPER, workRef } from '../app/library.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { libraryCopy, listCopy, readerCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { MarkButtons, type MarkButtonsProps } from './MarkButtons'
import { clickNo, holdEnter } from './notes/press.testSupport'

let reader: FakeReader
const button = (name: string) => screen.getByRole('button', { name })
const names = () => screen.getAllByRole('button').map((one) => one.getAttribute('aria-label'))

async function show(
  props: Partial<MarkButtonsProps> = {},
  marks: Partial<Record<WorkMark, boolean>> = {}
) {
  reader.library.put(PAPER, { marks })
  const view = renderWithServices(
    <MarkButtons work={workRef()} place="row" {...props} />,
    fakeApi(reader)
  )
  await act(flush)
  return { ...view, user: userEvent.setup() }
}
beforeEach(() => {
  reader = new FakeReader()
})

it('switches the star and the clock of a row, and hides the work', async () => {
  const onChange = vi.fn()
  const { user } = await show({ onChange }, { queued: true })
  expect(names()).toEqual([listCopy.save, listCopy.unqueue, readerCopy.dismiss])
  expect(button(listCopy.save)).toHaveAttribute('aria-pressed', 'false')
  expect(button(listCopy.unqueue)).toHaveAttribute('aria-pressed', 'true')
  await user.click(button(listCopy.save))
  await user.click(button(listCopy.unqueue))
  await act(flush)
  expect(reader.library.marks(PAPER)).toMatchObject({ saved: true, queued: false })
  onChange.mockImplementation(() =>
    // The list hears of it while the work still has its row.
    expect(reader.library.marks(PAPER).dismissed).toBe(false)
  )
  await user.click(button(readerCopy.dismiss))
  await act(flush)
  expect(onChange.mock.calls).toEqual([
    ['saved', true],
    ['queued', false],
    ['dismissed', true]
  ])
  expect(reader.library.marks(PAPER).dismissed).toBe(true)
})

it('has only one button for a dismissed work, which takes over the focus', async () => {
  const { user } = await show({}, { saved: true })
  act(() => button(readerCopy.dismiss).focus())
  await user.keyboard('{Enter}')
  expect(screen.getAllByRole('button')).toEqual([button(readerCopy.restore)])
  expect(button(readerCopy.restore)).toHaveFocus()
  await act(flush)
  await user.keyboard('{Enter}')
  await act(flush)
  // Everything else of the work was kept.
  expect(reader.library.marks(PAPER)).toMatchObject({ saved: true, dismissed: false })
  expect(button(listCopy.unsave)).toHaveFocus()
})

it('waits for “restore” in the toolbar and says so before it is pressed', async () => {
  await show({ place: 'toolbar' }, { saved: true, dismissed: true })
  expect(names()).toEqual([listCopy.unsave, listCopy.queue])
  for (const one of screen.getAllByRole('button')) {
    expect(one).toBeDisabled()
    expect(one).toHaveAccessibleDescription(readerCopy.restoreFirst)
  }
})

it('is disabled while the state is unknown, and gets the focus back', async () => {
  reader.library.states.auto = null
  const { services } = await show({ marks: ['saved'] })
  expect(names()).toEqual([libraryCopy.unknownMarks.saved])
  expect(button(libraryCopy.unknownMarks.saved)).toBeDisabled()
  await act(async () => {
    reader.library.states.last.reply(reader.library.reply([reader.library.stateOf(PAPER)]))
    await flush()
  })
  act(() => button(listCopy.save).focus())
  act(() => reader.library.fail())
  await act(async () => {
    services.library.focused()
    await flush()
  })
  const { saved } = libraryCopy.unknownMarks
  expect(button(saved)).toBeDisabled()
  // The browser takes the focus from a disabled button; this document does not.
  act(() => button(saved).blur())
  reader.library.status = { phase: 'ready', outside: 0, skipped: 0 }
  reader.library.states.auto = (keys) => reader.library.reply(keys.map(reader.library.stateOf))
  await act(async () => {
    services.library.retry()
    await flush()
  })
  expect(button(listCopy.save)).toHaveFocus()
})

it('has nothing to press without a work, or while the content is checked', async () => {
  const { rerender } = await show({ work: null })
  for (const one of screen.getAllByRole('button')) expect(one).toBeDisabled()
  rerender(<MarkButtons work={workRef()} place="toolbar" disabled />)
  await act(flush)
  for (const one of screen.getAllByRole('button')) expect(one).toBeDisabled()
})

describe('R12', () => {
  it('one press of Enter that stays down hides the work and does not restore it', async () => {
    await show()
    await holdEnter(() => button(readerCopy.dismiss))
    expect(reader.library.changes()).toMatchObject([{ mark: 'dismissed', value: true }])
    expect(button(readerCopy.restore)).toHaveFocus()
    // Another press is another action.
    await holdEnter(() => button(readerCopy.restore))
    expect(reader.library.changes().slice(1)).toMatchObject([{ mark: 'dismissed', value: false }])
  })

  it('a double click hides the work, and a later click restores it', async () => {
    await show()
    await clickNo(1, button(readerCopy.dismiss))
    await clickNo(2, button(readerCopy.restore))
    expect(reader.library.marks(PAPER).dismissed).toBe(true)
    await clickNo(1, button(readerCopy.restore))
    expect(reader.library.marks(PAPER).dismissed).toBe(false)
  })

  it('a star takes every click, but not every repeat of a key', async () => {
    await show()
    await clickNo(1, button(listCopy.save))
    await clickNo(2, button(listCopy.unsave))
    expect(reader.library.changes()).toMatchObject([{ value: true }, { value: false }])
    await holdEnter(() => button(listCopy.save))
    expect(reader.library.marks(PAPER).saved).toBe(true)
    expect(reader.library.change.count).toBe(3)
  })

  it('the rest of a double click does not change another work with the same button', async () => {
    const { rerender } = await show({ place: 'toolbar' })
    reader.library.put(OTHER, {})
    const star = button(listCopy.save)
    await clickNo(1, star)
    rerender(<MarkButtons work={workRef(OTHER)} place="toolbar" />)
    await act(flush)
    expect(button(listCopy.save)).toBe(star)
    expect(star).toBeEnabled()
    await clickNo(2, star)
    await clickNo(3, star)
    expect(reader.library.marks(PAPER).saved).toBe(true)
    expect(reader.library.marks(OTHER).saved).toBe(false)
    expect(reader.library.change.count).toBe(1)
    await clickNo(1, star)
    expect(reader.library.marks(OTHER).saved).toBe(true)
  })

  it.each([
    ['its marks are read again', false],
    ['the work was missing for a moment', true]
  ])('a star takes every click of a double click while %s', async (_name, isMissing) => {
    const { rerender, services } = await show({ place: 'toolbar' })
    const star = button(listCopy.save)
    const again = async () => {
      if (isMissing) rerender(<MarkButtons work={null} place="toolbar" />)
      // Another process changed something else, so everything known is read again.
      reader.library.changeOutside(() => reader.library.put(OTHER, { marks: { read: true } }))
      await act(async () => {
        services.library.focused()
        await flush()
      })
      // The same work, but another object.
      rerender(<MarkButtons work={workRef()} place="toolbar" />)
      await act(flush)
    }
    const reads = reader.library.states.count
    for (const [detail, saved] of [
      [1, true],
      [2, false],
      [3, true]
    ] as const) {
      await clickNo(detail, star)
      expect(reader.library.marks(PAPER).saved).toBe(saved)
      await again()
    }
    expect(reader.library.states.count).toBeGreaterThan(reads)
    expect(reader.library.change.count).toBe(3)
  })

  it('an unknown mark is neither on nor off, and has a name of its own', async () => {
    reader.library.states.auto = null
    await show()
    const { unknownMarks } = libraryCopy
    expect(names()).toEqual([unknownMarks.saved, unknownMarks.queued, unknownMarks.dismissed])
    for (const one of screen.getAllByRole('button')) {
      expect(one).toBeDisabled()
      expect(one).not.toHaveAttribute('aria-pressed')
      expect(one).toHaveAttribute('data-unknown')
    }
  })

  it('a known mark stays visible while something else has to be known first', async () => {
    await show({ disabled: true, place: 'toolbar' }, { saved: true })
    expect(button(listCopy.unsave)).toBeDisabled()
    expect(button(listCopy.unsave)).toHaveAttribute('aria-pressed', 'true')
    expect(button(listCopy.unsave)).not.toHaveAttribute('data-unknown')
  })
})

it('R10: says why nothing can be marked without the work', async () => {
  await show({ work: null })
  for (const one of screen.getAllByRole('button')) {
    expect(one).toBeDisabled()
    expect(one).toHaveAccessibleDescription(libraryCopy.unknownWork)
  }
})
