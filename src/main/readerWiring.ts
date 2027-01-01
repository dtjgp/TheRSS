import { ZodError } from 'zod'
import {
  NOT_SAVED,
  UNKNOWN,
  type NotSaved,
  type Unknown,
  type WikiDiagnostics,
  type WikiState
} from '../shared/unifiedSettings'
import { llmWikiVaultPathSchema } from '../shared/llmWikiSettings'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import type { ResearchRepository } from '../core/storage/researchRepository'
import { LibraryEditions } from './libraryEditions'
import { LibraryReportIndex } from './libraryReportIndex'
import type { ReportReadQueue } from './reportReadQueue'
import { createReaderService, type ReaderService, type ReaderServiceOptions } from './readerService'

export interface ReaderWiringOptions extends ReaderServiceOptions {
  readonly repository: ReaderServiceOptions['repository'] &
    Pick<ResearchRepository, 'saveLlmWikiVaultPath'>
  /** Null when no folder is selected and there is no default one. */
  readonly diagnoseWiki: (customPath: string | null) => Promise<WikiDiagnostics | null>
  readonly clearWikiCache?: () => void
  /** Throws for a folder that this start must not read. Called for each value that is resolved. */
  readonly checkSource?: (path: string | null) => void
  /** Adds a ticket to every report. Only a start with a library needs it. */
  readonly withTickets?: boolean
  /** Replaces the pause of the index while the database is locked, for tests. */
  readonly pauseIndex?: () => Promise<void>
  /** Replaces the queue of the daily reports, for tests. */
  readonly reportQueue?: ReportReadQueue
}

export interface ReaderWiring {
  readonly reader: ReaderService
  readonly editions?: LibraryEditions
  readonly index?: LibraryReportIndex
  readonly wikiSettings: {
    /** A failed check does not hide the stored folder. */
    state(): Promise<WikiState>
    /** It tells a stored folder from an unknown result. */
    select(vaultPath: string | null): Promise<WikiState | NotSaved | Unknown>
  }
}

/** Every value goes through the check at each use: saved, inherited, changed later or read again. */
function withCheckedSources(
  options: ReaderWiringOptions,
  check: (path: string | null) => void
): ReaderWiringOptions {
  const { repository, getEnvPath } = options
  return {
    ...options,
    getEnvPath: () => {
      const path = getEnvPath()
      check(path ?? null)
      return path
    },
    repository: {
      getReaderSettings: () => {
        const settings = repository.getReaderSettings()
        check(settings.root)
        return settings
      },
      getLlmWikiVaultPath: () => {
        const path = repository.getLlmWikiVaultPath()
        check(path)
        return path
      },
      saveReaderSettings: (settings) => repository.saveReaderSettings(settings),
      saveLlmWikiVaultPath: (path) => repository.saveLlmWikiVaultPath(path),
      getReaderState: (...args) => repository.getReaderState(...args),
      updateReaderState: (...args) => repository.updateReaderState(...args)
    }
  }
}

/** Only for a stored value that its own rules refuse. Any other error stays an error. */
function validOr<T>(read: () => T, other: T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof ZodError) return other
    throw error
  }
}

/**
 * An invalid stored setting must not stop the application. The reader is then off and has no folder,
 * also not the inherited one, until the user chooses again. The stored value stays as it is.
 */
const withValidSettings = (
  repository: ReaderWiringOptions['repository']
): ReaderServiceOptions['repository'] => ({
  getReaderSettings: () => validOr(() => repository.getReaderSettings(), DEFAULT_READER_SETTINGS),
  getLlmWikiVaultPath: () => validOr(() => repository.getLlmWikiVaultPath(), null),
  saveReaderSettings: (settings) => repository.saveReaderSettings(settings),
  getReaderState: (...args) => repository.getReaderState(...args),
  updateReaderState: (...args) => repository.updateReaderState(...args)
})

/**
 * Build the reader together with the Wiki settings it can inherit its folder from. Production and
 * the desktop fixtures share this one save path and differ only in the injected diagnosis.
 */
export function createReaderWiring(options: ReaderWiringOptions): ReaderWiring {
  const { diagnoseWiki, clearWikiCache } = options
  const guarded = options.checkSource ? withCheckedSources(options, options.checkSource) : options
  const { repository, getEnvPath } = guarded
  const readable = withValidSettings(repository)
  const service = createReaderService({
    ...guarded,
    repository: readable,
    onSourceConfigCommitted: () => {
      // In the turn of the commit, so that no older ticket is accepted after it.
      editions?.invalidate()
      options.onSourceConfigCommitted?.()
    }
  })
  /** Everything that decides which reports a page can read, as it is stored now. */
  const sourceConfig = (): string => {
    const { enabled, daily, weekly, root, format, dailyDir, weeklyDir } =
      readable.getReaderSettings()
    const folder = getEnvPath() ?? root ?? readable.getLlmWikiVaultPath()
    return JSON.stringify([enabled, daily, weekly, folder, format, dailyDir, weeklyDir])
  }
  const editions = options.withTickets
    ? new LibraryEditions(service, sourceConfig, options.reportQueue)
    : undefined
  const index = editions
    ? new LibraryReportIndex({
        editions,
        settings: () => readable.getReaderSettings(),
        ...(options.pauseIndex ? { pause: options.pauseIndex } : {})
      })
    : undefined
  const reader = index?.reader ?? service
  const inspect = async (path: string | null): Promise<WikiState> => {
    try {
      const diagnostics = await diagnoseWiki(path)
      return diagnostics ? { status: 'checked', diagnostics } : { status: 'unselected' }
    } catch {
      return { status: 'unchecked', path }
    }
  }
  const store = (path: string | null): 'saved' | 'not-saved' | 'unknown' => {
    try {
      repository.saveLlmWikiVaultPath(path)
      return 'saved'
    } catch {
      try {
        return repository.getLlmWikiVaultPath() === path ? 'saved' : 'not-saved'
      } catch {
        return 'unknown'
      }
    }
  }
  return {
    reader,
    ...(editions && index ? { editions, index } : {}),
    wikiSettings: {
      async state() {
        clearWikiCache?.()
        return inspect(repository.getLlmWikiVaultPath())
      },
      async select(vaultPath) {
        const normalized = llmWikiVaultPathSchema.safeParse(vaultPath)
        if (!normalized.success) return NOT_SAVED
        const stored = store(normalized.data)
        if (stored !== 'saved') return stored === 'unknown' ? UNKNOWN : NOT_SAVED
        clearWikiCache?.()
        // Before the first await: the check may be slow or fail after the change is committed.
        reader.notifyExternalSourceChanged()
        return inspect(normalized.data)
      }
    }
  }
}
