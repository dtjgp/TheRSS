import type { LlmWikiLibraryStatus, LlmWikiListFilter } from './llmWikiLibrary'

/**
 * Partition-complete list filter (`collected` ∪ `uncollected` = `all`).
 * Pending/unavailable/non-paper items stay visible under `all` and `uncollected`
 * so slow or unavailable vaults never hide results silently.
 */
export function matchesLlmWikiListFilter(
  status: LlmWikiLibraryStatus | undefined,
  eligible: boolean,
  filter: LlmWikiListFilter
): boolean {
  if (filter === 'all') return true
  const collected = eligible && status?.status === 'recorded'
  return filter === 'collected' ? collected : !collected
}
