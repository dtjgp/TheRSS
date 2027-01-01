import { beforeEach, describe, expect, it } from 'vitest'
import type { ChangeResult, Reply, WorkMark } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { FakeLibrary } from './fakeLibrary.testSupport'
import { OTHER, PAPER, setupLibrary, workRef, type LibrarySetup } from './library.testSupport'

/** What the user chooses while the state of the work must be read again before anything is sent. */

let library: FakeLibrary
let app: LibrarySetup
const values = () => library.changes().map((change) => 'value' in change && change.value)
const queued = libraryCopy.marks.queued
const failed = () => library.reply<ChangeResult>({ result: 'failed', problem: 'busy' })

/** Everything is uncertain now, and its reading has no answer yet. */
function beginDoubt() {
  library.states.auto = null
  app.store.sourceChanged()
  return async () => {
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    for (const { args, reply } of library.states.calls)
      reply(library.reply(args.map(library.stateOf)))
    await flush()
    await flush()
  }
}

beforeEach(async () => {
  library = new FakeLibrary()
  app = setupLibrary(library)
  app.store.request([PAPER, OTHER])
  await flush()
})

describe('N3: only the last choice is sent', () => {
  it('sends nothing for a choice that was taken back before it could be sent', async () => {
    const endDoubt = beginDoubt()
    app.mark('queued', true)
    app.mark('queued', false)
    expect(app.marks()?.queued).toBe(false)
    expect(app.store.getSnapshot().writing).toEqual(new Set([PAPER]))
    await endDoubt()
    expect(library.changes()).toEqual([])
    expect(app.messages).toEqual([])
    expect(app.undo.getSnapshot().available).toBe(false)
    expect(app.store.getSnapshot().writing).toEqual(new Set())
  })

  it('sends the last one of three once, and can take it back', async () => {
    const endDoubt = beginDoubt()
    for (const value of [true, false, true]) app.mark('queued', value)
    await endDoubt()
    expect(values()).toEqual([true])
    expect(app.messages).toEqual([{ text: queued.on, action: 'undo' }])
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(PAPER).queued).toBe(false)
  })

  it('is the same for a project', async () => {
    const project = library.putProject('Edge')
    const endDoubt = beginDoubt()
    app.store.setMember(workRef(), project, true)
    app.store.setMember(workRef(), project, false)
    await endDoubt()
    expect(library.changes()).toEqual([])
  })

  it('takes what is stored after the reading, not what was known before', async () => {
    const endDoubt = beginDoubt()
    app.mark('queued', true)
    app.mark('queued', false)
    library.changeOutside(() => library.put(PAPER, { marks: { queued: true } }))
    await endDoubt()
    expect(values()).toEqual([false])
    expect(library.marks(PAPER).queued).toBe(false)
  })

  it('keeps the order of different marks', async () => {
    const endDoubt = beginDoubt()
    app.mark('saved', true)
    app.mark('queued', true)
    app.mark('saved', false)
    await endDoubt()
    expect(library.changes()).toMatchObject([{ mark: 'queued', value: true }])
  })

  // Seed 11293 of notes.random.test.ts, as short as possible.
  it('sends a new choice after a note when the choice before it was stored already', async () => {
    library.putNotes(PAPER, ['old'])
    await app.store.readWork(PAPER)
    const { id: noteId } = app.store.getSnapshot().notes.get(PAPER)![0]!
    const endDoubt = beginDoubt()
    library.work.auto = null
    app.mark('queued', true)
    app.mark('queued', false)
    const { key, origin } = workRef()
    const edit = { kind: 'edit-note', key, origin, noteId, expected: 'old', text: 'new' } as const
    const edited = app.store.change(edit)
    await endDoubt()
    // Nothing had to be sent for the mark, and the note waits for its own reading.
    expect(library.changes()).toEqual([])
    app.mark('queued', true)
    expect(app.marks()?.queued).toBe(true)
    library.work.auto = (key) => library.recordReply(key)
    for (const { reply } of library.work.calls) reply(library.recordReply(PAPER))
    await edited
    await flush()
    expect(library.changes()).toMatchObject([
      { kind: 'edit-note' },
      { mark: 'queued', value: true }
    ])
    expect(library.marks(PAPER).queued).toBe(true)
    expect(app.messages.at(-1)).toEqual({ text: queued.on, action: 'undo' })
  })

  it('says once that the last choice is not stored when nothing can be read', async () => {
    const endDoubt = beginDoubt()
    app.mark('queued', true)
    app.mark('queued', false)
    app.mark('queued', true)
    library.states.auto = refuse
    for (const call of library.states.calls) call.fail()
    await flush()
    await flush()
    expect(library.changes()).toEqual([])
    expect(app.texts()).toEqual([libraryCopy.notSaved])
    await endDoubt()
    expect(library.changes()).toEqual([])
  })
})

const wait = async () => {
  await flush()
  await flush()
}

describe('N4: the messages have the order of the presses', () => {
  it.each([
    ['success', failed],
    ['failure', null]
  ] as const)('an older %s does not cover the newer end', async (_name, failNewer) => {
    // The first one has to wait for a reading, the second one does not.
    library.states.auto = null
    app.store.sourceChanged()
    app.mark('queued', true, PAPER)
    const [reading] = library.states.calls.slice(-1)
    // Only the other work gets its answer.
    await app.store.readWork(OTHER)
    library.change.auto = null
    app.mark('saved', true, OTHER)
    await wait()
    expect(library.changes()).toMatchObject([{ key: OTHER }])
    library.change.last.reply(failNewer ? failNewer() : library.commit(library.change.last.args))
    await wait()
    const newer = failNewer ? libraryCopy.notSaved : libraryCopy.marks.saved.on
    expect(app.texts()).toEqual([newer])
    // Now the older one goes on and ends.
    library.change.auto = failNewer ? (change) => library.commit(change) : failed
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    reading!.reply(library.reply(reading!.args.map(library.stateOf)))
    await wait()
    expect(library.changes()).toHaveLength(2)
    expect(app.texts()).toEqual([newer])
  })

  it('a choice that replaces a waiting one is as new as its own press', async () => {
    const endDoubt = beginDoubt()
    app.mark('queued', true)
    app.messenger.notify({ text: () => 'Between' })
    app.mark('queued', false)
    app.mark('queued', true)
    await endDoubt()
    expect(app.texts()).toEqual(['Between', queued.on])
    expect(app.undo.getSnapshot().available).toBe(true)
  })

  it.each<WorkMark>(['queued', 'saved'])(
    '“%s” stored after a newer message has no undo',
    async (mark) => {
      const endDoubt = beginDoubt()
      app.mark(mark, true)
      app.messenger.notify({ text: () => 'Newer' })
      await endDoubt()
      expect(library.marks(PAPER)[mark]).toBe(true)
      expect(app.texts()).toEqual(['Newer'])
      expect(app.undo.getSnapshot().available).toBe(false)
    }
  )
})

describe('D3: the newest press is told, and only its own change can be taken back', () => {
  /** Writes that do not wait for each other, so each can be stored and answered at any time. */
  const PRESSES = {
    'a mark': [() => app.mark('queued', true), queued.on],
    'a mark of another paper': [() => app.mark('saved', true, OTHER), libraryCopy.marks.saved.on],
    'a new name': [
      () => void app.store.change({ kind: 'rename-project', projectId, name: 'New' }),
      libraryCopy.projectRenamed('New')
    ]
  } as const
  type PressName = keyof typeof PRESSES
  let projectId: string
  beforeEach(async () => {
    projectId = library.putProject('Edge').id
    app.store.start()
    await flush()
    library.change.auto = null
  })
  const areStored = () => ({
    'a mark': library.marks(PAPER).queued,
    'a mark of another paper': library.marks(OTHER).saved,
    'a new name': app.store.getSnapshot().projects?.[0]?.name === 'New'
  })

  describe.each<[PressName, PressName]>([
    ['a mark', 'a new name'],
    ['a new name', 'a mark'],
    ['a mark', 'a mark of another paper']
  ])('%s and then %s', (older, newer) => {
    const [press, olderText] = PRESSES[older]
    const [pressNewer, newerText] = PRESSES[newer]

    it.each([
      ['the newer one was stored first, answered last', true, false],
      ['the newer one was stored first, answered first', true, true],
      ['the newer one was stored last, answered last', false, false],
      ['the newer one was stored last, answered first', false, true]
    ])('end with the newer one: %s', async (_name, isStoredFirst, isAnsweredFirst) => {
      press()
      pressNewer()
      await flush()
      const calls = library.change.calls.slice(-2)
      const receipts: Reply<ChangeResult>[] = []
      for (const at of isStoredFirst ? [1, 0] : [0, 1])
        receipts[at] = library.commit(calls[at]!.args)
      for (const at of isAnsweredFirst ? [1, 0] : [0, 1]) {
        calls[at]!.reply(receipts[at]!)
        await wait()
      }
      const texts = isAnsweredFirst ? [newerText] : [olderText, newerText]
      // Only the last stored one can go back, and only with its own message on screen.
      await expect(app.undo.run()).resolves.toBe(isStoredFirst ? 'none' : 'done')
      expect(library.undo.count).toBe(isStoredFirst ? 0 : 1)
      expect(areStored()).toMatchObject({ [older]: true, [newer]: isStoredFirst })
      expect(app.texts()).toEqual(texts)
    })
  })

  it('a new name is told after two marks of one paper, although the second was stored last', async () => {
    app.mark('saved', true)
    const [save] = library.change.calls.slice(-1)
    app.mark('queued', true)
    void PRESSES['a new name'][0]()
    await flush()
    const rename = library.change.last
    const saved = library.commit(save!.args)
    const renamed = library.commit(rename.args)
    save!.reply(saved)
    await wait()
    const queue = library.change.last
    expect(queue.args).toMatchObject({ mark: 'queued' })
    queue.reply(library.commit(queue.args))
    await wait()
    rename.reply(renamed)
    await wait()
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
    expect(library.marks(PAPER)).toMatchObject({ saved: true, queued: true })
    expect(app.texts().at(-1)).toBe(libraryCopy.projectRenamed('New'))
  })

  it.each([
    ['an error of an older press', false],
    ['an error of a press between the two', true]
  ])('%s does not hide the newest one', async (_name, isBetween) => {
    const first = app.messenger.beginAction()
    PRESSES['a mark'][0]()
    const between = app.messenger.beginAction()
    PRESSES['a new name'][0]()
    const error = () => app.messenger.notify({ text: () => 'Error' }, isBetween ? between : first)
    await flush()
    const [mark, rename] = library.change.calls.slice(-2)
    const renamed = library.commit(rename!.args)
    error()
    mark!.reply(library.commit(mark!.args))
    await wait()
    rename!.reply(renamed)
    await wait()
    const newest = libraryCopy.projectRenamed('New')
    expect(app.undo.getSnapshot().available).toBe(false)
    expect(app.texts()).toEqual(isBetween ? ['Error', newest] : ['Error', queued.on, newest])
  })
})
