import { describe, expect, it, vi } from 'vitest'
import { TrialControl } from './control'
import { BLOCKED_KINDS, installInterception } from './interception'

const functions = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, vi.fn()])) as Record<
    string,
    (...args: unknown[]) => unknown
  >

function setup() {
  let listener: Parameters<
    Parameters<typeof installInterception>[0]['session']['webRequest']['onBeforeRequest']
  >[0] = () => {}
  const targets = {
    globals: functions('fetch', 'WebSocket'),
    http: functions('request', 'get', 'createServer'),
    https: functions('request', 'get'),
    childProcess: functions('spawn', 'execFile'),
    net: functions('request', 'fetch', 'resolveHost'),
    utilityProcess: functions('fork'),
    shell: functions('openExternal', 'openPath', 'beep'),
    shareMenu: functions('popup'),
    safeStorage: functions('encryptStringAsync', 'encryptString'),
    syncBuiltins: vi.fn(),
    session: { webRequest: { onBeforeRequest: (value: typeof listener) => (listener = value) } }
  }
  const control = new TrialControl('id')
  return {
    targets,
    control,
    request: (url: string) => {
      const callback = vi.fn()
      listener({ url }, callback)
      return callback.mock.calls[0]![0] as { cancel: boolean }
    }
  }
}

describe('interception', () => {
  it('starts at 0 in every class and refuses each class at once', async () => {
    const { targets, control } = setup()
    const spawn = targets.childProcess.spawn!
    installInterception(targets, control)
    expect(control.blocked()).toEqual(Object.fromEntries(BLOCKED_KINDS.map((kind) => [kind, 0])))
    expect(targets.syncBuiltins).toHaveBeenCalledOnce()

    await expect(targets.globals.fetch!('https://a.example')).rejects.toThrow('fetch')
    expect(() => new (targets.globals.WebSocket as never as typeof WebSocket)('wss://a')).toThrow()
    expect(() => targets.http.get!()).toThrow('http')
    expect(() => targets.https.request!()).toThrow('http')
    await expect(targets.net.fetch!()).rejects.toThrow('net')
    expect(() => targets.net.request!()).toThrow('net')
    expect(() => targets.childProcess.spawn!()).toThrow('child_process')
    expect(() => targets.utilityProcess.fork!()).toThrow('child_process')
    await expect(targets.shell.openExternal!()).rejects.toThrow('shell')
    expect(() => targets.shareMenu.popup!()).toThrow('share-menu')
    await expect(targets.safeStorage.encryptStringAsync!()).rejects.toThrow('safe-storage')
    expect(() => targets.safeStorage.encryptString!()).toThrow('safe-storage')
    expect(control.blocked()).toEqual({
      fetch: 2,
      http: 2,
      net: 2,
      child_process: 2,
      shell: 1,
      'share-menu': 1,
      'safe-storage': 2,
      page: 0
    })
    expect(spawn).not.toHaveBeenCalled()
    targets.shell.beep!()
    expect(targets.http.createServer).not.toHaveBeenCalled()
  })

  it('lets a page load files only', () => {
    const { targets, control, request } = setup()
    installInterception(targets, control)
    expect(request('file:///app/unified.html')).toEqual({ cancel: false })
    expect(request('https://a.example/x.png')).toEqual({ cancel: true })
    expect(request('http://127.0.0.1/')).toEqual({ cancel: true })
    expect(control.blocked().page).toBe(2)
  })

  it('stops the trial when a function cannot be replaced', () => {
    const { targets, control } = setup()
    const shell = Object.freeze({ openExternal: () => undefined })
    expect(() => installInterception({ ...targets, shell }, control)).toThrow()
  })
})
