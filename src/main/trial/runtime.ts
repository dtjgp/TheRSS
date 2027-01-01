import http from 'node:http'
import https from 'node:https'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import {
  BrowserWindow,
  dialog,
  net,
  safeStorage,
  session,
  shell,
  ShareMenu,
  utilityProcess,
  type MessageBoxOptions
} from 'electron'
import { executeBoundedCommand } from '../../core/agents/localAgentService'
import { runPromptWithModel } from '../../core/models/modelGateway'
import type Database from 'better-sqlite3'
import type { SecretCipher } from '../../core/models/providerService'
import type { ResearchRepository } from '../../core/storage/researchRepository'
import { parseStrictReaderSettings } from '../../shared/readerWorkspace'
import { NOT_SAVED, type UiLanguage } from '../../shared/unifiedSettings'
import { refuseInTrial } from '../notInTrial'
import type { ReaderWiring } from '../readerWiring'
import { trialTexts, type TrialTexts } from '../systemTexts'
import { electronSystemActions, type SystemActions } from '../windowApplicationRuntime'
import { windowStateInMemory } from '../windowState'
import { TrialControl, type TrialRealCalls } from './control'
import type { TrialGuard } from './guard'
import { installInterception } from './interception'
import {
  TRIAL_DELAYS,
  TrialAgentService,
  TrialDiscoveryService,
  TrialProviderService,
  createTrialAnalysis,
  createTrialDiscover,
  createTrialLookup
} from './services'
import { seedOnce } from './seed'
import { reportScope, writeTrialLibrary } from './syntheticLibrary'
import { createTrialAdapters } from './wiki'

/** The name of the control object in the main process. */
export const TRIAL_CONTROL_NAME = 'therssTrial'

/** Not a safe absolute path, so Reader and diagnostics report the folder as unavailable. */
const NO_VAULT = '试用知识库不可用'

/** Shows a system message without holding the caller back. */
function showMessage({ title, notOpened: message }: TrialTexts, detail: string): void {
  const options: MessageBoxOptions = { type: 'info', title, message, detail }
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  void (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)).catch(
    () => undefined
  )
}

function createSystemActions(control: TrialControl, texts: () => TrialTexts): SystemActions {
  return {
    openExternal: async (address) => {
      const url = new URL(address)
      control.recordOpen({ type: url.protocol.replace(/:$/u, ''), host: url.hostname })
      showMessage(texts(), address)
    },
    shareLink: (_window, request) => {
      control.recordShare(request)
      const words = texts()
      showMessage(words, words.shared(request.title, request.url))
      return true
    },
    chooseFolder: async () => ({ canceled: true, path: null }),
    // A test answers `leave` with true or false, or holds the question open.
    confirmLeave: (_window, kind, answer) => {
      control.recordLeave({ kind, ...answer })
      return control.run('leave', 0, () => true)
    }
  }
}

/**
 * The functions of the application that end in an intercepted call. A normal trial never reaches
 * them; a test runs them to prove that the interception also holds inside the built application.
 */
function createRealCalls(guard: TrialGuard, cipher: SecretCipher): TrialRealCalls {
  const link = { title: 'Trial', url: 'https://trial.invalid/' }
  return {
    fetch: () =>
      runPromptWithModel(
        'Trial',
        {
          id: 'trial',
          name: 'Trial',
          protocol: 'openai-compatible',
          baseUrl: 'https://trial.invalid',
          model: 'trial',
          hasCredential: false,
          updatedAt: '',
          apiKey: null
        },
        { systemPrompt: 'Trial', maxTokens: 1 }
      ),
    child_process: () =>
      executeBoundedCommand({
        executable: '/usr/bin/true',
        args: [],
        stdin: '',
        cwd: guard.stage,
        timeoutMs: 1_000,
        maxOutputBytes: 1_000,
        environment: {}
      }),
    shell: () => electronSystemActions.openExternal(link.url),
    'share-menu': () => electronSystemActions.shareLink(BrowserWindow.getAllWindows()[0]!, link),
    'safe-storage': () => cipher.encrypt('trial')
  }
}

/**
 * The simulated services of one accepted trial. Contract: M2_CONTRACT.md, section 10.3. Its own
 * messages follow the language of the interface; its content does not.
 */
export function startTrial(
  guard: TrialGuard,
  cipher: SecretCipher,
  language: () => UiLanguage = () => 'zh'
) {
  const control = new TrialControl(guard.id, createRealCalls(guard, cipher))
  installInterception(
    {
      globals: globalThis,
      http,
      https,
      childProcess,
      net,
      utilityProcess,
      shell,
      shareMenu: ShareMenu.prototype,
      safeStorage,
      syncBuiltins: syncBuiltinESMExports,
      session: session.defaultSession
    },
    control
  )

  /** The vault of this trial, or a value that every reader refuses. Never a saved path. */
  const vaultPath = (): string => {
    try {
      return guard.check()
    } catch {
      return NO_VAULT
    }
  }
  const refuseOtherFolder = (path: string | null): void => {
    if (path !== null && path !== guard.vault) throw new Error('试用中只能使用试用目录中的知识库')
  }
  const discover = createTrialDiscover(control, TRIAL_DELAYS)
  const adapters = createTrialAdapters(guard, control, TRIAL_DELAYS)

  // The last step, because the caller opens the database directly after it.
  guard.checkBeforeDatabase()
  Object.defineProperty(globalThis, TRIAL_CONTROL_NAME, { value: control, configurable: true })
  return {
    system: createSystemActions(control, () => trialTexts(language())),
    /** Not in the profile, which can be replaced while the trial runs. */
    windowState: windowStateInMemory(),
    windowTitle: 'TheRSS 试用',
    pageOptions: { query: { trial: '1' } },
    ...adapters,
    vaultPath,
    /** For everything that an isolated trial does not offer. */
    refuse: refuseInTrial,
    testProvider: refuseInTrial,
    discover,
    analyze: createTrialAnalysis(control, TRIAL_DELAYS),
    /**
     * Only the Obsidian switch differs from the defaults; the first page stays the same. The
     * library of the trial goes into the old tables before anything opens the new ones.
     */
    createServices: (repository: ResearchRepository, database: Database.Database) => {
      seedOnce(database, () => {
        repository.saveReaderSettings({ ...repository.getReaderSettings(), obsidian: true })
        writeTrialLibrary(repository, database, reportScope(guard.vault))
      })
      return {
        discovery: new TrialDiscoveryService(repository),
        provider: new TrialProviderService(repository),
        agents: new TrialAgentService(control, TRIAL_DELAYS),
        fetchPaper: createTrialLookup(control, TRIAL_DELAYS)
      }
    },
    /** The real Reader and vault settings, which accept no folder outside the trial. */
    guardReader: ({ reader, wikiSettings }: ReaderWiring): ReaderWiring => ({
      reader: {
        ...reader,
        saveSettings: async (settings, stillWanted) => {
          refuseOtherFolder(parseStrictReaderSettings(settings).root)
          return reader.saveSettings(settings, stillWanted)
        }
      },
      wikiSettings: {
        state: () => wikiSettings.state(),
        select: async (path) => {
          try {
            refuseOtherFolder(path)
          } catch {
            return NOT_SAVED
          }
          return wikiSettings.select(path)
        }
      }
    })
  }
}

export type TrialRuntime = ReturnType<typeof startTrial>
