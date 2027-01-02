import { beforeEach, describe, expect, it } from 'vitest'
import type { ChangeResult, LibraryChange, Project, Reply } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { textOf } from '../copy/language'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { arxivKey, FakeLibrary, uuid } from './fakeLibrary.testSupport'
import {
  createLibraryStore,
  type NoteChange,
  type ProjectChange,
  type StoreChange
} from './library'
import {
  beginRead,
  OTHER,
  PAPER,
  setupLibrary,
  workRef,
  type LibrarySetup
} from './library.testSupport'
import { createMessenger } from './messages'
import { createUndoSlot } from './undo'

/** A receipt proves that its change happened, and nothing about the present. */

let library: FakeLibrary
let project: Project
let app: LibrarySetup
const snapshot = () => app.store.getSnapshot()
const notes = () => snapshot().notes.get(PAPER)
const texts = () => notes()?.map(({ text }) => text)
const works = () => {
  library.change.auto = (change) => library.commit(change)
}
const refuseReads = () => {
  library.states.auto = refuse
  library.work.auto = refuse
  library.projects.auto = refuse
}
const answerReads = () => {
  library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
  library.work.auto = (key) => library.recordReply(key)
  library.projects.auto = () => library.reply(library.projectList())
}
const busy = (): Reply<ChangeResult> => library.reply({ result: 'failed', problem: 'busy' })
const doneOf = (result: ChangeResult | 'unknown') => {
  if (result === 'unknown' || result.result === 'failed') throw new Error('No result')
  return result
}
const change = async (given: StoreChange) => app.store.change(given)
const newNote: NoteChange = {
  ...{ kind: 'add-note', key: PAPER, origin: { kind: 'work' } },
  ...{ noteId: uuid(1), text: 'new' }
}
const newProject: ProjectChange = {
  ...{ kind: 'create-project', projectId: uuid(2), name: 'New', first: null }
}
/** This process hears that another one has written. */
const outside = async (write?: () => void) => {
  library.changeOutside(write)
  app.store.focused()
  await flush()
}

beforeEach(async () => {
  library = new FakeLibrary()
  project = library.putProject('Edge')
  library.putNotes(PAPER, ['original'])
  app = setupLibrary(library)
  app.store.start()
  app.store.request([PAPER, OTHER])
  await app.store.readWork(PAPER)
  await flush()
})

describe('R2-04: a receipt from before a change of another process', () => {
  /** The request is stored, then something else happens, and only then its receipt comes. */
  async function late(send: () => unknown, write: () => void) {
    library.change.auto = null
    const sent = send()
    await flush()
    const { last } = library.change
    const receipt = library.commit(last.args)
    await outside(write)
    return async () => {
      last.reply(receipt)
      const result = await sent
      await flush()
      return result
    }
  }

  it('of a mark does not bring the old mark back', async () => {
    const answer = await late(
      () => app.mark('saved', true),
      () => library.put(PAPER, { marks: { saved: false, queued: true } })
    )
    await answer()
    expect(app.marks()).toMatchObject({ saved: false, queued: true })
    expect(app.messages).toEqual([{ text: libraryCopy.changedLater }])
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('of a note brings no old notes, and says that the note is gone', async () => {
    const answer = await late(
      () => change(newNote),
      () => library.putNotes(PAPER, ['other'])
    )
    const result = doneOf((await answer()) as ChangeResult)
    expect(texts()).toEqual(['other'])
    expect(result).toMatchObject({ result: 'done', notes: [{ text: 'other' }] })
    expect(app.texts()).toEqual([libraryCopy.deletedLater])
  })

  it('leaves the notes unknown when they cannot be read, and so says its result', async () => {
    const answer = await late(
      () => change(newNote),
      () => library.putNotes(PAPER, ['other'])
    )
    refuseReads()
    await expect(answer()).resolves.toMatchObject({ result: 'done', works: [], notes: null })
    expect(notes()).toBeUndefined()
    expect(snapshot().unread).toBe(true)
    // It was stored, and nobody knows of anything after it.
    expect(app.texts()).toEqual([libraryCopy.noteSaved])
  })

  // Seed 12480 of library.random.test.ts, as short as possible.
  it('of a repeated creation is silent, and a late rename still has its undo', async () => {
    const { projectId } = newProject
    const create = { ...newProject, first: { key: PAPER, origin: { kind: 'work' } } } as const
    library.change.auto = null
    const lost = change(create)
    await flush()
    library.commit(create)
    refuseReads()
    library.change.last.fail()
    await expect(lost).resolves.toBe('unknown')
    answerReads()
    app.store.retry()
    await flush()
    // The new name is stored, but its receipt has not come yet.
    const renamed = change({ kind: 'rename-project', projectId, name: 'Newer' })
    await flush()
    const rename = library.change.last
    const receipt = library.commit(rename.args)
    works()
    const said = app.texts()
    await expect(change(create)).resolves.toMatchObject({ result: 'done', changeId: null })
    expect(app.texts()).toEqual(said)
    expect(snapshot().projects).toContainEqual(
      expect.objectContaining({ id: projectId, name: 'Newer' })
    )
    expect(library.stateOf(PAPER).projectIds).toEqual([projectId])
    rename.reply(receipt)
    await renamed
    expect(app.messages.at(-1)).toEqual({
      text: libraryCopy.projectRenamed('Newer'),
      action: 'undo'
    })
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.projectNames.get(projectId)).toBe('New')
  })

  it('of a repeated creation gives the caller the present projects', async () => {
    await change(newProject)
    const answer = await late(
      () => change(newProject),
      () => library.projectNames.clear()
    )
    await expect(answer()).resolves.toMatchObject({ result: 'done', projects: [] })
    expect(snapshot().projects).toEqual([])
    expect(app.texts().at(-1)).toBe(libraryCopy.deletedLater)
  })

  it('keeps a detail away that the main process read before the change', async () => {
    library.change.auto = null
    const adding = change(newNote)
    library.states.auto = null
    library.work.auto = null
    app.store.sourceChanged()
    await flush()
    // This read began after the source changed, and it overtakes the write.
    const answer = beginRead(app.store, `work:${PAPER}`)
    const detail = library.recordReply(PAPER)
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect(await answer(detail)).toBe(false)
    expect(notes()).toBeUndefined()
    library.work.last.reply(library.recordReply(PAPER))
    await expect(adding).resolves.toMatchObject({ notes: [{ text: 'original' }, { text: 'new' }] })
    expect(texts()).toEqual(['original', 'new'])
  })

  it.each([
    ['its first answer', false],
    ['the answer to its automatic repetition', true]
  ])('of an undo brings no old notes, also with %s', async (_name, isRepeated) => {
    const { id } = notes()![0]!
    await change({ kind: 'delete-note', key: PAPER, noteId: id, expected: 'original' })
    library.undo.auto = null
    const undoing = app.undo.run()
    const answer = library.takeBack(library.undo.last.args)
    if (isRepeated) {
      library.undo.last.fail()
      await flush()
      expect(library.undo.count).toBe(2)
    }
    await outside(() => library.putNotes(PAPER, ['changed']))
    library.undo.last.reply(answer)
    await undoing
    await flush()
    expect(texts() ?? ['changed']).toEqual(['changed'])
    await app.store.readWork(PAPER)
    expect(texts()).toEqual(['changed'])
  })

  it('a refusal is explained with what is there now', async () => {
    library.change.auto = null
    const { id } = notes()![0]!
    const sent = change({
      ...{ kind: 'edit-note', key: PAPER, noteId: id },
      ...{ expected: 'something else', text: 'new' }
    })
    await flush()
    const { last } = library.change
    const refusal = library.commit(last.args)
    await outside(() => library.putNotes(PAPER, ['other']))
    last.reply(refusal)
    await expect(sent).resolves.toMatchObject({
      ...{ result: 'refused', reason: 'conflict', notes: [{ text: 'other' }] }
    })
    expect(texts()).toEqual(['other'])
  })
})

describe('R2-02: before a change is sent', () => {
  const noteId = () => library.works.get(PAPER)!.notes[0]!.id
  const member = () => app.store.setMember(workRef(), project, true)
  /** What each change needs, and what is unknown when it wants to go out. */
  const NEEDS: readonly [string, () => unknown][] = [
    ['a mark', () => app.mark('saved', true)],
    ['a membership', member],
    [
      'an edited note',
      () =>
        change({
          ...{ kind: 'edit-note', key: PAPER, noteId: noteId() },
          ...{ expected: 'original', text: 'x' }
        })
    ],
    [
      'a removed note',
      () => change({ kind: 'delete-note', key: PAPER, noteId: noteId(), expected: 'original' })
    ],
    [
      'a renamed project',
      () => change({ kind: 'rename-project', projectId: project.id, name: 'Cloud' })
    ],
    ['a deleted project', () => change({ kind: 'delete-project', projectId: project.id })]
  ]
  /** The source changed, so all is shown but nothing is certain, and nobody answers. */
  const doubtAll = async () => {
    const release = app.store.keepNotes(PAPER)
    refuseReads()
    app.store.sourceChanged()
    await flush()
    return release
  }

  it.each(NEEDS)('%s is not sent while its own state is not certain', async (name, send) => {
    await doubtAll()
    expect(app.state()).toBeDefined()
    const result = await Promise.race([send(), flush()])
    await flush()
    expect(library.change.count).toBe(0)
    if (name === 'a mark' || name === 'a membership')
      expect(app.texts()).toEqual([libraryCopy.notSaved])
    // The caller has the input, so it explains this one.
    else expect(result).toMatchObject({ result: 'failed' })
    // Nothing is left that would go out later by itself.
    answerReads()
    app.store.retry()
    await flush()
    expect(snapshot().unread).toBe(false)
    expect(library.change.count).toBe(0)
  })

  it.each(NEEDS)('%s is sent after its own state was read again', async (_name, send) => {
    const release = await doubtAll()
    answerReads()
    const read = library.states.count + library.work.count + library.projects.count
    void send()
    await flush()
    expect(library.states.count + library.work.count + library.projects.count).toBeGreaterThan(read)
    expect(library.change.count).toBe(1)
    release()
  })

  it.each([
    ['a new note', newNote],
    ['a new project', newProject]
  ])('%s is sent once, whatever is unknown: only its number matters', async (_name, addition) => {
    await doubtAll()
    await expect(change(addition)).resolves.toMatchObject({ result: 'done' })
    expect(library.changes()).toEqual([addition])
  })

  it('only the state of the work itself decides whether its mark can be changed', async () => {
    library.put(OTHER, { marks: { dismissed: true } })
    app.store.request([OTHER], true)
    await flush()
    app.mark('saved', true, OTHER)
    expect(app.texts()).toEqual([libraryCopy.refused.dismissed])
    app.mark('saved', true, arxivKey('2612.99999'))
    await flush()
    expect(app.messages).toHaveLength(1)
    expect(library.change.count).toBe(0)
  })

  it('a mark that waited for an undo without an answer is not sent', async () => {
    app.mark('saved', true)
    await flush()
    library.undo.auto = refuse
    refuseReads()
    const undoing = app.undo.run()
    app.mark('saved', false)
    await undoing
    await flush()
    expect(library.change.count).toBe(1)
    expect(app.texts().at(-1)).toBe(libraryCopy.notSaved)
  })

  it('a mark that waited for an older receipt is not sent after it on an unknown state', async () => {
    library.change.auto = null
    app.mark('saved', true)
    const receipt = library.commit(library.change.last.args)
    app.mark('queued', true)
    refuseReads()
    await outside(() => library.put(PAPER, { marks: { saved: false } }))
    works()
    library.change.last.reply(receipt)
    await flush()
    expect(library.change.count).toBe(1)
    expect(app.texts().at(-1)).toBe(libraryCopy.notSaved)
  })

  it('a mark that waited for the check of a source is not sent on an unknown state', async () => {
    let end = (): void => undefined
    const check = new Promise<void>((resolve) => (end = resolve))
    let checking: Promise<void> | null = check
    const told: string[] = []
    const store = createLibraryStore({
      api: library.api,
      undo: createUndoSlot(),
      checking: () => checking,
      ...createMessenger(({ text }) => told.push(textOf(text)))
    })
    store.request([PAPER])
    await flush()
    store.setMark(workRef(), 'saved', true, 'user')
    refuseReads()
    library.changeOutside()
    store.focused()
    await flush()
    checking = null
    end()
    await flush()
    expect(library.change.count).toBe(0)
    expect(told).toEqual([libraryCopy.notSaved])
  })

  it('a new note behind a mark that nobody can confirm still goes out', async () => {
    library.change.auto = null
    app.mark('saved', true)
    refuseReads()
    const adding = change(newNote)
    library.change.last.fail()
    works()
    await expect(adding).resolves.toMatchObject({ result: 'done' })
    expect(library.changes()).toMatchObject([{ kind: 'mark' }, { kind: 'add-note' }])
  })

  it('the receipt of a deleted project makes every other work uncertain at once', async () => {
    const { generation } = snapshot()
    library.states.auto = null
    await change({ kind: 'delete-project', projectId: project.id })
    expect(snapshot().generation).toBe(generation + 1)
    app.mark('saved', true, OTHER)
    await flush()
    // The reply names no members, so this work has to be read first.
    expect(library.change.count).toBe(1)
    answerReads()
    for (const call of library.states.calls)
      call.reply(library.reply(call.args.map(library.stateOf)))
    await flush()
    expect(library.changes()).toMatchObject([{ kind: 'delete-project' }, { key: OTHER }])
  })
})

describe('R2-06: a late end says nothing over something newer', () => {
  const ENDS = [
    ['a failure', () => busy()],
    [
      'a refusal',
      () =>
        library.reply<ChangeResult>({
          ...{ result: 'refused', reason: 'dismissed', projects: null, notes: null },
          works: [library.stateOf(PAPER)]
        })
    ]
  ] as const

  it.each(ENDS)('%s of a mark leaves the message and the undo of another work', async (_, end) => {
    library.change.auto = null
    app.mark('saved', true)
    const first = library.change.last
    works()
    app.mark('queued', true, OTHER)
    await flush()
    first.reply(end())
    await flush()
    expect(app.messages).toEqual([{ text: libraryCopy.marks.queued.on, action: 'undo' }])
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(OTHER).queued).toBe(false)
  })

  it('a choice that is dropped with an older one is told, because it is the newest', async () => {
    library.change.auto = null
    app.mark('saved', true)
    const first = library.change.last
    works()
    app.mark('read', true, OTHER)
    await flush()
    app.mark('queued', true)
    refuseReads()
    first.fail()
    await flush()
    expect(library.change.count).toBe(2)
    expect(app.texts()).toEqual([libraryCopy.marks.read.on, libraryCopy.unknown])
  })
})

describe('R2-07: a number whose place was taken', () => {
  it('is the one that was stored first, also when it was sent last', async () => {
    library.change.auto = null
    app.mark('queued', true, OTHER)
    app.mark('saved', true)
    const [other, mine] = library.change.calls
    const early = library.commit(mine!.args)
    const late = library.commit(other!.args)
    other!.reply(late)
    await flush()
    mine!.reply(early)
    await flush()
    // The main process can only take back the last one that it stored. The user pressed the other
    // one last, so its message is shown, and the undo goes with the message that it was in.
    expect(app.undo.getSnapshot().available).toBe(false)
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
    expect(library.marks(OTHER).queued).toBe(true)
    expect(app.marks()!.saved).toBe(true)
    expect(app.messages).toEqual([
      { text: libraryCopy.marks.queued.on, action: 'undo' },
      { text: libraryCopy.marks.saved.on }
    ])
  })

  /** The undo of the first mark is on its way while another work is changed. */
  const replaceDuringUndo = async () => {
    app.mark('saved', true)
    await flush()
    library.undo.auto = null
    const undoing = app.undo.run()
    app.mark('queued', true, OTHER)
    await flush()
    return undoing
  }

  it('is not sent again by itself after its answer was lost', async () => {
    const undoing = replaceDuringUndo()
    await flush()
    library.undo.last.fail()
    await flush()
    expect(library.undo.count).toBe(1)
    await expect(undoing).resolves.toBe('stale')
    expect(app.marks()!.saved).toBe(true)
  })

  it('is only read for after a certain failure', async () => {
    const undoing = replaceDuringUndo()
    await flush()
    library.undo.last.reply(busy())
    await expect(undoing).resolves.toBe('stale')
    expect(library.undo.count).toBe(1)
    expect(app.marks()!.saved).toBe(true)
  })
})

describe('the signals of an undo', () => {
  it('a failure of the repeated request still tells of another process', async () => {
    app.mark('saved', true)
    await flush()
    const { generation } = snapshot()
    library.undo.auto = null
    const undoing = app.undo.run()
    library.undo.last.fail()
    await flush()
    library.changeOutside(() => library.put(OTHER, { marks: { queued: true } }))
    refuseReads()
    library.undo.last.reply(busy())
    await undoing
    await flush()
    // One for the signal and one for the lost answer. Nothing else could tell of the signal.
    expect(snapshot().generation).toBe(generation + 2)
    expect(app.state(OTHER)).toBeUndefined()
  })

  it('a refused undo of a project makes every work uncertain at once', async () => {
    await change({ kind: 'rename-project', projectId: project.id, name: 'Cloud' })
    const { generation } = snapshot()
    library.undo.auto = null
    const undoing = app.undo.run()
    library.projects.auto = null
    library.states.auto = null
    library.undo.last.reply(
      library.reply({ result: 'refused', reason: 'stale', works: [], notes: null, projects: null })
    )
    await flush()
    expect(snapshot().generation).toBe(generation + 1)
    app.mark('saved', true, OTHER)
    await flush()
    expect(library.change.count).toBe(1)
    answerReads()
    for (const { args, reply } of library.states.calls)
      reply(library.reply(args.map(library.stateOf)))
    for (const { reply } of library.projects.calls) reply(library.reply(library.projectList()))
    await expect(undoing).resolves.toBe('stale')
    await flush()
    expect(library.changes().map(({ kind }: LibraryChange) => kind)).toEqual([
      'rename-project',
      'mark'
    ])
  })
})

describe('N3: a dismissal changes the number of works of a project', () => {
  const counts = () => snapshot().projects?.map(({ count }) => count)
  /** It is on its way while the source changes, and the new reads end before it is stored. */
  const overtake = async (value: boolean) => {
    library.put(PAPER, { projectIds: [project.id], marks: { dismissed: !value } })
    await outside()
    expect(counts()).toEqual([value ? 1 : 0])
    library.change.auto = null
    app.mark('dismissed', value)
    await flush()
    app.store.sourceChanged()
    await flush()
    expect(counts()).toEqual([value ? 1 : 0])
    return library.change.last
  }

  it.each([
    ['dismissed', true, 0],
    ['restored', false, 1]
  ])('the projects are read again when a work was %s late', async (_, value, count) => {
    const last = await overtake(value)
    last.reply(library.commit(last.args))
    await flush()
    expect(app.marks()!.dismissed).toBe(value)
    expect(counts()).toEqual([count])
    expect(snapshot()).toMatchObject({ projects: library.projectList(), unread: false })
  })

  it.each([
    ['dismissed', true, 0],
    ['restored', false, 1]
  ])('also when nobody hears that it was %s', async (_, value, count) => {
    const last = await overtake(value)
    library.commit(last.args)
    last.fail()
    await flush()
    expect(counts()).toEqual([count])
  })

  it.each([
    ['dismissed', true, 1],
    ['restored', false, 0]
  ])('and when it is taken back after a work was %s', async (_, value, count) => {
    library.put(PAPER, { projectIds: [project.id], marks: { dismissed: !value } })
    await outside()
    app.mark('dismissed', value)
    await flush()
    library.undo.auto = null
    const undoing = app.undo.run()
    app.store.sourceChanged()
    await flush()
    library.undo.last.reply(library.takeBack(library.undo.last.args))
    await undoing
    expect(counts()).toEqual([count])
  })

  it('the mark itself is still certain when the projects cannot be read', async () => {
    const last = await overtake(true)
    library.projects.auto = refuse
    library.commit(last.args)
    last.fail()
    await flush()
    expect(app.texts()).toEqual([libraryCopy.marks.dismissed.on])
    expect(snapshot()).toMatchObject({ projects: null, unread: true })
    answerReads()
    app.store.retry()
    await flush()
    expect(counts()).toEqual([0])
  })
})
