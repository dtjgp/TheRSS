import {
  FAILED,
  NOT_SAVED,
  UNKNOWN,
  unifiedReplySchemas,
  type UiEnvironment,
  type UnifiedApi,
  type UnifiedCall
} from '../../../../shared/unifiedSettings'

/** The calls that answer. They never reject, and every reply was checked in the page, too. */
export type UnifiedCalls = Omit<Pick<UnifiedApi, UnifiedCall>, 'getEnvironment'> & {
  /** Null when it cannot be read. */
  readonly getEnvironment: () => Promise<UiEnvironment | null>
}

/**
 * A read without a valid reply has failed. A write without one can be stored, so its result is
 * unknown; only when there is no interface it is certain that nothing was sent.
 */
export function createUnifiedCalls(api: UnifiedApi | undefined): UnifiedCalls {
  const checked = async <K extends UnifiedCall, Fallback>(
    method: K,
    send: () => Promise<Awaited<ReturnType<UnifiedApi[K]>>>,
    lost: Fallback
  ): Promise<Awaited<ReturnType<UnifiedApi[K]>> | Fallback> => {
    try {
      // The error is not passed on: it can have a path or the input in it.
      const reply = unifiedReplySchemas[method].safeParse(await send())
      return reply.success ? (reply.data as Awaited<ReturnType<UnifiedApi[K]>>) : lost
    } catch {
      return lost
    }
  }
  if (!api) {
    const failed = async () => FAILED
    const notSaved = async () => NOT_SAVED
    return {
      getEnvironment: async () => null,
      savePreference: notSaved,
      getStatistics: failed,
      saveProvider: notSaved,
      testProvider: failed,
      clearProviderKey: notSaved,
      getWiki: failed,
      saveWikiPath: notSaved
    }
  }
  return {
    getEnvironment: () => checked('getEnvironment', () => api.getEnvironment(), null),
    savePreference: (change) =>
      checked('savePreference', () => api.savePreference(change), UNKNOWN),
    getStatistics: (query) => checked('getStatistics', () => api.getStatistics(query), FAILED),
    saveProvider: (input) => checked('saveProvider', () => api.saveProvider(input), UNKNOWN),
    testProvider: () => checked('testProvider', () => api.testProvider(), FAILED),
    clearProviderKey: () => checked('clearProviderKey', () => api.clearProviderKey(), UNKNOWN),
    getWiki: () => checked('getWiki', () => api.getWiki(), FAILED),
    saveWikiPath: (path) => checked('saveWikiPath', () => api.saveWikiPath(path), UNKNOWN)
  }
}
