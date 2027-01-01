import type { ReactNode } from 'react'
import type { WorkKey, WorkOrigin } from '../../../../shared/library'
import type { LocalResearchTarget } from '../../../../shared/localResearch'
import type { LiveText } from '../copy/language'
import type { SettingsTabId } from '../copy/settings'
import type { PageId, PaperTabId } from '../copy/common'
import type { TodayController } from '../today/types'
import { createMessenger, type AppMessage, type Messenger } from './messages'
import { Published, type Observable } from './observable'
import type { ReaderSource, SourceTicket } from './readerSource'
import type { SharedUndoSlot, UndoAction } from './undo'

/** What the reader of a work shows first. */
export interface OpenWorkOptions {
  readonly tab?: PaperTabId
  /** This note is brought into view; the tab is then “notes”. */
  readonly noteId?: string
  /** This version is shown in place of the content that the reader chooses itself. */
  readonly itemId?: string
  /** Where a write goes while the user chooses no version. By default the main process decides. */
  readonly origin?: WorkOrigin
}

export interface WorkTarget extends OpenWorkOptions {
  readonly kind: 'work'
  readonly key: WorkKey
}

export interface Navigator {
  readonly openPage: (page: PageId) => void
  /** Opens the settings at this tab; without one, at the tab that was shown last. */
  readonly openSettings: (tab?: SettingsTabId) => void
  readonly openProject: (projectId: string) => void
  /** Shows a work in front of the current page, like `openRecord`. */
  readonly openWork: (key: WorkKey, options?: OpenWorkOptions) => void
  /** Opens the daily edition that a weekly paper comes from. `goBack` returns to the weekly. */
  readonly openSourceDaily: (date: string, arxivId: string) => void
  /**
   * Shows one local record in front of the current page. `goBack` returns to that page. `workKey` is
   * the key that the main process returned with the record. Without it the marks, projects and notes
   * of the record are unknown and cannot be changed; it is never guessed.
   */
  readonly openRecord: (target: LocalResearchTarget, workKey?: WorkKey) => void
  /** Does nothing when there is no place to return to. */
  readonly goBack: () => void
  /** Fills in the question on the discover page and searches at once when `run` is true. */
  readonly openDiscover: (intent: string, run: boolean) => void
}

export interface AppDialog {
  readonly label: LiveText
  readonly render: (close: () => void) => ReactNode
  /** While false, Escape, close, menu commands, search and navigation do nothing. */
  readonly canClose?: () => boolean
  readonly onClose?: () => void
}

export interface ModalState {
  readonly open: boolean
  /** The dialog cannot be closed now. Read it when an event arrives; it changes silently. */
  readonly locked: boolean
}

/** The pages of the navigation. Every project has a page of its own. */
export type MainPage = PageId | 'project'
/** A page, or the record in front of it. Exactly one is active. */
export type SurfaceId = MainPage | 'record'

export interface OpenRecord {
  readonly id: number
  readonly target: LocalResearchTarget | WorkTarget
  /** Only for the page. The target goes to the main process as it is. */
  readonly workKey?: WorkKey
}

export interface ReturnTarget {
  /** Where the way back leads: to the weekly, or out of the record page. */
  readonly kind: 'weekly' | 'record'
  /** The source of the reports when the user left. */
  readonly ticket: SourceTicket | null
  readonly focus: Element | null
  /** Puts back the search that was there before the first record. */
  readonly restoreSearch: (() => void) | null
}

/** A request to put the focus back. A control that has gone gives it to the page title. */
export interface FocusReturn {
  readonly id: number
  readonly focus: Element | null
}

export interface ShownMessage extends AppMessage {
  readonly id: number
  readonly undo: UndoAction | null
}

export interface OpenDialog extends AppDialog {
  readonly id: number
  readonly opener: Element | null
}

export interface ShellSnapshot {
  readonly page: MainPage
  /** The project that was opened last. Its page stays in the document behind another page. */
  readonly projectId: string | null
  readonly settingsTab: SettingsTabId
  readonly record: OpenRecord | null
  readonly returnTo: ReturnTarget | null
  readonly focusMode: boolean
  readonly message: ShownMessage | null
  readonly dialog: OpenDialog | null
  readonly focusReturn: FocusReturn | null
  /** The open reader, or the one that opens next, shows this tab and focuses its content. */
  readonly tabRequest: PaperTabId | null
}

export const surfaceOf = ({ page, record }: ShellSnapshot): SurfaceId => (record ? 'record' : page)

/** What the shell itself uses. Pages see only `Navigator`, `modal`, `notify` and `openDialog`. */
export interface Shell extends Observable<ShellSnapshot>, Navigator, Messenger {
  readonly modal: Observable<ModalState>
  readonly setFocusMode: (on: boolean) => void
  /** The user chose something else here, so returning would no longer be expected. */
  readonly forgetReturn: () => void
  readonly closeMessage: () => void
  readonly openDialog: (dialog: AppDialog) => void
  /** False when the dialog must stay open. */
  readonly closeDialog: () => boolean
  readonly requestTab: (tab: PaperTabId | null) => void
  /** `keep` is called before a record hides a page. What it returns runs on the way back only. */
  readonly onOpenRecord: (keep: () => () => void) => () => void
  /** Called before a surface is hidden, while its elements still have their positions. */
  readonly onHide: (surface: SurfaceId, listener: () => void) => () => void
  /** Called when the user goes to another page and the reader of this one must close. */
  readonly onLeave: (surface: SurfaceId, listener: () => void) => () => void
}

export interface ShellPages {
  readonly today: Pick<TodayController, 'closePaper' | 'openEdition' | 'cancelOpenEdition'>
  readonly weekly: Pick<TodayController, 'closePaper'>
  readonly discover: { readonly open: (intent: string, run: boolean) => void }
}

export interface ShellDeps {
  readonly source: ReaderSource
  readonly undo: SharedUndoSlot
  /** Read late, because the controllers of the pages get the navigator when they are created. */
  readonly pages: () => ShellPages
}

class Listeners {
  private readonly lists = new Map<SurfaceId, Set<() => void>>()

  readonly add = (surface: SurfaceId, listener: () => void): (() => void) => {
    const list = this.lists.get(surface) ?? new Set()
    this.lists.set(surface, list.add(listener))
    return () => {
      list.delete(listener)
    }
  }

  call(surface: SurfaceId): void {
    for (const listener of [...(this.lists.get(surface) ?? [])]) listener()
  }
}

/** Pages, the one place to return to, the one message and the one dialog, without React. */
class DefaultShell implements Shell {
  private state: ShellSnapshot = {
    page: 'today',
    projectId: null,
    settingsTab: 'sources',
    record: null,
    returnTo: null,
    focusMode: false,
    message: null,
    dialog: null,
    focusReturn: null,
    tabRequest: null
  }
  private readonly published = new Published(this.state)
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot
  private lastId = 0
  private keepSearch: (() => () => void) | null = null
  private modalState: ModalState = { open: false, locked: false }
  private readonly hideListeners = new Listeners()
  private readonly leaveListeners = new Listeners()
  readonly onHide = this.hideListeners.add
  readonly onLeave = this.leaveListeners.add

  constructor(private readonly deps: ShellDeps) {}

  readonly modal: Observable<ModalState> = {
    subscribe: this.published.subscribe,
    getSnapshot: () => {
      const { dialog } = this.state
      const open = dialog !== null
      const locked = open && !this.canCloseDialog()
      if (open !== this.modalState.open || locked !== this.modalState.locked)
        this.modalState = { open, locked }
      return this.modalState
    }
  }

  readonly openPage = (page: PageId): void => this.open(page, this.state.projectId)

  readonly openSettings = (settingsTab: SettingsTabId = this.state.settingsTab): void => {
    if (!this.closeDialog()) return
    this.change({ settingsTab })
    this.openPage('settings')
  }

  readonly openProject = (projectId: string): void => this.open('project', projectId)

  private open(page: MainPage, projectId: string | null): void {
    if (!this.closeDialog()) return
    const { page: from, projectId: shown, record } = this.state
    if (!record && from === page && (page !== 'project' || shown === projectId)) return
    this.dropReturn()
    this.leave(from)
    this.hideActive()
    this.change({ page, projectId, record: null, returnTo: null, focusMode: false })
  }

  readonly openSourceDaily = (date: string, arxivId: string): void => {
    if (!this.closeDialog()) return
    const { today } = this.deps.pages()
    if (surfaceOf(this.state) !== 'weekly') this.openPage('today')
    else {
      const returnTo = this.here('weekly')
      this.hideActive()
      this.change({ page: 'today', returnTo, focusMode: false })
    }
    today.openEdition(date, arxivId)
  }

  readonly openWork = (key: WorkKey, options: OpenWorkOptions = {}): void =>
    this.showRecord({ target: { kind: 'work', key, ...options } })

  readonly openRecord = (target: LocalResearchTarget, workKey?: WorkKey): void =>
    this.showRecord({ target, ...(workKey === undefined ? {} : { workKey }) })

  private showRecord(opened: Omit<OpenRecord, 'id'>): void {
    if (!this.closeDialog()) return
    const record = { ...opened, id: this.nextId() }
    if (this.state.record) {
      // The way back always leaves the record page.
      this.change({ record })
      return
    }
    this.dropReturn()
    const returnTo = { ...this.here('record'), restoreSearch: this.keepSearch?.() ?? null }
    this.hideActive()
    this.change({ record, returnTo, focusMode: false })
  }

  readonly goBack = (): void => {
    if (!this.closeDialog()) return
    const { returnTo, page } = this.state
    if (!returnTo) return
    const isSameSource = this.isSameSource(returnTo.ticket)
    // Before the focus comes back: the field asks its question again when it gets the focus.
    if (isSameSource) returnTo.restoreSearch?.()
    if (returnTo.kind === 'weekly') {
      this.deps.pages().today.cancelOpenEdition()
      this.leave(page)
      this.hideActive()
    }
    this.change({
      ...(returnTo.kind === 'weekly' ? { page: 'weekly' } : { record: null }),
      returnTo: null,
      focusMode: false,
      focusReturn: {
        id: this.nextId(),
        focus: isSameSource ? returnTo.focus : null
      }
    })
  }

  readonly onOpenRecord = (keep: () => () => void): (() => void) => {
    this.keepSearch = keep
    return () => {
      if (this.keepSearch === keep) this.keepSearch = null
    }
  }

  readonly openDiscover = (intent: string, run: boolean): void => {
    if (!this.closeDialog()) return
    this.openPage('discover')
    this.deps.pages().discover.open(intent, run)
  }

  readonly forgetReturn = (): void => {
    this.dropReturn()
    this.change({ returnTo: null })
  }

  readonly setFocusMode = (focusMode: boolean): void => this.change({ focusMode })

  private readonly messenger = createMessenger((message: AppMessage): void =>
    this.change({
      message: {
        ...message,
        id: this.nextId(),
        undo: message.action === 'undo' ? this.deps.undo.current() : null
      }
    })
  )
  readonly beginAction = this.messenger.beginAction
  readonly canTell = this.messenger.canTell
  readonly notify = this.messenger.notify

  readonly closeMessage = (): void => this.change({ message: null })

  readonly openDialog = (dialog: AppDialog): void => {
    if (!this.closeDialog()) return
    const opener = document.activeElement
    this.change({ dialog: { ...dialog, id: this.nextId(), opener } })
  }

  readonly closeDialog = (): boolean => {
    const { dialog } = this.state
    if (!dialog) return true
    if (!this.canCloseDialog()) return false
    this.change({ dialog: null, focusReturn: { id: this.nextId(), focus: dialog.opener } })
    dialog.onClose?.()
    return true
  }

  readonly requestTab = (tabRequest: PaperTabId | null): void => this.change({ tabRequest })

  private canCloseDialog(): boolean {
    return this.state.dialog?.canClose?.() ?? true
  }

  private here(kind: ReturnTarget['kind']): ReturnTarget {
    const { ticket } = this.deps.source.getSnapshot()
    return { kind, ticket, focus: document.activeElement, restoreSearch: null }
  }

  private isSameSource(ticket: SourceTicket | null): boolean {
    const { source } = this.deps
    return ticket ? source.isCurrent(ticket) : source.getSnapshot().ticket === null
  }

  /**
   * The weekly page waited for the user with its open paper; now it is a page like the others. A
   * jump that has not finished ends together with its way back.
   */
  private dropReturn(): void {
    if (this.state.returnTo?.kind !== 'weekly') return
    this.deps.pages().today.cancelOpenEdition()
    this.leave('weekly')
  }

  private leave(page: MainPage): void {
    const { today, weekly } = this.deps.pages()
    if (page === 'today') today.closePaper()
    if (page === 'weekly') weekly.closePaper()
    this.leaveListeners.call(page)
  }

  private hideActive(): void {
    this.change({ tabRequest: null })
    this.hideListeners.call(surfaceOf(this.state))
  }

  private nextId(): number {
    return ++this.lastId
  }

  private change(next: Partial<ShellSnapshot>): void {
    this.state = { ...this.state, ...next }
    this.published.publish(this.state)
  }
}

export function createShell(deps: ShellDeps): Shell {
  return new DefaultShell(deps)
}
