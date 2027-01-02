// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LIBRARY_WORK_NOTES_MAX } from '../../../../../shared/library'
import { READER_NOTE_CATEGORIES } from '../../../../../shared/readerDisplay'
import { READER_NOTE_MAX_LENGTH } from '../../../../../shared/readerState'
import { arxivKey, itemKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf, renderWithServices } from '../../app/services.testSupport'
import { useObservable, useServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { itemCopy, libraryCopy } from '../../copy/common'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { FIRST, SECOND } from '../../today/today.testSupport'
import { reportSubject, type DetailSubject } from '../subject'
import { NotesTab } from './NotesTab'
import { clickNo, HOLDS, holdEnter } from './press.testSupport'

const copy = detailCopy.notes
const KEY = arxivKey(FIRST)
const FULL = Array.from({ length: LIBRARY_WORK_NOTES_MAX }, (_, index) => `note ${index}`)
const [METHOD, EXPERIMENT] = READER_NOTE_CATEGORIES

/** The tab of one listed paper, as the reader shows it. */
function Tab({ arxivId = FIRST }: { readonly arxivId?: string }) {
  const snapshot = useObservable(useServices().today)
  if (snapshot.view.phase !== 'edition') return null
  const paper = snapshot.view.result.papers.find((entry) => entry.arxivId === arxivId)!
  const subject = reportSubject(snapshot, paper)
  return subject && <NotesTab subject={subject} />
}

async function show(notes: readonly string[] = [], reader = new FakeReader()) {
  if (notes.length > 0) reader.library.putNotes(KEY, notes)
  const view = renderWithServices(<Tab />, fakeApi(reader))
  await act(async () => {
    view.services.today.start()
    await flush()
  })
  const stored = () => reader.library.texts(KEY)
  return { ...view, reader, stored, user: userEvent.setup() }
}

/** Another process replaces the notes; the page hears of it with its next answer. */
const write = ({ library }: FakeReader, notes: readonly string[]) =>
  library.changeOutside(() => library.putNotes(KEY, notes))
type Shown = Awaited<ReturnType<typeof show>>
/** The window gets the focus and hears of it. */
const listen = ({ services }: Pick<Shown, 'services'>) =>
  act(async () => {
    services.library.focused()
    await flush()
  })
/** The undo comes after another change, so the note stays away for good. */
const undoTooLate = ({ services, reader }: Pick<Shown, 'services' | 'reader'>) =>
  act(async () => {
    reader.library.changeOutside()
    await services.undo.run()
    await flush()
  })
const acceptWrites = ({ library }: FakeReader) => {
  library.change.auto = (change) => library.commit(change)
}
const field = () => screen.getByRole('textbox', { name: copy.field })
const editField = () => screen.getByRole('textbox', { name: copy.editField })
const button = (name: string, scope: HTMLElement = document.body) =>
  within(scope).getByRole('button', { name })
const rows = () => within(screen.getByRole('list', { name: copy.list })).getAllByRole('listitem')

describe('saved notes', () => {
  it('are shown with the newest first, their category and their formulas', async () => {
    await show(['old\n# not a heading', `[${METHOD}] uses $x^2$`])
    expect(rows()).toHaveLength(2)
    expect(rows()[0]).toHaveTextContent(METHOD)
    expect(rows()[0]!.querySelector('math')).not.toBeNull()
    expect(rows()[1]!.querySelector('.tr-formula-text')!.textContent).toBe('old\n# not a heading')
  })

  it('are edited in place with the source text; the rest waits', async () => {
    const { user, stored } = await show(['same', 'same', `[${METHOD}] $x^2$`])
    await user.type(field(), 'draft')
    await user.click(button(copy.edit, rows()[0]))
    expect(editField()).toHaveFocus()
    expect(editField()).toHaveValue('$x^2$')
    expect(button(METHOD, rows()[0])).toHaveAttribute('aria-pressed', 'true')
    expect(field()).toBeDisabled()
    expect(field()).toHaveValue('draft')
    expect(button(copy.save)).toBeDisabled()
    for (const row of rows().slice(1))
      for (const name of [copy.edit, copy.remove]) expect(button(name, row)).toBeDisabled()
    await user.click(button(copy.cancel))
    await waitFor(() => expect(button(copy.edit, rows()[0])).toHaveFocus())

    await user.click(button(copy.edit, rows()[1]))
    await user.type(editField(), ' changed')
    await user.click(button(copy.saveEdit))
    await waitFor(() => expect(stored()).toEqual(['same', 'same changed', `[${METHOD}] $x^2$`]))
    await waitFor(() => expect(button(copy.edit, rows()[1])).toHaveFocus())
    expect(field()).toHaveValue('draft')
  })

  it('are removed one by one, also between equal ones', async () => {
    const { user, stored } = await show(['same', 'middle', 'same'])
    await user.click(button(copy.remove, rows()[0]))
    await waitFor(() => expect(stored()).toEqual(['same', 'middle']))
    await waitFor(() => expect(button(copy.edit, rows()[0])).toHaveFocus())
    await user.click(button(copy.remove, rows()[0]))
    await waitFor(() => expect(stored()).toEqual(['same']))
    await user.click(button(copy.remove, rows()[0]))
    await waitFor(() => expect(field()).toHaveFocus())
    expect(screen.queryByRole('list', { name: copy.list })).toBeNull()
  })
})

describe('Escape', () => {
  it('ends only an unchanged edit, and never reaches the reader', async () => {
    const { user } = await show(['one'])
    await user.click(button(copy.edit))
    await user.click(button(METHOD, rows()[0]))
    expect(fireEvent.keyDown(editField(), { key: 'Escape' })).toBe(false)
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
    expect(editField()).toBeVisible()
    await user.click(button(METHOD, rows()[0]))
    expect(fireEvent.keyDown(editField(), { key: 'Escape', isComposing: true })).toBe(true)
    expect(editField()).toBeVisible()
    expect(fireEvent.keyDown(editField(), { key: 'Escape' })).toBe(false)
    expect(screen.queryByRole('textbox', { name: copy.editField })).toBeNull()
    // Without an edit the key belongs to the reader; the draft is kept anyway.
    expect(fireEvent.keyDown(field(), { key: 'Escape' })).toBe(true)
  })

  it('belongs to every control of the search first, and to the edit afterwards', async () => {
    const { user } = await show(['one'])
    await user.click(button(copy.edit))
    const area = document.createElement('div')
    area.className = 'tr-search-area'
    area.innerHTML =
      '<input><button></button><p role="status"><button></button></p><div role="listbox"><button></button></div>'
    document.body.append(area)
    for (const element of area.querySelectorAll('button, input'))
      expect(fireEvent.keyDown(element, { key: 'Escape' })).toBe(true)
    area.remove()
    expect(editField()).toBeVisible()
    expect(fireEvent.keyDown(editField(), { key: 'Escape' })).toBe(false)
    expect(screen.queryByRole('textbox', { name: copy.editField })).toBeNull()
  })

  it('belongs to a menu or another field first', async () => {
    const { user } = await show(['one'])
    await user.click(button(copy.edit))
    const outside = document.createElement('div')
    outside.innerHTML = '<div role="menu"><button></button></div><input>'
    document.body.append(outside)
    for (const element of outside.querySelectorAll('button, input'))
      expect(fireEvent.keyDown(element, { key: 'Escape' })).toBe(true)
    outside.remove()
    expect(editField()).toBeVisible()
  })
})

describe('a new note', () => {
  it('has an optional category and is saved once', async () => {
    const { user, reader, stored } = await show(['old'])
    expect(button(copy.save)).toBeDisabled()
    await user.type(field(), '   ')
    expect(button(copy.save)).toBeDisabled()
    await user.type(field(), 'new')
    await user.click(button(EXPERIMENT))
    reader.library.change.auto = null
    await user.click(button(copy.save))
    expect(button(copy.save)).toBeDisabled()
    await act(async () => {
      reader.library.finishChange()
      await flush()
    })
    expect(stored()).toEqual(['old', `[${EXPERIMENT}] new`])
    expect(field()).toHaveValue('')
    expect(button(EXPERIMENT)).toHaveAttribute('aria-pressed', 'false')
    expect(rows()[0]).toHaveTextContent('new')
    await waitFor(() => expect(field()).toHaveFocus())
  })

  it('names the length when it is too long, with the category', async () => {
    const { user } = await show()
    const longest = 'x'.repeat(READER_NOTE_MAX_LENGTH)
    fireEvent.change(field(), { target: { value: longest } })
    expect(button(copy.save)).toBeEnabled()
    await user.click(button(METHOD))
    expect(button(copy.save)).toBeDisabled()
    expect(screen.getByText(copy.tooLong(READER_NOTE_MAX_LENGTH + 5))).toBeVisible()
    expect(field()).toHaveAccessibleDescription(copy.tooLong(READER_NOTE_MAX_LENGTH + 5))
  })

  it('is not possible beyond the largest number, but an edit is', async () => {
    const { user } = await show(FULL)
    expect(field()).toBeDisabled()
    expect(screen.getByText(copy.full)).toBeVisible()
    await user.click(button(copy.edit, rows()[0]))
    await user.type(editField(), '!')
    expect(button(copy.saveEdit)).toBeEnabled()
  })

  it('is kept while another paper is shown', async () => {
    const { user, rerender } = await show()
    await user.type(field(), 'first paper')
    rerender(<Tab arxivId={SECOND} />)
    expect(field()).toHaveValue('')
    await user.type(field(), 'second paper')
    rerender(<Tab />)
    expect(field()).toHaveValue('first paper')
  })
})

describe('a text that starts like a category', () => {
  it('is named before it is saved', async () => {
    const { user, stored } = await show([`[${EXPERIMENT}] [${METHOD}] A`])
    await user.click(button(copy.edit))
    await user.click(button(EXPERIMENT, rows()[0]))
    expect(screen.getByText(copy.misread(METHOD, METHOD))).toBeVisible()
    expect(editField()).toHaveAccessibleDescription(copy.misread(METHOD, METHOD))
    expect(button(copy.saveEdit)).toBeDisabled()
    await user.click(button(EXPERIMENT, rows()[0]))
    expect(screen.queryByText(copy.misread(METHOD, METHOD))).toBeNull()
    await user.click(button(EXPERIMENT, rows()[0]))
    await user.click(button(copy.saveAsCategory(METHOD)))
    await waitFor(() => expect(stored()).toEqual([`[${METHOD}] A`]))
    await waitFor(() => expect(rows()[0]!.querySelector('small')).toHaveTextContent(METHOD))
  })
})

describe('without the notes', () => {
  it('takes text but does not save, and can read again', async () => {
    const reader = new FakeReader()
    const { library } = reader
    library.work.auto = refuse
    const { user } = await show(['one'], reader)
    await act(flush)
    await user.type(field(), 'text')
    expect(button(copy.save)).toBeDisabled()
    expect(screen.getByText(copy.failed)).toBeVisible()
    library.work.auto = null
    await user.click(button(copy.retry))
    expect(screen.getByText(copy.loading)).toBeVisible()
    expect(button(copy.save)).toBeDisabled()
    await act(async () => {
      library.work.last.reply(library.recordReply(KEY))
      await flush()
    })
    expect(button(copy.save)).toBeEnabled()
    expect(rows()).toHaveLength(1)
  })

  it.each([
    ['busy', 1],
    ['newer', 0]
  ] as const)(
    'names the failure of the library (%s) and offers what can help',
    async (why, count) => {
      const reader = new FakeReader()
      reader.library.fail(why)
      await show(['one'], reader)
      expect(screen.getByText(copy.failed)).toBeVisible()
      expect(screen.queryAllByRole('button', { name: copy.retry })).toHaveLength(count)
      expect(field()).toBeEnabled()
    }
  )
})

describe('text that was not stored', () => {
  it('can become a new note after a conflict, above the changed list', async () => {
    const { user, reader, stored } = await show(['one'])
    await user.click(button(copy.edit))
    await user.type(editField(), ' mine')
    write(reader, ['other'])
    await user.click(button(copy.saveEdit))
    expect(await screen.findByText(copy.conflict)).toBeVisible()
    expect(editField()).toHaveValue('one mine')
    expect(screen.queryByRole('button', { name: copy.saveEdit })).toBeNull()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('other')
    await user.click(button(copy.saveAsNew))
    await waitFor(() => expect(stored()).toEqual(['other', 'one mine']))
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(screen.queryByText(copy.conflict)).toBeNull()
  })

  it('can be put aside when the paper is full, so that another note can go', async () => {
    const { user, reader, stored } = await show(['one'])
    await user.type(field(), 'draft')
    await user.click(button(copy.edit))
    await user.type(editField(), ' mine')
    write(reader, FULL)
    expect(screen.queryByRole('button', { name: copy.setAside })).toBeNull()
    await user.click(button(copy.saveEdit))
    expect(await screen.findByText(copy.conflictFull)).toBeVisible()
    expect(button(copy.saveAsNew)).toBeDisabled()
    await user.click(button(copy.setAside))
    const lost = screen.getByRole('list', { name: copy.lost })
    expect(lost).toHaveTextContent('one mine')
    expect(lost).toHaveTextContent(copy.lostReasons.edit)
    await waitFor(() => expect(button(copy.edit, rows()[0])).toHaveFocus())

    // It can be opened and changed, but not stored; the changes go back to the same row.
    await user.click(button(copy.restore, lost))
    expect(within(lost).getByRole('textbox', { name: copy.editField })).toHaveFocus()
    expect(screen.getByText(copy.restoreFull)).toBeVisible()
    expect(screen.queryByText(copy.conflictFull)).toBeNull()
    expect(button(copy.saveAsNew, lost)).toBeDisabled()
    expect(button(copy.remove, rows()[0])).toBeDisabled()
    await user.type(editField(), ' too')
    await user.click(button(copy.setAside, lost))
    expect(lost).toHaveTextContent('one mine too')
    await waitFor(() => expect(button(copy.edit, rows()[0])).toHaveFocus())
    await user.click(button(copy.remove, rows()[0]))
    await waitFor(() => expect(button(copy.restore, lost)).toBeEnabled())
    await user.click(button(copy.restore, lost))
    expect(screen.queryByText(copy.conflict)).toBeNull()
    expect(screen.queryByRole('button', { name: copy.setAside })).toBeNull()
    expect(field()).toBeDisabled()
    await user.click(button(copy.saveAsNew, lost))
    await waitFor(() => expect(stored()).toEqual([...FULL.slice(0, -1), 'one mine too']))
    expect(screen.queryByRole('list', { name: copy.lost })).toBeNull()
    await waitFor(() => expect(button(copy.edit, rows()[0])).toHaveFocus())
    expect(field()).toHaveValue('draft')
  })

  it('is asked about its category, and is corrected in the row where it waits', async () => {
    const { user, services, reader, stored } = await show(['one'])
    await user.click(button(copy.edit))
    await user.type(editField(), ' mine')
    write(reader, FULL)
    await user.click(button(copy.saveEdit))
    fireEvent.change(editField(), { target: { value: `[${METHOD}] a\fb` } })
    expect(screen.getByText(copy.refused(1))).toBeVisible()
    expect(editField()).toBeInvalid()
    expect(editField()).toHaveAccessibleDescription(copy.refused(1))
    await user.click(button(copy.setAside))
    const lost = screen.getByRole('list', { name: copy.lost })
    expect(lost.querySelector('small')!.textContent).toBe(copy.lostReasons.edit)
    expect(lost.querySelector('.tr-formula-text')!.textContent).toBe(`[${METHOD}] a\fb`)
    await user.click(button(copy.remove, rows()[0]))
    await waitFor(() => expect(button(copy.restore, lost)).toBeEnabled())
    await user.click(button(copy.restore, lost))
    expect(button(copy.saveAsNew)).toBeDisabled()

    // Cancel and Escape leave the row as it was; Escape does so only without changes.
    fireEvent.change(editField(), { target: { value: 'x' } })
    await user.keyboard('{Escape}')
    expect(editField()).toHaveValue('x')
    await user.click(button(copy.cancel, lost))
    expect(lost.querySelector('.tr-formula-text')!.textContent).toBe(`[${METHOD}] a\fb`)
    await waitFor(() => expect(button(copy.restore, lost)).toHaveFocus())
    await user.click(button(copy.restore, lost))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: copy.editField })).toBeNull()
    await waitFor(() => expect(button(copy.restore, lost)).toHaveFocus())

    await user.click(button(copy.restore, lost))
    fireEvent.change(editField(), { target: { value: `[${METHOD}] ab ` } })
    expect(button(copy.saveAsNew)).toBeDisabled()
    expect(screen.getByText(copy.misread(METHOD, METHOD))).toBeVisible()
    await user.click(button(copy.saveAsCategory(METHOD)))
    await waitFor(() => expect(stored()).toEqual([...FULL.slice(0, -1), `[${METHOD}] ab `]))
    expect(services.notes.getSnapshot().size).toBe(1)
    expect(screen.queryByRole('list', { name: copy.lost })).toBeNull()
  })

  it('is edited in its own row also when the paper has no notes', async () => {
    const view = await show(['one'])
    const { user, stored } = view
    await user.click(button(copy.remove))
    await waitFor(() => expect(stored()).toEqual([]))
    await undoTooLate(view)
    const lost = screen.getByRole('list', { name: copy.lost })
    await user.click(button(copy.restore, lost))
    expect(within(lost).getByRole('textbox', { name: copy.editField })).toHaveValue('one')
    expect(screen.queryByRole('button', { name: copy.discard })).toBeNull()
  })

  it('is offered after a refused undo', async () => {
    const view = await show(['one', 'two'])
    const { user, stored } = view
    await user.click(button(copy.remove, rows()[1]))
    await waitFor(() => expect(stored()).toEqual(['two']))
    await undoTooLate(view)
    const lost = screen.getByRole('list', { name: copy.lost })
    expect(lost).toHaveTextContent('one')
    expect(lost).toHaveTextContent(copy.lostReasons.undo)
    await user.click(button(copy.restore, lost))
    expect(stored()).toEqual(['two'])
    await user.click(button(copy.saveAsNew, lost))
    await waitFor(() => expect(stored()).toEqual(['two', 'one']))
    await waitFor(() => expect(screen.queryByRole('list', { name: copy.lost })).toBeNull())
  })

  it('can be given up after a refused undo', async () => {
    const view = await show(['one'])
    await view.user.click(button(copy.remove))
    await flush()
    await undoTooLate(view)
    await view.user.click(button(copy.discard))
    expect(screen.queryByRole('list', { name: copy.lost })).toBeNull()
    expect(view.stored()).toEqual([])
  })

  it('W12-undo: offers only the same undo again while nobody knows what became of it', async () => {
    const { user, reader, services, stored } = await show(['one', 'two'])
    const { library } = reader
    await user.click(button(copy.remove, rows()[1]))
    library.undo.auto = (id) => {
      library.takeBack(id)
      return refuse()
    }
    library.work.auto = null
    await act(async () => {
      void services.undo.run()
      await flush()
      for (const { fail } of library.work.calls) fail()
      await flush()
    })
    const lost = screen.getByRole('list', { name: copy.lost })
    expect(within(lost).getAllByRole('button')).toEqual([button(copy.retry, lost)])
    library.work.auto = (key) => library.recordReply(key)
    library.undo.auto = (id) => library.takeBack(id)
    await user.click(button(copy.retry, lost))
    await act(flush)
    expect(screen.queryByRole('list', { name: copy.lost })).toBeNull()
    expect(stored()).toEqual(['one', 'two'])
    expect(rows()).toHaveLength(2)
    expect(button(copy.edit, rows()[1])).toHaveFocus()
  })
})

describe('one press', () => {
  const three = ['one', 'two', 'three']
  const remove = (row = 0) => button(copy.remove, rows()[row])

  it('removes one note, also when the next one is under the pointer by then', async () => {
    const { stored } = await show(three)
    for (const detail of [1, 2, 3]) await clickNo(detail, remove())
    expect(stored()).toEqual(['one', 'two'])
    await clickNo(1, remove())
    expect(stored()).toEqual(['one'])
  })

  it('removes one note when Enter stays down', async () => {
    const { stored } = await show(three)
    await holdEnter(remove)
    expect(stored()).toEqual(['one', 'two'])
    expect(button(copy.edit, rows()[0])).toHaveFocus()
  })

  it.each(HOLDS)('with %s removes nothing when another note took the line', async (_n, hold) => {
    const view = await show(three)
    const { user, reader, stored } = view
    const press = await hold(user, remove)
    write(reader, ['one', 'two', 'other'])
    await listen(view)
    expect(rows()[0]).toHaveTextContent('other')
    expect(button(copy.edit, rows()[0])).toHaveFocus()
    press.goOn()
    await press.release()
    expect(stored()).toEqual(['one', 'two', 'other'])
    expect(button(copy.edit, rows()[0])).toHaveFocus()
  })

  it('on “save the change” makes no new note after a conflict', async () => {
    const { user, reader, stored } = await show(['one'])
    await user.click(button(copy.edit))
    await user.type(editField(), ' mine')
    write(reader, ['other'])
    await clickNo(1, button(copy.saveEdit))
    await clickNo(2, button(copy.saveAsNew))
    expect(stored()).toEqual(['other'])
    expect(editField()).toHaveValue('one mine')
    await clickNo(1, button(copy.saveAsNew))
    expect(stored()).toEqual(['other', 'one mine'])
  })

  describe.each([
    ['“save the change”', 'one mine', false],
    ['“save with the category”', `[${METHOD}] literal`, true]
  ])('on %s', (_name, text, asCategory) => {
    it.each(HOLDS)('with %s makes no new note when the conflict comes first', async (_n, hold) => {
      const { user, services, reader, stored } = await show(['one'])
      await user.click(button(copy.edit))
      fireEvent.change(editField(), { target: { value: text } })
      const { library } = reader
      library.change.auto = () => {
        const { notes } = library.works.get(KEY)!
        const refused = {
          result: 'refused',
          reason: 'conflict',
          works: [],
          projects: null
        } as const
        return library.reply({ ...refused, notes })
      }
      let name: string = asCategory ? copy.saveAsCategory(METHOD) : copy.saveEdit
      const press = await hold(user, () => button(name))
      await act(async () => {
        const work = { key: KEY, origin: { kind: 'work' }, label: FIRST } as const
        await services.notes.saveEdit(work, { asCategory })
        await flush()
      })
      if (!asCategory) name = copy.saveAsNew
      acceptWrites(reader)
      expect(screen.getByText(copy.conflict)).toBeVisible()
      expect(rows()).toHaveLength(1)
      expect(editField()).toHaveFocus()
      press.goOn()
      await press.release()
      expect(stored()).toEqual(['one'])
      expect(editField()).toHaveValue(text)
      await clickNo(1, button(name))
      expect(stored()).toEqual(['one', text])
    })
  })

  it('gives up one lost note', async () => {
    const view = await show(['one', 'two'])
    for (let count = 0; count < 2; count++) {
      await view.user.click(remove())
      await act(flush)
      await undoTooLate(view)
    }
    const discard = () => screen.getAllByRole('button', { name: copy.discard })
    expect(discard()).toHaveLength(2)
    await clickNo(1, discard()[0]!)
    await clickNo(2, discard()[0]!)
    expect(discard()).toHaveLength(1)
  })

  it('of Enter on “edit” writes no line breaks into the text', async () => {
    await show(['one'])
    act(() => button(copy.edit).focus())
    fireEvent.keyDown(button(copy.edit), { key: 'Enter' })
    await clickNo(0, button(copy.edit))
    expect(editField()).toHaveFocus()
    expect(fireEvent.keyDown(editField(), { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.keyUp(editField(), { key: 'Enter' })
    expect(fireEvent.keyDown(editField(), { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(editField(), { key: 'Enter', repeat: true })).toBe(true)
  })

  it('still changes a category with every click', async () => {
    await show()
    await clickNo(1, button(METHOD))
    await clickNo(2, button(METHOD))
    expect(button(METHOD)).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('the focus of the keyboard', () => {
  it('goes to a note when the field for new ones is full', async () => {
    const { user } = await show(FULL.slice(1))
    await user.type(field(), 'last')
    await user.click(button(copy.save))
    await waitFor(() => expect(rows()).toHaveLength(LIBRARY_WORK_NOTES_MAX))
    await waitFor(() => expect(button(copy.edit, rows()[0])).toHaveFocus())
  })

  it('goes to a note after a lost one was given up in a full paper', async () => {
    const { user, reader } = await show(['one'])
    await user.click(button(copy.edit))
    await user.type(editField(), ' mine')
    write(reader, FULL)
    await user.click(button(copy.saveEdit))
    await user.click(await screen.findByRole('button', { name: copy.setAside }))
    act(() => button(copy.discard).focus())
    await user.keyboard(' ')
    expect(screen.queryByRole('list', { name: copy.lost })).toBeNull()
    expect(button(copy.edit, rows()[0])).toHaveFocus()
  })

  it('is not taken back after the user left the buttons', async () => {
    const view = await show(['one', 'two'])
    act(() => button(copy.edit, rows()[0]).focus())
    act(() => button(copy.edit, rows()[0]).blur())
    write(view.reader, ['one', 'other'])
    await listen(view)
    expect(rows()[0]).toHaveTextContent('other')
    expect(document.body).toHaveFocus()
  })
})

describe('typing while an edit is saved', () => {
  /** Each one leaves a write on its way, whose text is “abcd”, and gives its answer. */
  const openLost = async (): Promise<Shown> => {
    const view = await show([`[${EXPERIMENT}] abcd`, 'two'])
    await view.user.click(button(copy.remove, rows()[1]))
    await act(flush)
    await undoTooLate(view)
    await view.user.click(button(copy.restore))
    return view
  }
  const openEdit = async (): Promise<Shown> => {
    const view = await show(['one', 'two'])
    await view.user.click(button(copy.edit, rows()[1]))
    fireEvent.change(editField(), { target: { value: 'abcd' } })
    return view
  }
  const openConflict = async (): Promise<Shown> => {
    const view = await openEdit()
    write(view.reader, ['other'])
    await view.user.click(button(copy.saveEdit))
    await screen.findByText(copy.conflict)
    return view
  }
  const save = async (view: Shown, name: string) => {
    view.reader.library.change.auto = null
    await view.user.click(button(name))
  }
  const accept = ({ reader }: Shown) => reader.library.finishChange()
  const refuseAsOld = ({ reader }: Shown) => {
    write(reader, ['elsewhere'])
    reader.library.finishChange()
  }
  const fail = ({ reader: { library } }: Shown) =>
    library.change.last.reply(library.reply({ result: 'failed', problem: 'storage' }))
  const answer = (view: Shown, end: (view: Shown) => void) =>
    act(async () => {
      end(view)
      await flush()
    })

  it.each([
    ['a changed note is stored', openEdit, copy.saveEdit, accept],
    ['a lost note is not stored', openLost, copy.saveAsNew, fail]
  ])('is in one and the same field when %s', async (_name, open, name, end) => {
    const view = await open()
    await save(view, name)
    const before = editField()
    fireEvent.change(before, { target: { value: 'abcde' } })
    await answer(view, end)
    expect(editField()).toBe(before)
  })

  describe.each([
    ['a lost note is stored', openLost, copy.saveAsNew, accept],
    ['a lost note is not stored', openLost, copy.saveAsNew, fail],
    ['a changed note is stored', openEdit, copy.saveEdit, accept],
    ['a changed note is in conflict', openEdit, copy.saveEdit, refuseAsOld],
    ['a note is stored after a conflict', openConflict, copy.saveAsNew, accept]
  ])('when %s', (_name, open, name, end) => {
    it('goes on at the same place', async () => {
      const view = await open()
      await save(view, name)
      await view.user.type(editField(), 'X', { initialSelectionStart: 1, initialSelectionEnd: 1 })
      await answer(view, end)
      expect(editField()).toHaveFocus()
      await view.user.keyboard('Y')
      expect(editField()).toHaveValue('aXYbcd')
    })

    it('keeps what is selected, with its direction', async () => {
      const view = await open()
      await save(view, name)
      fireEvent.change(editField(), { target: { value: 'abcde' } })
      act(() => editField().focus())
      ;(editField() as HTMLTextAreaElement).setSelectionRange(1, 3, 'backward')
      await answer(view, end)
      expect(editField()).toHaveFocus()
      expect(editField()).toHaveProperty('selectionStart', 1)
      expect(editField()).toHaveProperty('selectionEnd', 3)
      expect(editField()).toHaveProperty('selectionDirection', 'backward')
    })

    it('leaves the focus where the user put it', async () => {
      const elsewhere = document.createElement('input')
      document.body.append(elsewhere)
      const view = await open()
      await save(view, name)
      await view.user.type(editField(), 'X', { initialSelectionStart: 1, initialSelectionEnd: 1 })
      act(() => elsewhere.focus())
      await answer(view, end)
      expect(elsewhere).toHaveFocus()
      expect(editField()).toHaveValue('aXbcd')
      expect(editField()).toHaveProperty('selectionStart', 2)
      elsewhere.remove()
    })
  })
})

describe('notes that can be old', () => {
  it('R2-05: stay after a failed read, but only new text can be written until “retry”', async () => {
    const view = await show(['original'])
    const { user, reader, stored } = view
    await user.type(field(), 'typed')
    write(reader, ['changed'])
    reader.library.work.auto = refuse
    await listen(view)
    expect(rows()[0]).toHaveTextContent('original')
    expect(screen.getByText(itemCopy.mayHaveChanged)).toBeVisible()
    for (const name of [copy.edit, copy.remove]) expect(button(name, rows()[0])).toBeDisabled()
    expect(field()).toHaveValue('typed')
    // A new note does not depend on the others.
    expect(button(copy.save)).toBeEnabled()

    reader.library.work.auto = (key) => reader.library.recordReply(key)
    await user.click(button(copy.retry))
    await waitFor(() => expect(rows()[0]).toHaveTextContent('changed'))
    expect(screen.queryByText(itemCopy.mayHaveChanged)).toBeNull()
    for (const name of [copy.edit, copy.remove]) expect(button(name, rows()[0])).toBeEnabled()
    await user.click(button(copy.save))
    await waitFor(() => expect(stored()).toEqual(['changed', 'typed']))
  })

  it('R2-06: a late failure is told beside the field when the message is newer', async () => {
    const { user, reader, services } = await show(['original'])
    const { library } = reader
    library.change.auto = null
    await user.type(field(), 'typed')
    await user.click(button(copy.save))
    const { last } = library.change
    acceptWrites(reader)
    await act(async () => {
      services.library.request([arxivKey(SECOND)])
      await flush()
      const other = { key: arxivKey(SECOND), origin: { kind: 'work' }, label: SECOND } as const
      services.library.setMark(other, 'queued', true, 'user')
      await flush()
      last.reply(library.reply({ result: 'failed', problem: 'busy' }))
      await flush()
    })
    expect(messageTextOf(services)).toBe(libraryCopy.marks.queued.on)
    expect(screen.getByText(libraryCopy.notSaved)).toBeVisible()
    expect(field()).toHaveValue('typed')
    await user.type(field(), '!')
    expect(screen.queryByText(libraryCopy.notSaved)).toBeNull()
  })
})

describe('other works', () => {
  const repository = {
    kind: 'item',
    sessionId: null,
    item: {
      ...{ id: 'github:one/two', source: 'github', kind: 'repository', title: 'one/two' },
      externalId: 'one/two'
    }
  } as unknown as DetailSubject

  it('have notes like a paper, also without a report', async () => {
    const reader = new FakeReader()
    const key = itemKey('github:one/two')
    reader.library.putNotes(key, ['old'])
    renderWithServices(<NotesTab subject={repository} />, fakeApi(reader))
    await act(flush)
    expect(rows()[0]).toHaveTextContent('old')
    fireEvent.change(field(), { target: { value: 'new' } })
    await clickNo(1, button(copy.save))
    expect(reader.library.texts(key)).toEqual(['old', 'new'])
  })

  it('name the reason when the work is not known', () => {
    renderWithServices(<NotesTab subject={{ kind: 'analysis' } as unknown as DetailSubject} />)
    expect(screen.getByText(copy.noWork)).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
