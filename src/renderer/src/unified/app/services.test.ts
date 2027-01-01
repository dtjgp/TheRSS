// @vitest-environment jsdom

import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type { ChangeResult, WorkOrigin } from '../../../../shared/library'
import { libraryCopy, messageCopy } from '../copy/common'
import { FakeMethod, FakeReader, flush } from '../today/fakeReader.testSupport'
import { FIRST, report, edition, TICKET, tokenFor } from '../today/today.testSupport'
import { arxivKey } from './fakeLibrary.testSupport'
import { createServices, type AppServices, type UnifiedServices } from './services'
import { fakeApi, messageTextOf, pressStar } from './services.testSupport'
import type { ItemSource, ItemTarget } from './triage'

/** What the parts of the application tell each other about the writes of the library. */
const KEY = arxivKey('2612.24109')
const ITEM = 'arxiv:2612.24109'
const target: ItemTarget = {
  itemId: ITEM,
  itemKind: 'paper',
  title: 'A result',
  externalId: '2612.24109v2',
  sessionId: 'second',
  workKey: KEY
}
let reader: FakeReader
let read: FakeMethod<LocalResearchTarget, LocalResearchRecord | null>
let services: AppServices
const message = () => messageTextOf(services)
const setSaved = async (value: boolean, origin: WorkOrigin, key = KEY) => {
  services.library.request([key])
  await flush()
  services.library.setMark({ key, origin, label: 'A result' }, 'saved', value, 'user')
  await flush()
}

beforeEach(() => {
  reader = new FakeReader()
  read = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(() => null)
  services = createServices(fakeApi(reader, { getLocalResearch: read.invoke }))
})

it('S3: a page cannot delete a project without the check of its confirmed name', () => {
  type PageChange = Parameters<UnifiedServices['library']['change']>[0]
  type FrameChange = Parameters<AppServices['library']['change']>[0]
  // The compiler is the test: without an error in the next line, `tsc` fails.
  // @ts-expect-error a deletion goes through `deleteProject`
  const direct: PageChange = { kind: 'delete-project', projectId: 'project' }
  // @ts-expect-error the frame has the same interface
  const fromFrame: FrameChange = { kind: 'delete-project', projectId: 'project' }
  expect([direct.kind, fromFrame.kind]).toHaveLength(2)
  expect(services.library.deleteProject).toBeTypeOf('function')
})

describe('while the saved record of an item is checked', () => {
  const used: string[] = []
  const analyze = () =>
    services.triage.withSource(target, (source: ItemSource) => {
      used.push(`${source.kind} ${reader.library.change.count}`)
      return Promise.resolve('done')
    })
  beforeEach(() => {
    used.length = 0
  })

  it('a mark waits until the request was sent, which can replace what is stored', async () => {
    read.auto = null
    const running = analyze()
    await pressStar(services, { itemId: ITEM, workKey: KEY })
    expect(services.library.getSnapshot().works.get(KEY)!.marks.saved).toBe(true)
    expect(reader.library.change.count).toBe(0)
    read.last.reply(null)
    await expect(running).resolves.toBe('done')
    await flush()
    expect(used).toEqual(['session 0'])
    expect(reader.library.marks(KEY).saved).toBe(true)
  })

  it('the undo of a mark is not possible, and stays', async () => {
    await pressStar(services, { itemId: ITEM, workKey: KEY })
    read.auto = null
    const running = analyze()
    await expect(services.undo.run()).resolves.toBe('busy')
    expect(message()).toBe(messageCopy.undoBusy)
    expect(reader.library.undo.count).toBe(0)
    read.last.fail()
    await expect(running).rejects.toThrow()
    await expect(services.undo.run()).resolves.toBe('done')
    expect(reader.library.marks(KEY).saved).toBe(false)
  })
})

describe('an undo that ended', () => {
  it('closes its own message, and says nothing else', async () => {
    await pressStar(services, { itemId: ITEM, workKey: KEY })
    expect(message()).toBe(libraryCopy.marks.saved.on)
    await expect(services.undo.run()).resolves.toBe('done')
    expect(message()).toBeUndefined()
  })

  it('names the change when the message is about a note that was added later', async () => {
    await pressStar(services, { itemId: ITEM, workKey: KEY })
    const note = { noteId: crypto.randomUUID(), text: 'My note' }
    const added = await services.library.change({
      ...{ kind: 'add-note', key: KEY, origin: { kind: 'work' } },
      ...note
    })
    expect(added).toMatchObject({ result: 'done' })
    expect(message()).toBe(libraryCopy.noteSaved)
    await expect(services.undo.run()).resolves.toBe('done')
    expect(message()).toBe('已撤销：已收藏')
    expect(services.shell.getSnapshot().message!.undo).toBeNull()
    expect(reader.library.marks(KEY).saved).toBe(false)
  })

  it.each([
    ['saved', '已撤销：已收藏'],
    ['dismissed', '已撤销：已忽略']
  ] as const)('names “%s” when its message is gone', async (mark, text) => {
    services.library.request([KEY])
    await flush()
    services.library.setMark({ key: KEY, origin: { kind: 'work' }, label: 'A' }, mark, true, 'user')
    await flush()
    services.shell.closeMessage()
    await expect(services.undo.run()).resolves.toBe('done')
    expect(message()).toBe(text)
  })

  describe('looks at the message that is on screen then', () => {
    const OTHER = arxivKey('2612.24110')
    const other = { key: OTHER, origin: { kind: 'work' }, label: 'B' } as const
    beforeEach(async () => {
      services.library.request([OTHER])
      await pressStar(services, { itemId: ITEM, workKey: KEY })
    })
    /** The star is taken back, and `meanwhile` happens before the answer. */
    const undoWhile = async (meanwhile: () => void) => {
      const { undo } = reader.library
      undo.auto = null
      const running = services.undo.run()
      await flush()
      expect(undo.count).toBe(1)
      meanwhile()
      await flush()
      undo.last.reply(reader.library.takeBack(undo.last.args))
      await expect(running).resolves.toBe('done')
      expect(reader.library.marks(KEY).saved).toBe(false)
    }
    const failed = () => reader.library.reply<ChangeResult>({ result: 'failed', problem: 'busy' })

    it('and names the change when its message was closed meanwhile', async () => {
      await undoWhile(services.shell.closeMessage)
      expect(message()).toBe('已撤销：已收藏')
      expect(services.shell.getSnapshot().message!.undo).toBeNull()
    })

    it.each([
      ['failed', false, 'retry', libraryCopy.undoFailed],
      ['had to wait', true, 'busy', messageCopy.undoBusy]
    ] as const)(
      'and names the change after an attempt that %s',
      async (_name, waits, end, text) => {
        const { undo } = reader.library
        const { auto } = undo
        if (waits) {
          read.auto = null
          void services.triage.withSource(target, () => Promise.resolve('done'))
        } else undo.auto = failed
        await expect(services.undo.run()).resolves.toBe(end)
        expect(message()).toBe(text)
        undo.auto = auto
        if (waits) read.last.reply(null)
        await flush()
        await expect(services.undo.run()).resolves.toBe('done')
        expect(reader.library.marks(KEY).saved).toBe(false)
        expect(message()).toBe('已撤销：已收藏')
        expect(services.shell.getSnapshot().message!.undo).toBeNull()
      }
    )

    it.each(['is still there', 'was closed before', 'was closed meanwhile'] as const)(
      'and keeps a failure that came meanwhile, also of an earlier press, when its own %s',
      async (own) => {
        const { change } = reader.library
        change.auto = null
        services.library.setMark(other, 'queued', true, 'user')
        await flush()
        if (own === 'was closed before') services.shell.closeMessage()
        await undoWhile(() => {
          if (own === 'was closed meanwhile') services.shell.closeMessage()
          change.last.reply(failed())
        })
        expect(message()).toBe(libraryCopy.notSaved)
      }
    )

    it.each([
      ['of a later press', () => services.notify({ text: () => 'Failed' }, services.beginAction())],
      ['that takes no number', () => services.notify({ text: () => 'Failed' }, 'aside')]
    ])('and keeps an answer %s', async (_name, tell) => {
      await undoWhile(tell)
      expect(message()).toBe('Failed')
    })

    it('and names the change when a note was saved meanwhile', async () => {
      reader.library.change.auto = null
      void services.library.change({
        ...{ kind: 'add-note', key: OTHER, origin: { kind: 'work' } },
        ...{ noteId: crypto.randomUUID(), text: 'My note' }
      })
      await flush()
      await undoWhile(() => reader.library.finishChange())
      expect(message()).toBe('已撤销：已收藏')
    })
  })
})

describe('a mark of a search result', () => {
  it('keeps its item in use until its end, and makes other parts read the item again', async () => {
    reader.library.change.auto = null
    await pressStar(services, { itemId: ITEM, workKey: KEY })
    expect(services.triage.getSnapshot().busy).toEqual(new Set([ITEM]))
    reader.library.finishChange()
    await flush()
    expect(services.triage.getSnapshot().busy.size).toBe(0)
    expect(services.triage.getSnapshot().changes.get(ITEM)).toBe(1)
  })
})

describe('a mark with the ticket of an edition', () => {
  const origin: WorkOrigin = {
    kind: 'report',
    ticket: TICKET,
    arxivId: FIRST,
    report: 'daily',
    date: '2026-12-20'
  }
  it('that was refused as missing makes the page read its edition again', async () => {
    services.today.start()
    await flush()
    const { count } = reader.report
    const next = `2.${tokenFor('e')}`
    reader.report.auto = () => report(edition(), { ticket: next })
    reader.library.change.auto = () =>
      reader.library.reply({
        result: 'refused',
        reason: 'missing',
        works: [reader.library.stateOf(arxivKey(FIRST))],
        projects: null,
        notes: null
      })
    await act(() => setSaved(true, origin, arxivKey(FIRST)))
    expect(message()).toBe(libraryCopy.refused.missingReport)
    expect(reader.report.count).toBe(count + 1)
    expect(services.today.getSnapshot().reportTicket).toBe(next)
  })
})
