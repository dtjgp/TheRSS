import { UI_LANGUAGE_NAMES, UI_LANGUAGES, UI_THEMES } from '../../../../../shared/unifiedSettings'
import { useObservable, useServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { LinkButton, LoadingLine } from '../../components/controls'
import { Select } from '../../components/Select'
import { appearanceCopy, settingsCopy } from '../../copy/settings'
import { SettingRow, SettingStatus } from '../SettingRow'

/** Their names do not change with the language, so each one says which language it is in. */
const LANGUAGES = UI_LANGUAGES.map((value) => ({
  value,
  label: UI_LANGUAGE_NAMES[value],
  lang: value === 'zh' ? 'zh-CN' : value
}))

export function AppearanceSettings() {
  const { preferences, settingWrites } = useServices()
  const { phase, environment } = useObservable(preferences)
  useObservable(settingWrites)
  if (!environment)
    return phase === 'loading' ? (
      <LoadingLine>{settingsCopy.loading}</LoadingLine>
    ) : (
      <p>
        {settingsCopy.unreadable}{' '}
        <LinkButton onClick={() => void preferences.retry()}>{settingsCopy.retry}</LinkButton>
      </p>
    )
  const { theme, language } = environment.preferences
  const isPaused = isBlocked(settingWrites.of('preferences'))
  return (
    <>
      <SettingRow
        name={appearanceCopy.theme}
        text={appearanceCopy.themeText}
        control={
          <Select
            label={appearanceCopy.theme}
            value={theme}
            options={UI_THEMES.map((value) => ({ value, label: appearanceCopy.themes[value] }))}
            paused={isPaused}
            onChange={(next) => void preferences.save({ theme: next })}
          />
        }
      >
        <SettingStatus group="preferences" item="theme" absent={['defaultRunner']} />
      </SettingRow>
      <SettingRow
        name={appearanceCopy.language}
        text={appearanceCopy.languageText}
        control={
          <Select
            label={appearanceCopy.language}
            value={language}
            options={LANGUAGES}
            paused={isPaused}
            onChange={(next) => void preferences.save({ language: next })}
          />
        }
      >
        <SettingStatus group="preferences" item="language" />
      </SettingRow>
      <SettingRow name={appearanceCopy.zoom} text={appearanceCopy.zoomText} />
    </>
  )
}
