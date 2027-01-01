import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { SearchGroup } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'
import { FilterChip, LinkButton } from '../components/controls'
import { searchCopy } from '../copy/search'
import { itemCopy } from '../copy/common'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/paths'
import { describeResults } from './describeResults'
import { nameOfDiscover, nameOfHit } from './openHit'
import type { PointerGuard } from './pointerGuard'
import { DISCOVER_ROW, rowId, rowOf, type Scope, type SearchController } from './searchController'

/** A new run has begun, and nobody knows its numbers before the next reply. */
const STARTING = { state: 'running', done: 0, total: 0 } as const
const SCOPES = Object.keys(searchCopy.scopes) as Scope[]

function Row({
  id,
  action,
  icon,
  selected,
  disabled = false,
  onChoose,
  children
}: {
  readonly id: string
  /** What a press on it does. */
  readonly action: string
  readonly icon: IconName
  readonly selected: boolean
  readonly disabled?: boolean
  readonly onChoose: () => void
  readonly children: ReactNode
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      id={id}
      data-action={action}
      className="tr-search-row"
      aria-selected={selected}
      tabIndex={-1}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onChoose}
    >
      <Icon name={icon} />
      <span>{children}</span>
    </button>
  )
}

/**
 * New results can come without the user and push the selected row out of the list. It is brought
 * back only when it was visible before, so the list never moves away from where the user scrolled.
 */
function useSteadySelection(groups: unknown, selected: string | null) {
  const ref = useRef<HTMLDivElement>(null)
  const wasVisible = useRef(false)
  const row = () => ref.current?.querySelector('[role="option"][aria-selected="true"]')
  const measure = () => {
    const list = ref.current?.getBoundingClientRect()
    const own = row()?.getBoundingClientRect()
    wasVisible.current = !!list && !!own && own.bottom > list.top && own.top < list.bottom
  }
  const latest = useRef(measure)
  useLayoutEffect(() => {
    latest.current = measure
  })
  useLayoutEffect(() => {
    if (wasVisible.current) row()?.scrollIntoView({ block: 'nearest' })
    latest.current()
  }, [groups, selected])
  return { ref, onScroll: measure }
}

/** The list below the search field: the scopes, the local records and the way to the sources. */
export function SearchList({
  id,
  search,
  guard,
  onRetry,
  onRetryIndex,
  onChoose
}: {
  readonly id: string
  readonly search: SearchController
  /** Stops a press on what came below a mouse that did not move. */
  readonly guard: PointerGuard['list']
  /** These buttons go away at once, so the field takes the focus first. */
  readonly onRetry: () => void
  readonly onRetryIndex: () => void
  /** Called after a press on a row selected it. */
  readonly onChoose: () => void
}) {
  const { discover, library } = useServices()
  const { selectedSources } = useObservable(discover)
  const { status, works } = useObservable(library)
  const snapshot = useObservable(search)
  const { text, scope, phase, groups, index, outdated, indexing, selected } = snapshot
  const rows = describeResults(groups, works)
  const steady = useSteadySelection(groups, selected)
  const intent = text.trim()
  const choose = (row: string) => {
    search.select(row)
    onChoose()
  }

  const isLibraryFailed = status?.phase === 'failed'
  const indexLine = index && searchCopy.index(indexing ? STARTING : index)
  const message = {
    short: searchCopy.tooShort,
    pending: searchCopy.pending,
    ready: outdated
      ? itemCopy.mayHaveChanged
      : groups.length > 0
        ? null
        : indexLine
          ? searchCopy.noneOfRead
          : searchCopy.none,
    failed: isLibraryFailed ? searchCopy.notReady : searchCopy.failed
  }[phase]
  // A newer application created the library, and no repetition can change that.
  const canRetry =
    (phase === 'ready' && outdated) ||
    (phase === 'failed' && !(isLibraryFailed && status.problem === 'newer'))

  const isMixed = scope === 'all'
  const cut = groups.filter(({ more }) => more)
  const headingId = (group: SearchGroup) => `${id}-heading-${group}`
  const heading = (group: SearchGroup) => {
    const found = groups.find((one) => one.group === group)
    return (
      <p id={headingId(group)} className="tr-search-heading" role="presentation">
        {found?.more ? searchCopy.cutGroup(group, found.hits.length) : searchCopy.groups[group]}
      </p>
    )
  }
  const hasIndexLine = indexLine !== null && (isMixed || scope === 'daily')

  return (
    // The focus stays in the field, so a press on the list does not close it.
    <div className="tr-search-list" onMouseDown={(event) => event.preventDefault()} {...guard}>
      <div className="tr-search-scopes" role="group" aria-label={searchCopy.scope}>
        {SCOPES.map((one) => (
          <FilterChip key={one} pressed={one === scope} onClick={() => search.setScope(one)}>
            {searchCopy.scopes[one]}
          </FilterChip>
        ))}
      </div>
      <p role="status" className="tr-search-message">
        {message}
        {canRetry && (
          <span data-action="retry">
            <LinkButton onClick={onRetry}>{searchCopy.retry}</LinkButton>
          </span>
        )}
      </p>
      <div className="tr-search-results" {...steady}>
        {/* The daily papers are the first group. A list of options can hold no text and no button. */}
        {hasIndexLine && (
          <>
            {heading('daily')}
            <p className="tr-search-message">
              {indexLine}
              {index?.state === 'failed' && !indexing && (
                <span data-action="retry-index">
                  <LinkButton onClick={onRetryIndex}>{searchCopy.retry}</LinkButton>
                </span>
              )}
            </p>
          </>
        )}
        <div role="listbox" id={id} aria-label={searchCopy.results} className="tr-search-rows">
          {groups.map(({ group, hits }) => (
            <Fragment key={group}>
              {isMixed && !(hasIndexLine && group === 'daily') && heading(group)}
              <div
                role="group"
                {...(isMixed || (hasIndexLine && group === 'daily')
                  ? { 'aria-labelledby': headingId(group) }
                  : { 'aria-label': searchCopy.groups[group] })}
              >
                {hits.map((hit) => {
                  const row = rowOf(hit)
                  const { title, line, icon } = rows.get(row)!
                  return (
                    <Row
                      key={row}
                      id={rowId(id, row)}
                      action={nameOfHit(hit, group)}
                      icon={icon}
                      selected={row === selected}
                      disabled={phase !== 'ready'}
                      onChoose={() => choose(row)}
                    >
                      <span className="tr-search-title">{title}</span>
                      <small>{line}</small>
                    </Row>
                  )
                })}
              </div>
            </Fragment>
          ))}
          {phase === 'ready' && cut.length > 0 && (
            <p className="tr-search-message" role="presentation">
              {searchCopy.truncated(isMixed && cut.some(({ group }) => group !== 'other'))}
            </p>
          )}
          {intent && (
            <div className="tr-search-last" role="presentation">
              <Row
                id={rowId(id, DISCOVER_ROW)}
                action={nameOfDiscover(intent, scope)}
                icon="travel_explore"
                selected={selected === DISCOVER_ROW}
                onChoose={() => choose(DISCOVER_ROW)}
              >
                <span className="tr-search-title">
                  {searchCopy.discover(intent, selectedSources)}
                </span>
              </Row>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
