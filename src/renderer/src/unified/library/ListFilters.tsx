import type { RefObject } from 'react'
import { FilterChip, LinkButton, Notice } from '../components/controls'
import { Select } from '../components/Select'
import { TYPE_NAMES, WIKI_NAMES, workListCopy } from '../copy/library'
import { wikiStatusCopy } from '../copy/common'
import { useWikiProblem } from '../wiki/useWikiProblem'
import type { WorkFilters } from './workRows'

const TYPES = Object.keys(TYPE_NAMES) as WorkFilters['type'][]
const WIKI_CHOICES = Object.keys(WIKI_NAMES) as WorkFilters['wiki'][]

export interface FilterRefs {
  /** The first chip, which shows every type. */
  readonly allRef: RefObject<HTMLButtonElement | null>
  /** Around the choice for the wiki. */
  readonly wikiRef: RefObject<HTMLDivElement | null>
  readonly recheckRef: RefObject<HTMLButtonElement | null>
}

/** The two filters of a list of works. The four tabs of the library share them. */
export function ListFilters({
  filters,
  wikiReadable,
  refs: { allRef, wikiRef, recheckRef },
  onChange,
  onRecheck
}: {
  readonly filters: WorkFilters
  readonly wikiReadable: boolean
  readonly refs: FilterRefs
  readonly onChange: (filters: WorkFilters) => void
  readonly onRecheck: () => void
}) {
  const wikiProblem = useWikiProblem(!wikiReadable)
  return (
    <div className="tr-work-filters">
      <div className="tr-work-choices" role="group" aria-label={workListCopy.filters}>
        <div className="tr-chips" role="group" aria-label={workListCopy.type}>
          {TYPES.map((type) => (
            <FilterChip
              key={type}
              pressed={type === filters.type}
              {...(type === 'all' ? { buttonRef: allRef } : {})}
              onClick={() => onChange({ ...filters, type })}
            >
              {TYPE_NAMES[type]}
            </FilterChip>
          ))}
        </div>
        <div className="tr-filter" ref={wikiRef}>
          <span aria-hidden="true">{workListCopy.wiki}</span>
          <Select
            label={workListCopy.wiki}
            // The choice of the user comes back when the wiki can be read again.
            value={wikiReadable ? filters.wiki : 'all'}
            options={WIKI_CHOICES.map((value) => ({ value, label: WIKI_NAMES[value] }))}
            disabled={!wikiReadable}
            onChange={(wiki) => onChange({ ...filters, wiki })}
          />
        </div>
      </div>
      {!wikiReadable && (
        <Notice>
          {wikiProblem}
          <LinkButton buttonRef={recheckRef} onClick={onRecheck}>
            {wikiStatusCopy.recheck}
          </LinkButton>
        </Notice>
      )}
    </div>
  )
}
