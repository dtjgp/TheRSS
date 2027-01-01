import { useEffect } from 'react'
import type { WikiDiagnostics } from '../../../../../shared/unifiedSettings'
import { useObservable, useServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { Button, LinkButton, LoadingLine } from '../../components/controls'
import { checkText, connectionsCopy as copy, MCP_TOOLS } from '../../copy/connections'
import { readingSettingsCopy } from '../../copy/reading'
import { settingsCopy } from '../../copy/settings'
import { Icon } from '../../icons/Icon'
import { SettingRow, SettingStatus } from '../SettingRow'
import { Switch } from '../../components/Switch'
import { WIKI_ITEM, wikiFolderOf } from './wikiFolder'
import '../reading/reading.css'
import './connections.css'

export function ConnectionsSettings() {
  return (
    <>
      <ObsidianSetting />
      <WikiSetting />
      <SettingRow name={copy.mcp} text={copy.mcpText}>
        <p>{copy.mcpTools}</p>
        <ul className="tr-setting-list">
          {MCP_TOOLS.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
        {copy.mcpFacts.map((text, index) => (
          <p key={index}>{text}</p>
        ))}
      </SettingRow>
    </>
  )
}

/** It is one of the settings of the reports, because only their papers use it. */
function ObsidianSetting() {
  const { readerSettings, settingWrites } = useServices()
  const { phase, config } = useObservable(readerSettings)
  const write = useObservable(settingWrites).get('reader')
  useEffect(() => readerSettings.open(), [readerSettings])
  return (
    <SettingRow
      name={copy.obsidian}
      text={copy.obsidianText}
      control={
        config && (
          <Switch
            label={copy.obsidian}
            checked={config.settings.obsidian}
            paused={write !== undefined && isBlocked(write)}
            onChange={(obsidian) => void readerSettings.save('obsidian', { obsidian })}
          />
        )
      }
    >
      {phase === 'failed' && (
        <p>
          {readingSettingsCopy.failed}{' '}
          <LinkButton onClick={readerSettings.recheck}>{readingSettingsCopy.retry}</LinkButton>
        </p>
      )}
      <SettingStatus group="reader" item="obsidian" absent="others" />
    </SettingRow>
  )
}

function WikiSetting() {
  const services = useServices()
  const { preferences, settingWrites } = services
  const { environment } = useObservable(preferences)
  const folder = wikiFolderOf(services)
  const { phase, state, isChecking } = useObservable(folder)
  const write = useObservable(settingWrites).get('wiki')
  useEffect(() => folder.read(), [folder])

  if (!state && phase === 'loading')
    return (
      <SettingRow name={copy.wiki}>
        <LoadingLine>{settingsCopy.loading}</LoadingLine>
      </SettingRow>
    )
  const isPaused = write !== undefined && isBlocked(write)
  const diagnostics = state?.status === 'checked' ? state.diagnostics : null
  const isFixed = diagnostics !== null && diagnostics.envOverridePath !== null
  const chosen = state?.status === 'unchecked' ? state.path : (diagnostics?.customPath ?? null)
  // The test package has no default folder, so without a choice it uses none.
  const hasDefault = environment?.mode !== 'test-package'
  return (
    <SettingRow name={copy.wiki}>
      {phase === 'failed' && (
        <p data-problem="">
          {copy.unread} <LinkButton onClick={() => void folder.recheck()}>{copy.retry}</LinkButton>
        </p>
      )}
      {state?.status === 'unselected' && <p>{copy.states.unselected}</p>}
      {state?.status === 'unchecked' && (
        <>
          <p className="tr-setting-path">
            {state.path ?? (hasDefault ? copy.defaultPlace : copy.states.unselected)}
          </p>
          <p data-problem="">{copy.states.unchecked}</p>
        </>
      )}
      {diagnostics && <Diagnostics diagnostics={diagnostics} />}
      {isFixed && <p>{copy.environment}</p>}
      <div className="tr-setting-actions">
        <Button disabled={isFixed} paused={isPaused} onClick={() => void folder.choose()}>
          {copy.choose}
        </Button>
        <Button
          disabled={isFixed || chosen === null}
          paused={isPaused}
          onClick={() => void folder.restore()}
        >
          {hasDefault ? copy.restore : copy.clear}
        </Button>
        <Button paused={isPaused || isChecking} onClick={() => void folder.recheck()}>
          {copy.recheck}
        </Button>
      </div>
      <div className="tr-setting-status" role="status">
        {isChecking && copy.checking}
      </div>
      <SettingStatus group="wiki" item={WIKI_ITEM} />
    </SettingRow>
  )
}

/** Every check has a result and, when it did not pass, what the user can do. */
function Diagnostics({
  diagnostics: { resolvedPath, origin, status, checkedAt, checks }
}: {
  readonly diagnostics: WikiDiagnostics
}) {
  return (
    <>
      <p className="tr-setting-path">{resolvedPath}</p>
      <p data-problem={status === 'ready' ? undefined : ''}>
        {[copy.states[status], copy.origins[origin], copy.checkedAt(checkedAt)].join(' · ')}
      </p>
      <ul className="tr-setting-list" aria-label={copy.checks}>
        {checks.map((check) => {
          const { text, remedy } = checkText(check, origin)
          return (
            <li key={check.id} className="tr-setting-check">
              <Icon name={check.status === 'ok' ? 'check' : 'info'} />
              <div>
                <p>{text}</p>
                {remedy !== null && <p>{copy.remedy(remedy)}</p>}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}
