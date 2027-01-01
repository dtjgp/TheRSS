import type { DiscoveryItem } from '../shared/discovery'
import type { PaperInfoResult, WorkKey } from '../shared/library'
import { fetchArxivPaper, type ArxivPaperLookup } from '../core/sources/arxiv/arxivClient'
import { hasSummary, type FoundItem } from '../core/storage/library/items'
import type { Library } from '../core/storage/library/library'
import { NoLongerWantedError, isWanted, type StillWanted } from '../core/stillWanted'

/**
 * Looks up the title and the summary of one paper, only when the user asks for it. It marks and
 * analyses nothing. Contract: M3_CONTRACT.md, section 9.9.
 */
export type PaperLookup = (arxivId: string) => Promise<ArxivPaperLookup>

/** The desktop tests never ask arXiv. */
export const noPaperLookup: PaperLookup = async () => ({ status: 'failed' })

export class LibraryPaperInfo {
  readonly #running = new Map<
    WorkKey,
    { readonly answer: Promise<PaperInfoResult>; readonly askers: (StillWanted | undefined)[] }
  >()

  constructor(private readonly fetchPaper: PaperLookup = (id) => fetchArxivPaper(id)) {}

  /**
   * A second request for the same paper gets the answer of the first one. The answer is stored
   * while the window of any of them is open.
   */
  find(library: Library, key: WorkKey, stillWanted?: StillWanted): Promise<PaperInfoResult> {
    const running = this.#running.get(key)
    if (running) {
      running.askers.push(stillWanted)
      return running.answer
    }
    const askers = [stillWanted]
    const answer = this.#find(library, key, () => askers.some(isWanted))
      .catch((): PaperInfoResult => 'failed')
      .finally(() => this.#running.delete(key))
    this.#running.set(key, { answer, askers })
    return answer
  }

  async #find(library: Library, key: WorkKey, wanted: StillWanted): Promise<PaperInfoResult> {
    if (!key.startsWith('arxiv:')) return 'failed'
    if (library.read(() => hasSummary(library.tables, key)).value) return 'done'
    const answer = await this.fetchPaper(key.slice('arxiv:'.length))
    if (answer.status !== 'found') return answer.status
    if (!wanted()) throw new NoLongerWantedError()
    return library.addPaper(key, foundItem(answer.item), new Date().toISOString())
  }
}

const foundItem = (item: DiscoveryItem): FoundItem => ({
  item_id: item.id,
  source: item.source,
  item_kind: item.kind,
  external_id: item.externalId,
  title: item.title,
  summary: item.summary,
  url: item.url,
  published_at: item.publishedAt,
  updated_at: item.updatedAt,
  authors_json: JSON.stringify(item.authors),
  categories_json: JSON.stringify(item.categories),
  topics_json: JSON.stringify(item.topics),
  language: item.language,
  stars: item.stars
})
