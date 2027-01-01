// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { arxivKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf, pressStar } from '../../app/services.testSupport'
import { createServices, type AppServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { libraryCopy, messageCopy } from '../../copy/common'
import { textOf } from '../../copy/language'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import {
  ABSTRACT,
  FakeAnalyses,
  ITEM,
  keyOf,
  OTHER,
  target,
  TITLE,
  versionOf
} from './analysis.testSupport'
import type { AnalysisTarget } from './analysisRuns'

const copy = detailCopy.analysis
let fake: FakeAnalyses
let reader: FakeReader
let app: AppServices
const KEY = keyOf(ITEM)
const SAVED = { itemId: ITEM, workKey: arxivKey('2601.00001') }
const message = () => app.shell.getSnapshot().message
const run = (itemId = ITEM) => app.analysis.getSnapshot().runs.get(itemId)
const history = (itemId = ITEM) => app.analysis.getSnapshot().histories.get(itemId)
const record = (id: string) => app.analysis.getSnapshot().records.get(id)
const view = () => {
  const action = message()?.action
  if (typeof action === 'object') action.run()
  return app.shell.getSnapshot().record?.target
}

beforeEach(() => {
  fake = new FakeAnalyses()
  reader = new FakeReader()
  fake.feed(reader.library)
  app = createServices(fakeApi(reader, fake.api))
})

describe('a run', () => {
  it('reads the mark and the history before it says that it is done', async () => {
    fake.read.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    const { id } = fake.of(ITEM)[0]!
    expect(run()).toEqual({ phase: 'running' })
    expect(message()).toBeNull()
    fake.read.last.reply({
      artifact: fake.stored.get(id)!,
      freshness: 'current',
      currentSourceHash: 'hash'
    })
    await flush()
    expect(run()).toBeUndefined()
    expect(history()).toEqual({ phase: 'ready', ids: [id] })
    expect(record(id)).toMatchObject({ mark: 'current', artifact: { id } })
    expect(messageTextOf(app)).toBe(copy.done(TITLE))
    expect(view()).toEqual({ kind: 'analysis', analysisId: id })
  })

  it('is the only one of its item, but other items can run too', async () => {
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    app.analysis.start(target(), 'claude')
    await flush()
    app.analysis.start(target(), 'codex')
    app.analysis.start(target(OTHER, { title: 'Other paper' }), 'codex')
    await flush()
    expect(fake.fromSession.calls.map(({ args }) => args)).toEqual([
      ['session', ITEM, 'claude'],
      ['session', OTHER, 'codex']
    ])
    fake.fromSession.calls[1]!.reply(fake.add(OTHER))
    await flush()
    expect(run(OTHER)).toBeUndefined()
    expect(run()).toEqual({ phase: 'running' })
    expect(messageTextOf(app)).toBe(copy.done('Other paper'))
    expect(history()).toBeUndefined()
  })

  it('opens exactly the analysis that ended, also after a second one', async () => {
    app.analysis.start(target(), 'claude')
    await flush()
    const first = view()
    app.analysis.start(target(), 'claude')
    await flush()
    const second = view()
    expect([first, second]).toEqual(
      ['analysis-1', 'analysis-2'].map((analysisId) => ({ kind: 'analysis', analysisId }))
    )
    expect(history()?.ids).toEqual(['analysis-2', 'analysis-1'])
  })

  it('uses the saved record without the session', async () => {
    fake.saved.add(ITEM)
    reader.library.put(keyOf(OTHER), { versions: [versionOf(OTHER)] })
    app.analysis.start(target(ITEM, { shows: 'stored' }), 'codex')
    app.analysis.start(target(OTHER, { sessionId: null }), 'codex')
    await flush()
    expect(fake.fromItem.calls.map(({ args }) => args)).toEqual([
      [ITEM, 'codex'],
      [OTHER, 'codex']
    ])
    expect(fake.fromSession.count).toBe(0)
  })

  it('does not send a saved row that is another paper by the time of the press', async () => {
    const row = (number: string) =>
      ({
        kind: 'saved',
        item: {
          ...{ id: ITEM, source: 'arxiv', title: TITLE, summary: ABSTRACT },
          url: `https://arxiv.org/abs/${number}v2`
        }
      }) as never
    reader.library.put(KEY, { versions: [versionOf(ITEM)] })
    fake.record.auto = () => row('2601.00777')
    app.analysis.start(target(ITEM, { shows: 'stored' }), 'claude')
    await flush()
    expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
    expect(messageTextOf(app)).toBe(messageCopy.recordUnknown)
    expect(run()).toBeUndefined()
    fake.record.auto = () => row('2601.00001')
    app.analysis.start(target(ITEM, { shows: 'stored' }), 'claude')
    await flush()
    expect(fake.fromItem.count).toBe(1)
  })

  describe('B1: the text can be gone by the time of the press', () => {
    const saved = (summary: string) =>
      ({
        kind: 'saved',
        item: {
          ...{ id: ITEM, source: 'arxiv', title: TITLE, summary },
          url: 'https://arxiv.org/abs/2601.00001v2'
        }
      }) as never
    const sent = () => fake.fromItem.count + fake.fromSession.count
    const NOT_STARTED = '这个版本没有保存摘要，没有开始分析。'
    beforeEach(() => void reader.library.put(KEY, { versions: [versionOf(ITEM)] }))

    it.each(['', ' \n '])('does not send a saved row without a text (%j)', async (summary) => {
      fake.record.auto = () => saved(summary)
      const { changes } = app.triage.getSnapshot()
      app.analysis.start(target(ITEM, { shows: 'stored' }), 'claude')
      await flush()
      await flush()
      expect(sent()).toBe(0)
      expect(messageTextOf(app)).toBe(NOT_STARTED)
      expect(run()).toBeUndefined()
      // Every page reads the row again.
      expect(app.triage.getSnapshot().changes.get(ITEM)).toBe((changes.get(ITEM) ?? 0) + 1)
      fake.record.auto = () => saved(ABSTRACT)
      app.analysis.start(target(ITEM, { shows: 'stored' }), 'claude')
      await flush()
      expect(sent()).toBe(1)
    })

    it('does not send a row that is not saved either, when its work says that it has no text', async () => {
      reader.library.put(KEY, { versions: [versionOf(ITEM, { summary: null })] })
      app.analysis.start(target(ITEM, { sessionId: null }), 'claude')
      await flush()
      await flush()
      expect(sent()).toBe(0)
      expect(messageTextOf(app)).toBe(NOT_STARTED)
    })

    it('says it beside the button when a newer action has the message', async () => {
      fake.record.auto = null
      app.analysis.start(target(ITEM, { shows: 'stored' }), 'claude')
      await pressStar(app, { itemId: OTHER, workKey: keyOf(OTHER) })
      fake.record.last.reply(saved(''))
      await flush()
      expect(messageTextOf(app)).toBe(libraryCopy.marks.saved.on)
      expect(run()).toEqual({ phase: 'failed', unsent: expect.anything() })
      expect(textOf(run()!.unsent!)).toBe(NOT_STARTED)
    })
  })

  describe('N1: the last look at the source that is really used', () => {
    const sent = () => fake.fromItem.count + fake.fromSession.count
    const saved = {
      kind: 'saved',
      item: { id: ITEM, source: 'arxiv', title: TITLE, summary: ABSTRACT }
    } as never
    const press = async (extra: Partial<AnalysisTarget> = {}) => {
      app.analysis.start(target(ITEM, extra), 'claude')
      await flush()
      await flush()
    }
    const changesOf = () => app.triage.getSnapshot().changes.get(ITEM) ?? 0

    it('sends a normal result of a search once', async () => {
      await press()
      expect(fake.fromSession.count).toBe(1)
      expect(fake.searched.count).toBe(1)
    })

    it('does not take the search for a row that is not saved any more', async () => {
      reader.library.put(KEY, { versions: [versionOf(ITEM)] })
      const before = changesOf()
      await press({ shows: 'stored' })
      expect(sent()).toBe(0)
      expect(messageTextOf(app)).toBe('内容已改变，没有开始分析。请核对后再点一次。')
      expect(run()).toBeUndefined()
      // Every page reads the row again. What it shows then can be sent.
      expect(changesOf()).toBe(before + 1)
      await press()
      expect(sent()).toBe(1)
    })

    it('does not take a saved row for the result of a search on screen', async () => {
      reader.library.put(KEY, { versions: [versionOf(ITEM)] })
      fake.record.auto = () => saved
      await press()
      expect(sent()).toBe(0)
      expect(messageTextOf(app)).toBe(copy.changed)
      await press({ shows: 'stored' })
      expect(fake.fromItem.count).toBe(1)
    })

    it.each([
      ['its work cannot be read', () => (reader.library.work.auto = refuse)],
      [
        'its work does not have it',
        () => reader.library.put(KEY, { versions: [versionOf(OTHER)] })
      ],
      ['nothing is stored for its work', () => (fake.stored.clear(), undefined)]
    ])('sends no stored row when %s', async (_name, happens) => {
      for (const isSaved of [false, true]) {
        fake.record.auto = () => (isSaved ? saved : null)
        happens()
        await press({ shows: 'stored', sessionId: null })
        expect(sent()).toBe(0)
        expect(messageTextOf(app)).toBe(messageCopy.recordUnknown)
        app.shell.closeMessage()
      }
    })

    it('sends no saved row whose work says that it has no text', async () => {
      reader.library.put(KEY, { versions: [versionOf(ITEM, { summary: ' ' })] })
      fake.record.auto = () => saved
      await press({ shows: 'stored' })
      expect(sent()).toBe(0)
      expect(messageTextOf(app)).toBe(copy.notStarted(true))
    })

    it.each([
      ['has only blanks', () => (fake.result.summary = ' \n '), copy.notStarted(true)],
      [
        'is another paper',
        () => (fake.result.externalId = '2601.00777v1'),
        messageCopy.recordUnknown
      ],
      ['is gone', () => (fake.searched.auto = () => null), messageCopy.recordUnknown],
      ['cannot be read', () => (fake.searched.auto = refuse), messageCopy.recordUnknown]
    ])('sends no result of a search that %s', async (_name, happens, text) => {
      happens()
      await press()
      expect(sent()).toBe(0)
      expect(messageTextOf(app)).toBe(text)
    })
  })

  it('needs a saved record for anything that is not a paper', async () => {
    const repository = target('github:one/two', { itemKind: 'repository' })
    app.analysis.start(repository, 'claude')
    await flush()
    expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
    expect(run(repository.itemId)).toBeUndefined()
    expect(messageTextOf(app)).toBe(copy.saveFirst)
    fake.saved.add(repository.itemId)
    app.analysis.start({ ...repository, shows: 'stored' }, 'claude')
    await flush()
    expect(fake.fromItem.count).toBe(1)
  })

  it('fails once, reads the marks again and can be repeated', async () => {
    const { id } = fake.add()
    await app.analysis.refresh(ITEM, KEY)
    app.analysis.check([id], ITEM)
    await flush()
    fake.freshness.set(id, 'stale')
    fake.fromSession.auto = refuse
    app.analysis.start(target(), 'claude')
    await flush()
    expect(fake.fromSession.count).toBe(1)
    expect(run()).toEqual({ phase: 'failed' })
    expect(record(id)).toMatchObject({ mark: 'stale' })
    expect(messageTextOf(app)).toBe(copy.failed)
    fake.fromSession.auto = ([, itemId]) => fake.add(itemId)
    app.analysis.start(target(), 'claude')
    expect(run()).toEqual({ phase: 'running' })
    await flush()
    expect(run()).toBeUndefined()
  })

  it('R2-06: says nothing over the undo of a newer change, but its result stays here', async () => {
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    await pressStar(app, { itemId: OTHER, workKey: arxivKey('2601.00002') })
    const newer = message()
    expect(newer?.undo).toBe(app.undo.current())
    fake.fromSession.last.reply(fake.add(ITEM))
    await flush()
    expect(message()).toBe(newer)
    expect(history()?.ids).toHaveLength(1)
    // The next one begins after that change, so it can tell its end.
    app.analysis.start(target(), 'claude')
    await flush()
    fake.fromSession.last.reply(fake.add(ITEM))
    await flush()
    expect(messageTextOf(app)).toBe(copy.done(TITLE))
  })

  it('R2-06: keeps the reason beside its button when it was not sent', async () => {
    fake.record.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    app.notify({ text: () => 'Something newer' })
    fake.record.last.fail()
    await flush()
    expect(messageTextOf(app)).toBe('Something newer')
    expect(run()).toEqual({ phase: 'failed', unsent: expect.anything() })
    expect(textOf(run()!.unsent!)).toBe(messageCopy.recordUnknown)
  })

  it('does not start when the record cannot be confirmed or is in use', async () => {
    fake.record.auto = refuse
    app.analysis.start(target(), 'claude')
    await flush()
    expect(run()).toBeUndefined()
    expect(messageTextOf(app)).toBe(messageCopy.recordUnknown)
    fake.record.auto = null
    reader.library.change.auto = null
    await pressStar(app, SAVED)
    app.analysis.start(target(), 'claude')
    await flush()
    expect(messageTextOf(app)).toBe(messageCopy.undoBusy)
    expect(run()).toBeUndefined()
    expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
  })

  it('makes the work known to the library with its new analysis', async () => {
    const workKey = arxivKey('2601.00001')
    app.library.request([workKey])
    await flush()
    const { states } = reader.library
    expect(states.count).toBe(1)
    fake.fromSession.auto = ([, itemId]) => {
      reader.library.put(workKey, { analysisCount: 1 })
      return fake.add(itemId)
    }
    app.analysis.start(target(ITEM, { workKey }), 'claude')
    await flush()
    await flush()
    expect(states.count).toBe(2)
    expect(app.library.getSnapshot().works.get(workKey)?.analysisCount).toBe(1)
  })

  it('still ends with a message when the history cannot be read', async () => {
    reader.library.work.auto = refuse
    app.analysis.start(target(), 'claude')
    await flush()
    expect(run()).toBeUndefined()
    expect(messageTextOf(app)).toBe(copy.done(TITLE))
    expect(history()?.phase).toBe('failed')
  })
})

describe('the history', () => {
  it('has the analyses of all versions of the work, newest first', async () => {
    const [V1, V2] = [`${ITEM}v1`, `${ITEM}v2`]
    const [first, , third] = [fake.add(V1), fake.add(OTHER), fake.add(V2)]
    const latest = fake.add(V1)
    await app.analysis.refresh(V2, KEY)
    expect(history(V2)).toEqual({ phase: 'ready', ids: [latest.id, third.id, first.id] })
    // One reply has all of them; nothing is searched by a title.
    expect(reader.library.work.count).toBe(1)
    expect(reader.library.search.count).toBe(0)
  })

  it('has all of a long one, each once and in its order', async () => {
    const ids = Array.from({ length: 1200 }, () => fake.add().id)
    await app.analysis.refresh(ITEM, KEY)
    const found = history()!.ids
    expect(found).toHaveLength(1200)
    expect(new Set(found).size).toBe(1200)
    expect([found[0], found.at(-1)]).toEqual([ids.at(-1), ids[0]])
    expect(found).toEqual(ids.toReversed())
    expect(reader.library.work.count).toBe(1)
  })

  it('is found by the work also when the title is short or empty', async () => {
    for (const title of ['AI', '']) {
      const before = reader.library.work.count
      const { id } = fake.add()
      app.analysis.start(target(ITEM, { title }), 'claude')
      await flush()
      expect(history()?.ids).toContain(id)
      expect(reader.library.work.count).toBe(before + 1)
    }
    expect(reader.library.search.count).toBe(0)
  })

  it('is taken from the record that the reader follows, without another request', async () => {
    const { id } = fake.add()
    const release = app.records.follow(KEY)
    await app.analysis.refresh(ITEM, KEY, true)
    expect(history()).toEqual({ phase: 'ready', ids: [id] })
    expect(reader.library.work.count).toBe(1)
    // It follows the record: another process made one more.
    const next = fake.add()
    reader.library.changeOutside()
    app.library.focused()
    await flush()
    await flush()
    expect(history()?.ids).toEqual([next.id, id])
    release()
  })

  it('has only the latest analysis of an item whose work nobody can name', async () => {
    fake.add()
    const { id } = fake.add()
    await app.analysis.refresh(ITEM, null)
    expect(history()).toEqual({ phase: 'ready', ids: [id] })
    expect(reader.library.work.count + reader.library.search.count).toBe(0)
    fake.latest.auto = () => fake.add(OTHER)
    await app.analysis.refresh(ITEM, null)
    expect(history()).toEqual({ phase: 'ready', ids: [] })
    fake.latest.auto = refuse
    await app.analysis.refresh(ITEM, null)
    expect(history()?.phase).toBe('failed')
  })

  it('ignores an old answer and keeps the known entries after a failure', async () => {
    const { id } = fake.add()
    const { work } = reader.library
    const answer = work.auto
    work.auto = null
    const old = app.analysis.refresh(ITEM, KEY)
    const next = app.analysis.refresh(ITEM, KEY)
    work.calls[1]!.reply(await answer!(KEY))
    await next
    work.calls[0]!.fail()
    await old
    expect(history()).toEqual({ phase: 'ready', ids: [id] })
    work.auto = refuse
    await app.analysis.refresh(ITEM, KEY)
    expect(history()).toEqual({ phase: 'failed', ids: [id] })
  })
})

describe('the marks', () => {
  it('are read once, at most ten at a time', async () => {
    const ids = Array.from({ length: 23 }, () => fake.add().id)
    fake.read.auto = null
    app.analysis.check(ids, ITEM)
    app.analysis.check(ids, ITEM)
    const counts: number[] = []
    for (let answered = 0; answered < ids.length;) {
      counts.push(fake.read.count)
      for (; answered < fake.read.count; answered++) fake.read.calls[answered]!.reply(null)
      await flush()
    }
    expect(counts).toEqual([10, 20, 23])
    expect(record(ids[0]!)).toMatchObject({ mark: 'gone' })
  })

  it('can fail, are read again, and keep the text while they are', async () => {
    const { id } = fake.add()
    fake.read.auto = refuse
    app.analysis.check([id], ITEM)
    expect(record(id)).toEqual({ mark: 'checking', artifact: null })
    await flush()
    expect(record(id)).toMatchObject({ mark: 'failed' })
    fake.read.auto = null
    app.analysis.recheck([id])
    app.analysis.recheck([id])
    const [artifact] = fake.of(ITEM)
    const state = { artifact: artifact!, currentSourceHash: null }
    fake.read.calls[2]!.reply({ ...state, freshness: 'legacy_unavailable' })
    fake.read.calls[1]!.reply({ ...state, freshness: 'current' })
    await flush()
    expect(record(id)).toEqual({ mark: 'legacy_unavailable', artifact })
    app.analysis.recheck([id])
    expect(record(id)).toEqual({ mark: 'checking', artifact })
  })
})

it('reads everything again when another search replaced the stored item', async () => {
  const { id } = fake.add()
  await app.analysis.refresh(ITEM, KEY)
  app.analysis.check([id], ITEM)
  await flush()
  fake.freshness.set(id, 'stale')
  await pressStar(app, { itemId: OTHER, workKey: arxivKey('2601.00002') })
  expect(record(id)).toMatchObject({ mark: 'current' })
  await pressStar(app, SAVED)
  expect(record(id)).toMatchObject({ mark: 'stale' })
})

describe('the versions of one work', () => {
  const [V1, V2] = [`${ITEM}v1`, `${ITEM}v2`]

  it('have their own marks, and a change of one is read for the shown history of the other', async () => {
    const [one, two] = [fake.add(V1), fake.add(V2)]
    reader.library.put(KEY, { versions: [versionOf(V2), versionOf(V1)] })
    app.records.follow(KEY)
    await app.analysis.refresh(V2, KEY, true)
    app.analysis.check([two.id, one.id], V2)
    await flush()
    fake.freshness.set(one.id, 'stale')
    await pressStar(app, { itemId: V1, workKey: KEY })
    await flush()
    expect(record(one.id)).toMatchObject({ mark: 'stale' })
    expect(record(two.id)).toMatchObject({ mark: 'current' })
  })

  it('are read again when the record says that a source changed elsewhere', async () => {
    const { id } = fake.add(V1)
    app.records.follow(KEY)
    await app.analysis.refresh(V1, KEY, true)
    app.analysis.check([id], V1)
    await flush()
    fake.freshness.set(id, 'stale')
    reader.library.changeOutside()
    app.library.focused()
    await flush()
    await flush()
    expect(record(id)).toMatchObject({ mark: 'stale' })
  })
})

describe('what the marks of the shown lines follow', () => {
  const save = () => pressStar(app, SAVED)

  it('is every change of the item, also for one that the history does not have', async () => {
    const wanted = fake.add()
    fake.add()
    fake.hidden.add(wanted.id)
    await app.analysis.refresh(ITEM, KEY)
    app.analysis.check([wanted.id], ITEM)
    await flush()
    fake.freshness.set(wanted.id, 'stale')
    await save()
    expect(history()?.ids).not.toContain(wanted.id)
    expect(record(wanted.id)).toMatchObject({ mark: 'stale' })
  })

  it('is a change while its first answer is still on its way', async () => {
    const { id } = fake.add()
    fake.hidden.add(id)
    await app.analysis.refresh(ITEM, KEY)
    fake.read.auto = null
    app.analysis.check([id], ITEM)
    const state = { artifact: fake.stored.get(id)!, currentSourceHash: null }
    await save()
    expect(fake.read.count).toBe(2)
    fake.read.calls[1]!.reply({ ...state, freshness: 'stale' })
    fake.read.calls[0]!.reply({ ...state, freshness: 'current' })
    await flush()
    expect(record(id)).toMatchObject({ mark: 'stale' })
  })

  it('is a change while another analysis of the item runs', async () => {
    const { id } = fake.add()
    await app.analysis.refresh(ITEM, KEY)
    app.analysis.check([id], ITEM)
    await flush()
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    fake.freshness.set(id, 'stale')
    await save()
    expect(run()).toEqual({ phase: 'running' })
    expect(record(id)).toMatchObject({ mark: 'stale' })
  })

  it('is a change after the run ended and before it says so', async () => {
    const { work } = reader.library
    const answer = work.auto
    work.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    const { id } = fake.of(ITEM)[0]!
    expect(record(id)).toMatchObject({ mark: 'current' })
    fake.freshness.set(id, 'stale')
    await save()
    expect(messageTextOf(app)).not.toBe(copy.done(TITLE))
    work.auto = answer
    work.last.reply(await answer!(KEY))
    await flush()
    await flush()
    expect(run()).toBeUndefined()
    // The star was pressed after the run began, so its message and its undo stay.
    expect(messageTextOf(app)).toBe(libraryCopy.marks.saved.on)
    expect(message()).toMatchObject({ undo: { owner: 'library' } })
    expect(history()).toEqual({ phase: 'ready', ids: [id] })
    expect(record(id)).toMatchObject({ mark: 'stale' })
  })

  it('waits for a hidden line until it is shown again, without an old mark', async () => {
    const [first, second] = [fake.add(), fake.add()]
    await app.analysis.refresh(ITEM, KEY)
    app.analysis.check([second.id], ITEM)
    const hide = app.analysis.check([first.id], ITEM)
    await flush()
    hide()
    const before = fake.read.count
    fake.freshness.set(first.id, 'stale')
    await app.analysis.refresh(ITEM, KEY)
    expect(fake.read.calls.slice(before).map(({ args }) => args)).toEqual([second.id])
    expect(record(first.id)).toEqual({ mark: 'checking', artifact: first })
    app.analysis.check([first.id], ITEM)
    await flush()
    expect(record(first.id)).toMatchObject({ mark: 'stale' })
    expect(fake.read.count).toBe(before + 2)
  })

  it('is not an old answer that comes after the line was hidden', async () => {
    const artifact = fake.add()
    fake.read.auto = null
    const hide = app.analysis.check([artifact.id], ITEM)
    void app.analysis.refresh(ITEM, KEY)
    hide()
    void app.analysis.refresh(ITEM, KEY)
    for (const { reply } of fake.read.calls)
      reply({ artifact, freshness: 'current', currentSourceHash: null })
    await flush()
    expect(record(artifact.id)).toEqual({ mark: 'checking', artifact: null })
  })
})

it('does not take the answer for another analysis', async () => {
  const [wanted, other] = [fake.add(), fake.add()]
  fake.read.auto = () => ({ artifact: other, freshness: 'current', currentSourceHash: null })
  app.analysis.check([wanted.id], ITEM)
  await flush()
  expect(record(wanted.id)).toEqual({ mark: 'mismatch', artifact: null })
  fake.hidden.add(wanted.id).add(other.id)
  fake.add(OTHER)
  await app.analysis.refresh(ITEM, KEY)
  expect(history()).toEqual({ phase: 'ready', ids: [] })
})

describe('the runner', () => {
  const runnerOf = (itemId = ITEM) => app.analysis.getSnapshot().runners.get(itemId)

  it('of a run stays with its item, whatever is chosen for another one', async () => {
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    app.analysis.choose('codex', OTHER)
    expect(runnerOf()).toBe('claude')
    fake.fromSession.last.fail()
    await flush()
    app.analysis.choose('model-provider', OTHER)
    expect(run()).toEqual({ phase: 'failed' })
    expect(runnerOf()).toBe('claude')
    app.analysis.choose('codex', ITEM)
    expect(runnerOf()).toBe('codex')
  })

  it('stays with its item also when nothing was sent', async () => {
    fake.record.auto = refuse
    app.analysis.start(target(), 'claude')
    app.analysis.choose('codex', OTHER)
    await flush()
    expect(run()).toBeUndefined()
    expect(runnerOf()).toBe('claude')
  })

  it('is taken from the search only once', () => {
    app.analysis.suggest('claude')
    app.analysis.suggest('codex')
    expect(app.analysis.getSnapshot().runner).toBe('claude')
  })

  it('of the settings replaces every older choice, but not that of a running item', () => {
    fake.record.auto = null
    app.analysis.suggest('claude')
    app.analysis.choose('codex', OTHER)
    app.analysis.start(target(), 'claude')
    app.analysis.setDefault('model-provider')
    expect(app.analysis.getSnapshot().runner).toBe('model-provider')
    expect([runnerOf(), runnerOf(OTHER)]).toEqual(['claude', undefined])
    app.analysis.setDefault(null)
    app.analysis.suggest('codex')
    expect(app.analysis.getSnapshot().runner).toBe('codex')
  })

  it.each([
    ['its end', true],
    ['its failure', false]
  ])('of a run gives way to a newer default after %s', async (_, isDone) => {
    fake.fromSession.auto = null
    app.analysis.suggest('claude')
    app.analysis.start(target(), 'claude')
    await flush()
    app.analysis.setDefault('model-provider')
    app.analysis.setDefault('codex')
    expect(runnerOf()).toBe('claude')
    if (isDone) fake.fromSession.last.reply(fake.add(ITEM))
    else fake.fromSession.last.fail()
    await flush()
    expect(run()?.phase).toBe(isDone ? undefined : 'failed')
    expect(runnerOf()).toBeUndefined()
    expect(app.analysis.getSnapshot().runner).toBe('codex')
  })

  it('that the user chose after a newer default stays also after the run', async () => {
    fake.fromSession.auto = null
    app.analysis.start(target(), 'claude')
    await flush()
    app.analysis.setDefault('codex')
    app.analysis.choose('model-provider', ITEM)
    fake.fromSession.last.reply(fake.add(ITEM))
    await flush()
    expect(runnerOf()).toBe('model-provider')
  })

  it('that a run used stays when no default changed', async () => {
    app.analysis.setDefault('codex')
    app.analysis.start(target(), 'claude')
    await flush()
    expect(run()).toBeUndefined()
    expect(runnerOf()).toBe('claude')
  })

  it('that the user chose belongs to its item at once; the default stays', () => {
    app.analysis.suggest('claude')
    app.analysis.choose('codex', ITEM)
    app.analysis.choose('model-provider', OTHER)
    expect([runnerOf(), runnerOf(OTHER)]).toEqual(['codex', 'model-provider'])
    expect(app.analysis.getSnapshot().runner).toBe('claude')
  })
})

it('keeps the chosen runner apart from the one of the search', () => {
  const choose = vi.spyOn(app.runners, 'choose')
  expect(app.analysis.getSnapshot().runner).toBeNull()
  app.analysis.suggest('claude')
  app.analysis.choose('codex', ITEM)
  expect(app.analysis.getSnapshot().runners.get(ITEM)).toBe('codex')
  expect(choose).not.toHaveBeenCalled()
})
