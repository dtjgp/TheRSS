import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChangeResult } from '../../../../shared/library'
import { setLanguage, textOf } from '../copy/language'
import {
  app,
  entry,
  failWrites,
  library,
  open,
  remove,
  resetNotes,
  work,
  works
} from '../paper/notes/notes.testSupport'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { SECOND } from '../today/today.testSupport'

/** LA8: what is told, and what can be taken back, has the language in which it is shown. */

const [A, B] = [work(), work(SECOND)]
const message = () => app.shell.getSnapshot().message
const shown = () => (message() ? textOf(message()!.text) : null)
const done = () => textOf(app.undo.current()!.done!)
const mark = async (at = A, name: 'saved' | 'queued' = 'saved') => {
  app.library.setMark(at, name, true, 'user')
  await flush()
}
/** The words of one message in both languages, in this order: Chinese, English, Chinese. */
const both = (read: () => string | null) =>
  (['zh', 'en', 'zh'] as const).map((language) => {
    setLanguage(language)
    return read()
  })
const project = async (name: string) => {
  const projectId = crypto.randomUUID()
  await app.library.change({ kind: 'create-project', projectId, name, first: null })
  await flush()
  return app.library.getSnapshot().projects!.find(({ id }) => id === projectId)!
}

beforeEach(async () => {
  resetNotes()
  await open(['original'])
})
afterEach(() => setLanguage('zh'))

describe('the message of a change', () => {
  it('and its undo follow the language', async () => {
    await mark()
    expect(both(shown)).toEqual(['已收藏', 'Saved', '已收藏'])
    expect(both(done)).toEqual(['已撤销：已收藏', 'Undone: Saved', '已撤销：已收藏'])
  })

  it('keeps the name that a project had', async () => {
    const edge = await project('Edge')
    expect(both(shown)).toEqual(['已新建项目 Edge', 'Project Edge created', '已新建项目 Edge'])
    app.library.setMember(A, edge, true)
    await flush()
    expect(both(shown)).toEqual(['已加入 Edge', 'Added to Edge', '已加入 Edge'])
    const kept = message()!
    await app.library.change({ kind: 'rename-project', projectId: edge.id, name: 'Radio' })
    await flush()
    // The old message can still be on screen, and it says what was done then.
    expect(textOf(kept.text)).toBe('已加入 Edge')
  })

  it('that was refused follows the language', async () => {
    library.change.auto = () => refuse()
    library.states.auto = refuse
    library.work.auto = refuse
    await mark()
    await flush()
    expect(both(shown)[1]).toBe('Can’t confirm that this was saved. Reload to check.')
  })

  it('that is not stored follows the language', async () => {
    failWrites()
    await mark()
    expect(both(shown)).toEqual([
      ...['没有保存。请重试。', 'Not saved. Try again.', '没有保存。请重试。']
    ])
  })
})

describe('an undo', () => {
  it('that failed follows the language', async () => {
    await mark()
    library.undo.auto = () => library.reply({ result: 'failed', problem: 'busy' } as ChangeResult)
    await app.undo.run()
    expect(both(shown)[1]).toBe('Not undone. Try again.')
  })

  it.each(['zh', 'en'] as const)(
    'covers the message of a saved note, but not the end of another mark (%s)',
    async (language) => {
      setLanguage(language)
      await mark()
      // The note of another work was sent before the undo and is stored while that is on its way.
      library.change.auto = null
      app.notes.change(B, { text: 'other' })
      const saving = app.notes.saveDraft(B)
      await flush()
      library.undo.auto = null
      const running = app.undo.run()
      const note = library.change.last
      note.reply(library.commit(note.args))
      await saving
      expect(shown()).toBe(language === 'en' ? 'Saved' : '已保存')
      library.undo.last.reply(library.takeBack(library.undo.last.args))
      await running
      expect(shown()).toBe(language === 'en' ? 'Undone: Saved' : '已撤销：已收藏')
    }
  )

  it('does not cover another message with the same English words', async () => {
    setLanguage('en')
    await mark()
    const action = app.shell.beginAction()
    library.undo.auto = null
    const running = app.undo.run()
    // “Saved” of a star that has no undo is not the message of a note.
    app.shell.notify({ text: () => 'Saved' }, action)
    const other = message()
    library.undo.last.reply(library.takeBack(library.undo.last.args))
    await running
    expect(message()).toBe(other)
  })
})

describe('the unsaved text of a paper', () => {
  it('says beside the field in the language of the moment what became of it', async () => {
    failWrites()
    app.notes.change(A, { text: 'new' })
    library.change.auto = null
    const saving = app.notes.saveDraft(A)
    await flush()
    // Something newer has the message bar.
    app.shell.notify({ text: () => 'Something newer' })
    library.change.last.reply(library.reply({ result: 'failed', problem: 'storage' } as const))
    await saving
    expect(both(() => textOf(entry().problem!.text))).toEqual([
      ...['没有保存。请重试。', 'Not saved. Try again.', '没有保存。请重试。']
    ])
  })

  it('tells a deleted note in both languages', async () => {
    works()
    await remove(0)
    await flush()
    expect(both(shown)).toEqual(['已删除摘记', 'Note deleted', '已删除摘记'])
  })
})

it('names the ways to make an analysis in the language of the moment', async () => {
  app.runners.refresh()
  await flush()
  const { runners } = app.runners.getSnapshot()
  expect(both(() => runners.map(({ name }) => name).join(', '))[1]).toBe(
    'Model service, Local Claude Code, Local Codex'
  )
  expect(both(() => runners[0]!.detail)[1]).not.toMatch(/\p{Script=Han}/u)
  expect(app.runners.getSnapshot().runners).toBe(runners)
})
