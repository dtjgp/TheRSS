import type { StillWanted } from '../core/stillWanted'
import type { LlmWikiLibraryStatus } from '../shared/llmWikiLibrary'
import type { ApplicationServices } from './windowApplication'

/**
 * The knowledge base of a desktop test. The status of a paper and the set for the list filter come
 * from the same papers, as in `LlmWikiLibrary`.
 */
const RECORDED: ReadonlySet<string> = new Set(['2608.00001', '2608.99999'])

function statusOf(arxivId: string, checkedAt: string): LlmWikiLibraryStatus {
  const isRecorded = RECORDED.has(arxivId)
  return {
    arxivId,
    status: isRecorded ? 'recorded' : 'not-found',
    checkedAt,
    recordPath: isRecorded ? 'raw/paper_records/Fixture.md' : null,
    notePath: isRecorded
      ? 'Literature/Paper_Notes/L2_Structured/Model_Compression/Fixture.md'
      : null,
    level: isRecorded ? 'L2' : null,
    readStatus: isRecorded ? 'unread' : null,
    reason: null
  }
}

export const e2eWiki: ApplicationServices['wiki'] & {
  recordedIds(stillWanted?: StillWanted): Promise<ReadonlySet<string>>
} = {
  statusBatch: async ({ arxivIds }) => {
    const checkedAt = new Date().toISOString()
    const statuses = arxivIds.map((arxivId) => [arxivId, statusOf(arxivId, checkedAt)] as const)
    return { checkedAt, statuses: Object.fromEntries(statuses) }
  },
  open: async () => ({ opened: true }),
  recordedIds: async () => RECORDED
}
