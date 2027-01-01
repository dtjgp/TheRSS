import { useEffect } from 'react'
import { useObservable, useServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { Button, LinkButton, LoadingLine, Notice } from '../../components/controls'
import { Select } from '../../components/Select'
import { readingSettingsCopy as copy } from '../../copy/reading'
import { settingsCopy } from '../../copy/settings'
import { inheritablePath, inheritablePhase, wikiFolderOf } from '../connections/wikiFolder'
import { SettingRow, SettingStatus } from '../SettingRow'
import { Switch } from '../../components/Switch'
import { FolderForm } from './FolderForm'
import { ReportFolder } from './ReportFolder'
import './reading.css'

const SWITCHES = ['daily', 'weekly', 'linkNotes'] as const
const FORMATS = ['auto', 'json', 'markdown'] as const

export function ReadingSettings() {
  const services = useServices()
  const { readerSettings, settingWrites } = services
  const { phase, config } = useObservable(readerSettings)
  const wiki = wikiFolderOf(services)
  const wikiFolder = useObservable(wiki)
  const wikiPath = inheritablePath(wikiFolder)
  const write = useObservable(settingWrites).get('reader')
  useEffect(() => readerSettings.open(), [readerSettings])
  useEffect(() => wiki.read(), [wiki])

  if (!config)
    return phase === 'loading' ? (
      <LoadingLine>{settingsCopy.loading}</LoadingLine>
    ) : (
      <p>
        {copy.failed} <LinkButton onClick={readerSettings.recheck}>{copy.retry}</LinkButton>
      </p>
    )
  const { settings } = config
  const isPaused = write !== undefined && isBlocked(write)
  // Without such a folder, the reports would have no path at all.
  const wikiPhase = inheritablePhase(wikiFolder, settingWrites.of('wiki'))
  const isWikiKnown = wikiPhase === 'ready' && typeof wikiPath === 'string'
  const whyNot =
    wikiPhase === 'loading' ? (
      copy.wikiLoading
    ) : wikiPhase === 'failed' ? (
      <>
        {copy.wikiUnread} <LinkButton onClick={() => void wiki.recheck()}>{copy.retry}</LinkButton>
      </>
    ) : (
      copy.noWiki
    )
  return (
    <>
      {phase === 'failed' && (
        <Notice>
          {copy.failed} <LinkButton onClick={readerSettings.recheck}>{copy.retry}</LinkButton>
        </Notice>
      )}
      <ReportFolder config={config} wikiPath={wikiPath} isPaused={isPaused} />
      {settings.enabled && (
        <SettingRow
          name={copy.inherit}
          text={
            settings.root !== null
              ? isWikiKnown
                ? copy.inheritText
                : whyNot
              : wikiPath === null
                ? copy.noWiki
                : copy.inherited
          }
          control={
            settings.root !== null && (
              <Button
                disabled={!isWikiKnown}
                paused={isPaused}
                onClick={() => void readerSettings.save('inherit', { root: null }, wikiPath)}
              >
                {copy.inheritNow}
              </Button>
            )
          }
        >
          <SettingStatus group="reader" item="inherit" />
        </SettingRow>
      )}
      {SWITCHES.map((key) => (
        <SettingRow
          key={key}
          {...copy.switches[key]}
          control={
            <Switch
              label={copy.switches[key].name}
              checked={settings[key]}
              paused={isPaused}
              onChange={(next) => void readerSettings.save(key, { [key]: next })}
            />
          }
        >
          <SettingStatus group="reader" item={key} />
        </SettingRow>
      ))}
      <SettingRow
        name={copy.format}
        text={copy.formatText}
        control={
          <Select
            label={copy.format}
            value={settings.format}
            options={FORMATS.map((value) => ({ value, label: copy.formats[value] }))}
            paused={isPaused}
            onChange={(format) => void readerSettings.save('format', { format })}
          />
        }
      >
        <SettingStatus group="reader" item="format" />
      </SettingRow>
      <FolderForm settings={settings} isPaused={isPaused} />
    </>
  )
}
