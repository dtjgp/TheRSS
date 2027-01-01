// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { libraryCopy, listCopy } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { LibraryNotice } from './LibraryNotice'

async function show(prepare: (reader: FakeReader) => void) {
  const reader = new FakeReader()
  prepare(reader)
  const view = renderWithServices(<LibraryNotice />, fakeApi(reader))
  const isEmptyAtFirst = view.container.childElementCount === 0
  await act(async () => {
    view.services.library.start()
    await flush()
  })
  return { ...view, isEmptyAtFirst, library: reader.library, user: userEvent.setup() }
}
const retry = () => screen.queryByRole('button', { name: listCopy.retry })

it('says nothing before the library has answered and while it is ready', async () => {
  const { container, isEmptyAtFirst } = await show(() => undefined)
  expect(isEmptyAtFirst).toBe(true)
  expect(container).toBeEmptyDOMElement()
})

it('says that nothing can be marked after a failed start, and tries again', async () => {
  const { container, library, user } = await show((reader) => reader.library.fail('busy'))
  expect(container).toHaveTextContent(libraryCopy.paused)
  library.status = { phase: 'ready', outside: 0, skipped: 0 }
  await user.click(retry()!)
  await act(flush)
  expect(library.open.calls.map(({ args }) => args)).toEqual([true])
  expect(container).toBeEmptyDOMElement()
})

it('offers no repetition for a library of a newer application', async () => {
  const { container } = await show((reader) => reader.library.fail('newer'))
  expect(container).toHaveTextContent(libraryCopy.paused)
  expect(retry()).toBeNull()
})

it('says that marks could not be read when nobody answered', async () => {
  const { container } = await show((reader) => (reader.library.projects.auto = refuse))
  expect(container).toHaveTextContent(listCopy.stateFailed)
  expect(retry()).toBeEnabled()
})
