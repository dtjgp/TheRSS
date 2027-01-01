import type { LibraryListRequest, LibraryPage } from '../../../../../shared/library'
import type { ServiceLibrary } from '../../app/library'

/** A list can change or expire while it is read. After this many times it is a failure. */
const MOST_READS = 3

/** One page of a list of the library, or `expired` when a later page cannot follow any more. */
export async function readList(
  library: ServiceLibrary,
  view: LibraryListRequest['view'],
  isWanted: () => boolean,
  cursor: string | null = null
): Promise<LibraryPage | 'expired'> {
  const request: LibraryListRequest = { view, type: 'all', wiki: 'all', cursor }
  for (let reads = 0; isWanted() && reads < MOST_READS; reads++) {
    const result = await library.read(
      `list:${JSON.stringify(request)}`,
      (api) => api.list(request),
      isWanted
    )
    if (result === 'failed') throw new Error('The library is not open')
    if (result === 'refused') continue
    // Only a first page can be asked for again as it is.
    if (result.value !== 'expired' || cursor !== null) return result.value
  }
  throw new Error('The list changes all the time')
}
