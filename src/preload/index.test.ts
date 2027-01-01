import { expect, it, vi } from 'vitest'
import type { TheRSSApi } from '../shared/api'
import { LIBRARY_CHANNELS, UNIFIED_CHANNELS } from '../shared/ipc'

const electron = vi.hoisted(() => ({
  invoke: vi.fn(async () => undefined),
  on: vi.fn(),
  send: vi.fn(),
  removeListener: vi.fn(),
  expose: vi.fn()
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: electron.expose },
  ipcRenderer: electron
}))

async function loadApi(): Promise<TheRSSApi> {
  vi.resetModules()
  await import('./index')
  const [name, api] = electron.expose.mock.calls.at(-1) as unknown as [string, TheRSSApi]
  expect(name).toBe('therss')
  return api
}

it('gives every argument of a library call to the main process, which checks the list', async () => {
  const api = await loadApi()
  expect(Object.keys(api.library!)).toEqual(Object.keys(LIBRARY_CHANNELS))
  for (const [method, channel] of Object.entries(LIBRARY_CHANNELS)) {
    const call = api.library![method as keyof typeof LIBRARY_CHANNELS]
    await Reflect.apply(call, undefined, [false, 'EXTRA', 3])
    expect(electron.invoke).toHaveBeenLastCalledWith(channel, false, 'EXTRA', 3)
  }
})

it('has the methods of the unified interface, and checks a message about leaving', async () => {
  const api = await loadApi()
  const { leave, answerLeave, ...calls } = UNIFIED_CHANNELS
  expect(Object.keys(api.unified!)).toEqual([...Object.keys(calls), 'onLeave', 'answerLeave'])
  for (const [method, channel] of Object.entries(calls)) {
    await Reflect.apply(api.unified![method as keyof typeof calls], undefined, [{ a: 1 }, 'EXTRA'])
    expect(electron.invoke).toHaveBeenLastCalledWith(channel, { a: 1 }, 'EXTRA')
  }

  const listener = vi.fn()
  const stop = api.unified!.onLeave(listener)
  const [channel, handle] = electron.on.mock.calls.at(-1) as unknown as [
    string,
    (...args: unknown[]) => void
  ]
  expect(channel).toBe(leave)
  for (const message of [null, 'ask', {}, { kind: 'go', requestId: '1' }, { kind: 'ask' }])
    handle({}, message)
  handle({}, { kind: 'ask', requestId: '' })
  expect(listener).not.toHaveBeenCalled()
  handle({}, { kind: 'ask', requestId: '1' })
  expect(listener).toHaveBeenCalledExactlyOnceWith({ kind: 'ask', requestId: '1' })
  stop()
  expect(electron.removeListener).toHaveBeenCalledWith(leave, handle)

  const answer = { requestId: '1', notes: false, settings: false, saving: false }
  api.unified!.answerLeave(answer)
  expect(electron.send).toHaveBeenLastCalledWith(answerLeave, answer)
})
