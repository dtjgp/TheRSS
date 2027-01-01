// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { settings } from '../today/today.testSupport'
import { arxivKey } from './fakeLibrary.testSupport'
import { createServices, type AppServices } from './services'
import { fakeApi, pressStar } from './services.testSupport'
import { fakeUnified } from './unified.testSupport'
import { createUnsaved } from './unsaved'

const NOTHING = { notes: false, settings: false, saving: false }

it('asks every registered part at the moment of the question', () => {
  const unsaved = createUnsaved()
  const now = { one: false, two: true }
  const release = unsaved.register('notes', () => now.one)
  unsaved.register('notes', () => now.two)
  unsaved.register('saving', () => now.one)
  expect(unsaved.answer()).toEqual({ ...NOTHING, notes: true })
  now.one = true
  now.two = false
  expect(unsaved.answer()).toEqual({ notes: true, settings: false, saving: true })
  release()
  expect(unsaved.answer()).toEqual({ ...NOTHING, saving: true })
})

describe('what the pages have now', () => {
  let reader: FakeReader
  let app: AppServices
  const unified = fakeUnified()
  const work = { key: arxivKey('2612.24109'), origin: { kind: 'work' }, label: 'A paper' } as const
  const answer = () => app.unsaved.answer()
  beforeEach(async () => {
    reader = new FakeReader()
    app = createServices(fakeApi(reader, { unified: unified.api }))
    app.library.request([work.key])
    await flush()
  })

  it('is nothing at first', () => expect(answer()).toEqual(NOTHING))

  it('is a draft with text', () => {
    app.notes.change(work, { text: '  \n' })
    expect(answer()).toEqual(NOTHING)
    app.notes.change(work, { text: 'an idea' })
    expect(answer()).toEqual({ ...NOTHING, notes: true })
  })

  it('is an edit with a change, and nothing without one', async () => {
    app.notes.change(work, { text: 'an idea' })
    await app.notes.saveDraft(work)
    await flush()
    expect(answer()).toEqual(NOTHING)
    app.notes.beginEdit(work, app.library.getSnapshot().notes.get(work.key)![0]!.id)
    expect(answer()).toEqual(NOTHING)
    app.notes.changeEdit(work, { text: 'another idea' })
    expect(answer()).toEqual({ ...NOTHING, notes: true })
  })

  it('is a changed form of the settings, on every page', () => {
    app.forms.set('interests', 'pruning')
    app.forms.set('folders', { dailyDir: 'Daily', weeklyDir: null, notesDir: null })
    expect(app.forms.getSnapshot().interests).toBe('pruning')
    app.forms.set('interests', null)
    expect(answer()).toEqual({ ...NOTHING, settings: true })
    app.forms.set('folders', null)
    expect(answer()).toEqual(NOTHING)
  })

  it('is a write of the library, of the settings or of the setup without an answer', async () => {
    reader.library.change.auto = null
    await pressStar(app, { itemId: 'arxiv:2612.24109', workKey: work.key })
    expect(answer()).toEqual({ ...NOTHING, saving: true })
    app = createServices(fakeApi(new FakeReader(), { unified: unified.api }))
    await app.preferences.first()
    unified.save.auto = null
    void app.preferences.save({ theme: 'dark' })
    expect(answer()).toEqual({ ...NOTHING, saving: true })
    unified.save.last.reply({ status: 'not-saved' })
    await flush()
    expect(answer()).toEqual(NOTHING)

    reader = new FakeReader()
    reader.config.auto = null
    app = createServices(fakeApi(reader, { unified: unified.api }))
    void app.readerSettings.save('daily', settings({ daily: false }))
    expect(answer()).toEqual({ ...NOTHING, saving: true })
  })
})
