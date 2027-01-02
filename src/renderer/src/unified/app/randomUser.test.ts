import { beforeEach, describe, expect, it } from 'vitest'
import type { ChangeResult, LibraryChange, Reply } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { arxivKey } from './fakeLibrary.testSupport'
import { RandomUser, type Facts, type Press } from './randomUser.testSupport'

/**
 * What the model of the random tests demands, and what it must not demand. A page that takes the button of a change
 * away without a reason must not pass, so only the one good reason may end the demand: something
 * that was pressed later is told, although it was stored earlier (M3_CONTRACT.md, section 3.1).
 */

const [FIRST, SECOND, THIRD] = ['2612.00001', '2612.00002', '2612.00003'].map(arxivKey) as [
  ReturnType<typeof arxivKey>,
  ReturnType<typeof arxivKey>,
  ReturnType<typeof arxivKey>
]
const origin = { kind: 'work' } as const
const { marks, noteSaved, notSaved, refused } = libraryCopy
const mark = (key: typeof FIRST, name: 'saved' | 'queued'): LibraryChange => ({
  ...{ kind: 'mark', by: 'user', mark: name, key, origin, value: true }
})
const note = (key: typeof FIRST): LibraryChange => ({
  ...{ kind: 'add-note', key, origin, noteId: 'note', text: 'My note' }
})

let user: RandomUser
const ends = (press: Press, seq: number, value: Partial<ChangeResult>) =>
  user.hearsEnd(press, { seq, value } as Reply<ChangeResult>, true)
const isStored = (press: Press, seq: number, changeId: string | null) => {
  press.isStored = true
  ends(press, seq, { result: 'done', changeId })
}
const NOTHING = /a message of nothing/u
const demandsUndo = () => expect(() => user.checkUndo(null)).toThrow(/can be taken back/u)

beforeEach(() => {
  user = new RandomUser()
})

describe('the undo of the last stored change is still demanded', () => {
  beforeEach(() => {
    const first = user.press(mark(FIRST, 'queued'))
    isStored(first, 5, 'first')
    user.told(marks.queued.on, 'first')
    user.checkUndo('first')
    demandsUndo()
  })

  it('after a new note, which has no undo of its own', () => {
    isStored(user.press(note(FIRST)), 6, null)
    user.told(noteSaved, null)
    user.checkUndo('first')
    demandsUndo()
  })

  it.each([
    ['failure', { result: 'failed', problem: 'busy' }, notSaved],
    ['refusal', { result: 'refused', reason: 'conflict' }, refused.conflict]
  ] as const)('after the %s of a later press', (_name, value, text) => {
    ends(user.press(mark(SECOND, 'saved')), 6, value)
    user.told(text, null)
    user.checkUndo('first')
    demandsUndo()
  })

  it('after a later press that was stored first, until the user is told', () => {
    const later = user.press(mark(SECOND, 'saved'))
    isStored(later, 4, 'later')
    demandsUndo()
    user.told(marks.saved.on, null)
    user.checkUndo(null)
    expect(() => user.checkUndo('first')).toThrow(/gone/u)
  })
})

it('a later press that was stored first is known also when an earlier one has the same words', () => {
  const [first, second] = [user.press(mark(FIRST, 'saved')), user.press(mark(SECOND, 'saved'))]
  isStored(first, 5, 'first')
  user.told(marks.saved.on, 'first')
  isStored(second, 4, 'second')
  user.told(marks.saved.on, null)
  user.checkUndo(null)
})

it('its message ends the undo that is on its way, also when that one has the same words', () => {
  const [first, second] = [user.press(mark(FIRST, 'saved')), user.press(mark(SECOND, 'saved'))]
  isStored(first, 5, 'first')
  user.told(marks.saved.on, 'first')
  user.pressUndo('first')
  isStored(second, 4, 'second')
  expect(user.isVoid('first')).toBe(false)
  // The words of the first one were on screen with its own button, so these are not about it.
  user.told(marks.saved.on, null)
  expect(user.isVoid('first')).toBe(true)
})

it('an earlier press that was stored first takes no undo away', () => {
  const [first, second] = [user.press(mark(FIRST, 'saved')), user.press(mark(SECOND, 'queued'))]
  const third = user.press(mark(THIRD, 'saved'))
  isStored(second, 5, 'second')
  user.told(marks.queued.on, 'second')
  isStored(first, 4, 'first')
  demandsUndo()
  ends(third, 6, { result: 'failed', problem: 'busy' })
  user.told(notSaved, null)
  demandsUndo()
})

describe('a new choice in the place of one that can be gone', () => {
  const edit: LibraryChange = {
    ...{ kind: 'edit-note', key: FIRST, noteId: 'note', expected: 'Old', text: 'New' }
  }
  const queue = (value: boolean): LibraryChange => ({
    ...{ kind: 'mark', by: 'user', mark: 'queued', key: FIRST, origin, value }
  })
  /** The library has this, and the page has read all of it. */
  const has = (queued: boolean) => {
    const work = { marks: { saved: false, queued, read: false, dismissed: false } }
    const facts: Facts = {
      works: new Map([[FIRST, { ...work, projects: [], notes: [{ id: 'note', text: 'Old' }] }]]),
      names: new Map()
    }
    user.past.push(facts)
    const status = { phase: 'ready', outside: 0 }
    const about = [`state ${FIRST}`, `notes ${FIRST}`]
    user.hears({ reply: { seq: 1, status, value: null } as never, began: user.tick(), about })
  }
  const NOT_SENT = /not sent without a reason/u

  // The page leaves out what is stored already, so the next choice comes after the edit.
  it('may be sent after what was pressed between the two', () => {
    has(false)
    user.press(queue(true))
    user.press(queue(false))
    const changed = user.press(edit)
    const last = user.press(queue(true))
    expect(user.sends(edit)).toBe(changed)
    isStored(changed, 2, null)
    expect(user.sends(queue(true))).toBe(last)
  })

  it('must still be sent in the end', () => {
    has(false)
    user.press(queue(false))
    const changed = user.press(edit)
    user.press(queue(true))
    user.sends(edit)
    isStored(changed, 2, null)
    expect(() => user.isIdle(FIRST)).toThrow(NOT_SENT)
  })

  it('comes before what was pressed after it', () => {
    has(false)
    user.press(queue(false))
    user.press(queue(true))
    user.press(edit)
    expect(() => user.sends(edit)).toThrow(NOT_SENT)
  })

  it('keeps its place behind a choice that was not sent yet', () => {
    has(false)
    const first = user.press(mark(FIRST, 'saved'))
    user.press(queue(false))
    user.press(edit)
    user.press(queue(true))
    user.sends(mark(FIRST, 'saved'))
    isStored(first, 2, 'first')
    expect(() => user.sends(edit)).toThrow(NOT_SENT)
  })

  it('keeps the place while an earlier write is on its way', () => {
    has(false)
    const first = user.press(mark(FIRST, 'saved'))
    user.sends(mark(FIRST, 'saved'))
    user.press(queue(false))
    user.press(edit)
    user.press(queue(true))
    isStored(first, 2, 'first')
    expect(() => user.sends(edit)).toThrow(NOT_SENT)
  })
})

it('a creation that is sent again and changes nothing has no message', () => {
  const create: LibraryChange = {
    ...{ kind: 'create-project', projectId: 'project', name: 'Old', first: null }
  }
  const isCalled = (...name: string[]) =>
    user.past.push({ works: new Map(), names: new Map(name.map((it) => ['project', it])) })
  isCalled()
  const first = user.press(create)
  user.sends(create)
  first.isStored = true
  isCalled('Old')
  user.hearsNoEnd(first)
  user.told(libraryCopy.unknown, null)
  isCalled('New')
  const again = user.press(create)
  user.sends(create)
  isStored(again, 5, null)
  for (const name of ['Old', 'New'])
    expect(() => user.told(libraryCopy.projectCreated(name), null)).toThrow(NOTHING)
  // Another process deleted it, and that is news.
  isCalled()
  user.told(libraryCopy.deletedLater, null)
})

it('a creation without a receipt names the project as it is called now', () => {
  const create: LibraryChange = {
    ...{ kind: 'create-project', projectId: 'project', name: 'Old', first: null }
  }
  const isCalled = (name: string) =>
    user.past.push({ works: new Map(), names: new Map([['project', name]]) })
  user.past.push({ works: new Map(), names: new Map() })
  const press = user.press(create)
  user.sends(create)
  press.isStored = true
  isCalled('New')
  user.hearsNoEnd(press)
  expect(() => user.told(libraryCopy.projectCreated('Other'), null)).toThrow(NOTHING)
  user.told(libraryCopy.projectCreated('New'), null)
})
