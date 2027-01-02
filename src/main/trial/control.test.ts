import { describe, expect, it, vi } from 'vitest'
import { TrialControl } from './control'

describe('control of a trial', () => {
  it('counts calls, holds them back and answers a given call', async () => {
    const control = new TrialControl('id')
    expect(await control.run('plan', 0, () => 'fixed')).toBe('fixed')
    control.answer('plan', { value: 'other' })
    control.answer('plan', { error: 'planned failure' }, 3)
    expect(await control.run('plan', 0, () => 'fixed')).toBe('other')
    await expect(control.run('plan', 0, () => 'fixed')).rejects.toThrow('planned failure')
    expect(await control.run('plan', 0, () => 'fixed')).toBe('fixed')
    expect(control.calls()).toEqual({ plan: 4 })

    control.pause('pdf')
    control.pause('pdf')
    const done = vi.fn()
    const held = control.run('pdf', 0, () => 'pdf').then(done)
    await Promise.resolve()
    expect(control.waiting('pdf')).toBe(1)
    expect(done).not.toHaveBeenCalled()
    control.answer('pdf', { value: 'late' }, 1)
    control.release('pdf')
    await held
    expect(done).toHaveBeenCalledWith('late')
    expect(control.waiting('pdf')).toBe(0)
    control.release('pdf')
    expect(await control.run('pdf', 0, () => 'pdf')).toBe('pdf')
  })

  it('ends a held, a delayed and a late call when it is canceled', async () => {
    const control = new TrialControl('id')
    const abort = new AbortController()
    control.pause('source:arxiv')
    const held = control.run('source:arxiv', 0, () => [], abort.signal)
    const delayed = control.run('source:github', 60_000, () => [], abort.signal)
    abort.abort()
    await expect(held).rejects.toThrow('Canceled')
    await expect(delayed).rejects.toThrow('Canceled')
    await expect(control.run('source:arxiv', 0, () => [], abort.signal)).rejects.toThrow('Canceled')
    await expect(control.run('source:github', 0, () => [], abort.signal)).rejects.toThrow(
      'Canceled'
    )
    expect(control.waiting('source:arxiv')).toBe(0)
  })

  it('waits for the default time and records what was not opened or shared', async () => {
    const control = new TrialControl('id')
    const signal = new AbortController().signal
    expect(await control.run('analysis', 5, () => 1, signal)).toBe(1)
    control.recordOpen({ type: 'https', host: 'arxiv.org' })
    control.recordShare({ title: 'Paper', url: 'https://arxiv.org/' })
    control.countBlocked('fetch')
    expect(control.opened()).toEqual([{ type: 'https', host: 'arxiv.org' }])
    expect(control.shared()).toEqual([{ title: 'Paper', url: 'https://arxiv.org/' }])
    expect(control.blocked()).toEqual({ fetch: 1 })
  })
})
