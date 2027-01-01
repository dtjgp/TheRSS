import { contextBridge, ipcRenderer } from 'electron'
import type { TheRSSApi } from '../shared/api'
import type { LibraryApi } from '../shared/library'
import { IPC_CHANNELS, LIBRARY_CHANNELS, UNIFIED_CHANNELS, isAppCommand } from '../shared/ipc'
import type { LeaveMessage, UnifiedApi } from '../shared/unifiedSettings'
import type { DiscoverRunProgress } from '../shared/discover'

const DISCOVER_RUN_ID_PATTERN = /^[A-Za-z0-9:_-]{1,100}$/u
const DISCOVER_PROGRESS_PHASES = new Set(['planning', 'searching', 'cancel_requested'])
const DISCOVER_SOURCE_STATUSES = new Set([
  'not_searched',
  'healthy',
  'partial',
  'no_results',
  'failed',
  'canceled'
])

function assertDiscoverRunId(value: string): string {
  if (!DISCOVER_RUN_ID_PATTERN.test(value)) throw new Error('Invalid Discover run ID')
  return value
}

function isBoundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum
  )
}

function parseDiscoverProgress(value: unknown): DiscoverRunProgress | null {
  if (typeof value !== 'object' || value === null) return null
  const progress = value as Record<string, unknown>
  if (
    typeof progress.runId !== 'string' ||
    !DISCOVER_RUN_ID_PATTERN.test(progress.runId) ||
    typeof progress.phase !== 'string' ||
    !DISCOVER_PROGRESS_PHASES.has(progress.phase) ||
    !isBoundedInteger(progress.completedSources, 0, 22) ||
    !isBoundedInteger(progress.totalSources, 1, 22) ||
    progress.completedSources > progress.totalSources
  ) {
    return null
  }
  if (progress.source === null && progress.outcome === null) {
    return progress as unknown as DiscoverRunProgress
  }
  if (
    typeof progress.source !== 'string' ||
    typeof progress.outcome !== 'object' ||
    progress.outcome === null
  ) {
    return null
  }
  const outcome = progress.outcome as Record<string, unknown>
  if (
    typeof outcome.status !== 'string' ||
    !DISCOVER_SOURCE_STATUSES.has(outcome.status) ||
    !isBoundedInteger(outcome.resultCount, 0, 100) ||
    (outcome.error !== null && typeof outcome.error !== 'string')
  ) {
    return null
  }
  return progress as unknown as DiscoverRunProgress
}

function isLeaveMessage(value: unknown): value is LeaveMessage {
  if (typeof value !== 'object' || value === null) return false
  const { kind, requestId } = value as Record<string, unknown>
  return (
    (kind === 'ask' || kind === 'resume') &&
    typeof requestId === 'string' &&
    requestId.length > 0 &&
    requestId.length <= 100
  )
}

const { leave, answerLeave, ...unifiedCalls } = UNIFIED_CHANNELS

const api: TheRSSApi = {
  onAppCommand: (listener) => {
    const handleCommand = (_event: Electron.IpcRendererEvent, command: unknown) => {
      if (isAppCommand(command)) listener(command)
    }
    ipcRenderer.on(IPC_CHANNELS.appCommand, handleCommand)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appCommand, handleCommand)
  },
  getSourceHealth: (...args) => ipcRenderer.invoke(IPC_CHANNELS.getSourceHealth, ...args),
  getSourceContent: (source) => ipcRenderer.invoke(IPC_CHANNELS.getSourceContent, source),
  refreshSourceContent: (source) => ipcRenderer.invoke(IPC_CHANNELS.refreshSourceContent, source),
  getLocalResearch: (target) => ipcRenderer.invoke(IPC_CHANNELS.getLocalResearch, target),
  onDiscoverProgress: (listener) => {
    const handleProgress = (_event: Electron.IpcRendererEvent, progress: unknown) => {
      const parsed = parseDiscoverProgress(progress)
      if (parsed) listener(parsed)
    }
    ipcRenderer.on(IPC_CHANNELS.discoverProgress, handleProgress)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.discoverProgress, handleProgress)
  },
  searchDiscover: (request, runId) =>
    ipcRenderer.invoke(IPC_CHANNELS.searchDiscover, request, assertDiscoverRunId(runId)),
  retryDiscover: (sessionId, sources, runId) =>
    ipcRenderer.invoke(IPC_CHANNELS.retryDiscover, sessionId, sources, assertDiscoverRunId(runId)),
  cancelDiscover: (runId) =>
    ipcRenderer.invoke(IPC_CHANNELS.cancelDiscover, assertDiscoverRunId(runId)),
  getLatestDiscover: () => ipcRenderer.invoke(IPC_CHANNELS.getLatestDiscover),
  // The main process checks the complete argument list, so nothing is dropped here.
  getRecentDiscover: (...args) => ipcRenderer.invoke(IPC_CHANNELS.getRecentDiscover, ...args),
  findLocalPaper: (...args) => ipcRenderer.invoke(IPC_CHANNELS.findLocalPaper, ...args),
  shareLink: (...args) => ipcRenderer.invoke(IPC_CHANNELS.shareLink, ...args),
  getSavedSourceUpdate: (id) => ipcRenderer.invoke(IPC_CHANNELS.getSavedSourceUpdate, id),
  applySavedSourceUpdate: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.applySavedSourceUpdate, request),
  getModelProvider: () => ipcRenderer.invoke(IPC_CHANNELS.getModelProvider),
  getDiscoverPersonalizationSettings: () =>
    ipcRenderer.invoke(IPC_CHANNELS.getDiscoverPersonalizationSettings),
  saveDiscoverPersonalizationPrompt: (prompt) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveDiscoverPersonalizationPrompt, prompt),
  getDiscoverSourcePreference: () => ipcRenderer.invoke(IPC_CHANNELS.getDiscoverSourcePreference),
  saveDiscoverSourcePreference: (sources) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveDiscoverSourcePreference, sources),
  getLocalAgentStatuses: () => ipcRenderer.invoke(IPC_CHANNELS.getLocalAgentStatuses),
  analyzeItem: (id, runner) => ipcRenderer.invoke(IPC_CHANNELS.analyzeItem, id, runner),
  analyzeDiscoverResult: (sessionId, itemId, runner) =>
    ipcRenderer.invoke(IPC_CHANNELS.analyzeDiscoverResult, sessionId, itemId, runner),
  getLatestAnalysis: (id) => ipcRenderer.invoke(IPC_CHANNELS.getLatestAnalysis, id),
  getAnalysisArtifact: (analysisId) =>
    ipcRenderer.invoke(IPC_CHANNELS.getAnalysisArtifact, analysisId),
  previewLlmWikiPromotion: (itemId, sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.previewLlmWikiPromotion, { itemId, sessionId }),
  confirmLlmWikiPromotion: (previewId) =>
    ipcRenderer.invoke(IPC_CHANNELS.confirmLlmWikiPromotion, { previewId }),
  cancelLlmWikiPromotion: (previewId) =>
    ipcRenderer.invoke(IPC_CHANNELS.cancelLlmWikiPromotion, { previewId }),
  getLatestLlmWikiPromotion: (itemId) =>
    ipcRenderer.invoke(IPC_CHANNELS.getLatestLlmWikiPromotion, itemId),
  previewLlmWikiInboxCapture: (itemId, sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.previewLlmWikiInboxCapture, { itemId, sessionId }),
  confirmLlmWikiInboxCapture: (previewId) =>
    ipcRenderer.invoke(IPC_CHANNELS.confirmLlmWikiInboxCapture, { previewId }),
  cancelLlmWikiInboxCapture: (previewId) =>
    ipcRenderer.invoke(IPC_CHANNELS.cancelLlmWikiInboxCapture, { previewId }),
  getLatestLlmWikiInboxCapture: (itemId) =>
    ipcRenderer.invoke(IPC_CHANNELS.getLatestLlmWikiInboxCapture, itemId),
  getLlmWikiStatuses: (request) => ipcRenderer.invoke(IPC_CHANNELS.getLlmWikiStatuses, request),
  openLlmWikiNote: (arxivId) => ipcRenderer.invoke(IPC_CHANNELS.openLlmWikiNote, arxivId),
  chooseLlmWikiVaultFolder: () => ipcRenderer.invoke(IPC_CHANNELS.chooseLlmWikiVaultFolder),
  getReaderConfig: () => ipcRenderer.invoke(IPC_CHANNELS.getReaderConfig),
  saveReaderSettings: (settings) => ipcRenderer.invoke(IPC_CHANNELS.saveReaderSettings, settings),
  confirmReaderRoot: (token) => ipcRenderer.invoke(IPC_CHANNELS.confirmReaderRoot, token),
  chooseReaderFolder: () => ipcRenderer.invoke(IPC_CHANNELS.chooseReaderFolder),
  readReaderReport: (request) => ipcRenderer.invoke(IPC_CHANNELS.readReaderReport, request),
  openReaderInObsidian: (request) => ipcRenderer.invoke(IPC_CHANNELS.openReaderInObsidian, request),
  // The main process checks the complete argument list, so nothing is left out here.
  library: Object.fromEntries(
    Object.entries(LIBRARY_CHANNELS).map(([method, channel]) => [
      method,
      (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
    ])
  ) as unknown as LibraryApi,
  // The main process checks every argument, and the page checks each reply.
  unified: {
    ...(Object.fromEntries(
      Object.entries(unifiedCalls).map(([method, channel]) => [
        method,
        (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
      ])
    ) as unknown as Omit<UnifiedApi, 'onLeave' | 'answerLeave'>),
    onLeave: (listener) => {
      const handle = (_event: Electron.IpcRendererEvent, message: unknown) => {
        if (isLeaveMessage(message)) listener(message)
      }
      ipcRenderer.on(leave, handle)
      return () => ipcRenderer.removeListener(leave, handle)
    },
    answerLeave: (answer) => ipcRenderer.send(answerLeave, answer)
  }
}

contextBridge.exposeInMainWorld('therss', api)
