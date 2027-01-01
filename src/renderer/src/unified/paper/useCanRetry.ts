import { useObservable, useServices } from '../app/services'

/** A newer application created the library, and no repetition can change that. */
export function useCanRetry(): boolean {
  const { status } = useObservable(useServices().library)
  return status?.phase !== 'failed' || status.problem !== 'newer'
}
