import type { TheRSSApi } from '../../../../shared/api'
import {
  LLM_WIKI_BATCH_MAX_IDS,
  llmWikiArxivIdSchema,
  type LlmWikiLibraryStatus
} from '../../../../shared/llmWikiLibrary'
import { Published, type Observable } from './observable'

export type WikiMatch = LlmWikiLibraryStatus | 'pending' | 'failed'

/** The wiki status of papers, by arXiv identifier without its version. All pages share it. */
export interface WikiStatusStore extends Observable<ReadonlyMap<string, WikiMatch>> {
  /**
   * Asks for papers that have no status yet, and again for those that failed. `again` asks for all
   * of them, without a new scan of the wiki; a known status stays until the answer.
   */
  readonly request: (arxivIds: readonly string[], again?: boolean) => void
  /** Reads the wiki again. Older replies for these papers are void. */
  readonly refresh: (arxivIds: readonly string[]) => void
}

export function createWikiStatusStore(api: Pick<TheRSSApi, 'getLlmWikiStatuses'>): WikiStatusStore {
  const published = new Published<ReadonlyMap<string, WikiMatch>>(new Map())
  /** The newest request of each paper. */
  const newest = new Map<string, number>()
  /** Papers with a new scan on its way. No other answer is newer. */
  const refreshing = new Map<string, number>()
  let requests = 0

  const send = (arxivIds: readonly string[], refresh: boolean, isKept: boolean) => {
    const request = ++requests
    for (const id of arxivIds) {
      newest.set(id, request)
      if (refresh) refreshing.set(id, request)
    }
    const end = () => {
      for (const id of arxivIds) if (refreshing.get(id) === request) refreshing.delete(id)
    }
    const put = (matchOf: (id: string) => WikiMatch) => {
      const next = new Map(published.getSnapshot())
      const current = arxivIds.filter((id) => newest.get(id) === request)
      for (const id of current) next.set(id, matchOf(id))
      if (current.length) published.publish(next)
    }
    if (!api.getLlmWikiStatuses) {
      end()
      return put(() => 'failed')
    }
    const known = published.getSnapshot()
    const shown = (id: string) => {
      const match = known.get(id)
      return isKept && match && match !== 'failed' ? match : 'pending'
    }
    if (arxivIds.some((id) => known.get(id) !== shown(id))) put(shown)
    api.getLlmWikiStatuses({ arxivIds: [...arxivIds], ...(refresh ? { refresh } : {}) }).then(
      ({ statuses }) => {
        end()
        put((id) => statuses[id] ?? 'failed')
      },
      () => {
        end()
        put(() => 'failed')
      }
    )
  }

  /** One wrong identifier would refuse its whole batch. */
  const sendAll = (
    given: readonly string[],
    { refresh = false, isKept = false },
    isWanted: (id: string) => boolean
  ) => {
    const ids = given.flatMap((id) => llmWikiArxivIdSchema.safeParse(id).data ?? [])
    const wanted = [...new Set(ids)].filter(isWanted)
    for (let start = 0; start < wanted.length; start += LLM_WIKI_BATCH_MAX_IDS)
      send(wanted.slice(start, start + LLM_WIKI_BATCH_MAX_IDS), refresh, isKept)
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    request: (arxivIds, again = false) =>
      sendAll(arxivIds, { isKept: again }, (id) => {
        if (again) return !refreshing.has(id)
        const known = published.getSnapshot().get(id)
        return known === undefined || known === 'failed'
      }),
    refresh: (arxivIds) => sendAll(arxivIds, { refresh: true }, () => true)
  }
}
