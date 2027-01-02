import type { TrialControl } from './control'

/** The classes of system calls that a trial never needs. */
export const BLOCKED_KINDS = [
  'fetch',
  'http',
  'net',
  'child_process',
  'shell',
  'share-menu',
  'safe-storage',
  'page'
] as const
export type BlockedKind = (typeof BLOCKED_KINDS)[number]

type Members = Record<string, unknown>

/** The objects whose functions are replaced; the real ones come from `runtime.ts`. */
export interface InterceptionTargets {
  readonly globals: object
  readonly http: object
  readonly https: object
  readonly childProcess: object
  readonly net: object
  readonly utilityProcess: object
  readonly shell: object
  readonly shareMenu: object
  readonly safeStorage: object
  /** Makes the named imports of the built-in modules follow the replaced functions. */
  readonly syncBuiltins: () => void
  readonly session: {
    readonly webRequest: {
      onBeforeRequest(
        listener: (
          details: { readonly url: string },
          callback: (response: { cancel: boolean }) => void
        ) => void
      ): void
    }
  }
}

const CHILD_PROCESS = ['spawn', 'exec', 'execFile', 'fork', 'spawnSync', 'execSync', 'execFileSync']
const SHELL = ['openExternal', 'openPath', 'showItemInFolder', 'trashItem']
const SAFE_STORAGE = [
  'isEncryptionAvailable',
  'encryptString',
  'decryptString',
  'isAsyncEncryptionAvailable',
  'encryptStringAsync',
  'decryptStringAsync'
]
/** These return a promise, so a caller that does not wait gets no exception. */
const ASYNCHRONOUS = new Set([
  'fetch',
  'resolveHost',
  'openExternal',
  'openPath',
  'trashItem',
  'isAsyncEncryptionAvailable',
  'encryptStringAsync',
  'decryptStringAsync'
])

export class TrialBlockedError extends Error {
  constructor(kind: BlockedKind, name: string) {
    super(`试用中不允许系统调用：${kind} ${name}`)
    this.name = 'TrialBlockedError'
  }
}

/** Installed before any service or window. A function that cannot be replaced stops the trial. */
export function installInterception(targets: InterceptionTargets, control: TrialControl): void {
  for (const kind of BLOCKED_KINDS) control.countBlocked(kind, 0)
  const block = (kind: BlockedKind, target: object, names: readonly string[]) => {
    for (const name of names) {
      const members = target as Members
      if (typeof members[name] !== 'function') continue
      const blocked = function (): unknown {
        control.countBlocked(kind)
        const error = new TrialBlockedError(kind, name)
        if (ASYNCHRONOUS.has(name)) return Promise.reject(error)
        throw error
      }
      Object.defineProperty(members, name, { value: blocked, configurable: true, writable: true })
      if (members[name] !== blocked) throw new Error(`无法拦截系统调用：${kind} ${name}`)
    }
  }
  block('fetch', targets.globals, ['fetch', 'WebSocket', 'EventSource'])
  block('http', targets.http, ['request', 'get'])
  block('http', targets.https, ['request', 'get'])
  block('net', targets.net, ['request', 'fetch', 'resolveHost', 'WebSocket'])
  block('child_process', targets.childProcess, CHILD_PROCESS)
  block('child_process', targets.utilityProcess, ['fork'])
  block('shell', targets.shell, SHELL)
  block('share-menu', targets.shareMenu, ['popup'])
  block('safe-storage', targets.safeStorage, SAFE_STORAGE)
  targets.syncBuiltins()

  targets.session.webRequest.onBeforeRequest(({ url }, callback) => {
    const cancel = !url.startsWith('file:')
    if (cancel) control.countBlocked('page')
    callback({ cancel })
  })
}
