import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ModelProtocol } from '../../../../../shared/models'
import type { TestProviderResult } from '../../../../../shared/unifiedSettings'
import { useAppServices, useObservable } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { Button, LinkButton, LoadingLine } from '../../components/controls'
import { useOnePress } from '../../components/onePress'
import { Select } from '../../components/Select'
import { providerCopy as copy } from '../../copy/analysisSettings'
import { messageCopy } from '../../copy/common'
import { SettingRow, SettingStatus } from '../SettingRow'
import { FormField, KeyField } from './KeyField'
import { fieldsOf, isSame, type ProviderFields } from './provider'
import { useAnalysisSettings } from './stores'

export function ProviderSetting() {
  const { stored } = useAnalysisSettings().provider
  const { phase } = useObservable(stored)
  useEffect(() => void stored.read(), [stored])
  return (
    <SettingRow name={copy.name} text={copy.text}>
      {phase === 'loading' && <LoadingLine>{copy.loading}</LoadingLine>}
      {phase === 'failed' && (
        <p>
          <span>{copy.unreadable}</span>{' '}
          <LinkButton onClick={() => void stored.read()}>{copy.retry}</LinkButton>
        </p>
      )}
      {phase === 'ready' && <ProviderForm />}
    </SettingRow>
  )
}

type TakenForm = readonly [fields: ProviderFields, key: string | undefined]

/**
 * The typed text. It stays in this component until it was compared with the key, at a save or when
 * the form is left; only then the fields go to the drafts. The key never does.
 */
function useTyped() {
  const { shell, forms, unsaved } = useAppServices()
  const { provider } = useAnalysisSettings()
  const { value } = useObservable(provider.stored)
  const { provider: draft } = useObservable(forms)
  const [edited, setEdited] = useState<ProviderFields | null>(null)
  const [hasKey, setHasKey] = useState(false)
  /** Another box takes the place of an emptied one, so an undo cannot bring the key back. */
  const [boxNumber, setBoxNumber] = useState(0)
  const boxRef = useRef<HTMLInputElement>(null)
  const fields = edited ?? draft ?? fieldsOf(value)
  const isChanged = hasKey || !isSame(fields, fieldsOf(value))

  /** Reads the key and empties the box at once. Undefined when there is none. */
  const takeKey = (): string | undefined => {
    const box = boxRef.current
    const typed = box?.value ?? ''
    if (box) box.value = ''
    setHasKey(false)
    setBoxNumber((number) => number + 1)
    return typed.trim() === '' ? undefined : typed
  }
  const edit = (next: ProviderFields) => {
    setEdited(next)
    // The stored text again: an older draft must not come back with the next visit.
    if (isSame(next, fieldsOf(value))) forms.set('provider', null)
  }
  const latest = useRef({ isChanged, take: () => [fields, undefined] as TakenForm })
  const take = (): TakenForm => {
    // Once only: until the next render the fields still have what the store takes out of them.
    latest.current = { ...latest.current, isChanged: false }
    setEdited(null)
    return [fields, takeKey()]
  }
  useLayoutEffect(() => {
    latest.current = { isChanged, take }
  })
  useLayoutEffect(() => {
    const leave = () => {
      if (latest.current.isChanged) provider.keep(...latest.current.take())
    }
    const releases = [
      // A record in front hides the page and leaves this form in place.
      shell.onHide('settings', leave),
      unsaved.register('settings', () => latest.current.isChanged)
    ]
    return () => {
      for (const release of releases) release()
      leave()
    }
  }, [provider, shell, unsaved])
  return { fields, hasKey, isChanged, boxRef, boxNumber, edit, setHasKey, take }
}

const PROTOCOLS = Object.keys(copy.protocols) as ModelProtocol[]

function ProviderForm() {
  const { openDialog, preferences, settingWrites } = useAppServices()
  const { provider } = useAnalysisSettings()
  const { value: saved } = useObservable(provider.stored)
  const { isKeyUncertain, isKeyLost, problems, test } = useObservable(provider.state)
  const { environment } = useObservable(preferences)
  useObservable(settingWrites)
  const onePress = useOnePress()
  const typed = useTyped()
  const { fields, isChanged } = typed
  const id = useId()

  const isTrial = environment?.mode === 'trial'
  const state = settingWrites.of('provider')
  const isBusy = isBlocked(state) || test === 'running'
  const readOnly = isTrial || isBlocked(state)
  const isBlank = [fields.name, fields.baseUrl, fields.model].some((text) => text.trim() === '')
  const hasKey = saved?.hasCredential === true
  const needsKey =
    hasKey &&
    !typed.hasKey &&
    fields.baseUrl.trim() !== '' &&
    (fields.protocol !== saved.protocol || fields.baseUrl.trim() !== saved.baseUrl)
  const testOff = isTrial
    ? 'trial'
    : !saved
      ? 'nothing'
      : saved.baseUrl === ''
        ? 'address'
        : isKeyUncertain
          ? 'uncertain'
          : isChanged
            ? 'changed'
            : null

  const set = (field: 'name' | 'baseUrl' | 'model' | 'protocol', text: string) => {
    provider.edit(field === 'protocol' ? null : field)
    typed.edit({ ...fields, [field]: text })
  }
  const problemOf = (field: 'name' | 'baseUrl' | 'model'): string | null => {
    const problem = problems[field]
    if (problem) return problem === 'invalid' ? copy.invalid[field] : copy.containsKey
    const isHidden = field === 'baseUrl' && saved?.baseUrl === '' && fields.baseUrl === ''
    return isHidden ? copy.addressAgain : null
  }
  const text = (field: 'name' | 'baseUrl' | 'model') => {
    const problem = problemOf(field)
    return (
      <FormField
        name={<label htmlFor={`${id}-${field}`}>{copy.fields[field]}</label>}
        texts={
          <div id={`${id}-${field}-text`}>
            {field === 'baseUrl' && <p>{copy.addressText}</p>}
            {problem && <p className="tr-model-problem">{problem}</p>}
          </div>
        }
      >
        <input
          id={`${id}-${field}`}
          type="text"
          className="tr-model-input"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${id}-${field}-text`}
          aria-invalid={problem !== null || undefined}
          value={fields[field]}
          readOnly={readOnly}
          onChange={({ target }) => set(field, target.value)}
        />
      </FormField>
    )
  }
  const askToClear = () =>
    openDialog({
      label: () => copy.clearQuestion,
      render: (close) => (
        <>
          <p>{copy.clearText}</p>
          <div className="tr-project-actions">
            <Button onClick={close}>{copy.cancel}</Button>
            <Button
              primary
              onClick={() => {
                close()
                void provider.clearKey()
              }}
            >
              {copy.clearNow}
            </Button>
          </div>
        </>
      )
    })
  /** Whether there is a key now says what a clear came to, also when its answer was lost. */
  const isClearRead = state.phase === 'unknown' && state.item === 'clear'
  const isCleared = state.item === 'clear' && (isClearRead ? !hasKey : state.phase === 'saved')
  const showsStored = isKeyUncertain || (state.phase === 'unknown' && state.item === 'save')

  return (
    <div className="tr-model-form" {...onePress}>
      {isTrial && <p>{copy.notInTrial}</p>}
      {text('name')}
      <FormField name={<span aria-hidden="true">{copy.fields.protocol}</span>}>
        <Select
          label={copy.fields.protocol}
          value={fields.protocol}
          options={PROTOCOLS.map((value) => ({ value, label: copy.protocols[value] }))}
          paused={readOnly}
          onChange={(value) => set('protocol', value)}
        />
      </FormField>
      {text('baseUrl')}
      {text('model')}
      <KeyField
        key={typed.boxNumber}
        boxRef={typed.boxRef}
        hasKey={hasKey}
        readOnly={readOnly}
        isInvalid={problems.apiKey !== undefined}
        onTyped={(isTyped) => {
          provider.edit('apiKey')
          typed.setHasKey(isTyped)
        }}
      >
        {problems.apiKey && <p className="tr-model-problem">{copy.invalid.apiKey}</p>}
        {isKeyLost && <p className="tr-model-problem">{copy.keyNotSaved}</p>}
        {needsKey && <p className="tr-model-problem">{copy.keyRequired}</p>}
      </KeyField>

      {isKeyUncertain && (
        <div className="tr-model-problem" role="status">
          {copy.uncertain}
        </div>
      )}
      {showsStored && <StoredService />}
      {isKeyUncertain && (
        <div className="tr-model-actions">
          <Button
            paused={isBusy}
            onClick={() => {
              typed.take()
              provider.keepCurrent()
            }}
          >
            {copy.keepCurrent}
          </Button>
        </div>
      )}

      {isChanged && isBlank && <p>{copy.needsFields}</p>}
      <div className="tr-model-actions">
        <Button
          primary
          paused={isTrial || isBusy || isBlank || !isChanged}
          onClick={() => void provider.save(...typed.take())}
        >
          {copy.save}
        </Button>
        <Button paused={isBusy || testOff !== null} onClick={() => void provider.test()}>
          {copy.test}
        </Button>
        <Button paused={isTrial || isBusy || !hasKey} onClick={askToClear}>
          {copy.clear}
        </Button>
      </div>
      <SettingStatus group="provider" item="save" showsSaved />
      {/* Without its item it stays there and is empty. */}
      <SettingStatus group="provider" item={isClearRead ? '' : 'clear'} />
      <div role="status">
        {isCleared && <p>{copy.cleared}</p>}
        {isClearRead && hasKey && <p className="tr-model-problem">{copy.notCleared}</p>}
      </div>
      <p>{copy.testText}</p>
      {testOff && testOff !== 'trial' && <p>{copy.testOff[testOff]}</p>}
      <div className="tr-model-state" role="status">
        {test === 'running' ? copy.testing : test && <TestResult result={test} />}
      </div>
    </div>
  )
}

function refusalOf(reason: Extract<TestProviderResult, { status: 'refused' }>['reason']): string {
  switch (reason) {
    case 'trial':
      return copy.notInTrial
    case 'no-provider':
      return copy.noProvider
    case 'key-unreadable':
      return messageCopy.keyUnreadable
  }
}

function TestResult({ result }: { readonly result: TestProviderResult }) {
  if (result.status === 'failed') return copy.testFailed
  if (result.status === 'refused') return refusalOf(result.reason)
  return (
    <>
      <p className="tr-model-result">{copy.results[result.status]}</p>
      <p>{copy.testedAt(result.testedAt)}</p>
    </>
  )
}

/** What the main process has now, while the fields show what was typed. */
function StoredService() {
  const { value } = useObservable(useAnalysisSettings().provider.stored)
  return (
    <div className="tr-model-stored" role="group" aria-label={copy.stored}>
      <p>{value ? copy.stored : copy.nothingStored}</p>
      {value && (
        <dl>
          <dt>{copy.fields.name}</dt>
          <dd>{value.name}</dd>
          <dt>{copy.fields.protocol}</dt>
          <dd>{copy.protocols[value.protocol]}</dd>
          <dt>{copy.fields.baseUrl}</dt>
          <dd>{value.baseUrl || copy.addressAgain}</dd>
          <dt>{copy.fields.model}</dt>
          <dd>{value.model}</dd>
        </dl>
      )}
    </div>
  )
}
