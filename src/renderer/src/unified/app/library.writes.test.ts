import { beforeEach, describe, expect, it } from 'vitest'
import type { Project, WorkKey, WorkMark, WorkOrigin } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { FakeLibrary } from './fakeLibrary.testSupport'
import { OTHER, PAPER, setupLibrary, workRef, type LibrarySetup } from './library.testSupport'

let library: FakeLibrary
let project: Project
let second: Project
let app: LibrarySetup

beforeEach(() => {
  library = new FakeLibrary()
  project = library.putProject('Edge')
  second = library.putProject('Wireless')
  app = setupLibrary(library)
})

interface Row {
  readonly name: string
  /** What the user chooses first. The stored value is the opposite. */
  readonly value: boolean
  readonly set: (value: boolean, key?: WorkKey) => void
  readonly stored: (key?: WorkKey) => boolean
  readonly shown: (key?: WorkKey) => boolean | undefined
  readonly text: (value: boolean) => string
}
const markRow = (name: string, mark: WorkMark, value: boolean): Row => ({
  name,
  value,
  set: (next, key = PAPER) => app.mark(mark, next, key),
  stored: (key = PAPER) => library.marks(key)[mark],
  shown: (key = PAPER) => app.marks(key)?.[mark],
  text: (next) => libraryCopy.marks[mark][next ? 'on' : 'off']
})
const ROWS: readonly Row[] = [
  markRow('W1', 'saved', true),
  markRow('W2', 'queued', true),
  markRow('W3', 'read', true),
  markRow('W4', 'dismissed', true),
  markRow('W5', 'dismissed', false),
  {
    name: 'W6',
    value: true,
    set: (next, key = PAPER) => app.store.setMember(workRef(key), project, next),
    stored: (key = PAPER) => library.stateOf(key).projectIds.includes(project.id),
    shown: (key = PAPER) => app.state(key)?.projectIds.includes(project.id),
    text: (next) => libraryCopy.member(project.name, next)
  }
]

describe.each(ROWS)('$name', (row) => {
  const { value } = row
  beforeEach(async () => {
    for (const key of [PAPER, OTHER]) {
      library.put(key, { marks: { dismissed: row.name === 'W5' } })
      app.store.request([key])
    }
    await flush()
    expect(row.shown()).toBe(!value)
  })

  it(`${row.name}-ok: shows the value at once and stores it once`, async () => {
    library.change.auto = null
    row.set(value)
    expect(row.shown()).toBe(value)
    expect(app.messages).toEqual([])
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect(row.shown()).toBe(value)
    expect(row.stored()).toBe(value)
    expect(library.change.count).toBe(1)
    expect(app.messages).toEqual([{ text: row.text(value), action: 'undo' }])
    row.set(value)
    await flush()
    expect(library.change.count).toBe(1)
  })

  it.each(['busy', 'storage'] as const)(
    `${row.name}-fail: goes back to the confirmed value (%s)`,
    async (problem) => {
      library.change.auto = () => library.reply({ result: 'failed', problem })
      row.set(value)
      await flush()
      expect(row.shown()).toBe(!value)
      expect(app.messages).toEqual([{ text: libraryCopy.notSaved }])
      expect(app.undo.getSnapshot().available).toBe(false)
      expect(library.states.count).toBe(1)
      library.change.auto = (change) => library.commit(change)
      row.set(value)
      await flush()
      expect(row.stored()).toBe(value)
    }
  )

  it(`${row.name}-lost: reads the state before it says what happened`, async () => {
    library.change.auto = (change) => {
      library.commit(change)
      return refuse()
    }
    library.states.auto = null
    row.set(value)
    await flush()
    expect(app.messages).toEqual([])
    expect(row.shown()).toBe(value)
    library.states.last.reply(library.reply([library.stateOf(PAPER)]))
    await flush()
    // The stored write counts as done, but its number for the undo is lost.
    expect(app.messages).toEqual([{ text: row.text(value) }])
    expect(app.undo.getSnapshot().available).toBe(false)
    expect(row.shown()).toBe(value)
  })

  it(`${row.name}-lost: shows the old value when nothing was stored`, async () => {
    library.change.auto = refuse
    row.set(value)
    await flush()
    expect(row.shown()).toBe(!value)
    expect(app.messages).toEqual([{ text: libraryCopy.notSaved }])
    expect(library.change.count).toBe(1)
  })

  it(`${row.name}-again: stores the last choice and never sends those between`, async () => {
    library.change.auto = null
    for (const next of [value, !value, value, !value]) row.set(next)
    expect(row.shown()).toBe(!value)
    expect(library.change.count).toBe(1)
    library.change.auto = (change) => library.commit(change)
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect(library.change.count).toBe(2)
    expect(row.stored()).toBe(!value)
    expect(row.shown()).toBe(!value)
  })

  it(`${row.name}-again: works do not wait for each other`, async () => {
    library.change.auto = null
    row.set(value)
    row.set(value, OTHER)
    expect(library.change.count).toBe(2)
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect([row.stored(), row.stored(OTHER)]).toEqual([!value, value])
    expect(row.shown()).toBe(value)
  })

  it(`${row.name}-undo: takes back only this change`, async () => {
    row.set(value)
    await flush()
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.undo.count).toBe(1)
    expect(row.stored()).toBe(!value)
    expect(row.shown()).toBe(!value)
    await expect(app.undo.run()).resolves.toBe('none')
  })

  it(`${row.name}-undo: says when something newer was changed`, async () => {
    row.set(value)
    await flush()
    library.changeOutside()
    await expect(app.undo.run()).resolves.toBe('stale')
    expect(row.shown()).toBe(value)
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it(`${row.name}-undo: stays after an error and asks again after a lost reply`, async () => {
    row.set(value)
    await flush()
    library.undo.auto = () => library.reply({ result: 'failed', problem: 'storage' })
    await expect(app.undo.run()).resolves.toBe('retry')
    expect(app.undo.getSnapshot().available).toBe(true)
    library.undo.auto = (id) => {
      const reply = library.takeBack(id)
      if (library.undo.count === 2) return refuse()
      return reply
    }
    await expect(app.undo.run()).resolves.toBe('done')
    const ids = library.undo.calls.map(({ args }) => args)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(1)
    expect(row.shown()).toBe(!value)
  })
})

it('W6-away: a receipt that comes when another work is used changes only its own', async () => {
  app.store.request([PAPER, OTHER])
  await flush()
  library.change.auto = null
  app.store.setMember(workRef(), project, true)
  const held = library.change.last
  library.change.auto = (change) => library.commit(change)
  app.store.setMember(workRef(OTHER), second, true)
  await flush()
  expect(app.state(OTHER)!.projectIds).toEqual([second.id])
  held.reply(library.commit(held.args))
  await flush()
  expect([app.state()!.projectIds, app.state(OTHER)!.projectIds]).toEqual([
    [project.id],
    [second.id]
  ])
  // The late receipt does not cover the message of the newer action. The main process keeps only the
  // undo of the change that it stored last, so the button of that message would not work.
  expect(app.texts()).toEqual([libraryCopy.member(second.name, true)])
  await expect(app.undo.run()).resolves.toBe('none')
  expect(library.undo.count).toBe(0)
})

describe('one work', () => {
  beforeEach(async () => {
    app.store.request([PAPER, OTHER])
    await flush()
  })
  const finish = async () => {
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
  }

  it('does not let one mark replace another and sends them in order', async () => {
    library.change.auto = null
    app.mark('read', true)
    app.mark('saved', true)
    app.mark('queued', true)
    app.store.setMember(workRef(), project, true)
    app.store.setMember(workRef(), second, true)
    expect(app.state()).toMatchObject({
      marks: { saved: true, queued: true, read: true },
      projectIds: [project.id, second.id]
    })
    for (let sent = 1; sent < 5; sent++) {
      expect(library.change.count).toBe(sent)
      await finish()
    }
    await finish()
    expect(library.stateOf(PAPER)).toMatchObject({
      marks: { saved: true, queued: true, read: true, dismissed: false },
      projectIds: [project.id, second.id]
    })
  })

  it('goes on with the next mark after a failure', async () => {
    library.change.auto = null
    app.mark('saved', true)
    app.mark('queued', true)
    library.change.last.reply(library.reply({ result: 'failed', problem: 'busy' }))
    await flush()
    await finish()
    expect(app.marks()).toMatchObject({ saved: false, queued: true })
    expect(app.texts()).toEqual([libraryCopy.notSaved, libraryCopy.marks.queued.on])
  })

  it('sends the last choice after a lost reply, and only if it is another value', async () => {
    library.change.auto = null
    app.mark('saved', true)
    app.mark('saved', false)
    library.commit(library.change.last.args)
    library.change.last.fail()
    await flush()
    expect(library.changes()).toMatchObject([{ value: true }, { value: false }])
    await finish()
    expect(library.marks(PAPER).saved).toBe(false)
    app.mark('saved', true)
    app.mark('saved', false)
    library.change.last.fail()
    await flush()
    expect(library.change.count).toBe(3)
    expect(app.marks()!.saved).toBe(false)
    // The newer choice explains itself.
    expect(app.texts()).not.toContain(libraryCopy.notSaved)
  })

  it('shows nothing as known when the state cannot be read after a lost reply', async () => {
    library.change.auto = refuse
    library.states.auto = refuse
    app.mark('saved', true)
    app.mark('queued', true)
    await flush()
    expect(app.state()).toBeUndefined()
    expect(app.store.getSnapshot().unread).toBe(true)
    expect(app.texts()).toEqual([libraryCopy.unknown])
    expect(library.change.count).toBe(1)
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    app.store.retry()
    await flush()
    expect(app.marks()).toMatchObject({ saved: false, queued: false })
    expect(app.store.getSnapshot().unread).toBe(false)
  })

  it('refuses other marks while it is dismissed and does not send them', async () => {
    app.mark('dismissed', true)
    app.mark('saved', true)
    app.store.setMember(workRef(), project, true)
    await flush()
    expect(library.change.count).toBe(1)
    expect(app.texts()).toEqual([
      libraryCopy.refused.dismissed,
      libraryCopy.refused.dismissed,
      libraryCopy.marks.dismissed.on
    ])
    app.mark('read', true)
    await flush()
    expect(library.marks(PAPER)).toMatchObject({ dismissed: true, read: true })
  })

  it('keeps the order of a restore, another mark and a new dismissal', async () => {
    app.mark('dismissed', true)
    await flush()
    library.change.auto = null
    app.mark('read', true)
    app.mark('dismissed', false)
    app.mark('saved', true)
    app.mark('dismissed', true)
    for (let step = 0; step < 4; step++) await finish()
    expect(library.changes().slice(1)).toMatchObject([
      { mark: 'read', value: true },
      { mark: 'dismissed', value: false },
      { mark: 'saved', value: true },
      { mark: 'dismissed', value: true }
    ])
    expect(library.marks(PAPER)).toMatchObject({ dismissed: true, saved: true })
    expect(app.texts()).not.toContain(libraryCopy.refused.dismissed)
  })

  it.each([
    ['dismissed', libraryCopy.refused.dismissed],
    ['missing', libraryCopy.refused.missingWork],
    ['limit', libraryCopy.refused.projectLimit]
  ] as const)('explains the refusal “%s” and shows the returned state', async (reason, text) => {
    library.change.auto = () => {
      library.put(PAPER, { marks: { queued: true } })
      return library.reply({
        ...{ result: 'refused', reason, notes: null },
        ...{ works: [library.stateOf(PAPER)], projects: library.projectList() }
      })
    }
    app.store.setMember(workRef(), project, true)
    await flush()
    expect(app.texts()).toEqual([text])
    expect(app.state()).toMatchObject({ marks: { queued: true }, projectIds: [] })
  })

  it('names the reason when a report or a project is gone', async () => {
    library.change.auto = () =>
      library.reply({
        ...{ result: 'refused', reason: 'missing', notes: null },
        ...{ works: [library.stateOf(PAPER)], projects: [] }
      })
    app.store.setMember(workRef(), project, true)
    await flush()
    const origin: WorkOrigin = {
      kind: 'report',
      ticket: `1.${'a'.repeat(64)}`,
      arxivId: '2612.24109',
      report: 'daily',
      date: '2026-12-27'
    }
    app.store.setMark({ ...workRef(), origin }, 'saved', true, 'user')
    await flush()
    expect(app.texts()).toEqual([
      libraryCopy.refused.missingProject,
      libraryCopy.refused.missingReport
    ])
  })

  it('says nothing when the value was stored already', async () => {
    library.put(PAPER, { marks: { saved: true } })
    app.mark('saved', true)
    await flush()
    expect(app.messages).toEqual([])
    expect(app.marks()!.saved).toBe(true)
  })

  it('ignores a choice while the state is unknown', async () => {
    library.states.auto = null
    const unknown = 'arxiv:2612.00001' as WorkKey
    app.store.request([unknown])
    app.mark('saved', true, unknown)
    await flush()
    expect(library.change.count).toBe(0)
    expect(app.marks(unknown)).toBeUndefined()
  })
})

describe('reading a paper by opening it', () => {
  const open = () => app.store.setMark(workRef(), 'read', true, 'opening')
  beforeEach(async () => {
    app.store.request([PAPER])
    await flush()
  })

  it('has no message and no undo, and does not take the place of an undo', async () => {
    app.mark('saved', true)
    await flush()
    open()
    await flush()
    expect(library.changes()[1]).toMatchObject({ mark: 'read', by: 'opening' })
    expect(app.marks()!.read).toBe(true)
    expect(app.messages).toHaveLength(1)
    await expect(app.undo.run()).resolves.toBe('done')
    expect(app.marks()).toMatchObject({ saved: false, read: true })
  })

  it('is sent before a later “unread” of the user, which then decides', async () => {
    library.change.auto = null
    open()
    app.mark('read', false)
    expect(app.marks()!.read).toBe(false)
    library.change.auto = (change) => library.commit(change)
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect(library.changes()).toMatchObject([
      { value: true, by: 'opening' },
      { value: false, by: 'user' }
    ])
    expect(library.marks(PAPER).read).toBe(false)
  })

  it('does not replace a choice of the user that is not stored yet', async () => {
    library.put(PAPER, { marks: { read: true } })
    app.store.request([PAPER], true)
    await flush()
    library.change.auto = null
    app.mark('queued', true)
    app.mark('read', false)
    open()
    library.change.auto = (change) => library.commit(change)
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect(library.change.count).toBe(2)
    expect(app.marks()).toMatchObject({ queued: true, read: false })
  })

  it('says nothing when it fails', async () => {
    library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
    open()
    await flush()
    expect(app.messages).toEqual([])
    expect(app.marks()!.read).toBe(false)
  })
})
