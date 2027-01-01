import { BrowserWindow, ShareMenu, dialog, ipcMain, shell } from 'electron'
import type { ShareLinkRequest } from '../shared/shareLink'
import type { LlmWikiFolderChoice } from '../shared/llmWikiSettings'
import { IPC_CHANNELS, LIBRARY_CHANNELS } from '../shared/ipc'
import {
  llmWikiPromotionPreviewRequestSchema,
  llmWikiPromotionConfirmRequestSchema
} from '../shared/llmWikiPromotion'
import {
  llmWikiInboxPreviewRequestSchema,
  llmWikiInboxConfirmRequestSchema
} from '../shared/llmWikiInbox'
import type { LibraryApi } from '../shared/library'
import type { StillWanted } from '../core/stillWanted'
import type { LeaveAnswer, UiLanguage } from '../shared/unifiedSettings'
import { leaveQuestion, type Question, type SystemTexts } from './systemTexts'
import { WindowApplication, type ApplicationServices, type WindowApi } from './windowApplication'

export function isSafeExternalUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** The first button is the safe answer: Return and Escape choose it. */
async function ask(
  window: BrowserWindow,
  { title, message, detail, buttons }: Question
): Promise<boolean> {
  const choice = await dialog.showMessageBox(window, {
    type: 'question',
    title,
    message,
    detail,
    buttons: [...buttons],
    cancelId: 0,
    defaultId: 0,
    noLink: true
  })
  return choice.response === 1
}

/** What leaves the application or opens a system window. An isolated trial replaces all of it. */
export interface SystemActions {
  openExternal(url: string): Promise<void>
  /** True when the share menu opened. macOS does not report whether anything was shared. */
  shareLink(window: BrowserWindow, request: ShareLinkRequest): boolean
  chooseFolder(window: BrowserWindow, title: string): Promise<LlmWikiFolderChoice>
  /** Asks before content is lost that is not saved. True leaves the window. */
  confirmLeave(
    window: BrowserWindow,
    kind: 'close' | 'quit',
    answer: LeaveAnswer,
    language: UiLanguage
  ): Promise<boolean>
}

export interface WindowRuntimeOptions {
  /** Read each time that a system window opens, because the language can have changed. */
  readonly texts: () => SystemTexts
  /** Whether the tasks of this window may still write. */
  readonly stillWanted: (window: BrowserWindow) => StillWanted
  /** The saved language, read when an analysis starts. */
  readonly language: () => UiLanguage
}

export const electronSystemActions: SystemActions = {
  openExternal: (url) => shell.openExternal(url),
  shareLink: (window, { title, url }) => {
    if (process.platform !== 'darwin' || window.isDestroyed()) return false
    try {
      new ShareMenu({ texts: [title], urls: [url] }).popup({ window })
      return true
    } catch (error) {
      if (window.isDestroyed()) return false
      throw error
    }
  },
  chooseFolder: async (window, title) => {
    // As a sheet of the window it has no title bar, so macOS shows only the message.
    const choice = await dialog.showOpenDialog(window, {
      title,
      message: title,
      properties: ['openDirectory']
    })
    const selected = choice.filePaths[0] ?? null
    if (choice.canceled || !selected) return { canceled: true, path: null }
    return { canceled: false, path: selected }
  },
  // The question is a sheet of the window, and quitting can find it minimized or behind others.
  confirmLeave: (window, kind, answer, language) => {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    return ask(window, leaveQuestion(kind, answer, language))
  }
}

export class WindowApplicationRuntime {
  private readonly byWindow = new Map<BrowserWindow, WindowApplication>()
  private readonly draining = new Set<Promise<void>>()
  private stopping = false

  /** With `fixture` no system window opens: each question is accepted and no folder is chosen. */
  constructor(
    private readonly services: ApplicationServices,
    private readonly fixture: boolean,
    private readonly options: WindowRuntimeOptions,
    private readonly system: SystemActions = electronSystemActions
  ) {}

  bind(window: BrowserWindow): WindowApplication {
    if (this.stopping) throw new Error('Application is shutting down')
    const existing = this.byWindow.get(window)
    if (existing) return existing
    const { texts, language } = this.options
    const stillWanted = this.options.stillWanted(window)
    const session = new WindowApplication(this.services, {
      ownerId: String(window.webContents.id),
      isAvailable: () => !window.isDestroyed(),
      stillWanted: () => stillWanted() && !window.isDestroyed(),
      language,
      confirmPromotion: async () => {
        if (window.isDestroyed()) return false
        return this.fixture || ask(window, texts().confirmPromotion)
      },
      confirmInboxCapture: async () => {
        if (window.isDestroyed()) return false
        return this.fixture || ask(window, texts().confirmInboxCapture)
      },
      chooseLlmWikiVaultFolder: async () => {
        if (window.isDestroyed() || this.fixture) return { canceled: true, path: null }
        return this.system.chooseFolder(window, texts().chooseWikiFolder)
      },
      chooseReaderFolder: async () => {
        if (window.isDestroyed() || this.fixture) return { canceled: true, path: null }
        return this.system.chooseFolder(window, texts().chooseReportFolder)
      },
      shareLink: async (request) => this.system.shareLink(window, request)
    })
    this.byWindow.set(window, session)
    session.api.onAppCommand((command) => {
      if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.appCommand, command)
    })
    session.api.onDiscoverProgress((progress) => {
      if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.discoverProgress, progress)
    })
    window.once('closed', () => {
      this.byWindow.delete(window)
      const draining = session.shutdown()
      this.draining.add(draining)
      void draining.then(() => this.draining.delete(draining))
    })
    return session
  }

  get(window: BrowserWindow): WindowApplication | undefined {
    return this.byWindow.get(window)
  }

  async shutdown(): Promise<void> {
    this.stopping = true
    await Promise.all(
      [...this.byWindow.values()].map((session) => session.shutdown()).concat([...this.draining])
    )
  }

  /** One handler for each request of the page, except those of `unified`. */
  registerIpc(): void {
    const apiFor = (event: Electron.IpcMainInvokeEvent): WindowApi => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window || event.senderFrame !== event.sender.mainFrame)
        throw new Error('Untrusted application frame')
      const session = this.byWindow.get(window)
      if (!session) throw new Error('Application window is closed')
      return session.api
    }
    const methods = [
      'getSourceHealth',
      'getSourceContent',
      'refreshSourceContent',
      'getDiscoverSourcePreference',
      'saveDiscoverSourcePreference',
      'getLocalResearch',
      'searchDiscover',
      'retryDiscover',
      'cancelDiscover',
      'getLatestDiscover',
      'getSavedSourceUpdate',
      'applySavedSourceUpdate',
      'getModelProvider',
      'getLocalAgentStatuses',
      'analyzeItem',
      'analyzeDiscoverResult',
      'getLatestAnalysis',
      'getAnalysisArtifact',
      'getLatestLlmWikiPromotion',
      'openLlmWikiNote'
    ] as const
    for (const method of methods) {
      ipcMain.handle(IPC_CHANNELS[method], (event, ...args: unknown[]) =>
        Reflect.apply(apiFor(event)[method], undefined, args)
      )
    }
    for (const method of ['getRecentDiscover', 'findLocalPaper', 'shareLink'] as const) {
      ipcMain.handle(IPC_CHANNELS[method], (event, ...args: unknown[]) =>
        Reflect.apply(apiFor(event)[method]!, undefined, args)
      )
    }
    for (const method of Object.keys(LIBRARY_CHANNELS) as (keyof LibraryApi)[]) {
      ipcMain.handle(LIBRARY_CHANNELS[method], (event, ...args: unknown[]) => {
        const { library } = apiFor(event)
        return Reflect.apply(library[method], undefined, args)
      })
    }
    ipcMain.handle(IPC_CHANNELS.getDiscoverPersonalizationSettings, (event) =>
      apiFor(event).getDiscoverPersonalizationSettings()
    )
    ipcMain.handle(IPC_CHANNELS.saveDiscoverPersonalizationPrompt, (event, prompt) =>
      apiFor(event).saveDiscoverPersonalizationPrompt(prompt)
    )
    ipcMain.handle(IPC_CHANNELS.getLlmWikiStatuses, (event, candidate: unknown) =>
      apiFor(event).getLlmWikiStatuses!(candidate as never)
    )
    ipcMain.handle(IPC_CHANNELS.chooseLlmWikiVaultFolder, (event) =>
      apiFor(event).chooseLlmWikiVaultFolder!()
    )
    ipcMain.handle(IPC_CHANNELS.previewLlmWikiPromotion, (event, candidate: unknown) => {
      const input = llmWikiPromotionPreviewRequestSchema.parse(candidate)
      return apiFor(event).previewLlmWikiPromotion(input.itemId, input.sessionId)
    })
    for (const method of ['confirmLlmWikiPromotion', 'cancelLlmWikiPromotion'] as const) {
      ipcMain.handle(IPC_CHANNELS[method], (event, candidate: unknown) =>
        apiFor(event)[method](llmWikiPromotionConfirmRequestSchema.parse(candidate).previewId)
      )
    }
    ipcMain.handle(IPC_CHANNELS.previewLlmWikiInboxCapture, (event, candidate: unknown) => {
      const input = llmWikiInboxPreviewRequestSchema.parse(candidate)
      return apiFor(event).previewLlmWikiInboxCapture!(input.itemId, input.sessionId)
    })
    for (const method of ['confirmLlmWikiInboxCapture', 'cancelLlmWikiInboxCapture'] as const) {
      ipcMain.handle(IPC_CHANNELS[method], (event, candidate: unknown) =>
        apiFor(event)[method]!(llmWikiInboxConfirmRequestSchema.parse(candidate).previewId)
      )
    }
    ipcMain.handle(IPC_CHANNELS.getLatestLlmWikiInboxCapture, (event, id: unknown) =>
      apiFor(event).getLatestLlmWikiInboxCapture!(id as string)
    )
    ipcMain.handle(IPC_CHANNELS.getReaderConfig, (event) => apiFor(event).getReaderConfig!())
    ipcMain.handle(IPC_CHANNELS.saveReaderSettings, (event, candidate: unknown) =>
      apiFor(event).saveReaderSettings!(candidate as never)
    )
    ipcMain.handle(IPC_CHANNELS.confirmReaderRoot, (event, token: unknown) =>
      apiFor(event).confirmReaderRoot!(token as never)
    )
    ipcMain.handle(IPC_CHANNELS.chooseReaderFolder, (event) => apiFor(event).chooseReaderFolder!())
    ipcMain.handle(IPC_CHANNELS.readReaderReport, (event, candidate: unknown) =>
      apiFor(event).readReaderReport!(candidate as never)
    )
    ipcMain.handle(IPC_CHANNELS.openReaderInObsidian, (event, candidate: unknown) =>
      apiFor(event).openReaderInObsidian!(candidate as never)
    )
  }
}
