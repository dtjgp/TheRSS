import { describe, expect, it } from 'vitest'
import {
  OneReadAtATime,
  ReportReadsStopped,
  ReportReadTimeout,
  type ReadFor
} from './reportReadQueue'

const turns = async () => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((next) => setImmediate(next))
}

/** Each read writes down its start, and ends when the test says so. */
function world(limit?: number) {
  const queue = new OneReadAtATime(limit)
  const events: string[] = []
  const ends = new Map<
    string,
    { resolve: (value: string) => void; reject: (error: Error) => void }
  >()
  const add = (name: string, who: ReadFor = 'page') =>
    queue.run(who, {
      read: () => {
        events.push(`${name} starts`)
        return new Promise<string>((resolve, reject) => ends.set(name, { resolve, reject }))
      },
      finish: (answer) => {
        events.push(`${name} ends`)
        return `${name} ${answer}`
      }
    })
  const end = async (name: string) => {
    ends.get(name)?.resolve('done')
    await turns()
  }
  return { queue, events, add, end, ends }
}

describe('one read at a time', () => {
  it('starts the next read after the answer of the last one was used', async () => {
    const { add, end, events } = world()
    const both = [add('one'), add('two')]
    await turns()
    expect(events).toEqual(['one starts'])
    await end('one')
    expect(events).toEqual(['one starts', 'one ends', 'two starts'])
    await end('two')
    expect(await Promise.all(both)).toEqual(['one done', 'two done'])
  })

  it('lets every page go before the background, and each in its order', async () => {
    const { add, end, events } = world()
    const all = [add('run', 'background'), add('run 2', 'background'), add('page'), add('page 2')]
    for (const name of ['run', 'page', 'page 2', 'run 2']) await end(name)
    await Promise.all(all)
    expect(events.filter((event) => event.endsWith('starts'))).toEqual([
      'run starts',
      'page starts',
      'page 2 starts',
      'run 2 starts'
    ])
  })

  it('goes on after an error of a read, and after one of its use', async () => {
    const { queue, add, end, ends } = world()
    const failed = add('failed')
    const thrown = queue.run('page', {
      read: () => {
        throw new Error('at once')
      },
      finish: () => undefined
    })
    const unused = queue.run('page', {
      read: async () => undefined,
      finish: () => {
        throw new Error('not stored')
      }
    })
    const last = add('last')
    ends.get('failed')?.reject(new Error('no file'))
    await expect(failed).rejects.toThrow('no file')
    await expect(thrown).rejects.toThrow('at once')
    await expect(unused).rejects.toThrow('not stored')
    await end('last')
    expect(await last).toBe('last done')
    // It is free again.
    const later = add('later')
    await end('later')
    expect(await later).toBe('later done')
  })

  it('lets a write wait among the pages', async () => {
    const { add, end, events } = world()
    const all = [add('run', 'background'), add('run 2', 'background')]
    all.push(add('page'), add('write', 'write'), add('page 2'))
    for (const name of ['run', 'page', 'write', 'page 2', 'run 2']) await end(name)
    await Promise.all(all)
    expect(events.filter((event) => event.endsWith('starts'))).toEqual(
      ['run', 'page', 'write', 'page 2', 'run 2'].map((name) => `${name} starts`)
    )
  })

  it('refuses all that has not started when the program ends, but not a write', async () => {
    const { queue, add, end, events } = world()
    const first = add('first')
    const refused = [add('page'), add('run', 'background')]
    const write = add('write', 'write')
    const ends = Promise.allSettled(refused)
    queue.stop()
    for (const one of await ends)
      expect(one).toMatchObject({ status: 'rejected', reason: expect.any(ReportReadsStopped) })
    await expect(add('late')).rejects.toBeInstanceOf(ReportReadsStopped)
    await end('first')
    await end('write')
    expect(await Promise.all([first, write])).toEqual(['first done', 'write done'])
    const next = add('next write', 'write')
    await end('next write')
    expect(await next).toBe('next write done')
    expect(events.filter((event) => event.endsWith('starts'))).toEqual([
      'first starts',
      'write starts',
      'next write starts'
    ])
  })

  it('gives up a read that does not answer, and never uses its late answer', async () => {
    const { add, end, ends, events } = world(20)
    const stuck = add('stuck')
    const next = add('next')
    await expect(stuck).rejects.toBeInstanceOf(ReportReadTimeout)
    await turns()
    expect(events).toEqual(['stuck starts', 'next starts'])
    await end('stuck')
    await end('next')
    expect(await next).toBe('next done')
    expect(events).not.toContain('stuck ends')
    const broken = add('broken')
    await expect(broken).rejects.toBeInstanceOf(ReportReadTimeout)
    // A late error reaches nobody. Vitest fails on an unhandled one.
    ends.get('broken')?.reject(new Error('too late'))
    await turns()
  })
})
