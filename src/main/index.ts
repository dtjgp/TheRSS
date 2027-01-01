import {
  WindowApplicationRuntime,
  electronSystemActions,
  isSafeExternalUrl
} from './windowApplicationRuntime'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { argv, env } from 'node:process'
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeTheme,
  net,
  screen,
  session,
  shell
} from 'electron'
import { LocalAgentService } from '../core/agents/localAgentService'
import { AnalysisService } from '../core/analysis/analysisService'
import { DiscoverPlannerService } from '../core/discover/discoverPlanner'
import { DiscoverService } from '../core/discover/discoverService'
import { DiscoveryService } from '../core/discovery/discoveryService'
import { runPromptWithModel, testModelProviderConnection } from '../core/models/modelGateway'
import { ProviderService } from '../core/models/providerService'
import { LlmWikiPromotionService } from '../core/integrations/llmWikiPromotionService'
import { LlmWikiInboxService } from '../core/integrations/llmWikiInboxService'
import {
  inspectLlmWikiVault,
  resolveOperationalLlmWikiVaultRoot
} from '../core/integrations/llmWikiDiagnostics'
import { LlmWikiLibrary } from '../core/integrations/llmWikiLibrary'
import type { AppCommand } from '../shared/ipc'
import { createUnifiedMenuTemplate } from './unifiedMenu'
import {
  createE2eDiscoverFetchers,
  createE2eDiscoveryFetchers,
  createE2ePlanner,
  e2eAnalysis
} from './e2eFixtures'
import { refuseMainNetwork } from './e2eNetwork'
import { e2eWiki } from './e2eWiki'
import { githubTokenFromEnvironment, huggingFaceTokenFromEnvironment } from './sourceCredentials'
import { buildFixtureWikiDiagnostics, createLlmWikiAdapters } from './llmWikiRuntimeWiring'
import { createReaderWiring } from './readerWiring'
import { showClosedInterface } from './closedInterface'
import { createConfirmedWrites } from './confirmedWrites'
import {
  guardStart,
  holdLock,
  openResearch,
  refuseStart,
  reportWindow,
  runStart,
  writeLine
} from './defaultStart'
import { ElectronSecretCipher } from './electronSecretCipher'
import { FixtureSecretCipher } from './fixtureSecretCipher'
import { acceptSavedSources } from './libraryAccess'
import { noPaperLookup } from './libraryPaperInfo'
import { createLibraryService } from './libraryService'
import { createMainWindow, loadsPage, type MainWindow } from './mainWindow'
import { createProtectedRefresh } from './protectedRefresh'
import { summaryForPage, type ProviderHandlerOptions } from './providerHandler'
import { createStatisticsHandler } from './statisticsHandler'
import { systemTexts } from './systemTexts'
import { guardTestPackage, holdSingleInstance } from './testPackage'
import { guardTrialLaunch, protectSessionFolder, refuseTrial } from './trial/guard'
import type { TrialRuntime } from './trial/runtime'
import { UnifiedRuntime } from './unifiedRuntime'
import { wikiPolicy } from './wikiPolicy'
import { readWindowState, writeWindowState, type WindowBounds } from './windowState'
import { keepWindowTitle } from './windowTitle'

/** Ends the process synchronously, before Chromium writes into the profile. */
const refusal = {
  write: (line: string) => writeLine(line),
  exit: (code: number) => app.exit(code),
  showError: (title: string, text: string) => dialog.showErrorBox(title, text)
}
const start = {
  packaged: app.isPackaged,
  env,
  argv,
  appData: app.getPath('appData'),
  userData: app.getPath('userData'),
  sessionData: app.getPath('sessionData'),
  temporary: tmpdir()
}
/** A start from the source is never the test package. */
const testPackage = start.packaged
  ? guardTestPackage(
      {
        ...start,
        name: app.getName(),
        appPath: app.getAppPath(),
        executable: app.getPath('exe')
      },
      refusal
    )
  : null
const checkedPackage = testPackage === 'refused' ? null : testPackage

const launch = { ...start, testPackage: checkedPackage }
const setSessionFolder = (folder: string): void => app.setPath('sessionData', folder)
const trialGuard = guardTrialLaunch(launch, refusal, setSessionFolder)
const libraryAccess =
  testPackage === 'refused'
    ? testPackage
    : guardStart(launch, trialGuard, refusal, setSessionFolder)
const checkTrialSession =
  trialGuard && trialGuard !== 'refused'
    ? protectSessionFolder(app, trialGuard, {
        write: refusal.write,
        kill: () => process.kill(process.pid, 'SIGKILL')
      })
    : null
/** Null until the services exist. The start itself then opens the first window. */
let mainWindow: MainWindow<BrowserWindow> | null = null
const showMainWindow = (): void => mainWindow?.show()
/** One start for each folder. The notice page uses none, and a trial always has a new one. */
const isSingle =
  libraryAccess === 'refused' ||
  libraryAccess.kind === 'closed' ||
  trialGuard !== null ||
  (checkedPackage
    ? holdSingleInstance(app, refusal, showMainWindow)
    : holdLock(app, refusal, 'TheRSS 已经打开。', showMainWindow))
/** The simulated services of an isolated trial; null in every normal start. */
let trial: TrialRuntime | null = null
/** Theme, zoom, closing and the settings. Null until the services exist. */
let unified: UnifiedRuntime | null = null
const uiLanguage = () => unified?.language ?? 'zh'
/** True only when it is decided: a question that is still open is no quit. */
const isQuitting = (): boolean => unified?.isQuitting ?? false
const openExternal = (url: string): Promise<void> =>
  trial ? trial.system.openExternal(url) : shell.openExternal(url)

/** The opaque window color behind the page, equal to its `--tr-bg` in both themes. */
const unifiedBackground = (): string => (nativeTheme.shouldUseDarkColors ? '#131314' : '#f8fafd')

/** There is one window. */
const findMainWindow = (): BrowserWindow | undefined =>
  BrowserWindow.getAllWindows().find((window) => !window.isDestroyed())

async function createWindow(
  applicationRuntime: WindowApplicationRuntime,
  view: UnifiedRuntime
): Promise<BrowserWindow> {
  const fallbackBounds: WindowBounds = { x: 80, y: 60, width: 1360, height: 880 }
  const statePath = join(app.getPath('userData'), 'window-state.json')
  const workAreas = screen.getAllDisplays().map((display) => display.workArea)
  const restoredState = trial
    ? trial.windowState.read(fallbackBounds, workAreas)
    : await readWindowState(statePath, fallbackBounds, workAreas)
  view.beforeWindow()
  const window = new BrowserWindow({
    ...restoredState.bounds,
    minWidth: 820,
    minHeight: 600,
    title: trial?.windowTitle ?? 'TheRSS',
    backgroundColor: unifiedBackground(),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 26 } }
      : {}),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      zoomFactor: view.zoom
    }
  })

  applicationRuntime.bind(window)
  if (trial) keepWindowTitle(window)
  view.attach(window)
  const followTheme = () => {
    if (!window.isDestroyed()) window.setBackgroundColor(unifiedBackground())
  }
  nativeTheme.on('updated', followTheme)
  window.once('closed', () => nativeTheme.removeListener('updated', followTheme))

  window.once('ready-to-show', () => {
    if (isQuitting()) return
    if (restoredState.maximized) window.maximize()
    window.show()
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void openExternal(url)
    }
    return { action: 'deny' }
  })

  const page = join(__dirname, '../renderer/unified.html')
  const query = view.pageQuery(trial?.pageOptions.query)
  if (!(await loadsPage(window, () => window.loadFile(page, { query }), isQuitting))) return window

  let stateSaveTimer: ReturnType<typeof setTimeout> | null = null
  const persistWindowState = () => {
    if (window.isDestroyed()) return
    if (stateSaveTimer) clearTimeout(stateSaveTimer)
    stateSaveTimer = setTimeout(() => {
      stateSaveTimer = null
      const state = { bounds: window.getNormalBounds(), maximized: window.isMaximized() }
      if (trial) trial.windowState.write(state)
      else void writeWindowState(statePath, state).catch(() => undefined)
    }, 200)
  }
  window.on('move', persistWindowState)
  window.on('resize', persistWindowState)
  window.on('maximize', persistWindowState)
  window.on('unmaximize', persistWindowState)

  window.on('closed', () => {
    if (stateSaveTimer) clearTimeout(stateSaveTimer)
  })

  return window
}

const stop = {
  ...refusal,
  exit: (code: number) => {
    checkTrialSession?.()
    refusal.exit(code)
  }
}
async function startApplication(): Promise<void> {
  if (trialGuard === 'refused' || libraryAccess === 'refused' || !isSingle) return
  if (libraryAccess.kind === 'closed') return showClosedInterface()
  if (trialGuard) {
    try {
      const { startTrial } = await import('./trial/runtime')
      trial = startTrial(trialGuard, new ElectronSecretCipher(), uiLanguage)
    } catch (error) {
      refuseTrial(error, stop)
      return
    }
  }
  try {
    libraryAccess.checkBeforeOpen()
  } catch (error) {
    refuseStart(error, launch, stop)
    return
  }
  const opened = openResearch(
    launch,
    (saved) => acceptSavedSources(libraryAccess, saved, stop),
    stop
  )
  if (!opened) return
  const { database, repository, inboxStore } = opened
  const useE2eFixtures = env.THERSS_E2E_FIXTURES === '1'
  if (useE2eFixtures) refuseMainNetwork(net, session.defaultSession)
  const delayE2eDiscover = useE2eFixtures && env.THERSS_E2E_DISCOVER_DELAY === '1'
  const trialServices = trial?.createServices(repository, database)
  const discoveryService =
    trialServices?.discovery ??
    new DiscoveryService(
      repository,
      useE2eFixtures ? createE2eDiscoveryFetchers(env.THERSS_E2E_FAILED_SOURCE) : undefined
    )
  const providerService =
    trialServices?.provider ??
    new ProviderService(
      repository,
      // A desktop test must not touch the keychain.
      useE2eFixtures ? new FixtureSecretCipher() : new ElectronSecretCipher()
    )
  const localAgentService =
    trialServices?.agents ??
    new LocalAgentService(
      useE2eFixtures
        ? {
            resolveExecutable: async (runner) => `/fixture/${runner}`,
            execute: async () =>
              '## Research fit\nE2E local agent analysis passed.\n\n## Evidence boundary\nDiscovery metadata only.',
            workingDirectory: app.getPath('temp')
          }
        : { workingDirectory: app.getPath('temp') }
    )
  const fixturePlanner = useE2eFixtures ? createE2ePlanner(delayE2eDiscover, providerService) : null
  const discoverPlanner = new DiscoverPlannerService({
    getModelProfile:
      fixturePlanner?.getModelProfile ?? providerService.getExecutionProfile.bind(providerService),
    planWithModel:
      fixturePlanner?.planWithModel ??
      trial?.discover.planWithModel ??
      ((prompt, profile, signal) =>
        runPromptWithModel(prompt, profile, {
          systemPrompt:
            'You generate bounded academic search plans. Return one JSON object only and never claim retrieval.',
          maxTokens: 800,
          ...(signal ? { signal } : {})
        })),
    getPersonalizationPrompt: () => repository.getDiscoverPersonalizationSettings()?.prompt ?? null,
    planWithLocalAgent:
      fixturePlanner?.planWithLocalAgent ??
      trial?.discover.planWithLocalAgent ??
      localAgentService.planDiscovery.bind(localAgentService)
  })
  const discoverService = new DiscoverService({
    planner: discoverPlanner,
    repository,
    ...(useE2eFixtures ? createE2eDiscoverFetchers(delayE2eDiscover) : trial?.discover.fetchers)
  })
  const analysisService = new AnalysisService(
    repository,
    providerService,
    useE2eFixtures ? e2eAnalysis : trial?.analyze,
    localAgentService.analyze.bind(localAgentService)
  )
  const policy = wikiPolicy(checkedPackage)
  // A trial always answers with its own folder, so a saved or the default path is never used.
  const vaultEnvPath = (): string | undefined =>
    trial?.vaultPath() ?? (policy.readsEnvironment ? env.THERSS_LLM_WIKI_PATH : undefined)
  const vaultLocation = (customPath: string | null) => ({
    customPath,
    envPath: vaultEnvPath(),
    defaultPath: policy.defaultPath
  })
  const resolveVaultRoot = (): string =>
    resolveOperationalLlmWikiVaultRoot(vaultLocation(repository.getLlmWikiVaultPath()))
  const { promotionAdapter, inboxAdapter } =
    trial ?? createLlmWikiAdapters({ useE2eFixtures, resolveVaultRoot })
  const promotionService = new LlmWikiPromotionService(repository, promotionAdapter)
  const inboxService = new LlmWikiInboxService(
    {
      readRecordForUse: (itemId) => repository.readRecordForUse(itemId),
      recheckForUse: (itemId) => repository.recheckForUse(itemId),
      saveReceipt: (receipt) => inboxStore.saveReceipt(receipt),
      getLatestReceipt: (itemId) => inboxStore.getLatestReceipt(itemId)
    },
    inboxAdapter
  )
  const wikiLibrary = useE2eFixtures
    ? null
    : new LlmWikiLibrary({
        resolveVaultRoot,
        openExternal: openExternal
      })
  const readerWiring = createReaderWiring({
    repository,
    withTickets: true,
    checkSource: libraryAccess.checkSource,
    getEnvPath: () => (useE2eFixtures ? env.THERSS_E2E_READER_ENV_PATH : vaultEnvPath()),
    openExternal: useE2eFixtures ? () => undefined : openExternal,
    clearWikiCache: () => wikiLibrary?.clearCache(),
    diagnoseWiki: useE2eFixtures
      ? async (customPath) => buildFixtureWikiDiagnostics(customPath)
      : (customPath) => inspectLlmWikiVault(vaultLocation(customPath))
  })
  const { reader: readerService, wikiSettings } = (trial ?? libraryAccess).guardReader(readerWiring)
  const library = createLibraryService(libraryAccess, readerWiring.editions, {
    index: readerWiring.index,
    fetchPaper: trialServices?.fetchPaper ?? (useE2eFixtures ? noPaperLookup : undefined),
    ...{ database, repository, userData: app.getPath('userData') },
    recordedIds: (stillWanted) => (wikiLibrary ?? e2eWiki).recordedIds(stillWanted)
  })
  // The start ended before this point without an open database and its reports.
  if (!library) throw new Error('The library is unavailable')
  const testProvider: ProviderHandlerOptions['test'] = async (profile) =>
    useE2eFixtures
      ? {
          status: 'connected',
          message: `Fixture connection accepted ${profile.model} without a network request.`,
          testedAt: new Date().toISOString()
        }
      : (trial?.testProvider ?? testModelProviderConnection)(profile)
  const protectedRefresh = createProtectedRefresh(discoveryService)
  const confirmedWrites = createConfirmedWrites()
  const answersItself = useE2eFixtures && env.THERSS_E2E_NATIVE_DIALOGS !== '1'
  const view = new UnifiedRuntime({
    userData: app.getPath('userData'),
    checkFolder: () => libraryAccess.check(),
    environment: {
      mode: trial ? 'trial' : checkedPackage ? 'test-package' : 'normal',
      canWriteWiki: policy.canWrite,
      canRefreshSources: protectedRefresh.isReady && !trial
    },
    getStatistics: createStatisticsHandler(database, () => new Date()),
    provider: { provider: providerService, test: testProvider },
    wiki: wikiSettings,
    confirmedWrites,
    confirmLeave: async (...question) =>
      answersItself ||
      (trial?.system ?? electronSystemActions).confirmLeave(...question, uiLanguage()),
    stopReading: () => readerWiring.editions?.queue.stop(),
    finish: () => finishServices(),
    closeDatabase: () => repository.close()
  })
  unified = view
  // At once, because a failure from here on is reported while the user can still quit.
  app.on('before-quit', (event) => {
    if (!view.quit()) event.preventDefault()
  })
  const applicationRuntime = new WindowApplicationRuntime(
    {
      repository,
      discover: discoverService,
      provider: providerService,
      analysis: analysisService,
      agents: localAgentService,
      promotion: promotionService,
      inboxCapture: inboxService,
      wiki: useE2eFixtures ? e2eWiki : wikiLibrary!,
      reader: readerService,
      library,
      credentials: () => {
        if (trial) return {}
        const githubToken = githubTokenFromEnvironment(env)
        const huggingFaceToken = huggingFaceTokenFromEnvironment(env)
        return {
          ...(githubToken ? { githubToken } : {}),
          ...(huggingFaceToken ? { huggingFaceToken } : {})
        }
      },
      unified: {
        canWriteWiki: policy.canWrite,
        refreshSource: trial ? trial.refuse : protectedRefresh.refresh,
        summaryForPage,
        confirmedWrites
      }
    },
    answersItself,
    { texts: () => systemTexts(uiLanguage()), ...view.windowOptions },
    trial?.system
  )
  const finishServices = async (): Promise<void> => {
    await applicationRuntime.shutdown()
    await promotionService.disposeAll()
    await inboxService.disposeAll()
  }
  applicationRuntime.registerIpc()
  mainWindow = createMainWindow({
    find: findMainWindow,
    create: () => createWindow(applicationRuntime, view),
    isQuitting,
    onFailure: (error) => reportWindow(error, launch, stop)
  })
  app.on('activate', showMainWindow)
  const sendMenuCommand = (command: AppCommand): void => {
    const window = findMainWindow()
    if (window && !view.isFrozen(window)) applicationRuntime.get(window)?.command(command)
  }
  const isMac = process.platform === 'darwin'
  view.showMenu((language) =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(createUnifiedMenuTemplate(sendMenuCommand, isMac, view, language))
    )
  )

  // Last, because this waits for the page, and the user can quit meanwhile.
  await mainWindow.create()
}

runStart(app, startApplication, isQuitting, launch, stop, (report, exit) => {
  // A page can be used before its load ends, so a write can already run.
  if (unified) return unified.failStart(report, exit)
  report()
  exit()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
