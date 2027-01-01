import type { LibrarySearch, Reply, SearchHit } from '../../../../shared/library'
import { arxivKey, FakeLibrary } from '../app/fakeLibrary.testSupport'

/** The day of the stored search. */
export const SEARCHED = '2026-12-19'

/** A paper that only one stored search has. `number` is the arXiv number with its version. */
export function sessionHit(number: string, title: string, sessionId = 'session'): SearchHit {
  const entry = new FakeLibrary().entryOf(arxivKey(number.replace(/v\d+$/u, '')))
  return {
    kind: 'work',
    entry: { ...entry, title: { text: title, from: 'item' } },
    origin: { kind: 'session', sessionId, itemId: `arxiv:${number}` },
    found: [{ group: 'results', date: SEARCHED, weekly: false }]
  }
}

const NO_INDEX: LibrarySearch['index'] = { state: 'none', done: 0, total: 0 }

/** An answer of the library with these results of searches, whatever the question was. */
export const resultsReply = (
  library: FakeLibrary,
  hits: readonly SearchHit[],
  { more = false, index = NO_INDEX }: { more?: boolean; index?: LibrarySearch['index'] } = {}
): Reply<LibrarySearch> =>
  library.reply<LibrarySearch>({
    groups: hits.length > 0 ? [{ group: 'results', hits, more }] : [],
    index
  })
