import type { TheRSSApi } from '../../../../shared/api'
import type { LocalPaperLookup } from '../../../../shared/discoverHistory'
import { Published, type Observable } from './observable'

export type PaperMatch = LocalPaperLookup | { readonly status: 'pending' | 'failed' }

/** The local item of a report paper, by the identifier that was asked for. */
export interface LocalPapers extends Observable<ReadonlyMap<string, PaperMatch>> {
  /** Asks once; an answer stays until `invalidate`. Also repeats a failed request. */
  readonly request: (arxivId: string) => void
  /** Forgets everything. Requests that are still running are void; ask again for what is shown. */
  readonly invalidate: () => void
}

export function createLocalPapers(api: Pick<TheRSSApi, 'findLocalPaper'>): LocalPapers {
  const published = new Published<ReadonlyMap<string, PaperMatch>>(new Map())
  let generation = 0
  const put = (arxivId: string, match: PaperMatch) =>
    published.publish(new Map(published.getSnapshot()).set(arxivId, match))
  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    request: (arxivId) => {
      const known = published.getSnapshot().get(arxivId)
      if (known && known.status !== 'failed') return
      if (!api.findLocalPaper) return put(arxivId, { status: 'failed' })
      const mine = generation
      put(arxivId, { status: 'pending' })
      const settle = (match: PaperMatch) => {
        if (mine === generation) put(arxivId, match)
      }
      api.findLocalPaper(arxivId).then(settle, () => settle({ status: 'failed' }))
    },
    invalidate: () => {
      generation += 1
      if (published.getSnapshot().size) published.publish(new Map())
    }
  }
}
