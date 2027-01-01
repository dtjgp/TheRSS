import { describe, expect, it, vi } from 'vitest'
import { SourceEpoch } from './sourceEpoch'

describe('the epochs of the report folder', () => {
  it('starts without a folder and without a change', () => {
    const source = new SourceEpoch()
    const listener = vi.fn()
    source.subscribe(listener)
    source.syncScope(null)
    expect(source.sourceEpoch).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('starts a new epoch only for another folder, also for one that was there before', () => {
    const source = new SourceEpoch()
    const epochs = ['src_a', 'src_a', 'src_b', 'src_a', null, null].map((scope) => {
      source.syncScope(scope)
      return source.sourceEpoch
    })
    expect(epochs).toEqual([1, 1, 2, 3, 4, 4])
  })

  it('tells every listener after the change, and none that left', () => {
    const source = new SourceEpoch()
    const seen: number[] = []
    const other = vi.fn()
    const leave = source.subscribe(() => seen.push(source.sourceEpoch))
    source.subscribe(other)
    source.syncScope('src_a')
    source.syncScope('src_a')
    leave()
    source.syncScope('src_b')
    expect(seen).toEqual([1])
    expect(other).toHaveBeenCalledTimes(2)
  })

  it('keeps two sources apart', () => {
    const [one, other] = [new SourceEpoch(), new SourceEpoch()]
    one.syncScope('src_a')
    expect([one.sourceEpoch, other.sourceEpoch]).toEqual([1, 0])
  })
})
