import { useId, useState } from 'react'
import type { DiscoverSource } from '../../../../../shared/discover'
import { useObservable, useServices } from '../../app/services'
import { sourceName } from '../../copy/sourceNames'
import { sourcesCopy as copy, sourceStatus } from '../../copy/sources'
import { Icon } from '../../icons/Icon'
import { SettingStatus } from '../SettingRow'
import { SourceContent } from './SourceContent'
import { sourceSettingsOf } from './sourceSettings'
import { Switch } from '../../components/Switch'

/** One source: its state, whether new searches use it, and on request what is stored of it. */
export function SourceRow({
  source,
  isUsed,
  isPaused
}: {
  readonly source: DiscoverSource
  /** Null while nobody knows it. */
  readonly isUsed: boolean | null
  readonly isPaused: boolean
}) {
  const settings = sourceSettingsOf(useServices())
  const { health, refreshes } = useObservable(settings)
  const [isOpen, setIsOpen] = useState(false)
  const id = useId()
  const name = sourceName(source)
  const isRefreshing = refreshes.get(source) === 'running'
  const status = sourceStatus(health.value?.[source], isRefreshing)
  return (
    <li className="tr-source" data-source={source}>
      <div className="tr-source-main">
        <div className="tr-source-text">
          <button
            type="button"
            className="tr-opener tr-source-name"
            aria-expanded={isOpen}
            aria-controls={isOpen ? `${id}-content` : undefined}
            aria-describedby={`${id}-status`}
            onClick={() => {
              // Only what is stored on this computer is read.
              if (!isOpen) settings.readContent(source)
              setIsOpen(!isOpen)
            }}
          >
            <Icon name="chevron_right" />
            <span>{name}</span>
          </button>
          <p id={`${id}-status`} data-problem={status.isProblem ? '' : undefined}>
            {(health.value || isRefreshing) && status.text}
          </p>
        </div>
        {isUsed !== null && (
          <div className="tr-source-use">
            <span aria-hidden="true">{copy.forNewSearches}</span>
            <Switch
              label={copy.switchName(name)}
              checked={isUsed}
              paused={isPaused}
              onChange={(next) => void settings.choose(source, next)}
            />
          </div>
        )}
      </div>
      <SettingStatus group="sources" item={source} />
      {isOpen && (
        <div id={`${id}-content`} className="tr-source-content">
          <SourceContent source={source} />
        </div>
      )}
    </li>
  )
}
