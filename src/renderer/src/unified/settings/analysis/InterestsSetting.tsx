import { useEffect, useId } from 'react'
import { useObservable, useServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { Button, LinkButton, LoadingLine } from '../../components/controls'
import { interestsCopy as copy } from '../../copy/analysisSettings'
import { SettingRow, SettingStatus } from '../SettingRow'
import { interestsLength, interestsProblem, MAX_INTERESTS } from './interests'
import { useAnalysisSettings } from './stores'

export function InterestsSetting() {
  const { interests } = useAnalysisSettings()
  const { phase } = useObservable(interests)
  useEffect(() => void interests.read(), [interests])
  return (
    <SettingRow name={copy.name} text={copy.text}>
      {phase === 'loading' && <LoadingLine>{copy.loading}</LoadingLine>}
      {phase === 'failed' && (
        <p>
          <span>{copy.unreadable}</span>{' '}
          <LinkButton onClick={() => void interests.read()}>{copy.retry}</LinkButton>
        </p>
      )}
      {phase === 'ready' && <InterestsForm />}
    </SettingRow>
  )
}

function InterestsForm() {
  const { forms, settingWrites } = useServices()
  const { interests } = useAnalysisSettings()
  const { value } = useObservable(interests)
  const { interests: draft } = useObservable(forms)
  useObservable(settingWrites)
  const id = useId()
  const state = settingWrites.of('interests')
  const stored = value?.prompt ?? ''
  const text = draft ?? stored
  const problem = interestsProblem(text)
  return (
    <div className="tr-model-form">
      <textarea
        className="tr-model-input"
        aria-label={copy.name}
        aria-describedby={`${id}-count ${id}-problem`}
        aria-invalid={problem !== null || undefined}
        rows={5}
        value={text}
        readOnly={isBlocked(state)}
        onChange={({ target }) => {
          settingWrites.clear('interests')
          forms.set('interests', target.value === stored ? null : target.value)
        }}
      />
      <p id={`${id}-count`} className="tr-model-count">
        {copy.count(interestsLength(text), MAX_INTERESTS)}
      </p>
      <p id={`${id}-problem`} className="tr-model-problem">
        {problem === 'long' && copy.long(MAX_INTERESTS)}
        {problem === 'characters' && copy.characters}
      </p>
      {state.phase === 'unknown' && draft !== null && (
        <div className="tr-model-stored" role="group" aria-label={copy.stored}>
          <p>{copy.stored}</p>
          <p>{stored || copy.nothingStored}</p>
        </div>
      )}
      <div className="tr-model-actions">
        <Button
          primary
          paused={draft === null || problem !== null || isBlocked(state)}
          onClick={() => void interests.save(text)}
        >
          {copy.save}
        </Button>
      </div>
      <SettingStatus group="interests" item="interests" showsSaved />
    </div>
  )
}
