// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { expect, it } from 'vitest'
import type { ChangeResult } from '../../../../../shared/library'
import { arxivKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { detailCopy } from '../../copy/detail'
import { libraryCopy } from '../../copy/common'
import { FakeReader, flush } from '../../today/fakeReader.testSupport'
import type { WorkSubject } from '../subject'
import { NotesTab } from './NotesTab'

/** The text of a save without an answer is only in this window, and nothing asks when it closes. */

const copy = detailCopy.notes
const KEY = arxivKey('2612.00001')
const SUBJECT: WorkSubject = { kind: 'work', key: KEY, entry: null }
const SAVING = '正在保存，完成前请不要关闭窗口。'
const field = (name = copy.field) => screen.getByRole('textbox', { name })
const press = (name: string) => screen.getAllByRole('button', { name })[0]!
const passes = (time: number) => act(() => new Promise((resolve) => setTimeout(resolve, time)))

async function show() {
  const reader = new FakeReader()
  const { library } = reader
  library.putNotes(KEY, ['A stored note'])
  library.change.auto = null
  const view = renderWithServices(<NotesTab subject={SUBJECT} />, fakeApi(reader))
  await act(flush)
  await act(flush)
  return { ...view, library, user: userEvent.setup() }
}

it.each([
  ['is stored', true],
  ['fails', false]
])('is told after one second beside “save”, until it %s', async (_name, isStored) => {
  const { library, user } = await show()
  await user.type(field(), 'My text')
  await user.click(press(copy.save))
  expect(library.change.count).toBe(1)
  await passes(800)
  expect(document.body).not.toHaveTextContent(SAVING)
  await passes(300)
  const told = screen.getByText(SAVING)
  expect(told).toHaveAttribute('role', 'status')
  expect(told.parentElement).toContainElement(press(copy.save))
  // Nothing says that the text is stored.
  expect(field()).toHaveValue('My text')
  expect(press(copy.save)).toBeDisabled()
  await act(async () => {
    if (isStored) library.finishChange()
    else
      library.change.last.reply(library.reply<ChangeResult>({ result: 'failed', problem: 'busy' }))
    await flush()
  })
  expect(document.body).not.toHaveTextContent(SAVING)
  expect(field()).toHaveValue(isStored ? '' : 'My text')
})

it('is told beside the edit that is saved, and not for a removal', async () => {
  const { library, user } = await show()
  await user.click(press(copy.edit))
  await user.type(field(copy.editField), ' and more')
  await user.click(press(copy.saveEdit))
  await passes(1050)
  expect(screen.getAllByText(SAVING)).toHaveLength(1)
  expect(screen.getByText(SAVING).parentElement).toContainElement(press(copy.saveEdit))
  await act(async () => {
    library.finishChange()
    await flush()
  })
  await user.click(press(copy.remove))
  await passes(1050)
  expect(library.change.count).toBe(2)
  expect(document.body).not.toHaveTextContent(SAVING)
  expect(document.body).not.toHaveTextContent(libraryCopy.noteRemoved)
})
