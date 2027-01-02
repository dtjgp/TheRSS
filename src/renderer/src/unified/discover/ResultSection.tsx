import type { RefObject } from 'react'
import type { DiscoverResultItem, DiscoverSnapshot } from '../../../../shared/discover'
import { llmWikiArxivId } from '../../../../shared/llmWikiLibrary'
import type { WikiMatch, WikiStatusStore } from '../app/wikiStatus'
import { Button, LinkButton, Notice, StateBlock } from '../components/controls'
import { Select } from '../components/Select'
import {
  discoverCopy,
  KIND_FILTERS,
  localTime,
  SORT_ORDERS,
  TIME_FILTERS,
  unfinishedSource,
  WIKI_FILTERS
} from '../copy/discover'
import { wikiStatusCopy } from '../copy/common'
import { useWikiProblem } from '../wiki/useWikiProblem'
import { PAGE_ROWS } from './discoverController'
import { isWikiUnreadable, paperIds, unfinishedSources, type ResultRows } from './resultList'
import { ResultRow } from './ResultRow'
import { SearchDetails } from './SearchDetails'
import type { DiscoverController, DiscoverFilters, DiscoverState, ShownSession } from './types'

/** How the search ended, when it did not simply find something. */
function outcomeText({ status, items, sourceOutcomes }: DiscoverSnapshot, unfinished: number) {
  if (status === 'canceled') return discoverCopy.canceled(unfinished)
  if (status === 'failed') return discoverCopy.allFailed
  if (unfinished > 0)
    return discoverCopy.unfinished(
      unfinishedSources({ sourceOutcomes }).map((source) =>
        unfinishedSource(source, sourceOutcomes[source]!.status)
      )
    )
  return items.length === 0 ? discoverCopy.noMatch : null
}

function Outcome({
  state: { latestId, run, draft },
  session: { snapshot, lost },
  onRetry
}: {
  readonly state: DiscoverState
  readonly session: ShownSession
  readonly onRetry: () => void
}) {
  const unfinished = unfinishedSources(snapshot).length
  const text = outcomeText(snapshot, unfinished)
  // Only the newest session can be retried; until it is known, nothing is offered or claimed.
  const isLatest = snapshot.id === latestId
  const canRetry = unfinished > 0 && isLatest && !run
  // Without a row nothing else says that the retry is not for the question in the field.
  const isOther = snapshot.items.length === 0 && snapshot.intent !== draft.text.trim()
  const isEarlier = latestId !== null && !isLatest
  const hasFinished = Object.values(snapshot.sourceOutcomes).some(
    ({ status }) => status === 'healthy' || status === 'no_results'
  )
  const nothingInFinished = unfinished > 0 && hasFinished && snapshot.items.length === 0
  return (
    <>
      {text && (
        <Notice>
          {canRetry && isOther && (
            <span className="tr-owner-text">
              <span>{discoverCopy.retryBefore}</span>
              <span title={snapshot.intent}>{snapshot.intent}</span>
              <span>{discoverCopy.retryAfter}</span>
            </span>
          )}
          {text}
          {canRetry && <LinkButton onClick={onRetry}>{discoverCopy.retrySources}</LinkButton>}
        </Notice>
      )}
      {unfinished > 0 && isEarlier && <Notice>{discoverCopy.earlierSearch}</Notice>}
      {nothingInFinished && <Notice>{discoverCopy.noMatchInFinished}</Notice>}
      {lost > 0 && <Notice>{discoverCopy.lost(lost)}</Notice>}
    </>
  )
}

const optionsOf = <Value extends string>(names: Readonly<Record<Value, string>>) =>
  (Object.keys(names) as Value[]).map((value) => ({ value, label: names[value] }))

const fieldsNow = () => ({
  kind: { label: discoverCopy.type, options: optionsOf(KIND_FILTERS) },
  timeRange: { label: discoverCopy.time, options: optionsOf(TIME_FILTERS) },
  sortOrder: { label: discoverCopy.sort, options: optionsOf(SORT_ORDERS) },
  wiki: { label: discoverCopy.wiki, options: optionsOf(WIKI_FILTERS) }
})

function Filters({
  filters,
  wikiUnreadable,
  onChange
}: {
  readonly filters: DiscoverFilters
  readonly wikiUnreadable: boolean
  readonly onChange: (change: Partial<DiscoverFilters>) => void
}) {
  const fields = fieldsNow()
  const field = <Name extends keyof DiscoverFilters>(name: Name, off = false) => (
    <div className="tr-filter">
      <span aria-hidden="true">{fields[name].label}</span>
      <Select<string>
        label={fields[name].label}
        value={off ? 'all' : filters[name]}
        options={fields[name].options}
        disabled={off}
        onChange={(value) => onChange({ [name]: value })}
      />
    </div>
  )
  return (
    <div className="tr-filters" role="group" aria-label={discoverCopy.filters}>
      {field('kind')}
      {field('timeRange')}
      {field('sortOrder')}
      {field('wiki', wikiUnreadable)}
    </div>
  )
}

/** The results of one search with their filters. */
export function ResultSection({
  state,
  session,
  controller,
  listed,
  areMarksKnown,
  list,
  statuses,
  wikiStatus,
  clearRef,
  onOpen,
  onRetry,
  onMore
}: {
  readonly state: DiscoverState
  readonly session: ShownSession
  readonly controller: DiscoverController
  /** The results that are not dismissed. */
  readonly listed: readonly DiscoverResultItem[]
  /** Until then some of `listed` can still go away, so no number of results is told. */
  readonly areMarksKnown: boolean
  readonly list: ResultRows
  readonly statuses: ReadonlyMap<string, WikiMatch>
  readonly wikiStatus: WikiStatusStore
  readonly clearRef: RefObject<HTMLButtonElement | null>
  readonly onOpen: (itemId: string) => void
  readonly onRetry: () => void
  readonly onMore: () => void
}) {
  const { snapshot, isStored } = session
  const { items } = snapshot
  const { rows, matching } = list
  const wikiUnreadable = isWikiUnreadable(listed, statuses)
  const wikiProblem = useWikiProblem(wikiUnreadable)
  const hidden = matching - rows.length
  const openId = state.open?.item.id
  return (
    <section aria-label={discoverCopy.results}>
      <div className="tr-group-heading">
        {listed.length > 0 && areMarksKnown && (
          <h2>
            {rows.length === listed.length
              ? discoverCopy.resultCount(listed.length)
              : discoverCopy.shownCount(rows.length, listed.length)}
          </h2>
        )}
        {isStored && <span>{discoverCopy.searchedAt(localTime(snapshot.createdAt))}</span>}
      </div>
      <Outcome state={state} session={session} onRetry={onRetry} />
      {items.length > 0 && listed.length === 0 && <StateBlock {...discoverCopy.allDismissed} />}
      {listed.length > 0 && (
        <>
          <Filters
            filters={state.filters}
            wikiUnreadable={wikiUnreadable}
            onChange={controller.setFilters}
          />
          {wikiUnreadable && (
            <Notice>
              {wikiProblem}
              <LinkButton onClick={() => wikiStatus.refresh(paperIds(listed))}>
                {wikiStatusCopy.recheck}
              </LinkButton>
            </Notice>
          )}
          {rows.length === 0 && (
            <StateBlock heading={discoverCopy.nothingLeft}>
              <div className="tr-state-actions">
                <button
                  ref={clearRef}
                  type="button"
                  className="tr-button"
                  onClick={controller.clearFilters}
                >
                  {discoverCopy.clearFilters}
                </button>
              </div>
            </StateBlock>
          )}
          <ul className="tr-rows">
            {rows.map((item) => (
              <ResultRow
                key={item.id}
                item={item}
                sessionId={snapshot.id}
                selected={item.id === openId}
                wiki={statuses.get(llmWikiArxivId(item) ?? '')}
                onOpen={() => onOpen(item.id)}
              />
            ))}
          </ul>
          {hidden > 0 && (
            <div className="tr-more">
              <Button onClick={onMore}>
                {discoverCopy.showMore(areMarksKnown ? Math.min(PAGE_ROWS, hidden) : null)}
              </Button>
            </div>
          )}
        </>
      )}
      <SearchDetails key={snapshot.id} snapshot={snapshot} />
    </section>
  )
}
