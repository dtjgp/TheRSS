import { beforeEach, describe, expect, it } from 'vitest'
import { adopts } from '../../app/library.testSupport'
import { libraryCopy } from '../../copy/common'
import { flush, refuse } from '../../today/fakeMethod.testSupport'
import { SECOND } from '../../today/today.testSupport'
import {
  app,
  begin,
  entry,
  failWrites,
  FULL,
  library,
  message,
  noteWrites,
  open,
  read,
  remove,
  resetNotes,
  rewrite,
  stored,
  work,
  works
} from './notes.testSupport'

/** An addition without an answer belongs to the draft or the edit that it was sent from. */

const ids = () =>
  noteWrites().flatMap((change) => (change.kind === 'add-note' ? [change.noteId] : []))
const save = (text: string, at = work()) => {
  app.notes.change(at, { text })
  return app.notes.saveDraft(at)
}
/** Neither the receipt nor the state arrives. Afterwards everything is answered again. */
async function loseAddition(text: string, isStored: boolean, at = work()): Promise<void> {
  library.change.auto = (change) => {
    if (isStored) library.commit(change)
    return refuse()
  }
  library.work.auto = refuse
  await save(text, at)
  library.work.auto = (key) => library.recordReply(key)
  works()
}
beforeEach(resetNotes)

describe('R13: which request a number belongs to', () => {
  it('a new note after a conflict is another one than the unknown draft with its text', async () => {
    await open(['original'])
    await loseAddition('same', true)
    // Before the notes are read, the user cannot begin anything else with this work.
    await read()
    // The draft was found, so it is over.
    expect(entry().draft.text).toBe('')
    begin(0)
    app.notes.changeEdit(work(), { text: 'same' })
    rewrite(0, 'external')
    await app.notes.saveEdit(work())
    expect(entry().edit!.conflict).toBe(true)
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['external', 'same', 'same'])
    expect(new Set(ids()).size).toBe(2)
    expect(entry().edit).toBeNull()
  })

  it('it leaves the unknown request of the draft as it is', async () => {
    await open(['original'])
    await loseAddition('same', false)
    await read()
    expect(entry().draft.text).toBe('same')
    begin(0)
    app.notes.changeEdit(work(), { text: 'same' })
    rewrite(0, 'external')
    await app.notes.saveEdit(work())
    await app.notes.saveEditAsNew(work())
    expect(stored()).toEqual(['external', 'same'])
    expect(entry().draft.text).toBe('same')
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['external', 'same', 'same'])
    const [lost, asNew, repeated] = ids()
    expect(repeated).toBe(lost)
    expect(asNew).not.toBe(lost)
  })

  it('the same text of two works has two numbers', async () => {
    await open()
    await loseAddition('same', false)
    await loseAddition('same', false, work(SECOND))
    await read()
    await read(SECOND)
    await app.notes.saveDraft(work())
    await app.notes.saveDraft(work(SECOND))
    const [a, b, againA, againB] = ids()
    expect([againA, againB]).toEqual([a, b])
    expect(a).not.toBe(b)
    expect([stored(), stored(SECOND)]).toEqual([['same'], ['same']])
  })

  it('one text that is found does not end the number of the text before it', async () => {
    await open()
    await loseAddition('first', false)
    await read()
    await loseAddition('second', true)
    app.notes.change(work(), { text: 'third' })
    await read()
    expect([stored(), entry().draft.text]).toEqual([['second'], 'third'])
    await save('first')
    const [first, , repeated] = ids()
    expect(repeated).toBe(first)
    expect(stored()).toEqual(['second', 'first'])
  })

  it('a certain failure ends its number', async () => {
    await open()
    failWrites()
    await save('new')
    expect(entry().draft.text).toBe('new')
    works()
    await app.notes.saveDraft(work())
    expect(new Set(ids()).size).toBe(2)
    expect(stored()).toEqual(['new'])
  })

  it('a failure of the repetition says nothing about the request before it', async () => {
    await open()
    await loseAddition('new', false)
    await read()
    failWrites()
    await app.notes.saveDraft(work())
    works()
    await app.notes.saveDraft(work())
    expect(new Set(ids()).size).toBe(1)
    expect(stored()).toEqual(['new'])
  })
})

describe('R13: the text of a lost note', () => {
  /** The removal of `original` cannot be taken back, so its text waits in the list of lost notes. */
  const loseNote = async () => {
    await open(['original'])
    await remove(0)
    library.undo.auto = (id) => {
      library.changeOutside()
      return library.takeBack(id)
    }
    await app.undo.run()
    await flush()
    expect(entry().lost).toMatchObject([{ text: 'original', changeId: null }])
    app.notes.restore(work(), entry().lost[0]!.id)
  }
  const loseCopy = async (isStored: boolean) => {
    library.change.auto = (change) => {
      if (isStored) library.commit(change)
      return refuse()
    }
    library.work.auto = refuse
    await app.notes.saveEditAsNew(work())
    library.work.auto = (key) => library.recordReply(key)
    works()
  }

  it('keeps its number when the user closes it and opens it again', async () => {
    await loseNote()
    await loseCopy(false)
    app.notes.cancelEdit(work())
    await read()
    app.notes.restore(work(), entry().lost[0]!.id)
    await app.notes.saveEditAsNew(work())
    expect(ids()).toHaveLength(2)
    expect(new Set(ids()).size).toBe(1)
    expect(stored()).toEqual(['original'])
    expect(entry()).toMatchObject({ edit: null, lost: [] })
  })

  it('stays when it was changed after the text that is found now', async () => {
    await loseNote()
    await loseCopy(true)
    app.notes.changeEdit(work(), { text: 'corrected' })
    app.notes.setAside(work())
    await read()
    expect(stored()).toEqual(['original'])
    expect(entry().lost).toMatchObject([{ text: 'corrected' }])
  })

  it.each([
    ['is not closed', () => undefined],
    ['was closed', () => app.notes.cancelEdit(work())],
    ['was put aside', () => app.notes.setAside(work())]
  ])('goes away when it is found and %s', async (_how, step) => {
    await loseNote()
    await loseCopy(true)
    step()
    await read()
    expect(entry()).toMatchObject({ edit: null, lost: [] })
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  it('that was an edit keeps the number of that edit', async () => {
    await open(['original'])
    begin(0)
    app.notes.changeEdit(work(), { text: 'mine' })
    rewrite(0, 'external')
    await app.notes.saveEdit(work())
    await loseCopy(false)
    app.notes.setAside(work())
    await read()
    app.notes.restore(work(), entry().lost[0]!.id)
    await app.notes.saveEditAsNew(work())
    expect(ids()).toHaveLength(2)
    expect(new Set(ids()).size).toBe(1)
    expect(stored()).toEqual(['external', 'mine'])
  })
})

describe('R02: the repetition of an unknown addition', () => {
  it('is only made by the user, and says when the note was deleted later', async () => {
    await open()
    await loseAddition('new', true)
    library.changeOutside(() => library.putNotes(work().key, []))
    await read()
    app.library.focused()
    await flush()
    expect(ids()).toHaveLength(1)
    expect(entry().draft.text).toBe('new')
    await app.notes.saveDraft(work())
    expect(new Set(ids()).size).toBe(1)
    expect(message()).toBe(libraryCopy.deletedLater)
    expect(entry().draft.text).toBe('')
    expect(stored()).toEqual([])
  })

  it('is explained while the note is not there', async () => {
    await open()
    library.change.auto = refuse
    await save('new')
    expect(message()).toBe(libraryCopy.unknownAddition)
    expect(entry().draft.text).toBe('new')
  })
})

describe('R14: a note that is found by a later read', () => {
  const NEARLY = FULL.slice(1)

  it('ends its draft, also when it was the last one that the work can have', async () => {
    await open(NEARLY)
    await loseAddition('final', true)
    expect(entry().draft.text).toBe('final')
    await read()
    expect(stored()).toHaveLength(FULL.length)
    expect(entry()).toMatchObject({ busy: false, draft: { text: '' } })
    expect(message()).toBe(libraryCopy.noteSaved)
    // One more is refused before it is sent.
    await save('too many')
    expect(ids()).toHaveLength(1)
    expect(message()).toBe(libraryCopy.refused.noteLimit)
    expect(entry().draft.text).toBe('too many')
  })

  it('keeps what was typed after it was sent, and gives that a new number', async () => {
    await open()
    await loseAddition('first', true)
    app.notes.change(work(), { text: 'first and more' })
    await read()
    expect(entry().draft.text).toBe('first and more')
    await app.notes.saveDraft(work())
    expect(stored()).toEqual(['first', 'first and more'])
    expect(new Set(ids()).size).toBe(2)
  })
})

it('R04: an old detail cannot call the draft stored', async () => {
  await open(['original'])
  library.work.auto = null
  library.change.auto = (change) => {
    library.commit(change)
    return refuse()
  }
  const saving = save('new')
  await flush()
  const { last } = library.work
  const old = library.recordReply(work().key)
  library.changeOutside(() => library.putNotes(work().key, ['original']))
  // The page began this read after the receipt was lost.
  await adopts(app.library, `work:${work().key}`, library.recordReply(work().key))
  library.work.auto = (key) => library.recordReply(key)
  last.reply(old)
  await saving
  expect(message()).toBe(libraryCopy.unknownAddition)
  expect(entry().draft.text).toBe('new')
})
