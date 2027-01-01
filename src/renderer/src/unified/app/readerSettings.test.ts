import { describe, expect, it } from 'vitest'
import { textOf, type LiveText } from '../copy/language'
import { settingStateCopy } from '../copy/settings'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import {
  config,
  edition,
  FIRST,
  note,
  OTHER_SCOPE,
  replacedConfig,
  report,
  SCOPE,
  SECOND,
  settings
} from '../today/today.testSupport'
import { createTodayController } from '../today/todayController'
import { createReaderSettings } from './readerSettings'
import { createSettingWrites } from './settingWrites'

type Kind = 'daily' | 'weekly'
const WIKI = '/synthetic/wiki'

/** The settings and the report page on one source, like in the application. */
async function setup({ withToday = true, kind = 'daily' as Kind } = {}) {
  const reader = new FakeReader()
  const main = { settings: settings(), scope: SCOPE as string, wiki: WIKI }
  const answer = () => {
    const { root } = main.settings
    return config({
      ...{ settings: main.settings, sourceScope: main.scope, effectiveRoot: root ?? main.wiki },
      origin: root === null ? 'wiki-custom' : 'reader-custom'
    })
  }
  reader.config.auto = answer
  reader.save.auto = (next) => {
    if (next.root !== main.settings.root) main.scope = OTHER_SCOPE
    main.settings = next
    return answer()
  }
  reader.report.auto = () => report(edition({ kind }), { sourceScope: main.scope })
  const writes = createSettingWrites()
  const store = createReaderSettings(reader.source, writes)
  const today = createTodayController({ ...reader.deps, kind })
  if (withToday) today.start()
  await flush()
  return {
    ...{ reader, main, store, today, writes },
    phase: () => today.getSnapshot().view.phase,
    state: () => writes.of('reader'),
    shown: () => store.getSnapshot().config?.settings
  }
}

describe('the settings of the reports (R1)', () => {
  it('are shown at once when the report page knows them, and then read again', async () => {
    const { reader, store, main, shown } = await setup()
    expect(store.getSnapshot()).toEqual({ phase: 'loading', config: null })
    main.settings = settings({ weekly: false })
    const close = store.open()
    expect(shown()?.weekly).toBe(true)
    await flush()
    expect(shown()?.weekly).toBe(false)
    expect(reader.config.count).toBe(2)
    close()
    store.recheck()
    await flush()
    expect(store.getSnapshot().phase).toBe('ready')
  })

  it('are read without any report page, too', async () => {
    const { reader, store } = await setup({ withToday: false })
    store.open()
    await flush()
    expect(store.getSnapshot().phase).toBe('ready')
    expect(reader.config.count).toBe(1)
  })

  it('keep the last values when they cannot be read', async () => {
    const { reader, store, shown } = await setup()
    store.open()
    await flush()
    reader.config.auto = refuse
    store.recheck()
    await flush()
    expect(store.getSnapshot().phase).toBe('failed')
    expect(shown()?.daily).toBe(true)
  })

  it('change the report page at the same time, also with another folder', async () => {
    const { reader, store, state, phase, shown } = await setup()
    store.open()
    await flush()
    expect(phase()).toBe('edition')
    await store.save('daily', { daily: false })
    await flush()
    expect([phase(), state().phase, shown()?.daily]).toEqual(['setup', 'saved', false])
    await store.save('daily', { daily: true })
    await flush()
    expect(phase()).toBe('edition')
    const reports = reader.report.count
    await store.save('root', { root: '/other/reports' })
    await flush()
    // The user chose the folder here, so the page does not ask again.
    expect(phase()).toBe('edition')
    expect(reader.report.count).toBe(reports + 1)
  })

  it('go on with a save after the page was closed', async () => {
    const { reader, store, state, phase } = await setup()
    const close = store.open()
    await flush()
    const { auto } = reader.save
    reader.save.auto = null
    void store.save('root', { root: '/other/reports' })
    await flush()
    close()
    expect(state().phase).toBe('saving')
    expect(reader.source.writing).toBe(true)
    reader.save.last.reply(await auto!(reader.save.last.args))
    await flush()
    expect([state().phase, phase(), reader.source.writing]).toEqual(['saved', 'edition', false])
  })

  it('are read again when a save has no certain result', async () => {
    const { reader, store, main, state, shown } = await setup()
    store.open()
    await flush()
    reader.save.auto = (next) => {
      main.settings = next
      return refuse()
    }
    await store.save('weekly', { weekly: false })
    expect(state()).toEqual({ phase: 'unknown', item: 'weekly' })
    expect(shown()?.weekly).toBe(false)
    reader.save.auto = refuse
    const saving = store.save('daily', { daily: false })
    await Promise.resolve()
    reader.config.auto = refuse
    await saving
    expect(state().phase).toBe('unread')
  })

  describe.each(['daily', 'weekly'] as const)('and an open paper of a %s report', (kind) => {
    async function openPaper() {
      const app = await setup({ kind })
      const { reader, main, store, today } = app
      const answer = ({ arxivId }: { arxivId?: string | undefined }) => {
        const isLinked = main.settings.linkNotes
        const shown = note(FIRST, isLinked ? {} : { status: 'disabled', body: '', level: null })
        return report(edition({ kind, ...(arxivId ? { note: shown } : {}) }))
      }
      reader.report.auto = answer
      store.open()
      await flush()
      today.openPaper(FIRST)
      await flush()
      const paper = () => today.getSnapshot().paper
      const noteStatus = () => {
        const shown = paper()
        return shown.phase === 'open' ? shown.note?.status : shown.phase
      }
      return { ...app, answer, noteStatus }
    }

    it.each([
      ['with an answer', false],
      ['without an answer', true]
    ])('show no note after a save that turned the notes off, %s', async (_, isLost) => {
      const { reader, main, store, state, answer, noteStatus } = await openPaper()
      expect(noteStatus()).toBe('available')
      if (isLost)
        reader.save.auto = (next) => {
          main.settings = next
          return refuse()
        }
      // The old note is gone before the new text arrives.
      reader.report.auto = null
      await store.save('linkNotes', { linkNotes: false })
      await flush()
      expect(noteStatus()).toBe('loading')
      reader.report.auto = answer
      reader.report.last.reply(answer(reader.report.last.args))
      await flush()
      expect(noteStatus()).toBe('disabled')
      expect(state().phase).toBe(isLost ? 'unknown' : 'saved')
      expect(reader.save.count).toBe(1)
    })

    it('know a choice for Obsidian that another process made, from the next paper', async () => {
      const { reader, today, answer } = await openPaper()
      const isOn = () => today.getSnapshot().detail?.obsidianEnabled
      expect(isOn()).toBe(false)
      // The settings of this page are older than this answer.
      reader.report.auto = (request) => ({ ...answer(request), obsidianEnabled: true })
      today.closePaper()
      today.openPaper(FIRST)
      await flush()
      expect(isOn()).toBe(true)
    })

    it('do not take the choice for Obsidian from an answer that is older than it', async () => {
      const { reader, main, store, today, answer } = await openPaper()
      today.closePaper()
      reader.report.auto = null
      today.openPaper(FIRST)
      const old = reader.report.last
      main.settings = settings({ obsidian: true })
      const now = (request: typeof old.args) => ({ ...answer(request), obsidianEnabled: true })
      reader.report.auto = now
      store.recheck()
      await flush()
      old.reply(answer(old.args))
      await flush()
      expect(today.getSnapshot()).toMatchObject({
        paper: { phase: 'open' },
        detail: { obsidianEnabled: true }
      })
    })

    it('use no answer that was asked for with the old settings', async () => {
      const { reader, main, store, today, answer, noteStatus } = await openPaper()
      today.closePaper()
      reader.report.auto = null
      today.openPaper(FIRST)
      await flush()
      const old = reader.report.last
      const oldAnswer = answer(old.args)
      main.settings = settings({ linkNotes: false })
      store.recheck()
      await flush()
      old.reply(oldAnswer)
      await flush()
      expect(noteStatus()).toBe('loading')
      reader.report.auto = answer
      reader.report.last.reply(answer(reader.report.last.args))
      await flush()
      expect(noteStatus()).toBe('disabled')
    })

    describe('while the list is read again and the user opens another paper', () => {
      /** The save turned the notes off, the list is on its way, and SECOND was opened after it. */
      async function openSecond() {
        const app = await openPaper()
        const { reader, main, store, today } = app
        reader.report.auto = null
        await store.save('linkNotes', { linkNotes: false })
        await flush()
        const list = reader.report.last
        expect(list.args.arxivId).toBeUndefined()
        today.openPaper(SECOND)
        await flush()
        const second = reader.report.last
        expect(second.args.arxivId).toBe(SECOND)
        const text = note(SECOND, { status: 'disabled', body: '', level: null })
        const { count } = reader.report
        const paper = () => {
          const { paper: shown } = today.getSnapshot()
          return shown.phase === 'closed' ? [shown.phase] : [shown.phase, shown.paper.arxivId]
        }
        return {
          ...{ reader, main, store, today, list, paper },
          answerSecond: () => second.reply(report(edition({ kind, note: text }))),
          again: () => reader.report.count - count
        }
      }

      it.each(['fails', 'is the same edition'])(
        'keep that paper and read it once when the older list %s after it',
        async (how) => {
          const { today, list, paper, answerSecond, again } = await openSecond()
          answerSecond()
          await flush()
          expect(paper()).toEqual(['open', SECOND])
          const { detail } = today.getSnapshot()
          if (how === 'fails') list.fail()
          else list.reply(report(edition({ kind })))
          await flush()
          expect(paper()).toEqual(['open', SECOND])
          expect(today.getSnapshot()).toMatchObject({
            ...{ view: { phase: 'edition' }, detail, notice: null, refreshing: false }
          })
          expect(again()).toBe(0)
        }
      )

      it.each(['fails', 'is the same edition'])(
        'wait for that paper when the older list %s before it',
        async (how) => {
          const { list, paper, answerSecond, again } = await openSecond()
          if (how === 'fails') list.fail()
          else list.reply(report(edition({ kind })))
          await flush()
          expect([paper(), again()]).toEqual([['loading', SECOND], 0])
          answerSecond()
          await flush()
          expect([paper(), again()]).toEqual([['open', SECOND], 0])
        }
      )

      it('read that paper again when the list is another edition', async () => {
        const { reader, list, paper, answerSecond, again } = await openSecond()
        answerSecond()
        await flush()
        list.reply(report(edition({ kind, editionToken: 'b'.repeat(64) })))
        await flush()
        expect([paper(), again()]).toEqual([['open', SECOND], 1])
        expect(reader.report.last.args.arxivId).toBe(SECOND)
      })

      it('do not keep the shown list when that paper came from another edition', async () => {
        const { reader, today, list, paper } = await openSecond()
        reader.report.last.reply(report(edition({ kind, editionToken: 'b'.repeat(64) })))
        await flush()
        expect(paper()).toEqual(['changed', SECOND])
        list.fail()
        await flush()
        expect([paper(), today.getSnapshot().view.phase]).toEqual([['closed'], 'failed'])
      })

      it('say that the paper is gone when another edition does not have it', async () => {
        const { today, list, paper, answerSecond } = await openSecond()
        answerSecond()
        await flush()
        const papers = edition({}).papers.filter(({ arxivId }) => arxivId !== SECOND)
        list.reply(report(edition({ kind, papers, editionToken: 'b'.repeat(64) })))
        await flush()
        expect([paper(), today.getSnapshot().notice?.kind]).toEqual([['closed'], 'paper-gone'])
      })

      it('read that paper again when the settings change once more', async () => {
        const app = await openSecond()
        const { reader, store, paper, answerSecond } = app
        answerSecond()
        await flush()
        await store.save('linkNotes', { linkNotes: true })
        await flush()
        expect(paper()).toEqual(['loading', SECOND])
        reader.report.last.reply(report(edition({ kind })))
        await flush()
        expect(reader.report.last.args.arxivId).toBe(SECOND)
        reader.report.last.reply(report(edition({ kind, note: note(SECOND) })))
        await flush()
        expect(app.today.getSnapshot().paper).toMatchObject({ note: { status: 'available' } })
      })
    })

    it.each([
      ['with an answer', false],
      ['without an answer', true]
    ])('keep the paper and know the new choice for Obsidian, %s', async (_name, isLost) => {
      const { reader, main, store, today, answer, noteStatus } = await openPaper()
      reader.report.auto = (request) => ({
        ...answer(request),
        obsidianEnabled: main.settings.obsidian
      })
      if (isLost)
        reader.save.auto = (next) => {
          main.settings = next
          return refuse()
        }
      await store.save('obsidian', { obsidian: true })
      // The text is still right, so it stays meanwhile.
      expect(noteStatus()).toBe('available')
      await flush()
      expect(noteStatus()).toBe('available')
      expect(today.getSnapshot().detail?.obsidianEnabled).toBe(true)
    })

    it('read nothing again when the settings are the same', async () => {
      const { reader, store, noteStatus } = await openPaper()
      const { count } = reader.report
      store.recheck()
      await flush()
      expect([noteStatus(), reader.report.count]).toEqual(['available', count])
    })
  })

  describe.each(['daily', 'weekly'] as const)('after a lost reply, and the %s report', (kind) => {
    /** The user chooses another folder. It is stored, and the reply is lost. */
    async function choose(toRoot: string | null = CHOSEN, storedRoot = toRoot) {
      const app = await setup({ kind })
      const { reader, main, store } = app
      store.open()
      await flush()
      reader.save.auto = (next) => {
        main.settings = { ...next, root: storedRoot }
        main.scope = OTHER_SCOPE
        return refuse()
      }
      const save = () =>
        toRoot === null
          ? store.save('inherit', { root: null }, WIKI)
          : store.save('root', { root: toRoot, enabled: true })
      return { ...app, save }
    }
    const CHOSEN = '/synthetic/two'

    it.each([
      ['another folder', CHOSEN],
      ['the folder of the wiki', null]
    ])('go over to %s when it was stored', async (_name, root) => {
      const { reader, today, state, phase, save } = await choose(root)
      const reports = reader.report.count
      await save()
      await flush()
      expect([phase(), today.getSnapshot().ticket?.scope]).toEqual(['edition', OTHER_SCOPE])
      expect(state()).toEqual({ phase: 'unknown', item: root === null ? 'inherit' : 'root' })
      expect([reader.save.count, reader.report.count]).toEqual([1, reports + 1])
    })

    it('go over to it when it is read later', async () => {
      const { reader, store, state, phase, save, writes } = await choose()
      const { auto } = reader.config
      const saving = save()
      await Promise.resolve()
      reader.config.auto = refuse
      await saving
      expect(state().phase).toBe('unread')
      reader.config.auto = auto
      await writes.reread('reader')
      await flush()
      expect([state().phase, phase()]).toEqual(['unknown', 'edition'])
      expect(store.getSnapshot().config?.sourceScope).toBe(OTHER_SCOPE)
      expect(reader.save.count).toBe(1)
    })

    it('do not go over to a folder that the user did not choose', async () => {
      const { phase, state, save, today } = await choose(CHOSEN, '/synthetic/three')
      await save()
      await flush()
      expect([phase(), state().phase]).toEqual(['failed', 'unknown'])
      expect(today.getSnapshot().ticket).toBeNull()
    })

    it('do not go over to another folder that the wiki has by now', async () => {
      const { reader, main, phase, state, save, today } = await choose(null)
      main.wiki = '/synthetic/three'
      await save()
      await flush()
      expect([phase(), state().phase]).toEqual(['failed', 'unknown'])
      expect(today.getSnapshot().ticket).toBeNull()
      expect(reader.save.count).toBe(1)
    })

    it.each([
      ['stopped, and used again', { enabled: false }, { enabled: true }],
      ['switched off, and on again', { [kind]: false }, { [kind]: true }]
    ])('follow when they were %s', async (_name, off, on) => {
      const { reader, main, store, phase } = await setup({ kind })
      store.open()
      await flush()
      reader.config.auto = () => {
        const { settings: stored, scope } = main
        return stored.enabled
          ? config({ settings: stored, sourceScope: scope })
          : config({ settings: stored, sourceScope: null, status: 'disabled' })
      }
      reader.save.auto = (next) => {
        main.settings = next
        return refuse()
      }
      await store.save('item', off)
      await flush()
      expect(phase()).toBe('setup')
      await store.save('item', on)
      await flush()
      expect(phase()).toBe('edition')
    })

    it('follow when the replaced folder was confirmed', async () => {
      const { reader, store, state, phase } = await setup({ kind })
      const { auto } = reader.config
      reader.config.auto = replacedConfig
      store.open()
      await flush()
      expect(phase()).toBe('setup')
      reader.confirm.auto = () => {
        reader.config.auto = auto
        return refuse()
      }
      await store.confirm('root', 'token')
      await flush()
      expect([phase(), state().phase]).toEqual(['edition', 'unknown'])
    })

    it('do not go over to a folder that has to be confirmed', async () => {
      const { reader, main, phase, save } = await choose()
      const saving = save()
      await Promise.resolve()
      reader.config.auto = () => ({ ...replacedConfig(), settings: main.settings })
      await saving
      await flush()
      expect(phase()).toBe('setup')
    })

    it('do not go over to another folder after the change of another setting', async () => {
      const { phase, store } = await choose(CHOSEN, '/synthetic/three')
      await store.save('daily', { [kind]: true })
      await flush()
      expect(phase()).toBe('failed')
    })
  })

  it('accept a replaced folder only when the main process did', async () => {
    const { reader, store, state } = await setup()
    store.open()
    await flush()
    reader.confirm.auto = () => config()
    await store.confirm('root', 'token')
    expect(state()).toEqual({
      ...{ phase: 'refused', item: 'root', text: expect.anything() }
    })
    const refused = state() as { readonly text: LiveText }
    expect(textOf(refused.text)).toBe(settingStateCopy.folderNotConfirmed)
    reader.confirm.auto = () => config({ rootConfirmationAccepted: true })
    const confirming = store.confirm('root', 'token')
    expect(reader.source.writing).toBe(true)
    await confirming
    expect([state().phase, reader.source.writing]).toEqual(['saved', false])
    reader.confirm.auto = refuse
    await store.confirm('root', 'token')
    expect([state().phase, reader.source.writing]).toEqual(['unknown', false])
  })
})
