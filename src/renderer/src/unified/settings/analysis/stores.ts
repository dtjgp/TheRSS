import { useAppServices, type AppServices } from '../../app/services'
import { createInterests, type InterestsStore } from './interests'
import { createProvider, type ProviderStore } from './provider'

export interface AnalysisSettingsStores {
  readonly interests: InterestsStore
  readonly provider: ProviderStore
}

const stores = new WeakMap<AppServices, AnalysisSettingsStores>()

/** Created with the first visit. They stay for the window, as the answer to a write can be late. */
export function useAnalysisSettings(): AnalysisSettingsStores {
  const services = useAppServices()
  const known = stores.get(services)
  if (known) return known
  const created = { interests: createInterests(services), provider: createProvider(services) }
  stores.set(services, created)
  return created
}
