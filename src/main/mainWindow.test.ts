import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMainWindow, loadsPage, staysOpen } from './mainWindow'

/** M5_CONTRACT.md, section 7: a second start and the Dock icon end with one visible window. */
describe('SW4 the main window', () => {
  class FakeWindow {
    readonly calls: string[] = []
    destroyed = false
    constructor(public minimized = false) {}
    isDestroyed = () => this.destroyed
    destroy = () => void (this.destroyed = true)
    isMinimized = () => this.minimized
    restore = () => void this.calls.push('restore')
    show = () => void this.calls.push('show')
    focus = () => void this.calls.push('focus')
  }
  function setUp(first?: FakeWindow) {
    const state = {
      ...{ window: first, quitting: false, made: 0 },
      failures: [] as unknown[]
    }
    const waiting: ((window: FakeWindow | Error) => void)[] = []
    const main = createMainWindow<FakeWindow>({
      find: () => (state.window?.isDestroyed() ? undefined : state.window),
      create: () => {
        state.made += 1
        return new Promise((done, fail) =>
          waiting.push((result) => {
            if (result instanceof Error) return fail(result)
            state.window = result
            done(result)
          })
        )
      },
      isQuitting: () => state.quitting,
      onFailure: (error) => state.failures.push(error)
    })
    return { state, main, waiting }
  }

  it('restores a minimized window and brings an open one to the front', () => {
    const minimized = new FakeWindow(true)
    setUp(minimized).main.show()
    expect(minimized.calls).toEqual(['restore', 'show', 'focus'])
    const open = new FakeWindow()
    const { main, state } = setUp(open)
    main.show()
    expect([open.calls, state.made]).toEqual([['show', 'focus'], 0])
  })

  it('makes one window when none is left, also when it is asked again meanwhile', async () => {
    const { main, state, waiting } = setUp()
    main.show()
    main.show()
    // The window exists before it is ready, and it shows itself at the end.
    const window = (state.window = new FakeWindow())
    main.show()
    expect([state.made, window.calls]).toEqual([1, []])
    waiting[0]!(window)
    await vi.waitFor(() => expect(window.calls).toEqual(['show', 'focus']))
    expect(state.made).toBe(1)
  })

  it('makes no second window while the first start makes its own', async () => {
    const { main, state, waiting } = setUp()
    const first = main.create()
    main.show()
    expect(state.made).toBe(1)
    waiting[0]!(new FakeWindow())
    await first
  })

  it('R4b remembers the requests while it makes a window, and answers them once', async () => {
    const { main, waiting } = setUp()
    const window = new FakeWindow(true)
    const first = main.create()
    main.show()
    main.show()
    expect(window.calls).toEqual([])
    waiting[0]!(window)
    await first
    expect(window.calls).toEqual(['restore', 'show', 'focus'])
  })

  it('R4b leaves a window alone that nobody asked for meanwhile', async () => {
    const { main, state, waiting } = setUp()
    const first = main.create()
    const window = new FakeWindow()
    waiting[0]!(window)
    await first
    expect(window.calls).toEqual([])
    window.destroy()
    // The request that makes the window is no request of the time after it.
    main.show()
    const second = new FakeWindow()
    waiting[1]!(second)
    await vi.waitFor(() => expect(state.window).toBe(second))
    await Promise.resolve()
    expect(second.calls).toEqual([])
  })

  it('R4b forgets the request when the window fails, is closed, or the user quits', async () => {
    for (const end of ['failure', 'closed', 'quit'] as const) {
      const { main, state, waiting } = setUp()
      const first = main.create().catch(() => undefined)
      main.show()
      const window = (state.window = new FakeWindow())
      if (end === 'closed') window.destroy()
      state.quitting = end === 'quit'
      waiting[0]!(end === 'failure' ? new Error('failed') : window)
      await first
      expect(window.calls, end).toEqual([])
      window.destroy()
      state.quitting = false
      const next = main.create()
      const other = new FakeWindow()
      waiting[1]!(other)
      await next
      expect(other.calls, end).toEqual([])
    }
  })

  it('R4 removes a window that is not complete, says so, and makes another one next time', async () => {
    const { main, state, waiting } = setUp()
    main.show()
    const empty = (state.window = new FakeWindow())
    waiting[0]!(new Error('failed'))
    await vi.waitFor(() => expect(state.failures).toEqual([new Error('failed')]))
    expect([empty.destroyed, empty.calls]).toEqual([true, []])
    main.show()
    expect(state.made).toBe(2)
    main.show()
    const complete = new FakeWindow()
    waiting[1]!(complete)
    await vi.waitFor(() => expect(complete.calls).toEqual(['show', 'focus']))
    expect([state.made, state.failures.length]).toEqual([2, 1])
  })

  it('R4 gives the failure of the first window to the start, without the empty window', async () => {
    const { main, state, waiting } = setUp()
    const first = main.create()
    const empty = (state.window = new FakeWindow())
    waiting[0]!(new Error('failed'))
    await expect(first).rejects.toThrow('failed')
    expect([empty.destroyed, state.failures]).toEqual([true, []])
  })

  it('makes nothing and says nothing while the application quits', async () => {
    const { main, state, waiting } = setUp()
    main.show()
    state.quitting = true
    waiting[0]!(new Error('closed'))
    await new Promise((done) => setTimeout(done))
    main.show()
    expect([state.made, state.failures]).toEqual([1, []])
  })

  it('Q1 leaves the window alone that is there when the user quits', async () => {
    const { main, state, waiting } = setUp()
    const first = main.create()
    main.show()
    const window = (state.window = new FakeWindow())
    state.quitting = true
    waiting[0]!(window)
    await expect(first).resolves.toBe(window)
    main.show()
    expect([window.calls, window.destroyed, state.made]).toEqual([[], false, 1])
  })

  it('takes a window that the user closed for no failure', async () => {
    const window = new FakeWindow()
    await expect(staysOpen(window, Promise.resolve())).resolves.toBe(true)
    await expect(staysOpen(window, Promise.reject(new Error('failed')))).rejects.toThrow('failed')
    window.destroy()
    await expect(staysOpen(window, Promise.resolve())).resolves.toBe(false)
    await expect(staysOpen(window, Promise.reject(new Error('gone')))).resolves.toBe(false)
  })
})

/** Electron ends a load with ERR_ABORTED (-3) when another load or a stop comes meanwhile. */
describe('R4 the load of a page', () => {
  const problem = (errno: number, code = '') =>
    Object.assign(new Error(`${code} (${errno})`), { errno, code })
  const later = () => new Promise((done) => setTimeout(done, 30))
  function setUp() {
    const steps: string[] = []
    const window = Object.assign(new EventEmitter(), {
      gone: false,
      isDestroyed: (): boolean => window.gone,
      webContents: Object.assign(new EventEmitter(), {
        stop: () => void steps.push('stop'),
        isLoading: () => state.loading,
        isDestroyed: () => state.pageGone
      })
    })
    const state = { quitting: false, loading: false, pageGone: false }
    const loads: { done: () => void; fail: (error: Error) => void }[] = []
    const ended = vi.fn()
    const result = loadsPage(
      window,
      () => {
        // A window that closes during the load, also at once, ends the wait.
        expect(window.listenerCount('closed')).toBe(1)
        steps.push('load')
        return new Promise<void>((done, fail) => loads.push({ done, fail }))
      },
      () => state.quitting
    )
    result.then(ended, ended)
    const close = () => {
      window.gone = true
      window.emit('closed')
    }
    const listeners = () => [...window.eventNames(), ...window.webContents.eventNames()]
    return { window, steps, state, loads, ended, result, close, listeners }
  }

  it('needs one load, and no event of the page', async () => {
    const { loads, result, listeners } = setUp()
    loads[0]!.done()
    await expect(result).resolves.toBe(true)
    expect([loads.length, listeners()]).toEqual([1, []])
  })

  it.each(['', 'ERR_ABORTED'])(
    'loads the page once again after -3 with the name "%s", and then succeeds',
    async (code) => {
      const { loads, ended, result, listeners } = setUp()
      loads[0]!.fail(problem(-3, code))
      await later()
      expect([loads.length, ended.mock.calls]).toEqual([2, []])
      loads[1]!.done()
      await expect(result).resolves.toBe(true)
      expect(listeners()).toEqual([])
    }
  )

  it.each([1, 2])('waits for the close when load %d fails because its page is gone', async (at) => {
    const { state, loads, ended, result, close, listeners } = setUp()
    if (at === 2) {
      loads[0]!.fail(problem(-3))
      await later()
    }
    // So does Electron 45 at the close: the code of a real failure, before the window is gone.
    state.pageGone = true
    loads.at(-1)!.fail(problem(-2, 'ERR_FAILED'))
    await later()
    expect(ended).not.toHaveBeenCalled()
    close()
    await expect(result).resolves.toBe(false)
    expect([loads.length, listeners()]).toEqual([at, []])
  })

  it.each([1, 2])(
    'fails at once with any other code in load %d, also without a page',
    async (at) => {
      const { state, loads, result, listeners } = setUp()
      if (at === 2) {
        loads[0]!.fail(problem(-3))
        await later()
      }
      state.pageGone = true
      loads.at(-1)!.fail(problem(-6, 'ERR_FILE_NOT_FOUND'))
      // The window never closes here.
      await expect(result).rejects.toThrow('ERR_FILE_NOT_FOUND')
      expect([loads.length, listeners()]).toEqual([at, []])
    }
  )

  it('reports the same code when the page is there, as after the end of its process', async () => {
    const { loads, result } = setUp()
    loads[0]!.fail(problem(-2, 'ERR_FAILED'))
    await expect(result).rejects.toThrow('ERR_FAILED')
  })

  it('stops what still loads, and begins the second load only when nothing loads', async () => {
    const { steps, state, loads, result } = setUp()
    state.loading = true
    loads[0]!.fail(problem(-3))
    await vi.waitFor(() => expect(steps).toEqual(['load', 'stop']))
    await new Promise((done) => setTimeout(done, 40))
    // Until now Electron would give the end of the other load to a new one.
    expect(loads).toHaveLength(1)
    state.loading = false
    await vi.waitFor(() => expect(steps).toEqual(['load', 'stop', 'load']))
    loads[1]!.done()
    await expect(result).resolves.toBe(true)
  })

  it.each(['closed', 'quit'] as const)(
    'loads nothing more when it is %s before that',
    async (end) => {
      const { steps, state, loads, result, close, listeners } = setUp()
      state.loading = true
      loads[0]!.fail(problem(-3))
      await vi.waitFor(() => expect(steps).toEqual(['load', 'stop']))
      if (end === 'closed') {
        close()
        await expect(result).resolves.toBe(false)
      } else {
        state.quitting = true
        await expect(result).resolves.toBe(false)
      }
      state.loading = false
      await new Promise((done) => setTimeout(done, 40))
      expect([loads.length, listeners()]).toEqual([1, []])
    }
  )

  describe('while the first load does not stop', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())
    const stopping = async () => {
      const load = setUp()
      load.state.loading = true
      load.loads[0]!.fail(problem(-3))
      await vi.advanceTimersByTimeAsync(4_900)
      expect([load.steps, load.ended.mock.calls]).toEqual([['load', 'stop'], []])
      return load
    }

    it('fails after five seconds, says why, and loads nothing more', async () => {
      const { state, loads, result, listeners } = await stopping()
      const failure = expect(result).rejects.toThrow('did not stop within 5 seconds')
      await vi.advanceTimersByTimeAsync(200)
      await failure
      state.loading = false
      await vi.advanceTimersByTimeAsync(5_000)
      expect([loads.length, listeners(), vi.getTimerCount()]).toEqual([1, [], 0])
    })

    it('Q2 fails when it stops only after the limit, and nothing looked in time', async () => {
      const { state, loads, result } = await stopping()
      const failure = expect(result).rejects.toThrow('did not stop within 5 seconds')
      const now = performance.now()
      vi.spyOn(performance, 'now').mockReturnValue(now + 200)
      state.loading = false
      await vi.advanceTimersByTimeAsync(10)
      vi.mocked(performance.now).mockRestore()
      await vi.advanceTimersByTimeAsync(10)
      expect(loads).toHaveLength(1)
      await failure
    })

    it('Q2 looks for the last time at the limit', async () => {
      const { ended } = await stopping()
      const [now, start] = [performance.now(), Date.now()]
      // The next look has 7 ms left, and so it does not wait 10 ms.
      vi.spyOn(performance, 'now').mockImplementation(() => now + 83 + Date.now() - start)
      try {
        await vi.advanceTimersByTimeAsync(18)
        expect(ended).toHaveBeenCalledOnce()
      } finally {
        vi.mocked(performance.now).mockRestore()
      }
    })

    it('gives the second load all the time that it needs', async () => {
      const { state, loads, ended, result } = await stopping()
      state.loading = false
      await vi.advanceTimersByTimeAsync(60_000)
      expect([loads.length, ended.mock.calls, vi.getTimerCount()]).toEqual([2, [], 0])
      loads[1]!.done()
      await expect(result).resolves.toBe(true)
    })

    it('ends at once when the window closes, and keeps no timer', async () => {
      const { result, close, listeners } = await stopping()
      close()
      await expect(result).resolves.toBe(false)
      expect([listeners(), vi.getTimerCount()]).toEqual([[], 0])
    })

    it('ends when the user quits, and keeps no timer', async () => {
      const { state, loads, result, listeners } = await stopping()
      state.quitting = true
      await vi.advanceTimersByTimeAsync(10)
      await expect(result).resolves.toBe(false)
      expect([loads.length, listeners(), vi.getTimerCount()]).toEqual([1, [], 0])
    })
  })

  describe.each([1, 2])('Q1 when the user quits during load %d', (count) => {
    const quitting = async () => {
      const load = setUp()
      if (count === 2) load.loads[0]!.fail(problem(-3))
      await later()
      load.state.quitting = true
      await later()
      return load
    }

    it.each(['done', -3, -6] as const)('is no success and no failure: %s', async (end) => {
      const { loads, result, listeners } = await quitting()
      if (end === 'done') loads.at(-1)!.done()
      else loads.at(-1)!.fail(problem(end))
      await expect(result).resolves.toBe(false)
      expect([loads.length, listeners()]).toEqual([count, []])
    })

    it('waits for a load without an answer until the window closes', async () => {
      const { loads, ended, result, close, listeners } = await quitting()
      expect(ended).not.toHaveBeenCalled()
      close()
      await expect(result).resolves.toBe(false)
      expect([loads.length, listeners()]).toEqual([count, []])
    })
  })

  it('does not take the late end of the old page for a success', async () => {
    const { window, loads, ended, result } = setUp()
    const page = window.webContents
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    loads[0]!.fail(problem(-3))
    // The other load never got its page, and the old page finishes only now.
    page.emit('did-finish-load')
    page.emit('did-stop-loading')
    await later()
    expect([loads.length, ended.mock.calls]).toEqual([2, []])
    const failure = expect(result).rejects.toThrow('(-3)')
    loads[1]!.fail(problem(-3))
    await failure
  })

  it.each([-3, -6])(
    'fails when the second load fails with %d, without a third one',
    async (code) => {
      const { loads, result, listeners } = setUp()
      const failure = expect(result).rejects.toThrow(`(${code})`)
      loads[0]!.fail(problem(-3))
      await later()
      loads[1]!.fail(problem(code))
      await failure
      await later()
      expect([loads.length, listeners()]).toEqual([2, []])
    }
  )

  it('does not load again after any other error', async () => {
    const { loads, result, listeners } = setUp()
    loads[0]!.fail(problem(-6))
    await expect(result).rejects.toThrow('(-6)')
    await later()
    expect([loads.length, listeners()]).toEqual([1, []])
  })

  it.each([1, 2])(
    'ends when the window closes during load %d, before its answer',
    async (count) => {
      const { loads, result, close, listeners } = setUp()
      if (count === 2) loads[0]!.fail(problem(-3))
      await later()
      close()
      await expect(result).resolves.toBe(false)
      expect(listeners()).toEqual([])
      // The late answer starts nothing, and Vitest would report a rejection that nobody handles.
      loads.at(-1)!.fail(problem(-3))
      await later()
      expect(loads).toHaveLength(count)
    }
  )

  it('does not load again when the window closes just after the first answer', async () => {
    const { loads, result, close } = setUp()
    loads[0]!.fail(problem(-3))
    await Promise.resolve()
    close()
    await expect(result).resolves.toBe(false)
    await later()
    expect(loads).toHaveLength(1)
  })

  it('does not load again when the user quits', async () => {
    const { state, loads, result, listeners } = setUp()
    state.quitting = true
    loads[0]!.fail(problem(-3))
    await expect(result).resolves.toBe(false)
    await later()
    expect([loads.length, listeners()]).toEqual([1, []])
  })
})
