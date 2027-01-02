import { describe, expect, it } from 'vitest'
import type { LlmWikiLibraryStatus } from './llmWikiLibrary'
import { matchesLlmWikiListFilter } from './llmWikiListFilter'

function status(overrides: Partial<LlmWikiLibraryStatus> = {}): LlmWikiLibraryStatus {
  return {
    arxivId: '2608.01234',
    status: 'not-found',
    checkedAt: '2026-11-21T10:00:00.000Z',
    recordPath: null,
    notePath: null,
    level: null,
    readStatus: null,
    reason: null,
    ...overrides
  }
}

describe('matchesLlmWikiListFilter', () => {
  const recorded = status({ status: 'recorded', recordPath: 'raw/paper_records/Paper.md' })
  const absent = status({ status: 'not-found' })
  const unavailable = status({ status: 'unavailable' })

  it('partitions all items cleanly across collected and uncollected', () => {
    expect(matchesLlmWikiListFilter(recorded, true, 'all')).toBe(true)
    expect(matchesLlmWikiListFilter(recorded, true, 'collected')).toBe(true)
    expect(matchesLlmWikiListFilter(recorded, true, 'uncollected')).toBe(false)

    expect(matchesLlmWikiListFilter(absent, true, 'collected')).toBe(false)
    expect(matchesLlmWikiListFilter(absent, true, 'uncollected')).toBe(true)

    expect(matchesLlmWikiListFilter(undefined, true, 'collected')).toBe(false)
    expect(matchesLlmWikiListFilter(undefined, true, 'uncollected')).toBe(true)

    expect(matchesLlmWikiListFilter(unavailable, true, 'collected')).toBe(false)
    expect(matchesLlmWikiListFilter(unavailable, true, 'uncollected')).toBe(true)

    expect(matchesLlmWikiListFilter(recorded, false, 'collected')).toBe(false)
    expect(matchesLlmWikiListFilter(recorded, false, 'uncollected')).toBe(true)
  })
})
