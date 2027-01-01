import type { UiEnvironment, UiPreferenceChange } from '../../../../shared/unifiedSettings'
import { setClock } from '../copy/clock'
import { setLanguage } from '../copy/language'
import { Published, type Observable } from './observable'
import type { SettingWrites } from './settingWrites'
import type { UnifiedCalls } from './unifiedApi'

export interface EnvironmentSnapshot {
  readonly phase: 'loading' | 'ready' | 'failed'
  /** Null until the first answer. It stays when it cannot be read again. */
  readonly environment: UiEnvironment | null
}

/** What the main process says about this window, with the preferences that it stores. */
export interface Preferences extends Observable<EnvironmentSnapshot> {
  /** The first answer, or null when there is none. It is asked for once. */
  readonly first: () => Promise<UiEnvironment | null>
  /** Reads again after a failure. */
  readonly retry: () => Promise<boolean>
  /** Stores one field. The snapshot changes only to what the main process returns. */
  readonly save: (change: UiPreferenceChange) => Promise<void>
}

export function createPreferences(
  calls: Pick<UnifiedCalls, 'getEnvironment' | 'savePreference'>,
  writes: SettingWrites
): Preferences {
  const published = new Published<EnvironmentSnapshot>({ phase: 'loading', environment: null })
  let first: Promise<UiEnvironment | null> | null = null
  /** A read that was sent before a write was answered knows less than the answer. */
  let changes = 0

  /** The one way in for everything that the main process confirmed. The words change with it. */
  const adopt = (environment: UiEnvironment): void => {
    setClock(environment.locale)
    setLanguage(environment.preferences.language)
    published.publish({ phase: 'ready', environment })
  }

  const read = async (): Promise<UiEnvironment | null> => {
    const { environment: known } = published.getSnapshot()
    const mine = ++changes
    if (!known) published.publish({ phase: 'loading', environment: null })
    const environment = await calls.getEnvironment()
    if (mine !== changes) return published.getSnapshot().environment
    if (environment) adopt(environment)
    else published.publish({ phase: known ? 'ready' : 'failed', environment: known })
    return environment
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    first: () => (first ??= read()),
    retry: async () => (await read()) !== null,
    save: async (change) => {
      await writes.run('preferences', {
        item: Object.keys(change)[0]!,
        write: async () => {
          const result = await calls.savePreference(change)
          const { environment } = published.getSnapshot()
          if (result.status !== 'saved' || !environment) return result
          changes += 1
          adopt({ ...environment, preferences: result.preferences })
          return { status: 'saved' }
        },
        reread: async () => (await read()) !== null
      })
    }
  }
}
