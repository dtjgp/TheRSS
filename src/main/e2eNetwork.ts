import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'

type Members = Record<string, unknown>

/** The objects whose functions reach the network from the main process. */
export interface NetworkTargets {
  readonly globals: object
  readonly http: object
  readonly https: object
  readonly net: object
  /** Makes the named imports of the built-in modules follow the replaced functions. */
  readonly syncBuiltins: () => void
}

/** These return a promise, so a caller that does not wait gets no exception. */
const ASYNCHRONOUS = new Set(['fetch', 'resolveHost'])

/** The host name only. The rest of an address can hold what a user typed, or a key. */
function hostOf(target: unknown): string {
  if (typeof target === 'string' || target instanceof URL) {
    const text = String(target)
    if (URL.canParse(text)) return new URL(text).hostname || 'an unknown host'
    // `resolveHost` gets a bare name.
    return /^[\w.-]+$/.test(text) ? text : 'an unknown host'
  }
  if (typeof target !== 'object' || target === null) return 'an unknown host'
  const { url, hostname, host } = target as Members
  if (url !== undefined) return hostOf(url)
  const name = hostname ?? host
  return typeof name === 'string' ? hostOf(`http://${name}`) : 'an unknown host'
}

export class MissingStandInError extends Error {
  constructor(target: unknown) {
    super(`The desktop tests have no stand-in for a request to ${hostOf(target)}`)
    this.name = 'MissingStandInError'
  }
}

/**
 * Lets every request of the main process fail at once in the desktop tests. A service without a
 * stand-in then breaks its test and can never reach a real source.
 */
export function refuseNetwork(targets: NetworkTargets): void {
  const refuse = (target: object, names: readonly string[]) => {
    for (const name of names) {
      const members = target as Members
      if (typeof members[name] !== 'function') continue
      const refused = function (address: unknown): unknown {
        const error = new MissingStandInError(address)
        if (ASYNCHRONOUS.has(name)) return Promise.reject(error)
        throw error
      }
      Object.defineProperty(members, name, { value: refused, configurable: true, writable: true })
      if (members[name] !== refused) throw new Error(`Cannot replace the network function ${name}`)
    }
  }
  refuse(targets.globals, ['fetch', 'WebSocket', 'EventSource'])
  refuse(targets.http, ['request', 'get'])
  refuse(targets.https, ['request', 'get'])
  refuse(targets.net, ['request', 'fetch', 'resolveHost', 'WebSocket'])
  targets.syncBuiltins()
}

/** What loads the pages. No function above can stop a request that comes from there. */
export interface FilteredSession {
  readonly webRequest: {
    onBeforeRequest(
      listener: (
        details: { readonly url: string },
        callback: (response: { cancel: boolean }) => void
      ) => void
    ): void
  }
}

/**
 * Files of this computer are allowed, whichever they are, and every request over the network is
 * refused. Images in `data:` never come to this filter.
 */
export function refuseSessionNetwork(session: FilteredSession): void {
  session.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({ cancel: !url.startsWith('file:///') })
  )
}

export function refuseMainNetwork(net: object, session: FilteredSession): void {
  refuseNetwork({ globals: globalThis, http, https, net, syncBuiltins: syncBuiltinESMExports })
  refuseSessionNetwork(session)
}

/**
 * True ends a start of the desktop tests before its database and windows. The pages of a
 * development server come over the network, so the tests load only the built ones.
 */
export function refuseDevelopmentServer(
  env: Readonly<Record<string, string | undefined>>,
  output: { write(line: string): void; exit(code: number): void }
): boolean {
  const address = env.ELECTRON_RENDERER_URL
  if (env.THERSS_E2E_FIXTURES !== '1' || address === undefined) return false
  output.write(`The desktop tests load only the built pages and not those of ${hostOf(address)}\n`)
  output.exit(1)
  return true
}
