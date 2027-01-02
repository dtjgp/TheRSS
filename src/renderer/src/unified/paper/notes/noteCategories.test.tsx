// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { READER_NOTE_CATEGORIES } from '../../../../../shared/readerDisplay'
import { arxivKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { useObservable, useServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { setLanguage } from '../../copy/language'
import { FakeReader, flush } from '../../today/fakeReader.testSupport'
import { FIRST } from '../../today/today.testSupport'
import { reportSubject } from '../subject'
import { NotesTab } from './NotesTab'

const copy = detailCopy.notes
const KEY = arxivKey(FIRST)
const [METHOD] = READER_NOTE_CATEGORIES

/** The tab of one listed paper, as the reader shows it. */
function Tab() {
  const snapshot = useObservable(useServices().today)
  if (snapshot.view.phase !== 'edition') return null
  const paper = snapshot.view.result.papers.find((entry) => entry.arxivId === FIRST)!
  const subject = reportSubject(snapshot, paper)
  return subject && <NotesTab subject={subject} />
}
async function show(notes: readonly string[] = []) {
  const reader = new FakeReader()
  if (notes.length > 0) reader.library.putNotes(KEY, notes)
  const view = renderWithServices(<Tab />, fakeApi(reader))
  await act(async () => {
    view.services.today.start()
    await flush()
  })
  return { ...view, stored: () => reader.library.texts(KEY), user: userEvent.setup() }
}
const field = () => screen.getByRole('textbox', { name: copy.field })
const button = (name: string) => screen.getByRole('button', { name })
const rows = () => within(screen.getByRole('list', { name: copy.list })).getAllByRole('listitem')

describe('LA10: the categories in English', () => {
  afterEach(() => act(() => setLanguage('zh')))
  const names = copy.categoryNames

  it('saves “Method” as the mark that every interface reads', async () => {
    act(() => setLanguage('en'))
    const { user, stored, rerender } = await show()
    await user.type(field(), 'prune by layer')
    await user.click(button('Method'))
    expect(button('Method')).toHaveAttribute('aria-pressed', 'true')
    await user.click(button('Save'))
    await waitFor(() => expect(stored()).toEqual(['[方法] prune by layer']))
    expect(rows()[0]).toHaveTextContent('Method')
    expect(rows()[0]).not.toHaveTextContent('方法')
    act(() => setLanguage('zh'))
    rerender(<Tab />)
    expect(rows()[0]).toHaveTextContent('方法')
  })

  it('has every category, and shows an old note with its name', async () => {
    act(() => setLanguage('en'))
    await show(READER_NOTE_CATEGORIES.map((name) => `[${name}] text`))
    expect(rows().map((row) => row.querySelector('small')!.textContent)).toEqual(
      ['Method', 'Experiment', 'Comparison', 'To verify'].reverse()
    )
    expect(Object.values(names)).toEqual(['Method', 'Experiment', 'Comparison', 'To verify'])
  })

  it('names the mark that is saved and the category that is shown for it', async () => {
    act(() => setLanguage('en'))
    const { user } = await show()
    await user.type(field(), `[[${METHOD}] typed`)
    expect(document.body).toHaveTextContent(
      'The text starts with “[方法] ”, so after saving it is shown in the category “Method”.'
    )
    expect(button('Save in the category “Method”')).toBeEnabled()
  })

  it('keeps the button for saving when only the language changes', async () => {
    const { user, rerender } = await show()
    await user.type(field(), 'text')
    const save = button(copy.save)
    save.focus()
    act(() => setLanguage('en'))
    rerender(<Tab />)
    expect(button('Save')).toBe(save)
    expect(save).toHaveFocus()
  })
})
