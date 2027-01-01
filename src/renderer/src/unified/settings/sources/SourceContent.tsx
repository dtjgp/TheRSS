import type { SourceContentItem } from '../../../../../shared/api'
import type { DiscoverySource } from '../../../../../shared/discovery'
import { sourceCatalogEntry } from '../../../../../shared/sourceIdentity'
import { libraryPhase } from '../../app/libraryPhase'
import { useObservable, useServices } from '../../app/services'
import { Button, LinkButton } from '../../components/controls'
import { FormulaText } from '../../components/FormulaText'
import { sourceName } from '../../copy/sourceNames'
import { contentDate, sourceBasis, sourceRole, sourcesCopy as copy } from '../../copy/sources'
import { libraryCopy } from '../../copy/common'
import { sourceSettingsOf } from './sourceSettings'

const MAX_ITEMS = 200

/** Why this source cannot be refreshed now; null when it can. */
function useRefreshHint(source: DiscoverySource): string | null {
  const services = useServices()
  const { environment } = useObservable(services.preferences)
  const phase = libraryPhase(useObservable(services.library))
  const { refreshes } = useObservable(sourceSettingsOf(services))
  const running = [...refreshes].find(([, refresh]) => refresh === 'running')?.[0]
  if (source === 'github') return copy.noRefresh.github
  if (!environment) return copy.noRefresh.unread
  if (environment.mode === 'trial') return copy.noRefresh.trial
  if (phase !== 'ready') return phase === 'opening' ? libraryCopy.opening : libraryCopy.notReady
  if (!environment.canRefreshSources) return copy.noRefresh.unavailable
  if (running !== undefined)
    return running === source ? copy.refreshing : copy.refreshingOther(sourceName(running))
  return null
}

/** What the catalog says about a source and what is stored of it on this computer. */
export function SourceContent({ source }: { readonly source: DiscoverySource }) {
  const settings = sourceSettingsOf(useServices())
  const { contents, refreshes } = useObservable(settings)
  const hint = useRefreshHint(source)
  const entry = sourceCatalogEntry(source)
  const content = contents.get(source)
  const stored = content?.value ?? null
  const refresh = refreshes.get(source)
  const items = stored?.items ?? []
  return (
    <>
      {entry && (
        <dl className="tr-source-facts">
          <dt>{copy.description}</dt>
          <dd>{sourceRole(source)}</dd>
          <dt>{copy.website}</dt>
          <dd>
            <a className="tr-link" href={entry.url} target="_blank" rel="noreferrer">
              {entry.url}
            </a>
          </dd>
          <dt>{copy.basis}</dt>
          <dd>{sourceBasis(source)}</dd>
          <dt>{copy.level}</dt>
          <dd>{entry.priority}</dd>
          <dt>{copy.axes}</dt>
          <dd>{copy.axisList(entry.researchAxes)}</dd>
        </dl>
      )}
      <div className="tr-source-refresh">
        <h3>
          {source !== 'arxiv'
            ? copy.recent
            : stored?.items.length
              ? copy.latestDayOf(stored.windowStart)
              : copy.latestDay}
        </h3>
        {/* It keeps the focus while it is off, and the reason is beside it. */}
        <Button paused={hint !== null} onClick={() => void settings.refresh(source)}>
          {copy.refresh} <span className="tr-hidden">{sourceName(source)}</span>
        </Button>
      </div>
      <div className="tr-source-note" role="status">
        {hint !== null && <p>{hint}</p>}
        {refresh === 'failed' && (
          <p data-problem="">{items.length ? copy.refreshFailed : copy.refreshFailedEmpty}</p>
        )}
        {refresh === 'partial' && <p>{copy.refreshPartial}</p>}
        {content?.phase === 'loading' && !stored && <p>{copy.reading}</p>}
        {content?.phase === 'failed' && (
          <p data-problem="">
            {copy.contentUnread}{' '}
            <LinkButton onClick={() => settings.readContent(source)}>{copy.retry}</LinkButton>
          </p>
        )}
        {stored && items.length === 0 && (
          <p>{stored.lastIndexedAt === null ? copy.neverStored : copy.nothingRecent}</p>
        )}
        {items.length >= MAX_ITEMS && <p>{copy.limited}</p>}
      </div>
      {items.length > 0 && (
        <ul className="tr-source-items">
          {items.map((item) => (
            <ContentItem key={item.id} item={item} />
          ))}
        </ul>
      )}
    </>
  )
}

function ContentItem({ item }: { readonly item: SourceContentItem }) {
  return (
    <li>
      <h4>
        <FormulaText text={item.title} />
      </h4>
      {item.summary && <FormulaText text={item.summary} />}
      <p>
        {contentDate(item)}
        {' · '}
        <a className="tr-link" href={item.url} target="_blank" rel="noreferrer">
          {copy.openOriginal} <span className="tr-hidden">{item.title}</span>
        </a>
      </p>
    </li>
  )
}
