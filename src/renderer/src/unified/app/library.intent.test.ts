import { beforeEach, describe, expect, it } from 'vitest'
import { libraryCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { FakeLibrary } from './fakeLibrary.testSupport'
import { PAPER, setupLibrary, type LibrarySetup } from './library.testSupport'

/**
 * The last choice of the user after a write that did not go well. It is sent again when it equals
 * the old confirmed value, because that value proves nothing then. Only a state that was read
 * afterwards proves that there is nothing left to send.
 */

let library: FakeLibrary
let app: LibrarySetup
const values = () => library.changes().map((change) => 'value' in change && change.value)
const works = () => {
  library.change.auto = (change) => library.commit(change)
}
/** Saves the paper and takes it back at once; the first write is on its way. */
const changeMind = () => {
  library.change.auto = null
  app.mark('saved', true)
  app.mark('saved', false)
  works()
}

beforeEach(async () => {
  library = new FakeLibrary()
  app = setupLibrary(library)
  app.store.request([PAPER])
  await flush()
})

describe('T01: after a certain failure', () => {
  it('sends the last choice, also when it equals the confirmed value', async () => {
    changeMind()
    library.change.last.reply(library.reply({ result: 'failed', problem: 'busy' }))
    await flush()
    expect(values()).toEqual([true, false])
    expect(app.marks()!.saved).toBe(false)
  })

  it('sends a choice that is made after it, also when it equals the confirmed value', async () => {
    library.change.auto = () => library.reply({ result: 'failed', problem: 'storage' })
    app.mark('saved', true)
    await flush()
    expect(app.texts()).toEqual([libraryCopy.notSaved])
    works()
    app.mark('saved', false)
    await flush()
    expect(values()).toEqual([true, false])
    // The answer confirms the value, so there is nothing left to send.
    app.mark('saved', false)
    await flush()
    expect(library.change.count).toBe(2)
  })

  it('does not send it when the value was read again since', async () => {
    library.change.auto = () => library.reply({ result: 'failed', problem: 'storage' })
    app.mark('saved', true)
    await flush()
    app.store.request([PAPER], true)
    await flush()
    works()
    app.mark('saved', false)
    await flush()
    expect(values()).toEqual([true])
  })
})

describe('T01: after a lost receipt', () => {
  it('sends nothing when the state that was read has the last choice', async () => {
    changeMind()
    library.change.last.fail()
    await flush()
    expect(values()).toEqual([true])
    expect(app.marks()!.saved).toBe(false)
    expect(library.marks(PAPER).saved).toBe(false)
    expect(app.texts()).toEqual([])
  })

  it('sends the last choice when the state that was read has another value', async () => {
    changeMind()
    library.commit(library.change.last.args)
    library.change.last.fail()
    await flush()
    expect(values()).toEqual([true, false])
    expect(library.marks(PAPER).saved).toBe(false)
  })

  it('sends it when another process changed the value meanwhile', async () => {
    changeMind()
    library.states.auto = null
    library.change.last.fail()
    await flush()
    // The write never arrived, but somebody else saved the paper.
    library.changeOutside(() => library.put(PAPER, { marks: { saved: true } }))
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    library.states.last.reply(library.reply([library.stateOf(PAPER)]))
    await flush()
    expect(values()).toEqual([true, false])
    expect(library.marks(PAPER).saved).toBe(false)
    expect(app.marks()!.saved).toBe(false)
  })

  it('sends nothing and knows nothing while the state cannot be read', async () => {
    changeMind()
    library.states.auto = refuse
    library.change.last.fail()
    await flush()
    expect(values()).toEqual([true])
    expect(app.state()).toBeUndefined()
    expect(app.texts()).toEqual([libraryCopy.unknown])
    expect(app.store.getSnapshot().unread).toBe(true)
  })
})
