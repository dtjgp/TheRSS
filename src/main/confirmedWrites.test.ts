import { expect, it, vi } from 'vitest'
import { createConfirmedWrites } from './confirmedWrites'

const later = () => new Promise((resolve) => setTimeout(resolve, 0))

it('waits for every confirmed write, also for one that starts while it waits', async () => {
  const writes = createConfirmedWrites()
  let endFirst!: (value: string) => void
  let endSecond!: (error: Error) => void
  const first = writes.run(() => new Promise<string>((resolve) => (endFirst = resolve)))
  const ended = vi.fn()
  const settled = writes.settled().then(ended)
  await later()
  const second = writes.run(() => new Promise<string>((_, reject) => (endSecond = reject)))
  endFirst('receipt')
  expect(await first).toBe('receipt')
  await later()
  expect(ended).not.toHaveBeenCalled()
  endSecond(new Error('The write failed'))
  await expect(second).rejects.toThrow('The write failed')
  await settled
  expect(ended).toHaveBeenCalledOnce()
})

it('registers the write in the turn of the call, and does not wait without one', async () => {
  const writes = createConfirmedWrites()
  await writes.settled()
  const ended = vi.fn()
  let settled!: Promise<void>
  // The write itself sees that it is registered already.
  await writes.run(async () => {
    settled = writes.settled().then(ended)
    await later()
    expect(ended).not.toHaveBeenCalled()
  })
  await settled
  await expect(
    writes.run(() => {
      throw new Error('At once')
    })
  ).rejects.toThrow('At once')
  await writes.settled()
})
