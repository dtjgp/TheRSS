import { beforeEach, describe, expect, it } from 'vitest'
import type { ChangeResult, Reply } from '../../../../shared/library'
import { libraryCopy, messageCopy } from '../copy/common'
import { textOf } from '../copy/language'
import {
  app,
  entry,
  library,
  open,
  remove,
  resetNotes,
  stored,
  work
} from '../paper/notes/notes.testSupport'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { SECOND } from '../today/today.testSupport'
import type { WorkRef } from './library'
import { messageTextOf } from './services.testSupport'

/** An undo belongs to one change by its number, wherever it is started and whenever it ends. */

const [A, B] = [work(), work(SECOND)]
const mark = async (at: WorkRef, name: 'saved' | 'queued' | 'read', value = true) => {
  app.library.setMark(at, name, value, 'user')
  await flush()
}
const message = () => app.shell.getSnapshot().message
const busy = (): Reply<ChangeResult> => library.reply({ result: 'failed', problem: 'busy' })
const works = () => {
  library.undo.auto = (id) => library.takeBack(id)
}
const loseReceipt = () => {
  library.change.auto = (change) => {
    library.commit(change)
    library.change.auto = (next) => library.commit(next)
    return refuse()
  }
}

beforeEach(async () => {
  resetNotes()
  await open(['original'])
})

describe('R01: a late end of an undo', () => {
  /** What the undo of A says after B was changed. */
  const ENDS = [
    ['fails', () => busy()],
    [
      'is too late',
      () =>
        library.reply({
          result: 'refused',
          reason: 'stale',
          works: [],
          projects: null,
          notes: null
        } as const)
    ],
    ['is lost', () => refuse()]
  ] as const

  it.each(ENDS)('that %s neither hides nor uses the undo of a newer change', async (how, end) => {
    await mark(A, 'saved')
    library.undo.auto = null
    const first = app.undo.run()
    await mark(B, 'queued')
    const newer = message()!
    expect(textOf(newer.text)).toBe(libraryCopy.marks.queued.on)
    library.undo.auto = end
    try {
      library.undo.last.reply(end())
    } catch {
      library.undo.last.fail()
    }
    await first
    await flush()
    const isLost = how === 'is lost'
    // After a lost receipt there is no undo at all, and the message of B loses its button.
    if (!isLost) expect(message()).toBe(newer)
    works()
    const sent = library.undo.count
    await app.undo.run()
    expect(library.marks(A.key).saved).toBe(true)
    expect(library.marks(B.key).queued).toBe(isLost)
    expect(library.undo.calls.slice(sent)).toHaveLength(isLost ? 0 : 1)
  })

  it('the button of a message never takes back another change', async () => {
    await mark(A, 'saved')
    const old = message()!.undo!
    await mark(B, 'queued')
    await expect(app.undo.run(old)).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
    await expect(app.undo.run(message()!.undo!)).resolves.toBe('done')
    expect([library.marks(A.key).saved, library.marks(B.key).queued]).toEqual([true, false])
  })

  it('offers the same change again when no newer one is there', async () => {
    await mark(A, 'saved')
    library.undo.auto = busy
    await app.undo.run()
    expect(messageTextOf(app)).toBe(libraryCopy.undoFailed)
    works()
    await expect(app.undo.run(message()!.undo!)).resolves.toBe('done')
    expect(library.marks(A.key).saved).toBe(false)
  })
})

describe('R03: after a lost receipt', () => {
  it.each([
    [
      'of a note',
      async () => {
        app.notes.change(A, { text: 'new' })
        await app.notes.saveDraft(A)
      }
    ],
    [
      'of an opened paper',
      async () => {
        app.library.setMark(B, 'read', true, 'opening')
        await flush()
      }
    ]
  ])('%s no earlier change is offered, and nothing is changed', async (_name, write) => {
    await mark(A, 'saved')
    loseReceipt()
    await write()
    await expect(app.undo.run()).resolves.toBe('none')
    // The message can stay, but its button is gone with the change.
    expect(app.undo.current()).toBeNull()
    expect(library.undo.count).toBe(0)
    expect(library.marks(A.key).saved).toBe(true)
    // The next change with a receipt has its undo again.
    await mark(B, 'queued')
    await expect(app.undo.run()).resolves.toBe('done')
    expect([library.marks(A.key).saved, library.marks(B.key).queued]).toEqual([true, false])
  })

  it('the late receipt of an earlier write brings no undo either', async () => {
    library.change.auto = null
    await mark(A, 'saved')
    const first = library.change.last
    const receipt = library.commit(first.args)
    loseReceipt()
    await mark(B, 'queued')
    first.reply(receipt)
    await flush()
    expect(app.undo.getSnapshot().available).toBe(false)
    // The message can stay, but its button is gone with the change.
    expect(app.undo.current()).toBeNull()
    expect(app.library.getSnapshot().works.get(A.key)!.marks.saved).toBe(true)
  })
})

it('R03: a refusal of the second request does not say that the first one was not stored', async () => {
  await mark(A, 'saved')
  let requests = 0
  library.undo.auto = (id) => {
    requests += 1
    if (requests > 1) return busy()
    library.takeBack(id)
    return refuse()
  }
  await app.undo.run()
  await flush()
  expect(requests).toBe(2)
  expect(app.library.getSnapshot().works.get(A.key)?.marks.saved).toBe(false)
  expect(app.undo.getSnapshot().available).toBe(false)
})

it('R06: the answer to a repeated undo is as old as the first one', async () => {
  await mark(A, 'saved')
  let answer: Reply<ChangeResult> | null = null
  library.undo.auto = (id) => {
    answer ??= library.takeBack(id)
    return refuse()
  }
  library.states.auto = refuse
  library.work.auto = refuse
  const [undo] = [app.undo.current()!]
  await app.undo.run()
  await flush()
  // The state of the work stays unknown, and another process changes it meanwhile.
  expect(app.library.getSnapshot().works.has(A.key)).toBe(false)
  library.changeOutside(() => library.put(A.key, { marks: { queued: true } }))
  library.undo.auto = () => answer!
  library.states.auto = null
  const running = app.library.undoChange(undo.id!)
  await flush()
  // What was right after the undo is not shown as the state of now.
  expect(app.library.getSnapshot().works.has(A.key)).toBe(false)
  while (library.states.calls.length > 0) {
    const call = library.states.calls.shift()!
    call.reply(library.reply(call.args.map(library.stateOf)))
    await flush()
  }
  await expect(running).resolves.toBe('done')
  expect(app.library.getSnapshot().works.get(A.key)?.marks.queued).toBe(true)
})

describe('R05: one undo at a time', () => {
  it('every entrance of one change gets the same result of one request', async () => {
    await remove(0)
    library.undo.auto = busy
    await app.undo.run()
    const [lost] = entry().lost
    library.undo.auto = null
    const sent = library.undo.count
    const row = app.notes.retryUndo(A, lost!.id)
    const menu = app.undo.run()
    expect(library.undo.count).toBe(sent + 1)
    library.undo.last.reply(library.takeBack(library.undo.last.args))
    await Promise.all([row, menu])
    await expect(menu).resolves.toBe('done')
    expect([stored(), entry().lost]).toEqual([['original'], []])
  })

  it('a failure of it keeps the text in one row, and the next attempt restores it', async () => {
    await remove(0)
    library.undo.auto = busy
    await app.undo.run()
    library.undo.auto = null
    const row = app.notes.retryUndo(A, entry().lost[0]!.id)
    const menu = app.undo.run()
    library.undo.last.reply(busy())
    await Promise.all([row, menu])
    expect(entry().lost).toHaveLength(1)
    works()
    await app.notes.retryUndo(A, entry().lost[0]!.id)
    expect([stored(), entry().lost]).toEqual([['original'], []])
  })

  it('the undo of another change waits for the user, and nothing of it is sent', async () => {
    await mark(A, 'saved')
    library.undo.auto = null
    const first = app.undo.run()
    await mark(B, 'queued')
    await expect(app.undo.run()).resolves.toBe('busy')
    expect(library.undo.count).toBe(1)
    library.undo.last.reply(library.takeBack(library.undo.last.args))
    await first
    // It is a change of its own, and the main process keeps one undo.
    expect(library.marks(B.key).queued).toBe(true)
  })

  it('holds the later writes of its work, and those of other works go on', async () => {
    await mark(A, 'saved')
    library.undo.auto = null
    const undoing = app.undo.run()
    expect(app.library.getSnapshot().writing).toEqual(new Set([A.key]))
    const receipt = library.takeBack(library.undo.last.args)
    await mark(A, 'saved', false)
    await mark(A, 'saved', true)
    expect(library.change.count).toBe(1)
    await mark(B, 'saved')
    expect(library.change.count).toBe(2)
    library.undo.last.reply(receipt)
    await undoing
    await flush()
    expect(library.changes().slice(2)).toMatchObject([{ key: A.key, value: true }])
    expect(library.marks(A.key).saved).toBe(true)
    expect(app.library.getSnapshot().writing.size).toBe(0)
  })

  it('is not sent before the writes of its work', async () => {
    await mark(A, 'saved')
    library.change.auto = null
    await mark(A, 'queued')
    await expect(app.undo.run()).resolves.toBe('busy')
    expect(library.undo.count).toBe(0)
    expect(messageTextOf(app)).toBe(messageCopy.undoBusy)
  })
})

describe('R05: a number that is not valid any more', () => {
  const refuseUndo = () => {
    library.undo.auto = () =>
      library.reply({ result: 'refused', reason: 'stale', works: [], projects: null, notes: null })
  }

  it('only reads until the notes are known, and offers the text then', async () => {
    await remove(0)
    refuseUndo()
    library.work.auto = refuse
    await app.undo.run()
    const [lost] = entry().lost
    // Nobody knows yet whether the note came back, so there is only “retry”.
    expect(lost!.changeId).not.toBeNull()
    await app.notes.retryUndo(A, lost!.id)
    expect(library.undo.count).toBe(1)
    library.work.auto = (key) => library.recordReply(key)
    await app.notes.retryUndo(A, lost!.id)
    expect(library.undo.count).toBe(1)
    expect(entry().lost).toMatchObject([{ text: 'original', changeId: null }])
  })

  it('ends by itself when somebody else reads the notes', async () => {
    await remove(0)
    refuseUndo()
    library.work.auto = refuse
    await app.undo.run()
    library.work.auto = (key) => library.recordReply(key)
    app.records.read(A.key)
    await flush()
    expect(entry().lost).toMatchObject([{ changeId: null }])
    expect(library.undo.count).toBe(1)
  })
})

it('T05: a change that was replaced is forgotten', async () => {
  await mark(A, 'saved')
  const { id } = message()!.undo!
  await mark(A, 'queued')
  // Its number is not known here any more, so nothing is sent.
  await expect(app.library.undoChange(id!)).resolves.toBe('stale')
  expect(library.undo.count).toBe(0)
  expect(library.marks(A.key)).toMatchObject({ saved: true, queued: true })
})
