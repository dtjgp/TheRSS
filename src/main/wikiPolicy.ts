import { defaultLlmWikiVaultPath } from '../core/integrations/llmWikiDiagnostics'
import type { TestPackage } from './testPackage'

export interface WikiPolicy {
  /** Null: without a selected folder nothing is read. */
  readonly defaultPath: string | null
  readonly readsEnvironment: boolean
  readonly canWrite: boolean
}

/** The only place that decides which wiki folder an application may use. */
export function wikiPolicy(testPackage: TestPackage | null): WikiPolicy {
  return testPackage
    ? { defaultPath: null, readsEnvironment: false, canWrite: false }
    : { defaultPath: defaultLlmWikiVaultPath(), readsEnvironment: true, canWrite: true }
}
