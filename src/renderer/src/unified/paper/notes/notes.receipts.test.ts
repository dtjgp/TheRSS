import { beforeEach, describe, expect, it } from 'vitest'
import { adopts, beginRead } from '../../app/library.testSupport'
import type { WorkRef } from '../../app/library'
import { libraryCopy } from '../../copy/common'
import { textOf } from '../../copy/language'
import { flush, refuse } from '../../today/fakeMethod.testSupport'
import { SECOND } from '../../today/today.testSupport'
import {
  app,
  begin,
  entry,
  failWrites,
  library,
  message,
  noteWrites,
  open,
  read,
  remove,
  resetNotes,
  store,
  stored,
  work,
  works
} from './notes.testSupport'

/** What the unsaved text of a work may conclude from late, lost and refused replies. */

const [A, B] = [work(), work(SECOND)]
const KEY = A.key
const ids = () =>
  noteWrites().flatMap((change) => (change.kind === 'add-note' ? [change.noteId] : []))
const texts = () =>
  app.library
    .getSnapshot()
    .notes.get(KEY)
    ?.map(({ text }) => text)
const answerWork = () => {
  library.work.auto = (key) => library.recordReply(key)
}
const save = (text: string) => {
  app.notes.change(A, { text })
  return app.notes.saveDraft(A)
}
/** The next write is stored or not, and nobody hears of it. */
const lose = (isStored = true) => {
  library.change.auto = (change) => {
    if (isStored) library.commit(change)
    works()
    return refuse()
  }
}
/** Neither the receipt nor the detail afterwards arrives. */
const loseDraft = async (text: string, isStored = true) => {
  lose(isStored)
  library.work.auto = refuse
  await save(text)
  answerWork()
  expect(entry().draft.text).toBe(text)
}
/** What is said beside the field, with its words of now. */
const problem = () => {
  const { problem: at } = entry()
  return at && { of: at.of, text: textOf(at.text) }
}
const mark = async (at: WorkRef = B) => {
  app.library.setMark(at, 'queued', true, 'user')
  await flush()
}
const busy = () => library.reply({ result: 'failed', problem: 'busy' } as const)

beforeEach(async () => {
  resetNotes()
  await open(['original'])
})

describe('R2-01: only a detail that was adopted ends a draft', () => {
  it('a refused one leaves the draft, also when it has the note', async () => {
    await loseDraft('new')
    const detail = library.recordReply(KEY)
    await adopts(app.library, 'states', library.reply([library.stateOf(KEY)]))
    expect(await adopts(app.library, `work:${KEY}`, detail)).toBe(false)
    expect(entry().draft.text).toBe('new')
    expect(texts()).toBeUndefined()
    // A new one with the same content does.
    await read()
    expect(entry().draft.text).toBe('')
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  it('the check after a lost receipt reads again, and else it knows nothing', async () => {
    lose()
    library.work.auto = null
    const saving = save('new')
    await flush()
    const { last } = library.work
    const detail = library.recordReply(KEY)
    app.library.request([KEY], true)
    await flush()
    library.work.auto = refuse
    last.reply(detail)
    await saving
    expect(message()).toBe(libraryCopy.unknown)
    expect(entry().draft.text).toBe('new')
    expect(texts()).toBeUndefined()
  })
})

describe('R2-04: the receipt of a note that comes after a change of another process', () => {
  it('does not bring notes back that this process knows to be old', async () => {
    library.change.auto = null
    const saving = save('new')
    const { last } = library.change
    const receipt = library.commit(last.args)
    store(['other'])
    app.library.focused()
    await flush()
    last.reply(receipt)
    await saving
    await flush()
    expect(texts()).toEqual(['other'])
    expect(entry().draft.text).toBe('')
    // The user hears that the text is gone, in the message and beside the field.
    expect(message()).toBe(libraryCopy.deletedLater)
    expect(problem()).toEqual({ of: 'draft', text: libraryCopy.deletedLater })
  })
})

describe('R2-06: a late end of a note after another action', () => {
  it('stays beside its field, and leaves the message and the undo of the other', async () => {
    library.change.auto = null
    const saving = save('new')
    const { last } = library.change
    works()
    await mark()
    const newer = app.shell.getSnapshot().message
    last.reply(busy())
    await saving
    expect(app.shell.getSnapshot().message).toBe(newer)
    expect(newer?.undo).toBe(app.undo.current())
    expect(entry().draft.text).toBe('new')
    expect(problem()).toEqual({ of: 'draft', text: libraryCopy.notSaved })
    // It is about this text and this attempt.
    app.notes.change(A, { text: 'new!' })
    expect(entry().problem).toBeNull()
  })

  it('stays beside the field of an edit, until the next attempt', async () => {
    begin(0)
    app.notes.changeEdit(A, { text: 'edited' })
    library.change.auto = null
    const saving = app.notes.saveEdit(A)
    await flush()
    const { last } = library.change
    works()
    await mark()
    last.reply(busy())
    await saving
    expect(message()).toBe(libraryCopy.marks.queued.on)
    expect(problem()).toEqual({ of: 'edit', text: libraryCopy.notSaved })
    await app.notes.saveEdit(A)
    expect(entry()).toMatchObject({ edit: null, problem: null })
    expect(stored()).toEqual(['edited'])
  })

  it('of a repeated addition does not cover the undo that is newer', async () => {
    await loseDraft('new')
    store(['other'])
    await read()
    library.change.auto = null
    const saving = app.notes.saveDraft(A)
    const { last } = library.change
    const receipt = library.commit(last.args)
    works()
    await mark()
    const newer = app.shell.getSnapshot().message
    last.reply(receipt)
    await saving
    expect(app.shell.getSnapshot().message).toBe(newer)
    expect(entry().draft.text).toBe('')
    expect(problem()).toEqual({ of: 'draft', text: libraryCopy.deletedLater })
  })
})

describe('R2-07: a removal whose place a newer change took', () => {
  const lost = () => entry().lost[0]!
  /** The undo certainly failed, and then something else was stored. */
  const replace = async () => {
    await remove(0)
    library.undo.auto = busy
    await app.undo.run()
    expect(lost()).toMatchObject({ text: 'original' })
    await mark()
    library.undo.auto = (id) => library.takeBack(id)
    return library.undo.count
  }

  it('sends its number no more; when the note is not there, its text can be saved', async () => {
    const sent = await replace()
    // The notes are known, so it is certain at once.
    expect(lost()).toMatchObject({ text: 'original', changeId: null })
    await app.notes.retryUndo(A, lost().id)
    expect(library.undo.count).toBe(sent)
    app.notes.restore(A, lost().id)
    await app.notes.saveEditAsNew(A)
    expect(stored()).toEqual(['original'])
    expect(entry()).toMatchObject({ edit: null, lost: [] })
    // The undo still belongs to the other change.
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(B.key).queued).toBe(false)
  })

  it('offers no copy as long as nobody knows whether the note is there', async () => {
    await open(['original', 'second'])
    await remove(0)
    library.undo.auto = busy
    await app.undo.run()
    library.work.auto = refuse
    library.changeOutside()
    app.library.focused()
    await flush()
    const sent = library.undo.count
    await app.notes.retryUndo(A, lost().id)
    expect(library.undo.count).toBe(sent)
    expect(lost().changeId).not.toBeNull()
    app.notes.restore(A, lost().id)
    expect(entry().edit).toBeNull()
    answerWork()
    await app.notes.retryUndo(A, lost().id)
    expect(library.undo.count).toBe(sent)
    expect(message()).toBe(libraryCopy.undoStale)
    expect(lost().changeId).toBeNull()
  })
})

it('S01: W12-lost: the note is read back before an independent one gets the same text', async () => {
  await remove(0)
  library.undo.auto = (id) => {
    library.takeBack(id)
    return refuse()
  }
  library.work.auto = refuse
  expect(await app.undo.run()).toBe('retry')
  expect(entry().lost).toMatchObject([{ text: 'original' }])
  answerWork()
  await read()
  // It had come back after all, so nothing waits for the user any more.
  expect(entry().lost).toEqual([])
  expect(texts()).toEqual(['original'])
  await save('original')
  app.notes.change(A, { text: 'another' })
  await read()
  expect(stored()).toEqual(['original', 'original'])
  expect(new Set(library.works.get(KEY)!.notes.map(({ id }) => id)).size).toBe(2)
  expect(entry()).toMatchObject({ lost: [], draft: { text: 'another' } })
})

it('S02: after an unknown result a certain failure decides nothing', async () => {
  await loseDraft('new')
  store(['original'])
  await read()
  failWrites()
  await app.notes.saveDraft(A)
  // The first request can be stored, so nobody says that it is not.
  expect(message()).toBe(libraryCopy.unknownAddition)
  works()
  await app.notes.saveDraft(A)
  expect(ids()).toHaveLength(3)
  expect(new Set(ids()).size).toBe(1)
  // It was stored by the first request, and another process has removed it.
  expect(message()).toBe(libraryCopy.deletedLater)
  expect(stored()).toEqual(['original'])
})

describe('a repeated addition that fails', () => {
  // The tab is open, so the notes from before stay on screen and the user can save again.
  beforeEach(() => void app.library.keepNotes(KEY))

  it('hears of the note that was read meanwhile, and says only that it is saved', async () => {
    await loseDraft('new')
    library.change.auto = null
    const saving = app.notes.saveDraft(A)
    await read()
    expect(entry()).toMatchObject({ busy: true, draft: { text: 'new' } })
    library.change.last.reply(busy())
    await saving
    expect(entry()).toMatchObject({ busy: false, draft: { text: '' }, problem: null })
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  it('ends the text that it was sent from when the note is found afterwards', async () => {
    await loseDraft('new')
    app.notes.change(A, { text: 'new and more' })
    app.notes.change(A, { text: 'new' })
    library.work.auto = refuse
    failWrites()
    await app.notes.saveDraft(A)
    expect(entry().draft.text).toBe('new')
    answerWork()
    await read()
    expect(new Set(ids()).size).toBe(1)
    expect(entry().draft.text).toBe('')
  })
})

it('a removal that was not sent is not called unknown, also of a note that nobody confirmed', async () => {
  const release = app.library.keepNotes(KEY)
  lose()
  library.work.auto = (key) => {
    // The source changes in the moment in which the note is seen for the first time.
    const stop = app.library.subscribe(() => {
      if (texts()?.includes('new') !== true) return
      stop()
      library.work.auto = refuse
      app.library.sourceChanged()
    })
    return library.recordReply(key)
  }
  await save('new')
  expect(texts()).toEqual(['original', 'new'])
  expect(entry().draft.text).toBe('new')
  await remove(1)
  expect(noteWrites()).toHaveLength(1)
  expect(message()).toBe(libraryCopy.notSaved)
  expect(stored()).toEqual(['original', 'new'])
  release()
})

describe('R3-01: a state without notes from before the receipt of a note', () => {
  const unverified = () => app.library.getSnapshot().unverified.has(KEY)
  const receipt = async () => {
    const { last } = library.change
    last.reply(library.commit(last.args))
    await flush()
  }
  /**
   * The first note is on its way when the source changes. The state and the detail that are read
   * because of that are from before the note, and their answers are held back.
   */
  async function overtake() {
    library.change.auto = null
    const saving = save('new')
    library.states.auto = null
    library.work.auto = null
    app.library.sourceChanged()
    await flush()
    const states = library.states.last
    const old = library.reply(states.args.map(library.stateOf))
    return {
      saving,
      states: async () => {
        library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
        states.reply(old)
        await flush()
      }
    }
  }
  beforeEach(async () => {
    resetNotes()
    await open([])
    expect(texts()).toEqual([])
  })

  it.each(['states', 'list:all', 'search:edge'])('is refused from %s', async (channel) => {
    const { saving } = await overtake()
    const answer = beginRead(app.library, channel)
    const entry = library.entryOf(KEY)
    const old = library.reply<unknown>(
      channel === 'states'
        ? [entry.state]
        : channel === 'list:all'
          ? { entries: [entry], total: 1, others: 0, next: null, wikiReadable: true }
          : { groups: [{ hits: [{ kind: 'work', entry }] }] }
    )
    await receipt()
    expect(await answer(old)).toBe(false)
    library.work.last.fail()
    await saving
    expect(texts()).toBeUndefined()
    expect(message()).toBe(libraryCopy.noteSaved)
  })

  it('does not call the note deleted when its detail cannot be read', async () => {
    const { saving, states } = await overtake()
    await receipt()
    await states()
    library.work.last.fail()
    await saving
    expect(message()).toBe(libraryCopy.noteSaved)
    expect(texts()).toBeUndefined()
    expect(app.library.getSnapshot().unread).toBe(true)
  })

  it('does not keep the detail away that has the note', async () => {
    const { saving, states } = await overtake()
    await receipt()
    await states()
    library.work.last.reply(library.recordReply(KEY))
    await saving
    expect(texts()).toEqual(['new'])
    expect(message()).toBe(libraryCopy.noteSaved)
    expect(entry().draft.text).toBe('')
  })

  it('does not lead the user of an open tab to write the note again', async () => {
    const close = app.records.follow(KEY)
    await flush()
    const { saving, states } = await overtake()
    library.work.last.fail()
    await flush()
    await receipt()
    await states()
    library.work.last.fail()
    await saving
    await flush()
    expect(message()).toBe(libraryCopy.noteSaved)
    expect(app.records.getSnapshot().get(KEY)!.phase).toBe('failed')
    expect(unverified()).toBe(true)
    expect(entry().draft.text).toBe('')
    expect(stored()).toEqual(['new'])
    close()
  })

  it('leaves an open tab uncertain until the newest detail is there', async () => {
    const close = app.records.follow(KEY)
    await flush()
    const { saving, states } = await overtake()
    const early = library.work.last
    const oldDetail = library.recordReply(KEY)
    await receipt()
    const { last } = library.work
    await states()
    early.reply(oldDetail)
    await flush()
    expect(unverified()).toBe(true)
    answerWork()
    last.reply(library.recordReply(KEY))
    await saving
    await flush()
    expect(unverified()).toBe(false)
    expect(texts()).toEqual(['new'])
    expect(message()).toBe(libraryCopy.noteSaved)
    close()
  })
})
