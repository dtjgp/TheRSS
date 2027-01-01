import {
  DEFAULT_UI_PREFERENCES,
  FAILED,
  NOT_SAVED,
  type SavePreferenceResult,
  type UiEnvironment,
  type UiPreferenceChange,
  type UnifiedApi
} from '../../../../shared/unifiedSettings'
import { FakeMethod } from '../today/fakeReader.testSupport'

/** The main process side of the settings. Preferences are kept, everything else is not there yet. */
export function fakeUnified(given: Partial<UiEnvironment> = {}, answers: Partial<UnifiedApi> = {}) {
  let environment: UiEnvironment = {
    ...{ preferences: DEFAULT_UI_PREFERENCES, locale: 'zh-CN', mode: 'normal' },
    ...{ canWriteWiki: true, canRefreshSources: false },
    ...given
  }
  const read = new FakeMethod<void, UiEnvironment>(() => environment)
  const save = new FakeMethod<UiPreferenceChange, SavePreferenceResult>((change) => {
    environment = { ...environment, preferences: { ...environment.preferences, ...change } }
    return { status: 'saved', preferences: environment.preferences }
  })
  const api: UnifiedApi = {
    getEnvironment: () => read.invoke(),
    savePreference: save.invoke,
    getStatistics: async () => FAILED,
    saveProvider: async () => NOT_SAVED,
    testProvider: async () => FAILED,
    clearProviderKey: async () => NOT_SAVED,
    getWiki: async () => FAILED,
    saveWikiPath: async () => NOT_SAVED,
    onLeave: () => () => undefined,
    answerLeave: () => undefined,
    ...answers
  }
  /** Another write, for example the zoom of the menu. */
  const change = (next: Partial<UiEnvironment>) => {
    environment = { ...environment, ...next }
  }
  return { api, read, save, change }
}
