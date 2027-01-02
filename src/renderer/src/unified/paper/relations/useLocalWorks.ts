import { workKeyOf, type WorkKey } from '../../../../../shared/library'
import { useServices } from '../../app/services'
import type { LocalFacts } from './relations'
import { useRead } from './useRead'

const NO_WORKS: LocalFacts['works'] = new Map()
const NO_PAPERS: LocalFacts['unread'] = new Set()

/**
 * Which of these papers have a record on this computer. `isKnown` is false until all of them were
 * asked for. An answer that failed says nothing: `unread` has those papers, and `retry` asks again.
 */
export function useLocalWorks(arxivIds: readonly string[]): {
  readonly isKnown: boolean
  readonly works: LocalFacts['works']
  readonly unread: LocalFacts['unread']
  readonly retry: () => void
} {
  const { library } = useServices()
  const { phase, value, retry } = useRead(arxivIds.join(' '), async (isWanted) => {
    const works = new Map<string, { key: WorkKey; title: string | null }>()
    const unread = new Set<string>()
    await Promise.all(
      arxivIds.map(async (arxivId) => {
        const key = workKeyOf({ arxivId })
        const record = key && (await library.readWork(key, isWanted))
        if (record === 'failed') unread.add(arxivId)
        else if (key && record) works.set(arxivId, { key, title: record.entry.title?.text ?? null })
      })
    )
    return { works, unread }
  })
  return {
    isKnown: phase !== 'loading' || value !== null,
    works: value?.works ?? NO_WORKS,
    unread: value?.unread ?? NO_PAPERS,
    retry
  }
}
