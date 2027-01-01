import { beforeEach, describe, expect, it } from 'vitest'
import { READER_NOTE_MAX_LENGTH } from '../../../../../shared/readerState'
import { arxivKey } from '../../app/fakeLibrary.testSupport'
import { libraryCopy } from '../../copy/common'
import { flush, refuse } from '../../today/fakeReader.testSupport'
import { OTHER_SCOPE, SECOND } from '../../today/today.testSupport'
import { canSaveNote, isNoteTooLong, misreadCategory, noteText, refusedLine } from './notes'
import {
  app,
  begin,
  entry,
  EXPERIMENT,
  failWrites,
  FULL,
  library,
  loseReceipt,
  message,
  METHOD,
  noteAt,
  noteWrites,
  open,
  read,
  resetNotes,
  rewrite,
  store,
  stored,
  TWINS,
  useSource,
  work,
  works
} from './notes.testSupport'

beforeEach(resetNotes)

describe('a new note', () => {
  it('W10-ok: is kept for each paper and stored at the end', async () => {
    await open(['old'])
    app.notes.change(work(), { text: ' first ', category: METHOD })
    app.notes.change(work(SECOND), { text: 'second' })
    expect(entry().draft).toMatchObject({ text: ' first ', category: METHOD })
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['old', `[${METHOD}] first`])
    expect(entry().draft).toMatchObject({ text: '', category: null })
    expect(entry(work(SECOND)).draft.text).toBe('second')
    expect(message()).toBe(libraryCopy.noteSaved)
    // There is nothing to take back: the note has its own “delete”.
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it.each([
    ['the text', { text: 'more' }],
    ['only the category', { category: EXPERIMENT }]
  ])('W10-again: stays when %s changes while it is saved', async (_name, change) => {
    await open()
    library.change.auto = null
    app.notes.change(work(), { text: 'one' })
    const saving = app.notes.saveDraft(work())
    expect(entry().busy).toBe(true)
    app.notes.change(work(), change)
    void app.notes.saveDraft(work())
    await flush()
    library.finishChange()
    await saving
    expect(noteWrites()).toHaveLength(1)
    expect(stored()).toEqual(['one'])
    expect(entry()).toMatchObject({
      busy: false,
      draft: { text: 'one', category: null, ...change }
    })
  })

  it('W10-fail: stays after a failure, which is not repeated', async () => {
    await open()
    failWrites()
    app.notes.change(work(), { text: 'one' })
    await app.notes.saveDraft(work())
    expect(entry().draft.text).toBe('one')
    expect(message()).toBe(libraryCopy.notSaved)
    expect(noteWrites()).toHaveLength(1)
  })

  it('W10-lost: is found again by its number, once', async () => {
    await open()
    loseReceipt()
    app.notes.change(work(), { text: 'one' })
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['one'])
    expect(entry()).toMatchObject({ busy: false, draft: { text: '' } })
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  /** The draft `one` is sent, and neither its receipt nor the state arrives. */
  const loseAddition = async (isStored: boolean) => {
    library.change.auto = (change) => {
      if (isStored) library.commit(change)
      return refuse()
    }
    library.work.auto = refuse
    app.notes.change(work(), { text: 'one' })
    await app.notes.saveDraft(work())
    expect(entry()).toMatchObject({ busy: false, draft: { text: 'one' } })
    expect(message()).toBe(libraryCopy.unknown)
    library.work.auto = (key) => library.recordReply(key)
  }
  const sentIds = () => noteWrites().map((change) => 'noteId' in change && change.noteId)

  it('W10-lost: ends when the note is read later, and nothing is sent again', async () => {
    await open()
    await loseAddition(true)
    await read()
    expect(entry().draft.text).toBe('')
    expect(message()).toBe(libraryCopy.noteSaved)
    expect(sentIds()).toHaveLength(1)
    expect(stored()).toEqual(['one'])
  })

  it('W10-lost: sends the same text again with its number when the note is not there', async () => {
    await open()
    await loseAddition(false)
    await read()
    expect(entry().draft.text).toBe('one')
    expect(sentIds()).toHaveLength(1)
    works()
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['one'])
    expect(entry().draft.text).toBe('')
    expect(sentIds()).toHaveLength(2)
    expect(new Set(sentIds()).size).toBe(1)
  })

  it('has another number when the text changed after a failure', async () => {
    await open()
    failWrites()
    app.notes.change(work(), { text: 'one' })
    await app.notes.saveDraft(work())
    works()
    app.notes.change(work(), { text: 'two' })
    await app.notes.saveDraft(work())
    const [first, second] = noteWrites() as { noteId: string }[]
    expect(first!.noteId).not.toBe(second!.noteId)
    expect(stored()).toEqual(['two'])
  })

  it('W10-away: is stored after the reader was closed', async () => {
    await open()
    library.change.auto = null
    app.notes.change(work(), { text: 'one' })
    const saving = app.notes.saveDraft(work())
    app.today.dispose()
    app.shell.openPage('library')
    library.finishChange()
    await saving
    expect(stored()).toEqual(['one'])
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  it('is stored beside a note that was added elsewhere meanwhile', async () => {
    await open(['old'])
    store(['other', 'old'])
    app.notes.change(work(), { text: 'one' })
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['other', 'old', 'one'])
    expect(entry().draft.text).toBe('')
  })

  it('is refused when it is blank, too long or one too many', async () => {
    await open()
    const long = 'x'.repeat(READER_NOTE_MAX_LENGTH - METHOD.length - 3)
    for (const draft of [
      { text: ' \n ' },
      { text: `${long}x`, category: METHOD },
      { text: 'x'.repeat(READER_NOTE_MAX_LENGTH + 1), category: null }
    ]) {
      app.notes.change(work(), draft)
      await app.notes.saveDraft(work())
    }
    expect(noteWrites()).toHaveLength(0)
    app.notes.change(work(), { text: long, category: METHOD })
    await app.notes.saveDraft(work())
    expect(stored()[0]).toHaveLength(READER_NOTE_MAX_LENGTH)

    store(FULL)
    await read()
    app.notes.change(work(), { text: 'one more', category: null })
    await app.notes.saveDraft(work())
    expect(noteWrites()).toHaveLength(1)
    expect(message()).toBe(libraryCopy.refused.noteLimit)
    expect(entry().draft.text).toBe('one more')
  })

  it('belongs to its paper, whatever the source of the reports is', async () => {
    await open()
    await useSource(OTHER_SCOPE)
    app.notes.change(work(), { text: 'one' })
    await useSource('src_three')
    expect(entry().draft.text).toBe('one')
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['one'])
  })

  it('waits while the notes of the paper are unknown', async () => {
    library.putNotes(work().key, ['old'])
    app.notes.change(work(), { text: 'one' })
    await app.notes.saveDraft(work())
    begin(0)
    expect(entry()).toMatchObject({ edit: null, draft: { text: 'one' } })
    expect(noteWrites()).toHaveLength(0)
  })
})

describe('an edit', () => {
  it('W11-ok: changes only its own note, also between equal notes', async () => {
    await open(TWINS)
    const { id } = noteAt(0)
    begin(0)
    app.notes.changeEdit(work(), { text: 'new', category: EXPERIMENT })
    await app.notes.saveEdit(work())
    expect(stored()).toEqual([`[${EXPERIMENT}] new`, 'same'])
    expect(noteWrites()[0]).toMatchObject({ noteId: id, expected: 'same' })
    expect(entry().edit).toBeNull()
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  it('W11-undo: gets its old text back', async () => {
    await open(TWINS)
    begin(1)
    app.notes.changeEdit(work(), { text: 'new' })
    await app.notes.saveEdit(work())
    expect(await app.undo.run()).toBe('done')
    expect(stored()).toEqual(TWINS)
    expect(await app.undo.run()).toBe('none')
  })

  it('starts with the text and category of the note, one at a time', async () => {
    await open([`[${METHOD}] one`, 'two'])
    begin(0)
    begin(1)
    begin(4, work(SECOND))
    expect(entry().edit).toMatchObject({ noteId: noteAt(0).id, text: 'one', category: METHOD })
    expect(entry(work(SECOND)).edit).toBeNull()
  })

  it('needs no write when nothing changed', async () => {
    await open([`[${METHOD}] one `])
    begin(0)
    await app.notes.saveEdit(work())
    expect(entry().edit).toBeNull()
    expect(noteWrites()).toHaveLength(0)
  })

  it('can change only the category, and can be left without a write', async () => {
    await open([`[${METHOD}] one`])
    begin(0)
    app.notes.changeEdit(work(), { category: null })
    await app.notes.saveEdit(work())
    expect(stored()).toEqual(['one'])
    begin(0)
    app.notes.changeEdit(work(), { text: 'gone' })
    app.notes.cancelEdit(work())
    expect(entry().edit).toBeNull()
    expect(stored()).toEqual(['one'])
  })

  it('W11-again: keeps what was typed while it was saved, and saves it without a conflict', async () => {
    await open(TWINS)
    const { id } = noteAt(1)
    library.change.auto = null
    begin(1)
    app.notes.changeEdit(work(), { text: 'first try' })
    const saving = app.notes.saveEdit(work())
    app.notes.changeEdit(work(), { text: 'second try' })
    app.notes.cancelEdit(work())
    library.finishChange()
    await saving
    expect(entry().edit).toMatchObject({ text: 'second try', original: 'first try', noteId: id })
    works()
    await app.notes.saveEdit(work())
    expect(stored()).toEqual(['same', 'second try'])
    expect(entry().edit).toBeNull()
  })

  it('W11-away: ends on its own paper when the receipt comes after another was opened', async () => {
    library.putNotes(arxivKey(SECOND), ['b'])
    await open(TWINS)
    library.change.auto = null
    begin(1)
    app.notes.changeEdit(work(), { text: 'a2' })
    const saving = app.notes.saveEdit(work())
    begin(0, work(SECOND))
    app.notes.changeEdit(work(SECOND), { text: 'b2' })
    library.finishChange()
    await saving
    expect(entry().edit).toBeNull()
    expect(entry(work(SECOND)).edit).toMatchObject({ text: 'b2', original: 'b' })
  })

  it('W11-fail: stays with a message when the write fails', async () => {
    await open(TWINS)
    failWrites()
    begin(1)
    app.notes.changeEdit(work(), { text: 'new' })
    await app.notes.saveEdit(work())
    expect(entry().edit).toMatchObject({ text: 'new', conflict: false })
    expect(message()).toBe(libraryCopy.notSaved)
  })

  it('W11-lost: ends when the note has the new text', async () => {
    await open(TWINS)
    library.change.auto = (change) => {
      library.commit(change)
      return refuse()
    }
    begin(1)
    app.notes.changeEdit(work(), { text: 'new' })
    await app.notes.saveEdit(work())
    expect(stored()).toEqual(['same', 'new'])
    expect(entry()).toMatchObject({ edit: null, busy: false })
  })

  it('does not matter to notes that were added elsewhere', async () => {
    await open(TWINS)
    begin(1)
    app.notes.changeEdit(work(), { text: 'mine' })
    const { key } = work()
    library.changeOutside(() =>
      library.put(key, { notes: [library.note('inserted'), ...library.works.get(key)!.notes] })
    )
    await app.notes.saveEdit(work())
    expect(stored()).toEqual(['inserted', 'same', 'mine'])
    expect(entry().edit).toBeNull()
  })

  it.each([
    ['rewritten', () => rewrite(1, 'theirs'), ['same', 'theirs']],
    ['removed', () => store(['other']), ['other']]
  ])(
    'is not written over a note that was %s, and can only become a new one',
    async (_name, change, now) => {
      await open(TWINS)
      begin(1)
      app.notes.changeEdit(work(), { text: 'mine' })
      change()
      await app.notes.saveEdit(work())
      expect(entry().edit).toMatchObject({ text: 'mine', conflict: true })
      await app.notes.saveEdit(work())
      expect(noteWrites()).toHaveLength(1)
      expect(stored()).toEqual(now)
      await app.notes.saveEditAsNew(work())
      expect(stored()).toEqual([...now, 'mine'])
      expect(entry().edit).toBeNull()
      const [edited, added] = noteWrites() as { noteId: string }[]
      expect(added!.noteId).not.toBe(edited!.noteId)
    }
  )

  it('is over when somebody else wrote the same text', async () => {
    await open(TWINS)
    begin(1)
    app.notes.changeEdit(work(), { text: 'mine' })
    rewrite(1, 'mine')
    await app.notes.saveEdit(work())
    expect(entry().edit).toBeNull()
    expect(stored()).toEqual(['same', 'mine'])
  })

  it('stays after a conflict when the new note is not stored either', async () => {
    await open(TWINS)
    begin(1)
    app.notes.changeEdit(work(), { text: 'mine' })
    await app.notes.saveEditAsNew(work())
    expect(noteWrites()).toHaveLength(0)
    store(['inserted'])
    await app.notes.saveEdit(work())
    failWrites()
    await app.notes.saveEditAsNew(work())
    expect(entry().edit).toMatchObject({ text: 'mine', conflict: true })
    expect(message()).toBe(libraryCopy.notSaved)
    expect(stored()).toEqual(['inserted'])
  })

  it('is possible when the paper has the largest number of notes', async () => {
    await open(FULL)
    begin(3)
    app.notes.changeEdit(work(), { text: 'changed' })
    await app.notes.saveEdit(work())
    expect(stored()[3]).toBe('changed')
  })

  it('goes on in another source, because the note is the same', async () => {
    await open(TWINS)
    begin(1)
    app.notes.changeEdit(work(), { text: 'mine' })
    await useSource(OTHER_SCOPE)
    expect(entry().edit).toMatchObject({ text: 'mine', conflict: false })
    await app.notes.saveEdit(work())
    expect(stored()).toEqual(['same', 'mine'])
  })

  it('W11-away: ends when its receipt arrives after the source changed', async () => {
    await open(TWINS)
    library.change.auto = null
    begin(1)
    app.notes.changeEdit(work(), { text: 'mine' })
    const saving = app.notes.saveEdit(work())
    await useSource(OTHER_SCOPE)
    library.finishChange()
    await saving
    expect(entry().edit).toBeNull()
    expect(stored()).toEqual(['same', 'mine'])
  })
})

describe('the stored text of an edit', () => {
  const BODY = '    alpha\n\t$x$\t\n'

  it.each([
    ['another category', `[${METHOD}] ${BODY}`, EXPERIMENT, `[${EXPERIMENT}] ${BODY}`],
    ['no category', `[${METHOD}] ${BODY}`, null, BODY],
    ['its first category', BODY, METHOD, `[${METHOD}] ${BODY}`]
  ])('keeps every character when only %s is chosen', async (_name, old, category, wanted) => {
    await open([' a ', old, 'b\n'])
    begin(1)
    app.notes.changeEdit(work(), { text: 'typed' })
    app.notes.changeEdit(work(), { text: BODY, category })
    await app.notes.saveEdit(work())
    expect(stored()).toEqual([' a ', wanted, 'b\n'])
  })

  it('keeps every character also as a new note after a conflict', async () => {
    await open([`[${METHOD}] ${BODY}`])
    begin(0)
    app.notes.changeEdit(work(), { category: EXPERIMENT })
    store(['other'])
    await app.notes.saveEdit(work())
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['other', `[${EXPERIMENT}] ${BODY}`])
  })

  it('is measured as it is written, and is never blank', async () => {
    const longest = `${'x'.repeat(READER_NOTE_MAX_LENGTH - 2)}\n\n`
    await open([longest, 'b'])
    begin(0)
    app.notes.changeEdit(work(), { category: METHOD })
    expect(isNoteTooLong(entry().edit!)).toBe(true)
    await app.notes.saveEdit(work())
    app.notes.changeEdit(work(), { text: ' \n', category: null })
    await app.notes.saveEdit(work())
    expect(noteWrites()).toHaveLength(0)
    expect(stored()).toEqual([longest, 'b'])
  })
})

describe('a text that starts like a category', () => {
  const NESTED = `[${EXPERIMENT}] [${METHOD}]   A\n`

  it('is saved only after the user accepted that category', async () => {
    await open(['a', NESTED])
    begin(1)
    expect(misreadCategory(entry().edit!)).toBeNull()
    app.notes.changeEdit(work(), { category: null })
    expect(misreadCategory(entry().edit!)).toBe(METHOD)
    await app.notes.saveEdit(work())
    expect(noteWrites()).toHaveLength(0)
    expect(entry().edit).toMatchObject({ category: null })
    await app.notes.saveEdit(work(), { asCategory: true })
    expect(stored()).toEqual(['a', `[${METHOD}]   A\n`])
  })

  it('is asked about in a new note and in one after a conflict too', async () => {
    await open([NESTED])
    app.notes.change(work(), { text: ` [${METHOD}] new` })
    await app.notes.saveDraft(work())
    expect(noteWrites()).toHaveLength(0)
    await app.notes.saveDraft(work(), { asCategory: true })
    expect(stored()).toEqual([NESTED, `[${METHOD}] new`])
    begin(0)
    app.notes.changeEdit(work(), { text: 'mine' })
    store(['other'])
    await app.notes.saveEdit(work())
    app.notes.changeEdit(work(), { text: `[${METHOD}] mine`, category: null })
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['other'])
    await app.notes.saveEditAsNew(work(), { asCategory: true })
    expect(stored()).toEqual(['other', `[${METHOD}] mine`])
  })

  it('is no question for an unknown mark or behind a chosen category', () => {
    expect(misreadCategory({ text: '[other] A', category: null })).toBeNull()
    expect(misreadCategory({ text: `[${METHOD}]A`, category: null })).toBeNull()
    expect(misreadCategory({ text: `[${METHOD}] A`, category: EXPERIMENT })).toBeNull()
  })
})

describe('a character that cannot be stored', () => {
  it.each([
    ['one\ntwo\f', null],
    ['one\nt\fwo', 2],
    ['\n\n one\u0000 ', 3],
    [`a\t\u{1f468}\u200d\u{1f469}\n$x$`, null],
    [' \f ', null],
    ['x'.repeat(READER_NOTE_MAX_LENGTH - 1) + '\u0001', 1],
    ['\u0001' + 'x'.repeat(READER_NOTE_MAX_LENGTH - 1), 1],
    ['\u0001' + 'x'.repeat(READER_NOTE_MAX_LENGTH), null]
  ])('is found in its line (%#)', (text, line) => {
    expect(refusedLine({ text, category: null })).toBe(line)
  })

  it('is not sent, and the text stays', async () => {
    await open()
    app.notes.change(work(), { text: 'a\fb', category: METHOD })
    expect(canSaveNote(entry().draft)).toBe(false)
    await app.notes.saveDraft(work())
    expect(noteWrites()).toHaveLength(0)
    expect(entry().draft).toMatchObject({ text: 'a\fb', category: METHOD })
  })
})

it('writes the text with its category in front', () => {
  expect(noteText({ text: ' a\nb ', category: null })).toBe('a\nb')
  expect(noteText({ text: 'a', category: METHOD })).toBe(`[${METHOD}] a`)
})
