import {
  BrowserWindow,
  app,
  ipcMain,
  nativeTheme,
  systemPreferences,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents
} from 'electron'
import { UNIFIED_CHANNELS } from '../shared/ipc'
import type { LeaveAnswer, UiEnvironment, UiLanguage, UnifiedApi } from '../shared/unifiedSettings'
import type { ConfirmedWrites } from './confirmedWrites'
import { createLeaving, type Leaving } from './leaving'
import {
  createProviderHandlers,
  type ProviderHandlerOptions,
  type ProviderHandlers
} from './providerHandler'
import type { ReaderWiring } from './readerWiring'
import {
  createUiPreferences,
  nextZoom,
  type UiPreferenceStore,
  type ZoomAction
} from './uiPreferences'
import { registerUnifiedHandlers } from './unifiedHandlers'
import type { WindowRuntimeOptions } from './windowApplicationRuntime'

export interface UnifiedRuntimeOptions {
  readonly userData: string
  /** Throws when the folder of the application data is no longer the verified one. */
  readonly checkFolder: () => void
  readonly environment: Pick<UiEnvironment, 'mode' | 'canWriteWiki' | 'canRefreshSources'>
  readonly getStatistics: UnifiedApi['getStatistics']
  readonly provider: Omit<ProviderHandlerOptions, 'stillWanted'>
  readonly wiki: ReaderWiring['wikiSettings']
  readonly confirmedWrites: ConfirmedWrites
  readonly confirmLeave: (
    window: BrowserWindow,
    kind: 'close' | 'quit',
    answer: LeaveAnswer
  ) => Promise<boolean>
  readonly stopReading: () => void
  readonly finish: () => Promise<unknown>
  readonly closeDatabase: () => void
}

/**
 * The region of the system with its clock. On macOS the clock can differ from the region, and only
 * these two system values say so.
 */
export function systemLocale(): string {
  const region = app.getSystemLocale()
  const isSet = (name: string): boolean =>
    process.platform === 'darwin' && systemPreferences.getUserDefault(name, 'boolean') === true
  try {
    const hourCycle = isSet('AppleICUForce24HourTime')
      ? 'h23'
      : isSet('AppleICUForce12HourTime')
        ? 'h12'
        : undefined
    return new Intl.Locale(region, hourCycle ? { hourCycle } : {}).toString()
  } catch {
    return 'zh-CN'
  }
}

/** What the application has besides the services of its windows. */
export class UnifiedRuntime {
  readonly #options: UnifiedRuntimeOptions
  readonly #preferences: UiPreferenceStore
  readonly #leaving: Leaving<BrowserWindow>
  readonly #windows = new Set<BrowserWindow>()
  readonly #closable = new WeakSet<BrowserWindow>()
  readonly #providers = new WeakMap<BrowserWindow, ProviderHandlers>()
  /** What the windows show. A failed save does not take it back. */
  #zoom: number
  #canQuit = false
  #buildMenu: ((language: UiLanguage) => void) | null = null
  /** The language of the menu on screen; another one when it could not be built again. */
  #menuLanguage: UiLanguage | null = null

  constructor(options: UnifiedRuntimeOptions) {
    this.#options = options
    this.#preferences = createUiPreferences(options.userData, options.checkFolder)
    const { theme, zoom } = this.#preferences.current()
    this.#zoom = zoom
    // Before the first window, so that it never shows the other theme.
    nativeTheme.themeSource = theme
    this.#leaving = createLeaving<BrowserWindow>({
      ask: (window, message) => {
        if (!window.isDestroyed()) window.webContents.send(UNIFIED_CHANNELS.leave, message)
      },
      confirm: options.confirmLeave,
      close: (window) => {
        this.#closable.add(window)
        // The present close event ends first.
        setImmediate(() => {
          if (!window.isDestroyed()) window.close()
        })
      },
      stopReading: options.stopReading,
      finish: async () => {
        await Promise.allSettled([options.finish(), this.#preferences.settled()])
      },
      confirmedWrites: () => options.confirmedWrites.settled(),
      closeDatabase: options.closeDatabase,
      quit: () => {
        this.#canQuit = true
        // Leave the prevented Cocoa key or menu quit before the final quit.
        setImmediate(() => app.quit())
      }
    })
    this.#registerHandlers()
  }

  /** Also the first value, so that the page is not drawn in another size before it loads. */
  get zoom(): number {
    return this.#zoom
  }

  /** The saved language. The words of the system are read with it whenever a window opens. */
  get language(): UiLanguage {
    return this.#preferences.current().language
  }

  /** What the shared window services need to know of this interface. */
  get windowOptions(): Omit<WindowRuntimeOptions, 'texts'> {
    return {
      stillWanted: (window) => this.stillWanted(window),
      language: () => this.language
    }
  }

  /** The address names the language, so that the first frame of the page already has it. */
  pageQuery(others: Readonly<Record<string, string>> = {}): Record<string, string> {
    return { ...others, lang: this.language }
  }

  /** Shows the menu now, and again after every change of the language. */
  showMenu(build: (language: UiLanguage) => void): void {
    build(this.language)
    this.#buildMenu = build
    this.#menuLanguage = this.language
  }

  /** The language is saved already, so a menu that fails stays as it is until the next try. */
  #updateMenu(): void {
    const { language } = this
    if (!this.#buildMenu || this.#menuLanguage === language) return
    try {
      this.#buildMenu(language)
      this.#menuLanguage = language
    } catch {
      // The next window or the next saved preference builds it.
    }
  }

  get isQuitting(): boolean {
    return this.#leaving.isQuitting()
  }

  /** The end of a start that failed after the services exist. */
  failStart(report: () => void, exit: () => void): void {
    this.#leaving.fail(report, exit)
  }

  isFrozen(window: BrowserWindow): boolean {
    return this.#leaving.isFrozen(window)
  }

  stillWanted(window: BrowserWindow): () => boolean {
    return this.#leaving.stillWanted(window)
  }

  /** Throws after the application began to quit, also when a window waited for its place. */
  beforeWindow(): void {
    if (this.isQuitting) throw new Error('The application is quitting')
  }

  attach(window: BrowserWindow): void {
    this.#windows.add(window)
    this.#updateMenu()
    window.once('closed', () => this.#windows.delete(window))
    // Chromium keeps a zoom of its own for each address and would show that one after a load.
    window.webContents.on('did-navigate', () => window.webContents.setZoomFactor(this.#zoom))
    window.on('close', (event) => {
      if (this.isQuitting || this.#closable.has(window)) return
      event.preventDefault()
      this.#leaving.request(window, 'close')
    })
  }

  /** The three entries of the menu. The windows change first, and then the value is saved. */
  changeZoom(action: ZoomAction): number {
    this.#zoom = nextZoom(this.#zoom, action)
    for (const window of this.#windows)
      if (!window.isDestroyed()) window.webContents.setZoomFactor(this.#zoom)
    void this.#preferences.save({ zoom: this.#zoom })
    return this.#zoom
  }

  /** True when the application may end now. */
  quit(): boolean {
    // There is one main window. Without it nothing can be unsaved.
    const [window = null] = this.#windows
    if (!this.#canQuit) this.#leaving.request(window, 'quit')
    return this.#canQuit
  }

  #registerHandlers(): void {
    const { environment, provider, wiki, getStatistics } = this.#options
    registerUnifiedHandlers<IpcMainEvent | IpcMainInvokeEvent, BrowserWindow>(ipcMain, {
      windowOf: (event) => this.#windowOf(event.sender, event.senderFrame),
      isOpen: (window) => this.stillWanted(window)(),
      environment: async () => {
        // A window can open while the last one is still saving, and it asks only once.
        await this.#preferences.settled()
        return {
          ...environment,
          preferences: this.#preferences.current(),
          locale: systemLocale()
        }
      },
      savePreference: async (change) => {
        const result = await this.#preferences.save(change)
        if (result.status !== 'saved') return result
        nativeTheme.themeSource = result.preferences.theme
        this.#updateMenu()
        return result
      },
      getStatistics,
      provider: (window) => {
        const known = this.#providers.get(window)
        if (known) return known
        const wanted = this.stillWanted(window)
        const stillWanted = (): boolean => wanted() && !window.isDestroyed()
        const handlers = createProviderHandlers({ ...provider, stillWanted })
        this.#providers.set(window, handlers)
        return handlers
      },
      wiki,
      answerLeave: (window, answer) => this.#leaving.answer(window, answer)
    })
  }

  #windowOf(sender: WebContents, frame: IpcMainEvent['senderFrame']): BrowserWindow | null {
    const window = BrowserWindow.fromWebContents(sender)
    return window && this.#windows.has(window) && frame === sender.mainFrame ? window : null
  }
}
