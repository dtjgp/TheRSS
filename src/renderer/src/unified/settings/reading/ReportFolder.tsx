import type { ReaderConfigSnapshot } from '../../../../../shared/readerWorkspace'
import { useServices, type UnifiedServices } from '../../app/services'
import { Button } from '../../components/controls'
import { readingSettingsCopy as copy } from '../../copy/reading'
import { SettingRow, SettingStatus } from '../SettingRow'
import { askForFolder } from './askForFolder'

const ITEM = 'root'

/** The folder that the reports are read from: its path, where it is from and whether it works. */
export function ReportFolder({
  config,
  wikiPath,
  isPaused
}: {
  readonly config: ReaderConfigSnapshot
  /** The folder of the wiki that can be inherited; undefined while nobody knows it. */
  readonly wikiPath: string | null | undefined
  readonly isPaused: boolean
}) {
  const services = useServices()
  const { readerSettings } = services
  const { settings, status, origin, envOverridePath, rootConfirmationToken: token } = config
  // When the reports are off, the main process names no folder, but the choice is kept.
  const path = settings.enabled
    ? config.effectiveRoot
    : (envOverridePath ?? settings.root ?? wikiPath ?? null)
  const isNew = path === null
  const isReplaced = status === 'unavailable' && token !== undefined
  const state = isReplaced ? 'replaced' : isNew ? 'unconfigured' : status
  // The line below names the variable and says what it means.
  const from = settings.enabled && envOverridePath === null ? copy.origin(origin) : null
  return (
    <SettingRow name={copy.folder}>
      {path !== null && <p className="tr-setting-path">{path}</p>}
      <p data-problem={status === 'unavailable' ? '' : undefined}>
        {[copy.states[state], from].filter(Boolean).join(' · ')}
      </p>
      {envOverridePath !== null && <p>{copy.environment}</p>}
      <div className="tr-setting-actions">
        {isReplaced && (
          <Button
            primary
            paused={isPaused}
            onClick={() => void readerSettings.confirm(ITEM, token)}
          >
            {copy.confirm}
          </Button>
        )}
        {!settings.enabled && !isNew && (
          <Button
            primary
            paused={isPaused}
            onClick={() => void readerSettings.save(ITEM, { enabled: true })}
          >
            {copy.resume}
          </Button>
        )}
        <Button paused={isPaused} onClick={() => void chooseFolder(services)}>
          {isNew ? copy.choose : copy.change}
        </Button>
        {settings.enabled && (
          <>
            <Button paused={isPaused} onClick={readerSettings.recheck}>
              {copy.recheck}
            </Button>
            <Button paused={isPaused} onClick={() => askToStop(services)}>
              {copy.stop}
            </Button>
          </>
        )}
      </div>
      <SettingStatus
        group="reader"
        item={ITEM}
        // The first control of this page. The row of the wiki needs reports that are in use.
        absent={settings.enabled ? ['obsidian'] : ['obsidian', 'inherit']}
      />
    </SettingRow>
  )
}

async function chooseFolder({ api, readerSettings, settingWrites }: UnifiedServices) {
  const root = await askForFolder(settingWrites, 'reader', ITEM, () =>
    // An application without this dialog throws here, like one that cannot open it.
    api.chooseReaderFolder!()
  )
  if (root !== null) await readerSettings.save(ITEM, { root, enabled: true })
}

/** Says what stays before anything is changed. */
function askToStop({ openDialog, readerSettings }: UnifiedServices): void {
  openDialog({
    label: () => copy.stopTitle,
    render: (close) => (
      <>
        <p>{copy.stopText}</p>
        <p>{copy.stopLater}</p>
        <div className="tr-setting-actions">
          <Button onClick={close}>{copy.cancel}</Button>
          <Button
            primary
            onClick={() => {
              close()
              void readerSettings.save(ITEM, { enabled: false })
            }}
          >
            {copy.stop}
          </Button>
        </div>
      </>
    )
  })
}
