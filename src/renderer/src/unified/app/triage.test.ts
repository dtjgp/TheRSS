import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { WorkKey } from '../../../../shared/library'
import type { LocalResearchRecord } from '../../../../shared/localResearch'
import { FakeMethod, flush } from '../today/fakeReader.testSupport'
import { arxivKey } from './fakeLibrary.testSupport'
import { createTriage, type ItemSource, type ItemTarget } from './triage'

const ITEM = 'arxiv:2612.24109'
const stored = { id: ITEM, title: 'Saved title' } as DashboardItem
const target: ItemTarget = {
  itemId: ITEM,
  itemKind: 'paper',
  title: 'Search title',
  externalId: '2612.24109v2',
  sessionId: 'session'
}

/** A database that has the item saved or not. */
function setup() {
  let saved = false
  const read = new FakeMethod<unknown, LocalResearchRecord | null>(() =>
    saved ? { kind: 'saved', item: stored } : null
  )
  const onWritten = vi.fn()
  const triage = createTriage({ api: { getLocalResearch: read.invoke }, onWritten })
  return { triage, onWritten, read, store: (value: boolean) => (saved = value) }
}
let f: ReturnType<typeof setup>
beforeEach(() => {
  f = setup()
})

describe('hold', () => {
  it('locks the item until its end and counts only new content', () => {
    const end = f.triage.hold(ITEM)
    expect(f.triage.getSnapshot().busy).toEqual(new Set([ITEM]))
    end(false)
    expect(f.triage.getSnapshot().busy.size).toBe(0)
    expect(f.triage.getSnapshot().changes.size).toBe(0)
    f.triage.hold(ITEM)(true)
    expect(f.triage.getSnapshot().changes.get(ITEM)).toBe(1)
  })

  it('locks it until the last of two writes ended', async () => {
    const ends = [f.triage.hold(ITEM), f.triage.hold(ITEM)]
    ends[0]!(false)
    expect(f.triage.getSnapshot().busy.has(ITEM)).toBe(true)
    await expect(f.triage.withSource(target, () => Promise.resolve())).rejects.toThrow()
    ends[1]!(false)
    await expect(f.triage.withSource(target, () => Promise.resolve('ok'))).resolves.toBe('ok')
  })

  it('leaves other items alone', () => {
    f.triage.hold(ITEM)
    expect(f.triage.getSnapshot().busy.has('other')).toBe(false)
  })
})

describe('withSource', () => {
  const use = vi.fn((source: ItemSource) => Promise.resolve(source.kind))
  beforeEach(() => {
    use.mockClear()
  })

  it('uses the saved record and never the search of a saved item', async () => {
    f.store(true)
    await expect(f.triage.withSource(target, use)).resolves.toBe('saved')
    expect(use).toHaveBeenCalledExactlyOnceWith({ kind: 'saved', item: stored })
    expect(f.triage.getSnapshot().changes.size).toBe(0)
    expect(f.onWritten).toHaveBeenCalledOnce()
  })

  it('uses the search or the stored item when nothing is saved', async () => {
    await expect(f.triage.withSource(target, use)).resolves.toBe('session')
    expect(use).toHaveBeenLastCalledWith({ kind: 'session', sessionId: 'session' })
    const local = { ...target, sessionId: null }
    await expect(f.triage.withSource(local, use)).resolves.toBe('local')
  })

  it('unlocks when the call was sent and counts the change when it ends', async () => {
    let fail!: (error: Error) => void
    const used = f.triage.withSource(target, () => new Promise((_, reject) => (fail = reject)))
    expect(f.triage.getSnapshot().busy.has(ITEM)).toBe(true)
    await flush()
    expect(f.triage.getSnapshot().busy.size).toBe(0)
    expect(f.triage.getSnapshot().changes.size).toBe(0)
    fail(new Error('cancelled'))
    await expect(used).rejects.toThrow('cancelled')
    expect(f.triage.getSnapshot().changes.get(ITEM)).toBe(1)
  })

  it('calls nothing when the item is in use or its record is unknown', async () => {
    f.read.auto = null
    const first = f.triage.withSource(target, use)
    await expect(f.triage.withSource(target, use)).rejects.toThrow()
    f.read.last.fail()
    await expect(first).rejects.toThrow()
    expect(use).not.toHaveBeenCalled()
    expect(f.triage.getSnapshot().busy.size).toBe(0)
  })
})

describe('R11: two versions of one work', () => {
  const key = arxivKey('2612.24109')
  const at = (version: string, workKey: WorkKey | null = key): ItemTarget => ({
    ...target,
    itemId: `${ITEM}${version}`,
    workKey
  })
  const isChecking = (of = key) => f.triage.checking(of) !== null
  const send = () => Promise.resolve()

  it.each([
    ['first', [0, 1]],
    ['last', [1, 0]]
  ] as const)('are both waited for when the first one ends %s', async (_name, order) => {
    f.read.auto = null
    const uses = [f.triage.withSource(at('v1'), send), f.triage.withSource(at('v2'), send)]
    const waiting = f.triage.checking(key)!
    let isOver = false
    void waiting.then(() => (isOver = true))
    f.read.calls[order[0]]!.reply(null)
    await uses[order[0]]
    await flush()
    expect([isChecking(), isOver]).toEqual([true, false])
    f.read.calls[order[1]]!.reply(null)
    await uses[order[1]]
    await flush()
    expect([isChecking(), isOver]).toEqual([false, true])
  })

  it('do not hold the marks of another work, but an unknown work can be every one', async () => {
    const other = arxivKey('2612.24110')
    f.read.auto = null
    const known = f.triage.withSource(at('v1'), send)
    expect([isChecking(), isChecking(other)]).toEqual([true, false])
    f.read.last.reply(null)
    await known
    const unknown = f.triage.withSource(at('v2', null), send)
    expect([isChecking(), isChecking(other)]).toEqual([true, true])
    f.read.last.fail()
    await expect(unknown).rejects.toThrow()
    expect([isChecking(), isChecking(other)]).toEqual([false, false])
  })
})
