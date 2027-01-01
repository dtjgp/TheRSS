import type { LibraryApi } from './library'
import type { UnifiedCall } from './unifiedSettings'

export const APP_COMMANDS = [
  'open-settings',
  'open-local-search',
  'show-saved',
  'show-discover',
  'show-analytics',
  'save-selected',
  'dismiss-selected',
  'analyze-selected',
  'undo-triage',
  'show-today',
  'show-weekly',
  'undo',
  'open-help'
] as const

export type AppCommand = (typeof APP_COMMANDS)[number]

export function isAppCommand(value: unknown): value is AppCommand {
  return typeof value === 'string' && APP_COMMANDS.some((command) => command === value)
}

export const IPC_CHANNELS = {
  appCommand: 'app:command',
  shareLink: 'menu:share-link',
  getSourceHealth: 'sources:get-health',
  getSourceContent: 'sources:get-content',
  refreshSourceContent: 'sources:refresh-content',
  getLocalResearch: 'search:get-local-research',
  findLocalPaper: 'search:find-paper',
  searchDiscover: 'discover:search',
  retryDiscover: 'discover:retry',
  cancelDiscover: 'discover:cancel',
  discoverProgress: 'discover:progress',
  getLatestDiscover: 'discover:get-latest',
  getRecentDiscover: 'discover:get-recent',
  getSavedSourceUpdate: 'saved:get-source-update',
  applySavedSourceUpdate: 'saved:apply-source-update',
  getModelProvider: 'models:get-provider',
  getDiscoverPersonalizationSettings: 'models:get-discover-personalization',
  saveDiscoverPersonalizationPrompt: 'models:save-discover-personalization',
  getDiscoverSourcePreference: 'discover:get-source-preference',
  saveDiscoverSourcePreference: 'discover:save-source-preference',
  getLocalAgentStatuses: 'agents:get-statuses',
  analyzeItem: 'analysis:run',
  analyzeDiscoverResult: 'analysis:run-discover-result',
  getLatestAnalysis: 'analysis:get-latest',
  getAnalysisArtifact: 'analysis:get-artifact',
  previewLlmWikiPromotion: 'llm-wiki-promotion:preview',
  confirmLlmWikiPromotion: 'llm-wiki-promotion:confirm',
  cancelLlmWikiPromotion: 'llm-wiki-promotion:cancel',
  getLatestLlmWikiPromotion: 'llm-wiki-promotion:get-latest',
  previewLlmWikiInboxCapture: 'llm-wiki-inbox:preview',
  confirmLlmWikiInboxCapture: 'llm-wiki-inbox:confirm',
  cancelLlmWikiInboxCapture: 'llm-wiki-inbox:cancel',
  getLatestLlmWikiInboxCapture: 'llm-wiki-inbox:get-latest',
  getLlmWikiStatuses: 'llm-wiki-library:status-batch',
  openLlmWikiNote: 'llm-wiki-library:open',
  chooseLlmWikiVaultFolder: 'llm-wiki-settings:choose-folder',
  getReaderConfig: 'reader:get-config',
  saveReaderSettings: 'reader:save-settings',
  confirmReaderRoot: 'reader:confirm-root',
  chooseReaderFolder: 'reader:choose-folder',
  readReaderReport: 'reader:read-report',
  openReaderInObsidian: 'reader:open-in-obsidian'
} as const

/** One channel for each method of `TheRSSApi.library`. */
export const LIBRARY_CHANNELS = {
  open: 'library:open',
  states: 'library:states',
  list: 'library:list',
  work: 'library:work',
  projects: 'library:projects',
  search: 'library:search',
  retryIndex: 'library:retry-index',
  change: 'library:change',
  undo: 'library:undo',
  fetchPaperInfo: 'library:fetch-paper-info'
} as const satisfies Record<keyof LibraryApi, string>

/**
 * `leave` goes to the page and `answerLeave` comes back; every other one is a method of
 * `TheRSSApi.unified`.
 */
export const UNIFIED_CHANNELS = {
  getEnvironment: 'unified:get-environment',
  savePreference: 'unified:save-preference',
  getStatistics: 'unified:get-statistics',
  saveProvider: 'unified:save-provider',
  testProvider: 'unified:test-provider',
  clearProviderKey: 'unified:clear-provider-key',
  getWiki: 'unified:get-wiki',
  saveWikiPath: 'unified:save-wiki-path',
  leave: 'unified:leave',
  answerLeave: 'unified:answer-leave'
} as const satisfies Record<UnifiedCall | 'leave' | 'answerLeave', string>
