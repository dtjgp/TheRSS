import type { DiscoveryService } from '../core/discovery/discoveryService'
import type { StillWanted } from '../core/stillWanted'
import type { SourceContentSnapshot } from '../shared/api'
import type { DiscoverySource } from '../shared/discovery'

export interface SourceCredentials {
  readonly githubToken?: string
  readonly huggingFaceToken?: string
}

export interface ProtectedRefresh {
  /** The page offers a refresh only while this is true. */
  readonly isReady: boolean
  refresh(
    source: DiscoverySource,
    credentials: SourceCredentials,
    stillWanted: StillWanted
  ): Promise<SourceContentSnapshot>
}

/**
 * The refresh of one source for the unified interface. It leaves saved and analysed records as they
 * are, and is refused when there is no library to ask. Only one runs at a time, but one whose
 * window was left cannot write any more and holds nobody up. Contract: M4_CONTRACT.md, section 3.
 */
export function createProtectedRefresh(discovery: DiscoveryService): ProtectedRefresh {
  let running: { readonly stillWanted: StillWanted } | null = null
  return {
    isReady: true,
    refresh: async (source, credentials, stillWanted) => {
      if (running?.stillWanted()) throw new Error('Another refresh of a source is running')
      const mine = { stillWanted }
      running = mine
      try {
        const options = { ...credentials, stillWanted, leavesKept: true }
        return await discovery.refreshSourceContent(source, options)
      } finally {
        if (running === mine) running = null
      }
    }
  }
}
