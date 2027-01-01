import type { ModelProviderSummary } from '../../../../../shared/models'
import {
  fieldsWithKey,
  type SaveProviderResult,
  type TestProviderResult
} from '../../../../../shared/unifiedSettings'
import type { FormDrafts } from '../../app/forms'
import { Published, type Observable } from '../../app/observable'
import type { UnifiedServices } from '../../app/services'
import { isBlocked, type SettingResult } from '../../app/settingWrites'
import { providerCopy } from '../../copy/analysisSettings'
import { createStored, type Stored } from './stored'

/** The fields that can be kept and shown. The key is not among them. */
export type ProviderFields = FormDrafts['provider']
export type CheckedField = 'name' | 'baseUrl' | 'model' | 'apiKey'

export interface ProviderFormState {
  /** A key was sent and nobody knows whether it replaced the stored one. */
  readonly isKeyUncertain: boolean
  /** The key of the last save was certainly not stored, and it is nowhere any more. */
  readonly isKeyLost: boolean
  readonly problems: Readonly<Partial<Record<CheckedField, 'contains-key' | 'invalid'>>>
  /** Of the stored settings. */
  readonly test: 'running' | TestProviderResult | null
}

export interface ProviderStore {
  readonly stored: Stored<ModelProviderSummary>
  readonly state: Observable<ProviderFormState>
  /** Keeps the fields while the form is not shown, without those that contain the key. */
  readonly keep: (fields: ProviderFields, key: string | undefined) => void
  /** Sends one request, or none when a field contains the key. Without a key the stored one stays. */
  readonly save: (fields: ProviderFields, key: string | undefined) => Promise<void>
  /** The user changes this field. */
  readonly edit: (field: CheckedField | null) => void
  /** The stored settings are good as they are. */
  readonly keepCurrent: () => void
  readonly clearKey: () => Promise<void>
  readonly test: () => Promise<void>
}

const EMPTY: ProviderFields = { name: '', protocol: 'openai-compatible', baseUrl: '', model: '' }
const NO_STATE: ProviderFormState = {
  ...{ isKeyUncertain: false, isKeyLost: false, problems: {}, test: null }
}

export const fieldsOf = (provider: ModelProviderSummary | null): ProviderFields => {
  if (!provider) return EMPTY
  const { name, protocol, baseUrl, model } = provider
  return { name, protocol, baseUrl, model }
}

export const isSame = (a: ProviderFields, b: ProviderFields): boolean =>
  (['name', 'protocol', 'baseUrl', 'model'] as const).every(
    (field) => a[field].trim() === b[field].trim()
  )

const without = (fields: ProviderFields, emptied: readonly CheckedField[]): ProviderFields => ({
  ...fields,
  ...Object.fromEntries(emptied.filter((field) => field !== 'apiKey').map((field) => [field, '']))
})

/**
 * The model service of the settings. The key only passes through `save`: it is in no snapshot, no
 * draft and no text. Contract: M4_CONTRACT.md, section 9.
 */
export function createProvider({
  api,
  unified,
  forms,
  runners,
  settingWrites,
  unsaved
}: UnifiedServices): ProviderStore {
  const stored = createStored(() => api.getModelProvider())
  const published = new Published<ProviderFormState>(NO_STATE)
  const change = (next: Partial<ProviderFormState>) =>
    published.publish({ ...published.getSnapshot(), ...next })
  const savedFields = () => fieldsOf(stored.getSnapshot().value)
  const setDraft = (fields: ProviderFields) =>
    forms.set('provider', isSame(fields, savedFields()) ? null : fields)
  const mark = (fields: readonly CheckedField[], problem: 'contains-key' | 'invalid') =>
    change({
      problems: {
        ...published.getSnapshot().problems,
        ...Object.fromEntries(fields.map((field) => [field, problem]))
      }
    })
  unsaved.register('settings', () => published.getSnapshot().isKeyUncertain)

  /** Returns the fields that it has emptied. */
  const keep = (fields: ProviderFields, key: string | undefined): readonly CheckedField[] => {
    const emptied = fieldsWithKey({ ...fields, apiKey: key })
    setDraft(without(fields, emptied))
    if (emptied.length > 0) mark(emptied, 'contains-key')
    return emptied
  }
  const read = async (): Promise<boolean> => {
    const isRead = await stored.read()
    const { provider: draft } = forms.getSnapshot()
    // It was stored after all, so there is nothing left to save.
    if (isRead && draft) setDraft(draft)
    runners.refresh()
    return isRead
  }
  /** Whether there is a key says all about a clear, so nothing stays uncertain. */
  const readAfterClear = async (): Promise<boolean> => {
    const isRead = await read()
    if (isRead && stored.getSnapshot().value?.hasCredential !== true)
      change({ isKeyUncertain: false, isKeyLost: false })
    return isRead
  }
  const store = (provider: ModelProviderSummary) => {
    stored.put(provider)
    runners.refresh()
  }
  const afterSave = (result: SaveProviderResult, hadKey: boolean): SettingResult => {
    if (result.status === 'saved') {
      store(result.provider)
      forms.set('provider', null)
      if (hadKey) change({ isKeyUncertain: false })
      return { status: 'saved' }
    }
    if (result.status === 'unknown') {
      if (hadKey) change({ isKeyUncertain: true })
      return result
    }
    // The text beside an emptied field says already that the key is gone.
    const isSaid = result.status === 'refused' && result.reason === 'contains-key'
    change({ isKeyLost: hadKey && !isSaid })
    if (result.status === 'not-saved') return result
    const { reason, fields } = result
    if (reason === 'contains-key') {
      setDraft(without(forms.getSnapshot().provider ?? savedFields(), fields))
      mark(fields, reason)
    } else if (reason === 'invalid') mark(fields, reason)
    return { status: 'refused', text: () => providerCopy.refused[reason] }
  }
  const isBusy = () =>
    isBlocked(settingWrites.of('provider')) || published.getSnapshot().test === 'running'

  return {
    stored,
    state: published,
    keep: (fields, key) => void keep(fields, key),
    save: async (fields, key) => {
      if (isBusy()) return
      change({ test: null, problems: {}, isKeyLost: false })
      const emptied = keep(fields, key)
      const write = async (): Promise<SettingResult> => {
        if (emptied.length > 0)
          return { status: 'refused', text: () => providerCopy.refused['contains-key'] }
        const input = key === undefined ? fields : { ...fields, apiKey: key }
        return afterSave(await unified.saveProvider(input), key !== undefined)
      }
      await settingWrites.run('provider', { item: 'save', write, reread: read })
    },
    edit: (field) => {
      settingWrites.clear('provider')
      const { problems } = published.getSnapshot()
      if (field === 'apiKey') change({ isKeyLost: false })
      if (field === null || !(field in problems)) return
      change({
        problems: Object.fromEntries(Object.entries(problems).filter(([name]) => name !== field))
      })
    },
    keepCurrent: () => {
      if (isBusy()) return
      settingWrites.clear('provider')
      forms.set('provider', null)
      change(NO_STATE)
    },
    clearKey: async () => {
      if (isBusy()) return
      change({ test: null })
      const write = async (): Promise<SettingResult> => {
        const result = await unified.clearProviderKey()
        if (result.status === 'not-saved')
          return { status: 'refused', text: () => providerCopy.notCleared }
        if (result.status === 'cleared') {
          store(result.provider)
          change({ isKeyUncertain: false, isKeyLost: false })
          return { status: 'saved' }
        }
        return result
      }
      await settingWrites.run('provider', { item: 'clear', write, reread: readAfterClear })
    },
    test: async () => {
      if (isBusy()) return
      change({ test: 'running' })
      change({ test: await unified.testProvider() })
    }
  }
}
