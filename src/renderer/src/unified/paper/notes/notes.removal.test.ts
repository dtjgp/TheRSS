import { beforeEach, describe, expect, it } from 'vitest'
import { LIBRARY_WORK_NOTES_MAX } from '../../../../../shared/library'
import { READER_NOTE_MAX_LENGTH } from '../../../../../shared/readerState'
import { libraryCopy } from '../../copy/common'
import { flush, refuse } from '../../today/fakeReader.testSupport'
import { OTHER_SCOPE, SECOND } from '../../today/today.testSupport'
import { isEditChanged, misreadCategory, type NoteCategory } from './notes'
import {
  app,
  begin,
  entry,
  EXPERIMENT,
  failWrites,
  FULL,
  library,
  message,
  METHOD,
  noteAt,
  noteWrites,
  open,
  read,
  remove,
  resetNotes,
  rewrite,
  store,
  stored,
  useSource,
  work,
  works
} from './notes.testSupport'

beforeEach(resetNotes)

describe('an edit in conflict with a full paper', () => {
  const lostId = () => entry().lost[0]!.id

  /** The first note is edited while another window fills the paper; then the edit waits. */
  async function putAside(text: string, category: NoteCategory | null = null): Promise<void> {
    await open(['one'])
    app.notes.change(work(), { text: 'draft' })
    begin(0)
    app.notes.changeEdit(work(), { text: 'mine' })
    store(FULL)
    await app.notes.saveEdit(work())
    app.notes.changeEdit(work(), { text, category })
    app.notes.setAside(work())
    expect(entry()).toMatchObject({ edit: null, lost: [{ text, category, reason: 'edit' }] })
  }
  const makePlace = () => remove(4)
  const rest = FULL.filter((_, index) => index !== 4)

  it('can wait beside the notes until there is a place for it', async () => {
    await open([`[${METHOD}]  one\n`])
    app.notes.change(work(), { text: 'draft' })
    begin(0)
    app.notes.setAside(work())
    expect(entry().edit).not.toBeNull()
    app.notes.changeEdit(work(), { category: EXPERIMENT })
    store(FULL)
    await app.notes.saveEdit(work())
    app.notes.setAside(work())
    expect(entry()).toMatchObject({
      edit: null,
      draft: { text: 'draft' },
      lost: [{ text: ' one\n', category: EXPERIMENT }]
    })
    await makePlace()
    app.notes.restore(work(), lostId())
    expect(entry()).toMatchObject({ edit: { text: ' one\n', category: EXPERIMENT } })
    expect(entry().lost).toHaveLength(1)
    expect(stored()).toEqual(rest)
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual([...rest, `[${EXPERIMENT}]  one\n`])
    expect(entry()).toMatchObject({ edit: null, lost: [], draft: { text: 'draft' } })
  })

  it.each([
    ['blanks at both ends', '    if x:\n        run()\t\n', null],
    ['blanks and a category', '\n  $x$ \t', METHOD],
    ['a mark that is no category', '  [other] a\n', null],
    ['a mark after a blank', ` [${METHOD}] a`, null]
  ])('is stored with every character: %s', async (_name, text, category) => {
    await putAside(text, category)
    await makePlace()
    app.notes.restore(work(), lostId())
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual([...rest, category ? `[${category}] ${text}` : text])
    expect(entry()).toMatchObject({ edit: null, lost: [], draft: { text: 'draft' } })
  })

  it('keeps its blanks also when it is changed after it was opened again', async () => {
    await putAside('    a\n    b\n')
    await makePlace()
    app.notes.restore(work(), lostId())
    app.notes.changeEdit(work(), { text: '    a\n    c\n', category: METHOD })
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual([...rest, `[${METHOD}]     a\n    c\n`])
  })

  it('is asked about a start like a category before it is stored', async () => {
    await putAside(`[${METHOD}] literal`)
    await makePlace()
    app.notes.restore(work(), lostId())
    expect(entry().edit).toMatchObject({ text: `[${METHOD}] literal`, category: null })
    expect(isEditChanged(entry().edit!)).toBe(false)
    expect(misreadCategory(entry().edit!)).toBe(METHOD)
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(rest)
    expect(entry().lost).toHaveLength(1)
    await app.notes.saveEditAsNew(work(), { asCategory: true })
    expect(stored()).toEqual([...rest, `[${METHOD}] literal`])
    expect(entry().lost).toHaveLength(0)
  })

  it.each([
    ['is too long', 'x'.repeat(READER_NOTE_MAX_LENGTH + 1), 'x'.repeat(READER_NOTE_MAX_LENGTH)],
    ['has a form feed', 'one\n\ftwo', 'one\ntwo'],
    ['has half a character', 'one \ud83d', 'one \u{1f600}']
  ])('can be corrected when it %s', async (_name, text, corrected) => {
    await putAside(text)
    await makePlace()
    app.notes.restore(work(), lostId())
    const writes = noteWrites().length
    await app.notes.saveEditAsNew(work())
    expect(noteWrites()).toHaveLength(writes)
    expect(entry().edit).toMatchObject({ text })
    app.notes.changeEdit(work(), { text: corrected })
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual([...rest, corrected])
    expect(entry()).toMatchObject({ edit: null, lost: [] })
  })

  it('goes back to its place as it was when the edit is cancelled', async () => {
    await putAside(' mine ', METHOD)
    const { lost } = entry()
    app.notes.restore(work(), lostId())
    app.notes.changeEdit(work(), { text: 'other', category: null })
    app.notes.discard(work(), lostId())
    expect(entry().lost).toEqual(lost)
    app.notes.cancelEdit(work())
    expect(entry()).toMatchObject({ edit: null, lost, draft: { text: 'draft' } })
    expect(stored()).toEqual(FULL)
  })

  it('waits again with its changes when the paper is still full', async () => {
    await putAside('mine')
    const id = lostId()
    app.notes.restore(work(), id)
    app.notes.changeEdit(work(), { text: ' mine 2 ', category: METHOD })
    const writes = noteWrites().length
    await app.notes.saveEditAsNew(work())
    expect(noteWrites()).toHaveLength(writes)
    app.notes.setAside(work())
    expect(entry()).toMatchObject({ edit: null })
    expect(entry().lost).toEqual([
      { id, text: ' mine 2 ', category: METHOD, reason: 'edit', changeId: null }
    ])
    app.notes.restore(work(), id)
    app.notes.changeEdit(work(), { text: ' \n' })
    app.notes.setAside(work())
    expect(entry().edit).not.toBeNull()
  })

  it('stays open and listed after a failure, and is stored beside other notes', async () => {
    await putAside(' mine ')
    await makePlace()
    app.notes.restore(work(), lostId())
    failWrites()
    await app.notes.saveEditAsNew(work())
    const open = { edit: { text: ' mine ' }, lost: [{ text: ' mine ' }], busy: false }
    expect(entry()).toMatchObject(open)
    expect(message()).toBe(libraryCopy.notSaved)
    works()
    store(['other'])
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['other', ' mine '])
    expect(entry()).toMatchObject({ edit: null, lost: [] })
  })

  it('goes on from the stored note with what was typed during the write', async () => {
    await putAside(' mine ')
    await makePlace()
    app.notes.restore(work(), lostId())
    library.change.auto = null
    const saving = app.notes.saveEditAsNew(work())
    app.notes.changeEdit(work(), { text: ' mine 2' })
    app.notes.cancelEdit(work())
    app.notes.setAside(work())
    library.finishChange()
    await saving
    expect(entry()).toMatchObject({ edit: { text: ' mine 2', conflict: false }, lost: [] })
    works()
    await app.notes.saveEdit(work())
    expect(stored()).toEqual([...rest, 'mine 2'])
  })

  it('is one edit among all, and belongs to its paper', async () => {
    await putAside('mine')
    const id = lostId()
    begin(0)
    app.notes.restore(work(), id)
    expect(entry().edit).toMatchObject({ text: 'note 0' })
    app.notes.cancelEdit(work())
    app.notes.restore(work(), id)
    app.notes.changeEdit(work(), { text: 'mine 2' })
    begin(0)
    await remove(0)
    expect(entry().edit).toMatchObject({ text: 'mine 2' })
    expect(entry(work(SECOND))).toMatchObject({ edit: null, lost: [] })
    await useSource(OTHER_SCOPE)
    expect(entry()).toMatchObject({ edit: { text: 'mine 2' }, lost: [{ id, text: 'mine' }] })
    store(['other'])
    await read()
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['other', 'mine 2'])
    expect(entry()).toMatchObject({ edit: null, lost: [], draft: { text: 'draft' } })
  })
})

describe('a removed note', () => {
  /** The undo arrives after a change of another process, so it can never happen. */
  const undoTooLate = async () => {
    library.changeOutside()
    return app.undo.run()
  }

  it('W12-ok, W12-undo: comes back at its place with its number', async () => {
    await open(['a', 'b', 'c'])
    const { id } = noteAt(1)
    await remove(1)
    expect(stored()).toEqual(['a', 'c'])
    expect(message()).toBe(libraryCopy.noteRemoved)
    expect(await app.undo.run()).toBe('done')
    expect(stored()).toEqual(['a', 'b', 'c'])
    expect(noteAt(1).id).toBe(id)
    expect(await app.undo.run()).toBe('none')
  })

  it('W12-undo: comes back at its place also after a new note', async () => {
    await open(['a', 'b', 'c'])
    await remove(1)
    app.notes.change(work(), { text: 'd' })
    await app.notes.saveDraft(work())
    expect(await app.undo.run()).toBe('done')
    expect(stored()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('W12-undo: comes back beside the largest number of notes', async () => {
    await open(FULL)
    await remove(0)
    app.notes.change(work(), { text: 'last place' })
    await app.notes.saveDraft(work())
    expect(await app.undo.run()).toBe('done')
    expect(stored()).toEqual([...FULL, 'last place'])
    app.notes.change(work(), { text: 'one more' })
    await app.notes.saveDraft(work())
    expect(stored()).toHaveLength(LIBRARY_WORK_NOTES_MAX + 1)
    expect(message()).toBe(libraryCopy.refused.noteLimit)
  })

  it('W12-fail: stays when the write fails', async () => {
    await open(['a', 'b'])
    failWrites()
    await remove(1)
    expect(stored()).toEqual(['a', 'b'])
    expect(message()).toBe(libraryCopy.notSaved)
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('W12-lost: is gone without an undo when only the receipt is missing', async () => {
    await open(['a', 'b'])
    library.change.auto = (change) => {
      library.commit(change)
      return refuse()
    }
    await remove(1)
    expect(stored()).toEqual(['a'])
    expect(entry()).toMatchObject({ busy: false, lost: [] })
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('W12-again: is removed once', async () => {
    await open(['a', 'b'])
    library.change.auto = null
    const removing = remove(1)
    await remove(1)
    await remove(0)
    library.finishChange()
    await removing
    expect(stored()).toEqual(['a'])
    expect(noteWrites()).toHaveLength(1)
  })

  it('W12-away: is removed after the reader was closed', async () => {
    await open(['a', 'b'])
    library.change.auto = null
    const removing = remove(1)
    app.shell.openPage('discover')
    library.finishChange()
    await removing
    expect(message()).toBe(libraryCopy.noteRemoved)
    expect(await app.undo.run()).toBe('done')
    expect(stored()).toEqual(['a', 'b'])
  })

  it('is not removed when it was rewritten elsewhere', async () => {
    await open(['a', 'b'])
    const shown = noteAt(1)
    rewrite(1, 'theirs')
    await app.notes.remove(work(), shown)
    expect(stored()).toEqual(['a', 'theirs'])
    expect(message()).toBe(libraryCopy.refused.conflict)
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('stays on the page when the undo is refused, beside a draft, until it is restored', async () => {
    await open(['a', 'b'])
    await remove(0)
    app.notes.change(work(), { text: 'draft' })
    expect(await undoTooLate()).toBe('stale')
    expect(message()).toBe(libraryCopy.undoStale)
    expect(entry()).toMatchObject({
      draft: { text: 'draft' },
      lost: [{ text: 'a', reason: 'undo', changeId: null }]
    })
    app.notes.restore(work(), entry().lost[0]!.id)
    failWrites()
    await app.notes.saveEditAsNew(work())
    expect(entry().lost).toHaveLength(1)
    works()
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['b', 'a'])
    expect(entry().lost).toHaveLength(0)
    expect(entry().draft.text).toBe('draft')
  })

  it.each([` [${METHOD}] a\n`, `[${METHOD}]  a\n`, `[${EXPERIMENT}] [${METHOD}] a`])(
    'comes back with every character after a refused undo: %j',
    async (note) => {
      await open([note, 'b'])
      await remove(0)
      await undoTooLate()
      app.notes.restore(work(), entry().lost[0]!.id)
      expect(misreadCategory(entry().edit!)).toBeNull()
      await app.notes.saveEditAsNew(work())
      expect(stored()).toEqual(['b', note])
      expect(entry()).toMatchObject({ edit: null, lost: [] })
    }
  )

  it('stays on the page when the paper is full, and can be given up', async () => {
    await open(FULL)
    await remove(0)
    app.notes.change(work(), { text: 'last place' })
    await app.notes.saveDraft(work())
    await undoTooLate()
    const [lost] = entry().lost
    expect(lost).toMatchObject({ text: 'note 0', reason: 'undo' })
    app.notes.restore(work(), lost!.id)
    await app.notes.saveEditAsNew(work())
    expect(entry().lost).toHaveLength(1)
    app.notes.setAside(work())
    expect(entry().lost).toEqual([lost])
    app.notes.discard(work(), lost!.id)
    expect(entry().lost).toHaveLength(0)
    expect(stored()).toHaveLength(LIBRARY_WORK_NOTES_MAX)
  })

  it('waits for a running write, and does not matter to the source', async () => {
    await open(['a', 'b'])
    await remove(0)
    library.change.auto = null
    app.notes.change(work(), { text: 'c' })
    const saving = app.notes.saveDraft(work())
    expect(await app.undo.run()).toBe('busy')
    library.finishChange()
    await saving
    await useSource(OTHER_SCOPE)
    expect(await app.undo.run()).toBe('done')
    expect(stored()).toEqual(['a', 'b', 'c'])
  })

  it('does not disturb a running edit of another note', async () => {
    await open(['a', 'b'])
    await remove(0)
    begin(0)
    app.notes.changeEdit(work(), { text: 'b2' })
    await remove(0)
    expect(stored()).toEqual(['b'])
    await app.undo.run()
    await app.notes.saveEdit(work())
    expect(stored()).toEqual(['a', 'b2'])
  })
})

describe('W12: a removal whose undo had no answer', () => {
  /** The note may have come back, but nobody knows. */
  async function lose(isStored: boolean): Promise<void> {
    await open(['a', 'b'])
    await remove(0)
    library.undo.auto = (id) => {
      if (isStored) library.takeBack(id)
      return refuse()
    }
    library.work.auto = refuse
    expect(await app.undo.run()).toBe('retry')
    expect(entry().lost).toMatchObject([{ text: 'a', reason: 'undo' }])
  }
  const answer = () => {
    library.work.auto = (key) => library.recordReply(key)
    library.undo.auto = (id) => library.takeBack(id)
  }
  const lost = () => entry().lost[0]!

  it('offers only the same undo again, because a new note could be a second one', async () => {
    await lose(false)
    expect(message()).toBe(libraryCopy.undoFailed)
    expect(lost().changeId).not.toBeNull()
    app.notes.restore(work(), lost().id)
    expect(entry().edit).toBeNull()
    app.notes.discard(work(), lost().id)
    expect(entry().lost).toHaveLength(1)
  })

  it.each([
    ['in the message', () => app.undo.run()],
    ['on the page', () => app.notes.retryUndo(work(), lost().id)]
  ])('has one note after the retry %s, stored before or not', async (_name, retry) => {
    for (const isStored of [false, true]) {
      await lose(isStored)
      answer()
      await retry()
      await flush()
      expect(stored()).toEqual(['a', 'b'])
      expect(entry().lost).toEqual([])
      expect(app.undo.getSnapshot().available).toBe(false)
    }
  })

  // The other read can arrive at every step between the failed check and the end of the undo.
  it.each(Array.from({ length: 12 }, (_, steps) => steps))(
    'is not listed when the note was read %i steps after the check',
    async (steps) => {
      await open(['a', 'b'])
      await remove(0)
      library.undo.auto = (id) => {
        library.takeBack(id)
        return refuse()
      }
      library.work.auto = null
      const undoing = app.undo.run()
      await flush()
      const check = library.work.last
      void app.library.readWork(work().key)
      check.fail()
      for (let step = 0; step < steps; step++) await Promise.resolve()
      library.work.last.reply(library.recordReply(work().key))
      await undoing
      await flush()
      expect(stored()).toEqual(['a', 'b'])
      expect(entry().lost).toEqual([])
    }
  )

  it('sends one undo at a time from the page', async () => {
    await lose(false)
    library.undo.auto = null
    const { count } = library.undo
    const first = app.notes.retryUndo(work(), lost().id)
    void app.notes.retryUndo(work(), lost().id)
    await flush()
    expect(library.undo.count).toBe(count + 1)
    expect(entry().busy).toBe(true)
    library.undo.last.reply(library.takeBack(library.undo.last.args))
    await first
    expect(entry()).toMatchObject({ busy: false, lost: [] })
    expect(stored()).toEqual(['a', 'b'])
  })

  it('stays after another retry without an answer, and says so', async () => {
    await lose(false)
    await app.notes.retryUndo(work(), lost().id)
    expect(entry()).toMatchObject({ busy: false, lost: [{ text: 'a' }] })
    expect(lost().changeId).not.toBeNull()
    expect(message()).toBe(libraryCopy.undoFailed)
  })

  it('can become a new note once the undo is certainly refused', async () => {
    await lose(false)
    answer()
    library.changeOutside()
    await app.notes.retryUndo(work(), lost().id)
    expect(message()).toBe(libraryCopy.undoStale)
    expect(lost().changeId).toBeNull()
    app.notes.restore(work(), lost().id)
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['b', 'a'])
    expect(entry()).toMatchObject({ edit: null, lost: [] })
  })

  it('leaves another draft and an independent note with the same text alone', async () => {
    await lose(false)
    answer()
    await read()
    app.notes.change(work(), { text: 'a' })
    await app.notes.saveDraft(work())
    app.notes.change(work(), { text: 'another' })
    answer()
    await app.notes.retryUndo(work(), lost().id)
    expect(stored()).toEqual(['a', 'b', 'a'])
    expect(entry()).toMatchObject({ lost: [], draft: { text: 'another' } })
  })
})
