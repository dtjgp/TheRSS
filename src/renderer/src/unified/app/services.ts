import { createContext, useContext, useSyncExternalStore } from 'react'
import type { TheRSSApi } from '../../../../shared/api'
import type { ChangeResult, LibraryChange } from '../../../../shared/library'
import type { DefaultRunner } from '../../../../shared/unifiedSettings'
import { libraryCopy, messageCopy, noticeCopy } from '../copy/common'
import { createDiscoverController, type DiscoverController } from '../discover/discoverController'
import { createAnalysisRuns, type AnalysisRuns } from '../paper/analysis/analysisRuns'
import { createNotes, hasUnsavedNote, type Notes } from '../paper/notes/notes'
import { createTodayController } from '../today/todayController'
import type { ReportKind, TodayController, TodayControllerDeps } from '../today/types'
import { createWikiWrites, type WikiWrites } from '../wiki/wikiWrites'
import { createFailedReadings, type FailedReadings } from './failedReadings'
import { createLibraryStore, type ServiceLibrary } from './library'
import { originOf } from './libraryLane'
import { noteSavedText } from './libraryResults'
import { createForms, type Forms } from './forms'
import { createLocalPapers, type LocalPapers } from './localPapers'
import type { Messenger } from './messages'
import {
  createShell,
  surfaceOf,
  type AppDialog,
  type ModalState,
  type Navigator,
  type Shell,
  type ShownMessage,
  type SurfaceId
} from './navigator'
import type { Observable } from './observable'
import { createPreferences, type Preferences } from './preferences'
import { createReaderSettings, type ReaderSettingsStore } from './readerSettings'
import {
  createReaderSource,
  type ReaderSource,
  type ReaderSourceSnapshot,
  type SharedReaderSource
} from './readerSource'
import { createRunnerStore, type RunnerStore } from './runners'
import { createSettingWrites, type SettingWrites } from './settingWrites'
import { SourceEpoch } from './sourceEpoch'
import { createTriage, type Triage } from './triage'
import { createUndoSlot, type SharedUndoSlot, type UndoSlot } from './undo'
import { createUnifiedCalls, type UnifiedCalls } from './unifiedApi'
import { createUnsaved, type Unsaved } from './unsaved'
import { createWikiStatusStore, type WikiStatusStore } from './wikiStatus'
import { createWorkRecords, type WorkRecords } from './workRecords'

export type { AppMessage } from './messages'
export type { AppDialog } from './navigator'

/** Everything the pages share. Created once; nothing here starts a request by itself. */
export interface BaseServices extends Messenger {
  readonly api: TheRSSApi
  readonly source: ReaderSource
  /** The marks, projects and notes of every work. */
  readonly library: ServiceLibrary
  readonly records: WorkRecords
  readonly failedReadings: FailedReadings
  /** `run` also tells the user why an action was not undone. */
  readonly undo: UndoSlot
  readonly triage: Triage
  readonly localPapers: LocalPapers
  readonly wikiStatus: WikiStatusStore
  readonly runners: RunnerStore
  /** The calls of this interface only. Their replies are checked, and they never reject. */
  readonly unified: UnifiedCalls
  readonly preferences: Preferences
  readonly settingWrites: SettingWrites
  readonly forms: Forms
  readonly unsaved: Unsaved
  readonly navigate: Navigator
  readonly modal: Observable<ModalState>
  readonly openDialog: (dialog: AppDialog) => void
}

export interface UnifiedServices extends BaseServices {
  readonly today: TodayController
  readonly weekly: TodayController
  readonly discover: DiscoverController
  readonly notes: Notes
  readonly analysis: AnalysisRuns
  readonly wikiWrites: WikiWrites
  readonly readerSettings: ReaderSettingsStore
  /**
   * Reads one daily paper for a reader outside the report pages; `surface` is where that reader is.
   * The caller starts and disposes of it.
   */
  readonly readDailyPaper: (
    target: NonNullable<TodayControllerDeps['target']>,
    surface: SurfaceId | null
  ) => TodayController
}

/** The services with the shell itself, for the components of the page frame. */
export interface AppServices extends UnifiedServices {
  readonly shell: Shell
  readonly undo: SharedUndoSlot
}

export function createServices(api: TheRSSApi): AppServices {
  const source = createReaderSource({ api, store: new SourceEpoch() })
  const slot = createUndoSlot()
  const shell = createShell({ source, undo: slot, pages: () => services })
  const { beginAction, canTell, notify } = shell
  const messenger: Messenger = { beginAction, canTell, notify }

  /** Says that an undo was not done. It has the button of the change, but does not name it. */
  let notUndone: ShownMessage | null = null
  /**
   * What came while an undo was on its way stays, because it can be a failure that nobody has seen,
   * whenever its action was pressed. Only the success of another change gives way. When that one has
   * an undo, the menu command still finds it.
   */
  const givesWay = ({ text, undo }: ShownMessage) => undo !== null || text === noteSavedText
  const undo: SharedUndoSlot = {
    ...slot,
    run: async (only) => {
      if (isPaused()) return 'none'
      const mine = slot.current()
      const { message: before } = shell.getSnapshot()
      const action = beginAction()
      const outcome = await slot.run(only)
      if (outcome === 'done') {
        // The message of the change goes away with it. When something else is on screen now, or
        // nothing, nobody would know what was taken back.
        const { message } = shell.getSnapshot()
        const isOwn = message !== null && message.undo === mine && message !== notUndone
        if (isOwn) shell.closeMessage()
        else if (mine?.done && (!message || message === before || givesWay(message)))
          notify({ text: mine.done }, action)
        return outcome
      }
      if (outcome === 'none') return outcome
      const isOffered = mine !== null && slot.current() === mine
      const text = {
        expired: () => messageCopy.undoExpired,
        busy: () => messageCopy.undoBusy,
        failed: () => messageCopy.notSaved,
        stale: () => libraryCopy.undoStale,
        // A change of another process, or one without a receipt, ended the offer.
        retry: () => (isOffered ? libraryCopy.undoFailed : libraryCopy.undoLost)
      }[outcome]
      // Meanwhile another change was stored, and its message can be there with its own undo.
      if (notify(isOffered ? { text, action: 'undo' } : { text }, action))
        notUndone = shell.getSnapshot().message
      return outcome
    }
  }

  const failedReadings = createFailedReadings()
  const isPaused = () => failedReadings.pause.getSnapshot().isOn
  const localPapers = createLocalPapers(api)
  const triage = createTriage({ api, onWritten: localPapers.invalidate })
  /** Other parts keep what they read of an item or an edition, so they hear of every write. */
  const watch = (change: LibraryChange): ((result: ChangeResult | 'unknown') => void) => {
    const origin = originOf(change)
    if (origin?.kind === 'report')
      return (result) => {
        if (result === 'unknown' || result.result !== 'refused' || result.reason !== 'missing')
          return
        for (const page of [services.today, services.weekly, ...paperReaders])
          page.renewTicket(origin.ticket)
      }
    if (!origin || origin.kind === 'work') return () => undefined
    const release = triage.hold(origin.itemId)
    return (result) => {
      const isStored = result === 'unknown' || result.result === 'done'
      release(isStored && origin.kind === 'session')
      if (isStored) localPapers.invalidate()
    }
  }
  const library = createLibraryStore({
    api: api.library,
    undo: slot,
    ...messenger,
    watch,
    checking: triage.checking,
    isPaused
  })
  const records = createWorkRecords(api.library, library)
  followReports(source, library, records)
  const isShown = (surface: SurfaceId | null): Observable<boolean> => ({
    subscribe: shell.subscribe,
    getSnapshot: () => surface === null || surfaceOf(shell.getSnapshot()) === surface
  })
  const paperReaders = new Set<TodayController>()
  const readDailyPaper: UnifiedServices['readDailyPaper'] = (target, surface) => {
    const deps = { kind: 'daily', api, source, library, shown: isShown(surface), target } as const
    const controller = createTodayController(deps)
    return {
      ...controller,
      start: () => {
        paperReaders.add(controller)
        controller.start()
      },
      dispose: () => {
        paperReaders.delete(controller)
        controller.dispose()
      }
    }
  }
  const reportPage = (kind: ReportKind): TodayController => {
    const controller = createTodayController({
      kind,
      api,
      source,
      library,
      shown: isShown(kind === 'weekly' ? 'weekly' : 'today'),
      pause: failedReadings.pause
    })
    let shown = 0
    controller.subscribe(() => {
      const { notice } = controller.getSnapshot()
      if (!notice || notice.id === shown) return
      shown = notice.id
      const { kind: reason } = notice
      notify({ text: () => noticeCopy[reason] })
    })
    return controller
  }

  const unified = createUnifiedCalls(api.unified)
  const settingWrites = createSettingWrites()
  const preferences = createPreferences(unified, settingWrites)
  const defaultRunner = () => preferences.getSnapshot().environment?.preferences.defaultRunner
  const base: BaseServices = {
    api,
    source,
    library,
    records,
    failedReadings,
    undo,
    triage,
    localPapers,
    wikiStatus: createWikiStatusStore(api),
    runners: createRunnerStore(api, async () => {
      await preferences.first()
      return defaultRunner() ?? 'auto'
    }),
    unified,
    preferences,
    settingWrites,
    forms: createForms(),
    unsaved: createUnsaved(),
    navigate: shell,
    modal: shell.modal,
    ...messenger,
    openDialog: shell.openDialog
  }
  const services: AppServices = {
    ...base,
    undo,
    shell,
    today: reportPage('daily'),
    weekly: reportPage('weekly'),
    discover: createDiscoverController(base),
    notes: createNotes(base),
    analysis: createAnalysisRuns(base),
    wikiWrites: createWikiWrites(base),
    readerSettings: createReaderSettings(source, settingWrites),
    readDailyPaper
  }
  followDefaultRunner(services, defaultRunner)
  registerUnsaved(services, source)
  return services
}

/**
 * Which reports the library reads for the lists, the search and the editions of a work. Null while
 * nobody knows it, for example while the folder is not there. Then the last ones still count.
 */
function reportsOf({ config, ticket }: ReaderSourceSnapshot): string | null {
  if (!config) return null
  const { enabled, daily, dailyDir, format } = config.settings
  if (!enabled || !daily) return NO_DAILY
  return ticket && JSON.stringify([ticket.scope, ticket.epoch, dailyDir, format])
}
/** All reports were stopped, or only the daily ones: a work has no editions of others. */
const NO_DAILY = 'no-daily'

/** Every way to other reports ends here: a save, a lost reply, a stop, and the first page again. */
function followReports(source: ReaderSource, library: ServiceLibrary, records: WorkRecords): void {
  let last = reportsOf(source.getSnapshot())
  source.subscribe(() => {
    const now = reportsOf(source.getSnapshot())
    if (now === null || now === last) return
    const isFirst = last === null
    last = now
    // The user does not want them any more, also when the works cannot be read again.
    if (now === NO_DAILY) records.dropEditions()
    if (!isFirst) library.sourceChanged()
  })
}

/** A new default is used at once for searches and analyses. */
function followDefaultRunner(
  { preferences, runners, analysis }: AppServices,
  read: () => DefaultRunner | undefined
): void {
  // The runners wait for the first answer; without one the choice is automatic.
  let last: DefaultRunner = 'auto'
  preferences.subscribe(() => {
    const next = read()
    if (next === undefined || next === last) return
    last = next
    runners.setDefault(next)
    analysis.setDefault(next === 'auto' ? null : next)
  })
}

/** What is lost when the window closes, or has no answer yet. A search is not among them. */
function registerUnsaved(services: AppServices, source: SharedReaderSource): void {
  const { analysis, forms, library, notes, settingWrites, unsaved, wikiWrites } = services
  unsaved.register('notes', () => hasUnsavedNote(notes))
  unsaved.register('settings', forms.isChanged)
  const writes: readonly (() => boolean)[] = [
    () => library.getSnapshot().isWriting,
    settingWrites.isWriting,
    // The setup on the report pages saves without the settings.
    () => source.writing,
    wikiWrites.isWriting,
    () => [...analysis.getSnapshot().runs.values()].some(({ phase }) => phase === 'running'),
    () => [...analysis.infos.getSnapshot().values()].includes('running'),
    analysis.updates.isSaving
  ]
  for (const isWriting of writes) unsaved.register('saving', isWriting)
}

export const ServicesContext = createContext<AppServices | null>(null)

export function useAppServices(): AppServices {
  const services = useContext(ServicesContext)
  if (!services) throw new Error('The services of the application are missing')
  return services
}

export const useServices = (): UnifiedServices => useAppServices()

export const useObservable = <T>(observable: Observable<T>): T =>
  useSyncExternalStore(observable.subscribe, observable.getSnapshot)

/** Nothing of the library can be written now, on no page. */
export const useIsPaused = (): boolean => useObservable(useServices().failedReadings.pause).isOn
