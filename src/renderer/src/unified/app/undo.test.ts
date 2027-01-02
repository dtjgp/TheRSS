import { describe, expect, it, vi } from 'vitest'
import { createUndoSlot, type UndoOutcome } from './undo'

const action = (outcome: UndoOutcome = 'done', owner = 'item:1', isValid = () => true) => ({
  owner,
  isValid,
  run: vi.fn(() => Promise.resolve(outcome))
})

describe('UndoSlot', () => {
  it('runs an action once', async () => {
    const undo = createUndoSlot()
    const listener = vi.fn()
    undo.subscribe(listener)
    await expect(undo.run()).resolves.toBe('none')
    const first = action()
    undo.set(first)
    expect(undo.getSnapshot()).toEqual({ available: true })
    const both = [undo.run(), undo.run()]
    expect(undo.getSnapshot()).toEqual({ available: false })
    await expect(Promise.all(both)).resolves.toEqual(['done', 'none'])
    await expect(undo.run()).resolves.toBe('none')
    expect(first.run).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('keeps only the newest action', async () => {
    const undo = createUndoSlot()
    const [first, second] = [action(), action('done', 'item:2')]
    undo.set(first)
    undo.set(second)
    expect(undo.current()).toBe(second)
    undo.expire('item:1')
    await undo.run()
    expect(first.run).not.toHaveBeenCalled()
    expect(second.run).toHaveBeenCalledOnce()
  })

  it('keeps an action that was busy, but not one that failed', async () => {
    const undo = createUndoSlot()
    undo.set(action('busy'))
    await expect(undo.run()).resolves.toBe('busy')
    expect(undo.getSnapshot().available).toBe(true)
    undo.set(action('failed'))
    await expect(undo.run()).resolves.toBe('failed')
    expect(undo.getSnapshot().available).toBe(false)
    undo.set({ ...action(), run: () => Promise.reject(new Error('SQLITE')) })
    await expect(undo.run()).resolves.toBe('failed')
  })

  it('never runs an action that is not valid any more, also when that changes back', async () => {
    const undo = createUndoSlot()
    let valid = false
    const old = action('done', 'paper', () => valid)
    undo.set(old)
    await expect(undo.run()).resolves.toBe('expired')
    valid = true
    await expect(undo.run()).resolves.toBe('none')
    expect(old.run).not.toHaveBeenCalled()
  })

  it('does not bring a busy action back after it expired or was replaced', async () => {
    const undo = createUndoSlot()
    let end!: (outcome: UndoOutcome) => void
    const slow = { ...action(), run: () => new Promise<UndoOutcome>((resolve) => (end = resolve)) }
    undo.set(slow)
    const running = undo.run()
    undo.expire('item:1')
    end('busy')
    await expect(running).resolves.toBe('busy')
    expect(undo.current()).toBeNull()
    undo.set(slow)
    const again = undo.run()
    const newer = action('done', 'item:2')
    undo.set(newer)
    end('done')
    await again
    expect(undo.current()).toBe(newer)
  })
})
