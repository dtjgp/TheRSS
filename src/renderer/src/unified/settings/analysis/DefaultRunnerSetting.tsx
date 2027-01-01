import { useEffect } from 'react'
import type { DefaultRunner } from '../../../../../shared/unifiedSettings'
import { useObservable, useServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { LinkButton, LoadingLine } from '../../components/controls'
import { Select } from '../../components/Select'
import { defaultRunnerCopy as copy } from '../../copy/analysisSettings'
import { settingsCopy } from '../../copy/settings'
import { runnerCopy } from '../../copy/common'
import { SettingRow, SettingStatus } from '../SettingRow'

/** After the automatic one, in the order in which it takes the first that can be used. */
const CHOICES: readonly DefaultRunner[] = ['auto', 'model-provider', 'claude', 'codex']

export function DefaultRunnerSetting() {
  const { preferences, runners, settingWrites } = useServices()
  const { phase, environment } = useObservable(preferences)
  const known = useObservable(runners)
  useObservable(settingWrites)
  // A tool can be installed, or the model service saved, since the last time.
  useEffect(() => runners.refresh(), [runners])

  if (!environment)
    return (
      <SettingRow name={copy.name} text={copy.text}>
        {phase === 'loading' ? (
          <LoadingLine>{settingsCopy.loading}</LoadingLine>
        ) : (
          <p>
            <span>{settingsCopy.unreadable}</span>{' '}
            <LinkButton onClick={() => void preferences.retry()}>{settingsCopy.retry}</LinkButton>
          </p>
        )}
      </SettingRow>
    )

  const chosen = environment.preferences.defaultRunner
  const isKnown = known.phase === 'ready'
  const labelOf = (id: DefaultRunner): string => {
    if (id === 'auto') return copy.auto
    const choice = known.runners.find((runner) => runner.id === id)
    if (!isKnown || !choice) return runnerCopy.names[id]
    return choice.available ? copy.available(choice.name) : copy.unavailable(choice.name)
  }
  const missing = isKnown && known.runners.find(({ id, available }) => id === chosen && !available)
  return (
    <SettingRow
      name={copy.name}
      text={copy.text}
      control={
        <Select
          label={copy.name}
          value={chosen}
          options={CHOICES.map((value) => ({ value, label: labelOf(value) }))}
          paused={isBlocked(settingWrites.of('preferences'))}
          onChange={(defaultRunner) => void preferences.save({ defaultRunner })}
        />
      }
    >
      <p>{copy.autoText}</p>
      <div role="status" className="tr-model-state">
        {known.phase === 'loading' && copy.checking}
        {known.phase === 'failed' && (
          <>
            <span>{copy.unchecked}</span>{' '}
            <LinkButton onClick={runners.refresh}>{copy.retry}</LinkButton>
          </>
        )}
        {missing && copy.notNow(missing.name)}
      </div>
      <SettingStatus group="preferences" item="defaultRunner" absent="others" />
    </SettingRow>
  )
}
