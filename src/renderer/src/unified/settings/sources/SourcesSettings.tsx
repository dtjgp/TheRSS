import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { DiscoverySource } from '../../../../../shared/discovery'
import { SOURCE_GROUPS } from '../../../../../shared/sourceGroups'
import { sourceDisplayName } from '../../../../../shared/sourceIdentity'
import { useObservable, useServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { Button, FilterChip, LinkButton, LoadingLine, Notice } from '../../components/controls'
import { Select } from '../../components/Select'
import { settingsCopy } from '../../copy/settings'
import { groupName, sourceName } from '../../copy/sourceNames'
import { sourceRole, sourcesCopy as copy, sourceStatus } from '../../copy/sources'
import { SettingStatus } from '../SettingRow'
import { SourceRow } from './SourceRow'
import { sourceSettingsOf, type SourceSettingsSnapshot } from './sourceSettings'
import './sources.css'

interface Filters {
  readonly text: string
  readonly group: string
  readonly onlyProblems: boolean
}
const NO_FILTERS: Filters = { text: '', group: 'all', onlyProblems: false }

/**
 * The description that is on screen, and the names: the one of the page and the one of the catalog,
 * which writes “Huggingface” and some names in Chinese.
 */
function isFound(source: DiscoverySource, group: string, text: string): boolean {
  const names = [sourceName(source), sourceDisplayName(source), groupName(group)]
  return [...names, sourceRole(source)].join('\n').toLowerCase().includes(text.trim().toLowerCase())
}

/** All of the filters must agree. */
function shownGroups({ text, group, onlyProblems }: Filters, known: SourceSettingsSnapshot) {
  const hasProblem = (source: DiscoverySource) =>
    sourceStatus(known.settled[source], false).isProblem
  return SOURCE_GROUPS.filter(({ id }) => group === 'all' || group === id)
    .map(({ id, sources }) => ({
      id,
      all: sources,
      shown: sources.filter(
        (source) => isFound(source, id, text) && (!onlyProblems || hasProblem(source))
      )
    }))
    .filter(({ shown }) => shown.length > 0)
}

/** The end of a refresh can take the row with the focus out of the list. */
function RowFocus({
  isShown,
  filterRef
}: {
  readonly isShown: (source: string) => boolean
  readonly filterRef: RefObject<HTMLButtonElement | null>
}) {
  // It is asked before the row goes away. Afterwards nobody knows where the focus was.
  const row = document.activeElement?.closest<HTMLElement>('[data-source]')
  const isLeaving = row?.dataset.source !== undefined && !isShown(row.dataset.source)
  useLayoutEffect(() => {
    if (isLeaving && document.activeElement === document.body) filterRef.current?.focus()
  })
  return null
}

export function SourcesSettings() {
  const services = useServices()
  const settings = sourceSettingsOf(services)
  const known = useObservable(settings)
  const writes = useObservable(services.settingWrites)
  const [filters, setFilters] = useState(NO_FILTERS)
  const findRef = useRef<HTMLInputElement>(null)
  const onlyRef = useRef<HTMLButtonElement>(null)
  useEffect(() => settings.read(), [settings])

  const { defaults, health } = known
  if (!defaults.value && defaults.phase === 'loading')
    return <LoadingLine>{settingsCopy.loading}</LoadingLine>
  const used = defaults.value ? new Set<string>(defaults.value.sources) : null
  const write = writes.get('sources')
  const isPaused = write !== undefined && isBlocked(write)
  const dropped = defaults.value?.unavailable.length ?? 0
  const groups = shownGroups(filters, known)
  const isShown = (source: string) =>
    groups.some(({ shown }) => shown.some((one) => one === source))
  return (
    <>
      <RowFocus isShown={isShown} filterRef={onlyRef} />
      {(defaults.phase === 'failed' || health.phase === 'failed') && (
        <Notice>
          {defaults.phase === 'failed' && copy.defaultsUnread}
          {health.phase === 'failed' && copy.healthUnread}{' '}
          <LinkButton onClick={settings.retry}>{copy.retry}</LinkButton>
        </Notice>
      )}
      {dropped > 0 && <Notice>{copy.dropped(dropped)}</Notice>}
      <SettingStatus
        group="sources"
        absent={write?.item != null && !isShown(write.item) ? 'others' : []}
      />
      <div className="tr-source-filters" role="search">
        <input
          ref={findRef}
          type="search"
          className="tr-setting-input"
          aria-label={copy.find}
          placeholder={copy.findPlaceholder}
          autoComplete="off"
          spellCheck={false}
          value={filters.text}
          onChange={(event) => setFilters({ ...filters, text: event.target.value })}
        />
        <Select
          label={copy.group}
          value={filters.group}
          options={[
            { value: 'all', label: copy.allGroups },
            ...SOURCE_GROUPS.map(({ id }) => ({ value: id, label: groupName(id) }))
          ]}
          onChange={(group) => setFilters({ ...filters, group })}
        />
        <FilterChip
          buttonRef={onlyRef}
          pressed={filters.onlyProblems}
          onClick={() => setFilters({ ...filters, onlyProblems: !filters.onlyProblems })}
        >
          {copy.onlyProblems}
        </FilterChip>
      </div>
      {groups.length === 0 && (
        <div className="tr-source-none" role="status">
          <p>{copy.nothingFound}</p>
          <Button
            onClick={() => {
              setFilters(NO_FILTERS)
              findRef.current?.focus()
            }}
          >
            {copy.clearFilters}
          </Button>
        </div>
      )}
      {groups.map(({ id, all, shown }) => (
        <section key={id} className="tr-source-group" aria-label={groupName(id)}>
          <div className="tr-source-heading">
            <h2>{groupName(id)}</h2>
            <span>
              {copy.enabled(used && all.filter((source) => used.has(source)).length, all.length)}
            </span>
          </div>
          <ul>
            {shown.map((source) => (
              <SourceRow
                key={source}
                source={source}
                isUsed={used?.has(source) ?? null}
                isPaused={isPaused || defaults.phase === 'failed'}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
