import type { PaperInfoResult, WorkKey } from '../../../../../shared/library'
import { Published, type Observable } from '../../app/observable'
import type { BaseServices } from '../../app/services'
import { describedVersion } from './versions'

/** `kept`: arXiv returned a version that is stored here without an abstract. */
export type PaperInfoPhase = 'running' | PaperInfoResult

/**
 * What came of asking arXiv about a paper. It outlives the reader, so the user can go away while a
 * question is on its way. Each question is one press: nothing is asked again by itself. After `done`
 * the work has a text here, which is not always the answer to this question.
 */
export interface PaperInfos extends Observable<ReadonlyMap<WorkKey, PaperInfoPhase>> {
  /** Does nothing while the same paper is asked about. */
  readonly fetch: (key: WorkKey) => Promise<void>
}

export function createPaperInfos({
  library,
  localPapers
}: Pick<BaseServices, 'library' | 'localPapers'>): PaperInfos {
  const published = new Published<ReadonlyMap<WorkKey, PaperInfoPhase>>(new Map())
  const put = (key: WorkKey, phase: PaperInfoPhase) =>
    published.publish(new Map(published.getSnapshot()).set(key, phase))

  /** Without a usable reply only the library can tell whether the paper came. */
  const lookForLost = async (key: WorkKey): Promise<PaperInfoPhase> => {
    const record = await library.readWork(key)
    return record !== 'failed' && describedVersion(record) ? 'done' : 'failed'
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    fetch: async (key) => {
      if (published.getSnapshot().get(key) === 'running') return
      put(key, 'running')
      const said: { phase: PaperInfoResult | null } = { phase: null }
      const result = await library.read<PaperInfoResult>(`info:${key}`, async (api) => {
        const reply = await api.fetchPaperInfo(key)
        said.phase = reply.value
        return reply
      })
      // What arXiv answered stays true when the library changed meanwhile; only `done` is about it.
      const phase =
        typeof result === 'object'
          ? result.value
          : said.phase !== null && said.phase !== 'done'
            ? said.phase
            : await lookForLost(key)
      put(key, phase)
      if (phase !== 'done') return
      // The paper has a title now, also in the lists, and a version that can be analyzed.
      localPapers.invalidate()
      library.sourceChanged()
    }
  }
}
