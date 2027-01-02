import { expect } from 'vitest'
import { loadNativeReportIo, type ReportIo } from './reportReaderFiles'

/**
 * Test-only fault injection around the production descriptor interface. `simulateIo()` wraps the
 * real native binding (or a deliberately broken fake in binding-validation tests), records every
 * operation with its descriptor, can shorten reads, and runs hooks around operations for swaps or
 * cancellation. There is no path-based stand-in: a missing binding fails these tests.
 */

export function nativeIo(): ReportIo {
  const io = loadNativeReportIo()
  expect(io, 'the therss-fsat native binding must be built for this test').not.toBeNull()
  return io!
}

export type IoOp = 'openRoot' | 'openAt' | 'listAt' | 'fstat' | 'read' | 'close'
export interface IoEvent {
  readonly op: IoOp
  /** The root path for openRoot, the entry name for openAt. */
  readonly name: string | null
  /** The descriptor used, or for openRoot/openAt the descriptor returned (set after success). */
  handle: number | null
  /** The directory descriptor openAt/listAt worked on. */
  readonly dir: number | null
  /** True when the operation started after `cancel()` was called. */
  readonly cancelled: boolean
}
export interface SimulatedIo {
  readonly io: ReportIo
  readonly inner: ReportIo
  readonly events: IoEvent[]
  readonly isActive: () => boolean
  cancel(): void
}
export interface SimulationOptions {
  readonly inner?: ReportIo
  /** Maximum bytes returned by one read call (simulates short reads). */
  readonly chunk?: number
  readonly before?: (event: IoEvent, simulation: SimulatedIo) => Promise<void> | void
  readonly after?: (event: IoEvent, simulation: SimulatedIo) => Promise<void> | void
}

export function simulateIo(options: SimulationOptions = {}): SimulatedIo {
  const inner = options.inner ?? nativeIo()
  let cancelled = false
  const events: IoEvent[] = []
  const simulation = {
    inner,
    events,
    isActive: () => !cancelled,
    cancel: () => {
      cancelled = true
    }
  } as SimulatedIo
  const run = async <T>(
    op: IoOp,
    detail: { name?: string; handle?: number; dir?: number },
    action: () => Promise<T>
  ): Promise<T> => {
    const event: IoEvent = {
      op,
      name: detail.name ?? null,
      handle: detail.handle ?? null,
      dir: detail.dir ?? null,
      cancelled
    }
    events.push(event)
    await options.before?.(event, simulation)
    try {
      const value = await action()
      if (op === 'openRoot' || op === 'openAt') event.handle = value as number
      return value
    } finally {
      await options.after?.(event, simulation)
    }
  }
  const io: ReportIo = {
    openRoot: (path) => run('openRoot', { name: path }, () => inner.openRoot(path)),
    openAt: (dir, name, kind) => run('openAt', { name, dir }, () => inner.openAt(dir, name, kind)),
    listAt: (dir, max) => run('listAt', { handle: dir, dir }, () => inner.listAt(dir, max)),
    fstat: (fd) => run('fstat', { handle: fd }, () => inner.fstat(fd)),
    read: (fd, buffer, offset, length, position) =>
      run('read', { handle: fd }, () =>
        inner.read(fd, buffer, offset, Math.min(length, options.chunk ?? length), position)
      ),
    close: (fd) => {
      events.push({ op: 'close', name: null, handle: fd, dir: null, cancelled })
      return inner.close(fd)
    }
  }
  return Object.assign(simulation, { io })
}

/** Operations other than releasing a descriptor that started after cancellation. */
export function operationsAfterCancel(simulation: SimulatedIo): IoEvent[] {
  return simulation.events.filter(({ cancelled, op }) => cancelled && op !== 'close')
}

/** Descriptors returned by openRoot/openAt that were never closed afterwards. */
export function leakedDescriptors(simulation: SimulatedIo): number[] {
  const open = new Set<number>()
  for (const { op, handle } of simulation.events) {
    if ((op === 'openRoot' || op === 'openAt') && handle !== null) open.add(handle)
    if (op === 'close' && handle !== null) open.delete(handle)
  }
  return [...open]
}

/**
 * What happened to the descriptor returned by `opened` until it was closed. `contentReads` counts
 * reads and listings of it, and entries opened below it when it is a directory.
 */
export function handleUse(simulation: SimulatedIo, opened: IoEvent) {
  const start = simulation.events.indexOf(opened)
  let contentReads = 0
  let closed = false
  for (const event of simulation.events.slice(start + 1)) {
    if (event.op === 'openAt' && event.dir === opened.handle) contentReads += 1
    if (event.handle !== opened.handle) continue
    if (event.op === 'close') {
      closed = true
      break
    }
    if (event.op === 'read' || event.op === 'listAt') contentReads += 1
  }
  return { contentReads, closed }
}
