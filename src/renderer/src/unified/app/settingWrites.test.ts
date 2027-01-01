import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeMethod } from '../today/fakeMethod.testSupport'
import { createSettingWrites, isBlocked, type SettingResult } from './settingWrites'

const settle = () => vi.advanceTimersByTimeAsync(0)
function setup() {
  const writes = createSettingWrites()
  const write = new FakeMethod<void, SettingResult>(null)
  const reread = new FakeMethod<void, boolean>(null)
  const run = (item = 'daily') =>
    writes.run('reader', {
      item,
      write: () => write.invoke(),
      reread: () => reread.invoke()
    })
  return { writes, write, reread, run, state: () => writes.of('reader') }
}
let f: ReturnType<typeof setup>
beforeEach(() => {
  vi.useFakeTimers()
  f = setup()
})
afterEach(() => vi.useRealTimers())

describe('the common rule for writes', () => {
  it('starts without a text, and nothing is blocked', () => {
    expect(f.state()).toEqual({ phase: 'idle', item: null })
    expect(isBlocked(f.state())).toBe(false)
    expect(f.writes.isWriting()).toBe(false)
  })

  const reason = () => 'reason'
  it.each([
    [{ status: 'saved' }, { phase: 'saved', item: 'daily' }],
    [{ status: 'not-saved' }, { phase: 'not-saved', item: 'daily' }],
    [
      { status: 'refused', text: reason },
      { phase: 'refused', item: 'daily', text: reason }
    ]
  ] as const)('shows %o beside its item and reads nothing again', async (result, expected) => {
    const done = f.run()
    expect(f.state()).toEqual({ phase: 'saving', item: 'daily', isLong: false })
    f.write.last.reply(result)
    expect(await done).toEqual(result)
    expect(f.state()).toEqual(expected)
    expect(isBlocked(f.state())).toBe(false)
    expect(f.reread.count).toBe(0)
  })

  it('blocks the group while a reply is missing, says so after 10 s and never repeats', async () => {
    void f.run()
    expect(await f.run('weekly')).toBeNull()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(f.state()).toMatchObject({ isLong: false })
    await vi.advanceTimersByTimeAsync(1)
    expect(f.state()).toEqual({ phase: 'saving', item: 'daily', isLong: true })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(f.write.count).toBe(1)
    expect([isBlocked(f.state()), f.writes.isWriting()]).toEqual([true, true])
    f.write.last.reply({ status: 'saved' })
    await settle()
    expect([isBlocked(f.state()), f.writes.isWriting()]).toEqual([false, false])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.state().phase).toBe('saved')
  })

  it('keeps different objects apart', async () => {
    void f.run()
    const other = f.writes.run('sources', {
      item: 'arxiv',
      write: async () => ({ status: 'saved' }),
      reread: async () => true
    })
    expect(await other).toEqual({ status: 'saved' })
    expect(f.state().phase).toBe('saving')
  })

  it.each(['reply', 'fail'] as const)('reads again after an unknown result (%s)', async (end) => {
    void f.run()
    if (end === 'fail') f.write.last.fail()
    else f.write.last.reply({ status: 'unknown' })
    await settle()
    expect(f.state()).toEqual({ phase: 'rereading', item: 'daily' })
    // Nothing is being saved any more, but nobody knows the stored value yet.
    expect([isBlocked(f.state()), f.writes.isWriting()]).toEqual([true, false])
    expect(await f.run()).toBeNull()
    f.reread.last.reply(true)
    await settle()
    expect(f.state()).toEqual({ phase: 'unknown', item: 'daily' })
    expect(isBlocked(f.state())).toBe(false)
    expect(f.write.count).toBe(1)
  })

  it('stays blocked until the stored value was read', async () => {
    void f.run()
    f.write.last.fail()
    await settle()
    f.reread.last.reply(false)
    await settle()
    expect(f.state()).toEqual({ phase: 'unread', item: 'daily' })
    f.writes.clear('reader')
    expect(await f.run()).toBeNull()
    void f.writes.reread('reader')
    void f.writes.reread('reader')
    expect(f.reread.count).toBe(2)
    f.reread.last.fail()
    await settle()
    expect(f.state().phase).toBe('unread')
    void f.writes.reread('reader')
    f.reread.last.reply(true)
    await settle()
    expect(f.state().phase).toBe('unknown')
    f.writes.clear('reader')
    expect(f.state().phase).toBe('idle')
  })
})
