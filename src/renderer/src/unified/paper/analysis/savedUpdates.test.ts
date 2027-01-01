import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '../../../../../shared/library'
import type {
  SavedSourceUpdateCandidate,
  SavedSourceUpdateRequest,
  SavedSourceUpdateResult,
  SavedSourceUpdateStatus
} from '../../../../../shared/savedSourceUpdate'
import type { LocalResearchRecord } from '../../../../../shared/localResearch'
import { arxivKey, type FakeLibrary } from '../../app/fakeLibrary.testSupport'
import { createServices, type AppServices } from '../../app/services'
import { fakeApi, messageTextOf } from '../../app/services.testSupport'
import { detailCopy } from '../../copy/detail'
import { libraryCopy, messageCopy } from '../../copy/common'
import { projectForms, type ProjectForms } from '../../projects/projectForms'
import { FakeMethod, FakeReader, refuse } from '../../today/fakeReader.testSupport'
import { versionOf } from './analysis.testSupport'
import { ANSWER_MS, CHECK_MS } from './savedUpdates'

/** N2: “update” and every other write of the library exclude each other. Nothing waits for it. */

const copy = detailCopy.update
const KEY = arxivKey('2601.00001')
const OTHER = arxivKey('2601.00009')
const V1 = versionOf('arxiv:2601.00001v1', { title: 'Saved title', saved: true })
const FOUND: SavedSourceUpdateCandidate = {
  ...{ itemId: V1.itemId, sessionId: 'session-2', title: 'Newer title' },
  retrievedAt: new Date(2026, 11, 19, 9).toISOString(),
  updatedAt: '2026-12-18T00:00:00.000Z',
  ...{ currentSourceHash: 'old', sourceHash: 'new' }
}
const REPLACED = {
  ...{ ...V1, title: 'Newer title', summary: 'Newer abstract', authors: ['B. Author'] },
  obtainedAt: FOUND.retrievedAt
}
const workOf = (key = KEY) => ({ key, label: `Title of ${key}`, origin: { kind: 'work' } as const })
const targetOf = (itemId = V1.itemId, key = KEY) => ({ itemId, workKey: key, line: key })

let library: FakeLibrary
let find: FakeMethod<string, SavedSourceUpdateCandidate | null>
let apply: FakeMethod<SavedSourceUpdateRequest, SavedSourceUpdateResult>
let app: AppServices
let forms: ProjectForms
let project: Project

const wait = async (time = 0) => {
  await vi.advanceTimersByTimeAsync(time)
  // Several answers follow each other.
  for (let step = 0; step < 6; step++) await vi.advanceTimersByTimeAsync(0)
}
const answered = (status: SavedSourceUpdateStatus) =>
  ({ status, item: null }) as unknown as SavedSourceUpdateResult
/** What the main process stores. It counts it like a write of another process. */
const replace = () => {
  library.changeOutside(() => library.put(KEY, { versions: [REPLACED] }))
  find.auto = () => null
}
const update = (target = targetOf()) => app.analysis.updates.write(target, FOUND)
const begin = async () => {
  void update()
  await wait()
  expect(apply.count).toBe(1)
}
const message = () => messageTextOf(app)
const pause = () => app.failedReadings.pause.getSnapshot()
const marks = (key = KEY) => app.library.getSnapshot().works.get(key)?.marks
const queue = (key = KEY) => app.library.setMark(workOf(key), 'queued', true, 'user')
const noteAt = (index: number) => library.works.get(KEY)!.notes[index]!

beforeEach(async () => {
  vi.useFakeTimers()
  const reader = new FakeReader()
  library = reader.library
  library.put(KEY, { marks: { saved: true }, versions: [V1] })
  library.putNotes(KEY, ['first', 'second'])
  project = library.putProject('Edge')
  find = new FakeMethod<string, SavedSourceUpdateCandidate | null>(() => FOUND)
  apply = new FakeMethod<SavedSourceUpdateRequest, SavedSourceUpdateResult>(null)
  const snapshot = { id: FOUND.sessionId, items: [{ ...REPLACED, id: V1.itemId }] }
  const searched = { kind: 'discover', itemId: V1.itemId, snapshot }
  app = createServices(
    fakeApi(reader, {
      getSavedSourceUpdate: find.invoke,
      applySavedSourceUpdate: apply.invoke,
      getLocalResearch: () => Promise.resolve(searched as unknown as LocalResearchRecord)
    })
  )
  forms = projectForms(app)
  app.library.start()
  app.library.request([KEY, OTHER])
  // The open tab of the notes does both.
  app.library.keepNotes(KEY)
  app.records.read(KEY)
  await wait()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Every action that writes the library, with what the page shows of it. */
const ACTIONS: Readonly<Record<string, () => unknown>> = {
  'a mark of this paper': () => queue(),
  'a mark of another paper': () => queue(OTHER),
  'a dismissal': () => app.library.setMark(workOf(), 'dismissed', true, 'user'),
  'a project of this paper': () => app.library.setMember(workOf(), project, true),
  'a new project': () => {
    forms.open('navigation', 'New')
    return forms.create('navigation', null)
  },
  'another name of a project': () => {
    forms.open(`project:${project.id}`, 'New')
    return forms.rename(project.id)
  },
  'the deletion of a project': () => forms.remove(project),
  'the deletion of a project without its form': () => app.library.deleteProject(project),
  'a new note': () => {
    app.notes.change(workOf(), { text: 'A new note' })
    return app.notes.saveDraft(workOf())
  },
  'an edited note': () => {
    app.notes.beginEdit(workOf(), noteAt(0).id)
    app.notes.changeEdit(workOf(), { text: 'Changed' })
    return app.notes.saveEdit(workOf())
  },
  'the removal of a note': () => app.notes.remove(workOf(), noteAt(1)),
  'an opened paper': () => app.library.setMark(workOf(), 'read', true, 'opening')
}
const ENDS: Readonly<Record<string, () => void>> = {
  success: () => (replace(), apply.last.reply(answered('updated'))),
  conflict: () => apply.last.reply(answered('conflict')),
  'a failed call': () => apply.last.fail(),
  'a lost receipt': () => (replace(), apply.last.fail())
}
const cases = (records: Readonly<Record<string, unknown>>) => Object.keys(records)

describe('while the update has no answer', () => {
  it.each(cases(ACTIONS))('%s is not sent, not shown and not kept for later', async (name) => {
    await begin()
    const { works, projects } = app.library.getSnapshot()
    void ACTIONS[name]!()
    await wait()
    expect(library.changes()).toEqual([])
    expect(app.library.getSnapshot()).toMatchObject({ works, projects, isWriting: false })
    expect(message()).toBeUndefined()
    replace()
    apply.last.reply(answered('updated'))
    await wait(1)
    await wait(ANSWER_MS)
    expect(library.changes()).toEqual([])
    // What was pressed is not lost: the same press works now.
    void ACTIONS[name]!()
    await wait()
    expect(library.changes()).toHaveLength(1)
  })

  it('an undo is not sent, and the same one works afterwards', async () => {
    queue()
    await wait()
    await begin()
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
    expect(message()).toBe(libraryCopy.marks.queued.on)
    apply.last.reply(answered('unchanged'))
    await wait()
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(KEY).queued).toBe(false)
  })

  it('the text of a note stays, can be changed, and is saved once afterwards', async () => {
    app.notes.change(workOf(), { text: 'One' })
    await begin()
    void app.notes.saveDraft(workOf())
    app.notes.change(workOf(), { text: 'One and two' })
    void app.notes.saveDraft(workOf())
    await wait()
    expect(app.notes.of(KEY)).toMatchObject({ draft: { text: 'One and two' }, busy: false })
    ENDS.success!()
    await wait()
    expect(library.texts(KEY)).toEqual(['first', 'second'])
    void app.notes.saveDraft(workOf())
    await wait()
    expect(library.texts(KEY)).toEqual(['first', 'second', 'One and two'])
    expect(app.notes.of(KEY).draft.text).toBe('')
  })

  it.each(cases(ENDS))('the pause ends with %s', async (name) => {
    await begin()
    expect(pause()).toEqual({ isOn: true, isLong: false })
    ENDS[name]!()
    await wait()
    expect(pause().isOn).toBe(false)
    queue()
    await wait()
    expect(library.marks(KEY).queued).toBe(true)
  })

  it('S4: it also ends when the call itself throws', async () => {
    app = createServices(
      fakeApi(new FakeReader(), {
        applySavedSourceUpdate: () => refuse(),
        getSavedSourceUpdate: () => refuse()
      })
    )
    await update()
    expect(pause().isOn).toBe(false)
    expect(app.triage.getSnapshot().busy.size).toBe(0)
    expect(app.analysis.updates.isInUse(targetOf())).toBe(false)
    expect(message()).toBe(copy.unknown)
  })

  it('it is only told after one second', async () => {
    await begin()
    await wait(900)
    expect(pause().isLong).toBe(false)
    await wait(100)
    expect(pause().isLong).toBe(true)
    apply.last.reply(answered('unchanged'))
    await wait()
    expect(pause()).toEqual({ isOn: false, isLong: false })
    await wait(2000)
    expect(pause()).toEqual({ isOn: false, isLong: false })
  })

  it('a second paper is not updated', async () => {
    await begin()
    await update(targetOf('arxiv:2601.00009v1', OTHER))
    expect(apply.count).toBe(1)
    expect(message()).toBe(messageCopy.undoBusy)
  })
})

describe('while another write has no answer', () => {
  it.each(['a mark of another paper', 'another name of a project', 'a new note'])(
    '%s stops the update',
    async (name) => {
      library.change.auto = null
      void ACTIONS[name]!()
      await wait()
      expect(library.change.count).toBe(1)
      expect(app.analysis.updates.isInUse(targetOf())).toBe(true)
      await update()
      expect(apply.count).toBe(0)
      library.finishChange()
      await wait()
      expect(app.analysis.updates.isInUse(targetOf())).toBe(false)
    }
  )

  it('an undo stops it too', async () => {
    queue(OTHER)
    await wait()
    library.undo.auto = null
    void app.undo.run()
    await wait()
    await update()
    expect(apply.count).toBe(0)
  })
})

describe('without an answer', () => {
  const recovers = async () => {
    expect(pause().isOn).toBe(false)
    queue()
    await wait()
    expect(library.marks(KEY).queued).toBe(true)
  }

  it('after ten seconds what is stored decides', async () => {
    await begin()
    await wait(ANSWER_MS - 100)
    const reads = find.count
    expect(pause().isOn).toBe(true)
    replace()
    await wait(100)
    expect(find.count).toBeGreaterThan(reads)
    expect(message()).toBe(copy.done(FOUND.retrievedAt))
    await recovers()
    expect(apply.count).toBe(1)
  })

  it('the old candidate proves nothing while the request can still arrive', async () => {
    await begin()
    await wait(ANSWER_MS)
    expect(message()).toBe(copy.unknown)
    expect(app.undo.getSnapshot().available).toBe(false)
    await recovers()
    expect(apply.count).toBe(1)
  })

  it.each([
    ['the request has no answer', ANSWER_MS, () => undefined],
    ['the request failed', 0, () => apply.last.fail()]
  ])('the check takes at most five seconds when %s', async (_name, before, happens) => {
    await begin()
    find.auto = null
    happens()
    await wait(before)
    expect(pause().isOn).toBe(true)
    await wait(CHECK_MS - 100)
    expect(pause().isOn).toBe(true)
    expect(message()).toBeUndefined()
    await wait(100)
    expect(message()).toBe('无法确认收藏是否已更新，请重新读取后核对。')
    await recovers()
  })

  it('an answer that comes during the check is used', async () => {
    await begin()
    find.auto = null
    await wait(ANSWER_MS)
    replace()
    apply.last.reply(answered('updated'))
    await wait()
    expect(message()).toBe(copy.done(FOUND.retrievedAt))
    await recovers()
  })

  it('it can only be tried again after a good reading', async () => {
    await begin()
    find.auto = null
    await wait(ANSWER_MS + CHECK_MS)
    const check = () => app.analysis.updates.getSnapshot().checks.get(V1.itemId)
    expect(check()).toMatchObject({ phase: 'checking' })
    find.last.fail()
    await wait()
    expect(check()).toEqual({ phase: 'failed', candidate: null })
    find.auto = () => FOUND
    void app.analysis.updates.check(V1.itemId)
    await wait()
    expect(check()).toEqual({ phase: 'known', candidate: FOUND })
  })
})

describe('D2: an earlier undo of the library when the update ends', () => {
  /** What the user did before the update, how it is taken back, and what is stored then. */
  const EARLIER: Readonly<Record<string, readonly [() => unknown, () => boolean]>> = {
    'a mark of this paper': [() => queue(), () => library.marks(KEY).queued],
    'a mark of another paper': [() => queue(OTHER), () => library.marks(OTHER).queued],
    'a project of this paper': [
      () => app.library.setMember(workOf(), project, true),
      () => library.stateOf(KEY).projectIds.includes(project.id)
    ],
    'the removal of a note': [
      () => app.notes.remove(workOf(), noteAt(1)),
      () => !library.texts(KEY).includes('second')
    ]
  }
  const undoable = () => app.undo.getSnapshot().available
  /** Without an answer in time. Nobody knows then what is stored. */
  const toUnknown = async () => {
    await wait(ANSWER_MS + CHECK_MS)
    expect(message()).toBe(copy.unknown)
  }
  const act = async (name: string) => {
    void EARLIER[name]![0]()
    await wait()
    expect(undoable()).toBe(true)
    await begin()
  }

  it.each(cases(EARLIER))('is gone when nobody can say what is stored: %s', async (name) => {
    await act(name)
    // At the moment when the commands work again it is gone already.
    const atResume: (string | boolean)[] = []
    const stop = app.failedReadings.pause.subscribe(() => {
      if (!pause().isOn) void app.undo.run().then((outcome) => atResume.push(outcome))
    })
    await toUnknown()
    stop()
    expect(library.undo.count).toBe(0)
    expect(EARLIER[name]![1]()).toBe(true)
    expect(atResume).toEqual(['none'])
    expect(undoable()).toBe(false)
    // The answer that comes later does not bring it back.
    apply.last.reply(answered('conflict'))
    await wait()
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
  })

  it('is gone when the call failed and nothing proves the result', async () => {
    await act('a mark of this paper')
    find.auto = () => refuse()
    apply.last.fail()
    await wait()
    expect(message()).toBe(copy.unknown)
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
    expect(library.marks(KEY).queued).toBe(true)
  })

  it.each(['unchanged', 'conflict', 'unavailable'] as const)(
    'stays after the certain answer “%s”',
    async (status) => {
      for (const name of cases(EARLIER)) {
        await act(name)
        apply.last.reply(answered(status))
        await wait()
        await expect(app.undo.run()).resolves.toBe('done')
        expect(EARLIER[name]![1]()).toBe(false)
        apply.calls.length = 0
      }
    }
  )

  it('stays when the check proves that nothing was written', async () => {
    await act('a mark of another paper')
    apply.last.fail()
    await wait()
    expect(message()).toBe(copy.failed)
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(OTHER).queued).toBe(false)
  })

  it('of a change that is made afterwards works', async () => {
    await act('a mark of this paper')
    await toUnknown()
    app.library.setMark(workOf(OTHER), 'saved', true, 'user')
    await wait()
    expect(undoable()).toBe(true)
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(OTHER).saved).toBe(false)
    expect(library.marks(KEY).queued).toBe(true)
  })

  it('of something else than the library stays', async () => {
    const run = vi.fn(() => Promise.resolve('done' as const))
    app.undo.set({ owner: 'question', isValid: () => true, run })
    await begin()
    await toUnknown()
    await expect(app.undo.run()).resolves.toBe('done')
    expect(run).toHaveBeenCalledOnce()
  })
})

describe('an answer that comes after the end', () => {
  it.each(cases(ENDS))('(%s) only begins a reading', async (name) => {
    await begin()
    await wait(ANSWER_MS + CHECK_MS)
    // The main process has done it by now, and what follows is newer.
    if (name === 'success' || name === 'a lost receipt') replace()
    app.library.request([KEY, OTHER], true)
    await wait()
    queue()
    await wait()
    app.library.setMark(workOf(OTHER), 'saved', true, 'user')
    app.notes.change(workOf(), { text: 'Typed since' })
    await wait()
    const shown = app.shell.getSnapshot().message
    expect(message()).toBe(libraryCopy.marks.saved.on)
    expect(shown).toMatchObject({ action: 'undo' })
    const before = {
      ...{ sent: library.changes().length, reads: library.states.count, find: find.count },
      changes: app.triage.getSnapshot().changes.get(V1.itemId) ?? 0
    }
    if (name.startsWith('a ')) apply.last.fail()
    else apply.last.reply(answered(name === 'success' ? 'updated' : 'conflict'))
    await wait()
    expect(library.states.count).toBeGreaterThan(before.reads)
    expect(find.count).toBeGreaterThan(before.find)
    expect(app.triage.getSnapshot().changes.get(V1.itemId)).toBe(before.changes + 1)
    // Nothing newer is covered or changed.
    expect(app.shell.getSnapshot().message).toBe(shown)
    expect(marks()).toMatchObject({ queued: true, saved: true })
    expect(app.notes.of(KEY).draft.text).toBe('Typed since')
    expect(library.changes()).toHaveLength(before.sent)
    expect(apply.count).toBe(1)
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(OTHER).saved).toBe(false)
  })
})

describe('the question before the window closes (B7)', () => {
  const isSaving = () => app.unsaved.answer().saving
  const giveUp = () => wait(ANSWER_MS + CHECK_MS)

  it.each([
    ['an answer', () => apply.last.reply(answered('unchanged'))],
    ['a failure', () => apply.last.fail()]
  ])('counts the update until %s, also after the pause', async (_name, end) => {
    expect(isSaving()).toBe(false)
    await begin()
    expect(isSaving()).toBe(true)
    await giveUp()
    expect(pause().isOn).toBe(false)
    expect(isSaving()).toBe(true)
    end()
    await wait()
    expect(isSaving()).toBe(false)
    expect(apply.count).toBe(1)
  })

  it.each([
    ['older', 0, 1],
    ['newer', 1, 0]
  ])('counts each update by itself when the %s one is answered first', async (_, one, other) => {
    await begin()
    await giveUp()
    void update()
    await wait()
    expect(apply.count).toBe(2)
    await giveUp()
    apply.calls[one]!.reply(answered('unchanged'))
    await wait()
    expect(isSaving()).toBe(true)
    apply.calls[other]!.reply(answered('unchanged'))
    await wait()
    expect(isSaving()).toBe(false)
  })
})

describe('D4: the update between three writes, in every order', () => {
  const NAMES = ['mark', 'member', 'rename'] as const
  type Name = (typeof NAMES)[number]
  const orders: Name[][] = NAMES.flatMap((first) =>
    NAMES.filter((name) => name !== first).map((second) => [
      first,
      second,
      NAMES.find((name) => name !== first && name !== second)!
    ])
  )
  /** The update begins before the press `from` and ends before the press `to`. */
  const given = orders.flatMap((order) =>
    [0, 1, 2].flatMap((from) =>
      [1, 2, 3].filter((to) => to > from).map((to) => ({ order, from, to }))
    )
  )
  const press: Record<Name, () => unknown> = {
    mark: () => queue(),
    member: () => app.library.setMember(workOf(), project, true),
    rename: () => app.library.change({ kind: 'rename-project', projectId: project.id, name: 'New' })
  }
  const stored = (): Record<Name, boolean> => ({
    mark: library.marks(KEY).queued,
    member: library.stateOf(KEY).projectIds.includes(project.id),
    rename: library.projectNames.get(project.id) === 'New'
  })

  it.each(given)('$order, from $from to $to: only what it stops is missing', async (one) => {
    const { order, from, to } = one
    const wanted = { mark: false, member: false, rename: false }
    for (const at of [0, 1, 2, 3]) {
      if (at === to) {
        replace()
        apply.last.reply(answered('updated'))
        await wait()
        // Nothing of what was pressed meanwhile is sent now.
        expect(stored()).toEqual(wanted)
      }
      if (at === from) await begin()
      const name = order[at]
      if (!name) break
      void press[name]()
      await wait()
      if (at < from || at >= to) wanted[name] = true
      expect(stored()).toEqual(wanted)
    }
    expect(library.changes()).toHaveLength(3 - (to - from))
    // The text was replaced, so only what was stored afterwards can go back: the last press.
    const isUndoable = to < order.length
    expect(app.undo.getSnapshot().available).toBe(isUndoable)
    await expect(app.undo.run()).resolves.toBe(isUndoable ? 'done' : 'none')
    expect(stored()).toEqual(isUndoable ? { ...wanted, [order.at(-1)!]: false } : wanted)
    expect(library.undo.count).toBe(isUndoable ? 1 : 0)
  })
})
