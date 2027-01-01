// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { WorkMark } from '../../../shared/library'
import { arxivKey } from './app/fakeLibrary.testSupport'
import { libraryCopy, listCopy, messageCopy, PAGE_NAMES, readerCopy } from './copy/common'
import { FakeReader, flush } from './today/fakeReader.testSupport'
import { edition, note, paper, report } from './today/today.testSupport'
import { renderApp } from './unifiedApp.testSupport'

/**
 * T02: the receipt of a write comes when another page shows another paper. It changes only its own
 * work, and the place of the user stays. W6 has the same test on the store, until M3-2 brings its
 * button.
 */
const [ONE, TWO] = ['2601.00001', '2601.00002'] as const

interface Row {
  readonly name: string
  readonly mark: WorkMark
  /** What the user chooses. */
  readonly value: boolean
  readonly press: string
  readonly inMenu?: boolean
}
const ROWS: readonly Row[] = [
  { name: 'W1', mark: 'saved', value: true, press: listCopy.save },
  { name: 'W2', mark: 'queued', value: true, press: listCopy.queue },
  { name: 'W3', mark: 'read', value: false, press: readerCopy.markUnread, inMenu: true },
  { name: 'W4', mark: 'dismissed', value: true, press: readerCopy.dismiss, inMenu: true },
  { name: 'W5', mark: 'dismissed', value: false, press: readerCopy.restore }
]

const pane = () => within(screen.getByRole('region', { name: readerCopy.paperRegion }))
const heading = () => pane().getByRole('heading', { level: 1 })
const row = (id: string) =>
  within(screen.getByRole('region', { name: listCopy.region })).getByRole('button', {
    name: new RegExp(`^Paper ${id}`, 'u')
  })

async function start({ name, press, inMenu }: Row) {
  const reader = new FakeReader()
  const { library } = reader
  reader.report.auto = ({ kind, arxivId }) =>
    report(
      edition({
        kind,
        papers: [paper(kind === 'weekly' ? TWO : ONE)],
        ...(arxivId ? { note: note(arxivId) } : {})
      })
    )
  library.put(arxivKey(ONE), { marks: { read: true } })
  library.put(arxivKey(TWO), { marks: { read: true } })
  const { user } = renderApp(reader)
  await waitFor(() => expect(row(ONE)).toBeVisible())
  await user.click(row(ONE))
  await waitFor(() => expect(heading()).toHaveTextContent(`Paper ${ONE}`))
  await act(flush)
  if (name === 'W5') {
    // A dismissed paper is in no row, so another process dismisses the open one.
    library.changeOutside(() =>
      library.put(arxivKey(ONE), { marks: { read: true, dismissed: true } })
    )
    act(() => void window.dispatchEvent(new Event('focus')))
    await act(flush)
  }
  library.change.auto = null
  if (inMenu) {
    await user.click(pane().getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: press }))
  } else await user.click(pane().getByRole('button', { name: press }))
  return { user, library, held: library.change.last }
}

it.each(ROWS)('$name-away: changes only its own work, wherever the user is', async (tested) => {
  const { mark, value } = tested
  const { user, library, held } = await start(tested)
  await user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
  await waitFor(() => expect(row(TWO)).toBeVisible())
  await user.click(row(TWO))
  await waitFor(() => expect(heading()).toHaveTextContent(`Paper ${TWO}`))
  await act(flush)
  const other = structuredClone(library.marks(arxivKey(TWO)))
  // The user goes on with the keyboard on the new page.
  act(() => pane().getByRole('button', { name: listCopy.save }).focus())
  const focused = document.activeElement
  expect(held.args).toMatchObject({ key: arxivKey(ONE), mark, value, by: 'user' })
  expect(library.change.count).toBe(1)

  held.reply(library.commit(held.args))
  await act(flush)
  expect(library.marks(arxivKey(ONE))[mark]).toBe(value)
  expect(library.marks(arxivKey(TWO))).toEqual(other)
  expect(heading()).toHaveTextContent(`Paper ${TWO}`)
  expect(focused).toHaveFocus()
  expect(screen.getByText(libraryCopy.marks[mark][value ? 'on' : 'off'])).toBeVisible()

  await user.click(screen.getByRole('button', { name: messageCopy.undo }))
  await act(flush)
  expect(library.marks(arxivKey(ONE))[mark]).toBe(!value)
  expect(library.marks(arxivKey(TWO))).toEqual(other)
  expect(heading()).toHaveTextContent(`Paper ${TWO}`)
})
