import { expect, it } from 'vitest'
import { e2eWiki } from './e2eWiki'

it('gives one paper the same status in a batch and in the set', async () => {
  const arxivIds = ['2608.00001', '2608.99999', '2611.00001']
  const batch = await e2eWiki.statusBatch!({ arxivIds })
  const recorded = await e2eWiki.recordedIds()
  for (const arxivId of arxivIds) {
    expect(batch.statuses[arxivId]).toMatchObject({ arxivId, checkedAt: batch.checkedAt })
    expect(recorded.has(arxivId)).toBe(batch.statuses[arxivId]!.status === 'recorded')
  }
  expect(recorded.size).toBe(2)
  expect(await e2eWiki.open('2608.00001')).toEqual({ opened: true })
})
