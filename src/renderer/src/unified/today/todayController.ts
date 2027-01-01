import type { ReaderSettings } from '../../../../shared/readerState'
import type {
  ReaderConfigSnapshot,
  ReaderReportEnvelope,
  ReaderReportRequest
} from '../../../../shared/readerWorkspace'
import { workKeyOf } from '../../../../shared/library'
import type { ReportPaper, ReportReaderResult } from '../../../../shared/reportReader'
import { Published } from '../app/observable'
import type { SourcePage, SourceResume, SourceTicket } from '../app/readerSource'
import { listen, sendAgain, type ReadRequest } from '../app/readRequest'
import { reportWork } from '../paper/subject'
import { LastConfirmed } from './lastConfirmed'
import { judgePaperReply } from './paperReply'
import { listedPapers } from './paperList'
import { areMarksKnown, marksOf, readingOf, samePapers } from './paperMarks'
import { changeOfText, editionViewFor, isSameSource, setupViewFor, sourceMoved } from './todayView'
import type {
  PaperMarks,
  PaperView,
  ReadingState,
  ReportFormat,
  SetupOutcome,
  TodayApi,
  TodayController,
  TodayControllerDeps,
  TodayNotice,
  TodaySnapshot,
  TodayView
} from './types'

const STARTING: TodayView = { phase: 'starting' }
const CLOSED: PaperView = { phase: 'closed' }
const LOADING: ReadingState = { phase: 'loading' }
const NO_MARKS: PaperMarks = { saved: new Set(), read: new Set(), dismissed: new Set() }

/** What `openEdition` asked for. */
interface Target {
  readonly date: string | null
  readonly arxivId: string | null
}

interface WaitingTarget extends Target {
  /** The stay that the target belongs to; null until the first source is known. */
  readonly source: SourceTicket | null
}

/** The place that an unfinished `openEdition` left. */
interface Place {
  readonly view: TodayView
  readonly format: ReportFormat | null
}

/** Why shown content is read again: it can be another one, or it is still right without a ticket. */
type Quiet = false | 'content' | 'ticket'

interface EditionRequest extends ReadRequest {
  readonly date: string | null
  /** Open the shown paper again when the new reply still lists it. */
  readonly reopen: boolean
  /** The old content stays on screen until the reply. */
  readonly quiet: Quiet
  /** The paper to open for the user, or false for an ordinary read. */
  readonly target: string | null | false
}

interface PaperRequest extends ReadRequest {
  readonly paper: ReportPaper
  readonly quiet: Quiet
}

/** From opening a paper until it is closed; reloads and retries belong to the same opening. */
interface Opening {
  readonly paper: ReportPaper
  readTried: boolean
}

function isComplete(api: TodayApi): api is Required<TodayApi> {
  return [
    api.getReaderConfig,
    api.saveReaderSettings,
    api.chooseReaderFolder,
    api.confirmReaderRoot,
    api.readReaderReport
  ].every((method) => typeof method === 'function')
}

const datesOf = (view: TodayView): readonly string[] => ('dates' in view ? view.dates : [])

function dateOf(view: TodayView): string | null {
  if (view.phase === 'edition') return view.result.date
  return 'date' in view ? view.date : null
}

class DefaultTodayController implements TodayController, SourcePage {
  private active = false
  private lastId = 0
  /** Changes with every start; nothing that began in another round may act. */
  private round = 0

  private view: TodayView = STARTING
  private paper: PaperView = CLOSED
  private notice: TodayNotice | null = null
  private latest: ReportReaderResult | null = null
  private detail: ReaderReportEnvelope | null = null
  private reportTicket: string | null = null
  private marks: PaperMarks = NO_MARKS
  private readonly lastConfirmed = new LastConfirmed()
  private format: ReportFormat | null = null

  private config: ReaderConfigSnapshot | null = null
  /** The source on screen; null on every page that must not read reports or state. */
  private ticket: SourceTicket | null = null
  private editionRequest: EditionRequest | null = null
  private paperRequest: PaperRequest | null = null
  /** The last request for a paper. A number above that of the edition was asked for after it. */
  private lastPaperId = 0
  private opening: Opening | null = null
  /** The paper whose text the user can see beside the list. */
  private readingId: string | null = null
  /** A target from before the page could read. */
  private waitingTarget: WaitingTarget | null = null
  private beforeTarget: Place | null = null
  private setupAction: Promise<SetupOutcome> | null = null

  private unsubscribe: readonly (() => void)[] = []
  private readonly published: Published<TodaySnapshot>
  readonly subscribe: TodayController['subscribe']
  readonly getSnapshot: TodayController['getSnapshot']

  constructor(private readonly deps: TodayControllerDeps) {
    this.published = new Published(this.buildSnapshot())
    this.subscribe = this.published.subscribe
    this.getSnapshot = this.published.getSnapshot
  }

  readonly start = (): void => {
    if (this.active) return
    this.active = true
    this.round = this.nextId()
    const follow = () => this.change(() => this.markOpenedPaper())
    const { library, shown, pause, target } = this.deps
    if (target) this.waitingTarget = { ...target, source: null }
    this.unsubscribe = [library, shown, pause].flatMap((one) => one?.subscribe(follow) ?? [])
    this.change(() => this.boot(() => this.deps.source.join(this)))
  }

  readonly dispose = (): void => {
    if (!this.active) return
    this.active = false
    for (const end of this.unsubscribe) end()
    this.unsubscribe = []
    this.setupAction = null
    this.waitingTarget = null
    this.forgetSource()
    this.deps.source.leave(this)
  }

  readonly retry = (): void => {
    const { view, paper } = this
    if (view.phase === 'setup') this.reboot()
    else if (view.phase === 'failed') this.reloadEdition()
    else if (view.phase === 'edition' && paper.phase === 'failed')
      this.change(() => this.requestPaper(paper.paper))
  }

  readonly selectDate = (date: string): void => {
    const { view } = this
    const shown = view.phase === 'edition' ? view.result.date : null
    const loading = view.phase === 'loading' ? view.date : null
    if (this.ticket === null || shown === date || loading === date) return
    this.change(() => this.requestEdition(date))
  }

  readonly reloadEdition = (): void => {
    const { view } = this
    if (view.phase === 'failed' && view.code === 'interrupted') {
      this.reboot()
      return
    }
    if (this.ticket === null) return
    // The open paper was kept when its edition could not be read, and it stays for this try too.
    const isKept = view.phase === 'failed' && this.paper.phase === 'open'
    if (isKept) this.change(() => this.refreshEdition('ticket'))
    else
      this.change(() =>
        this.requestEdition(dateOf(view), { reopen: this.paper.phase !== 'closed' })
      )
  }

  readonly openEdition = (date: string | null, arxivId?: string): void => {
    if (!this.active) return
    const target: Target = { date, arxivId: arxivId ?? null }
    if (this.ticket === null) {
      const { config, ticket: source } = this.deps.source.getSnapshot()
      // Without a readable source, nothing tells where the target belongs.
      this.waitingTarget = config && !source ? null : { ...target, source }
      return
    }
    this.change(() => this.openTarget(target))
  }

  readonly cancelOpenEdition = (): void => this.change(() => this.giveUpTarget())

  readonly setFormat = (format: ReportFormat | null): void => {
    if (this.ticket === null || this.format === format) return
    this.change(() => {
      this.format = format
      this.requestEdition(dateOf(this.view), { reopen: this.paper.phase !== 'closed' })
    })
  }

  readonly openPaper = (arxivId: string): void => {
    const { view, paper } = this
    if (view.phase !== 'edition') return
    if (paper.phase !== 'closed' && paper.paper.arxivId === arxivId) {
      if (paper.phase === 'failed') this.retry()
      return
    }
    const listed = view.result.papers.find((entry) => entry.arxivId === arxivId)
    if (listed) this.change(() => this.beginOpening(listed))
  }

  readonly setReading = (arxivId: string | null): void => {
    // Also while the page does not work, so that an old answer never counts later.
    this.readingId = arxivId
    this.change(() => this.markOpenedPaper())
  }

  readonly closePaper = (): void =>
    this.change(() => {
      this.giveUpTarget()
      this.dropPaper()
    })

  readonly renewTicket = (ticket: string): void => {
    if (this.reportTicket === ticket) this.renewEdition()
  }

  readonly dismissNotice = (): void =>
    this.change(() => {
      this.notice = null
    })

  readonly chooseFolder = (): Promise<SetupOutcome> =>
    this.runSetup(
      () => this.view.phase === 'setup' && this.view.canChoose,
      async (api, current) => {
        const choice = await api.chooseReaderFolder()
        if (choice.canceled || choice.path === null || !current()) return 'cancelled'
        return this.save({ root: choice.path, enabled: true, [this.deps.kind]: true })
      }
    )

  readonly acceptEnvironmentFolder = (): Promise<SetupOutcome> =>
    this.runSetup(
      () => this.view.phase === 'setup' && this.view.reason === 'environment',
      () => this.save({ enabled: true, [this.deps.kind]: true })
    )

  readonly enableModule = (): Promise<SetupOutcome> =>
    this.runSetup(
      () => this.view.phase === 'setup' && this.view.reason === `${this.deps.kind}-off`,
      () => this.save({ [this.deps.kind]: true })
    )

  readonly confirmFolder = (): Promise<SetupOutcome> =>
    this.runSetup(
      () => this.view.phase === 'setup' && this.view.reason === 'replaced',
      async () => {
        const token = this.config?.rootConfirmationToken ?? ''
        return (await this.deps.source.confirm(token, this)) ? 'done' : 'failed'
      }
    )

  // Source ----------------------------------------------------------------------------------------

  get attached(): boolean {
    return this.ticket !== null
  }

  readonly applyConfig = (
    config: ReaderConfigSnapshot | null,
    ticket: SourceTicket | null,
    requested: boolean
  ): void => {
    const last = this.ticket
    if (config && this.waitingTarget?.source === null)
      this.waitingTarget = ticket && { ...this.waitingTarget, source: ticket }
    if (!config || !ticket || !isSameSource(config, ticket.scope, this.deps.kind)) {
      this.leaveSource(config)
      return
    }
    if (last === null || (requested && last.scope !== ticket.scope)) {
      this.enterSource(config, ticket)
      return
    }
    if (last.scope !== ticket.scope) {
      this.leaveSource(config)
      return
    }
    const before = this.config?.settings
    const change = changeOfText(before, config.settings, this.deps.kind)
    this.config = config
    this.ticket = ticket
    // Also after a save without an answer, when only a new read of the settings told the change.
    if (change === 'none') {
      const { obsidian } = config.settings
      // No report has to be read for the switch. The answer of a paper can have had another value
      // than the settings before, so it is compared itself.
      const { detail } = this
      if (detail && detail.obsidianEnabled !== obsidian)
        this.detail = { ...detail, obsidianEnabled: obsidian }
      if (before?.obsidian === obsidian) return
      // An answer on its way can still have the old one.
      if (this.paperRequest) this.sendPaper({ ...this.paperRequest, ...this.newRequest() })
      this.renewEdition()
      return
    }
    if (change === 'gone') this.withdrawPaper()
    this.refreshEdition('content')
  }

  readonly resume = ({ checked, saved, givenUpBy }: SourceResume): void => {
    const { editionRequest: edition, paperRequest: paper } = this
    const givenUp = givenUpBy.has(this)
    const stops = (request: ReadRequest) => givenUp && request.resent
    if (edition && stops(edition)) this.finishEdition(edition, null)
    else if (edition) this.sendEdition(sendAgain(edition, this.nextId(), checked))
    if (paper && stops(paper)) this.failPaper(paper)
    else if (paper) this.sendPaper(sendAgain(paper, this.nextId(), checked))
    if (saved) this.renewEdition()
  }

  readonly refresh = (): (() => void) | null => this.published.replace(this.buildSnapshot())

  private reboot(): void {
    this.change(() => this.boot(() => this.deps.source.request(this)))
  }

  private boot(request: () => void): void {
    // Without a complete interface this page, the configuration error, stays.
    this.leaveSource(null)
    if (!isComplete(this.deps.api)) {
      // The page has not joined the source, which informs only its own pages.
      this.published.publish(this.buildSnapshot())
      return
    }
    this.view = STARTING
    request()
  }

  private enterSource(config: ReaderConfigSnapshot, ticket: SourceTicket): void {
    this.forgetSource()
    this.config = config
    this.ticket = ticket
    this.notice = null
    const target = this.waitingTarget
    this.waitingTarget = null
    if (target?.source && this.deps.source.isCurrent(target.source)) this.openTarget(target)
    else this.requestEdition(null)
  }

  /** Removes everything of the old source. Nothing is read until the user acts. */
  private leaveSource(config: ReaderConfigSnapshot | null): void {
    this.forgetSource()
    this.config = config
    this.latest = null
    this.notice = null
    this.view = setupViewFor(config, this.deps.kind) ?? {
      phase: 'failed',
      code: 'interrupted',
      date: null,
      dates: [],
      format: config?.settings.format ?? 'auto',
      directories: []
    }
  }

  private forgetSource(): void {
    this.editionRequest = null
    this.ticket = null
    this.format = null
    this.beforeTarget = null
    this.dropPaper()
  }

  // Setup -----------------------------------------------------------------------------------------

  private runSetup(
    offered: () => boolean,
    action: (api: Required<TodayApi>, current: () => boolean) => Promise<SetupOutcome>
  ): Promise<SetupOutcome> {
    if (this.setupAction) return this.setupAction
    const { api } = this.deps
    if (!this.active || !isComplete(api) || !offered()) return Promise.resolve('cancelled')
    const { round } = this
    const running = action(api, () => this.active && this.round === round)
      .catch((): SetupOutcome => 'failed')
      .finally(() => {
        if (this.setupAction === running) this.setupAction = null
      })
    this.setupAction = running
    return running
  }

  private async save(changes: Partial<ReaderSettings>): Promise<SetupOutcome> {
    await this.deps.source.save(changes, this)
    return 'done'
  }

  // Editions --------------------------------------------------------------------------------------

  private newRequest(): ReadRequest {
    return { id: this.nextId(), sent: !this.deps.source.paused, resent: false }
  }

  private openTarget({ date, arxivId }: Target): void {
    const { view, format } = this
    const before = this.beforeTarget ?? { view, format }
    const shown = date !== null && view.phase === 'edition' && view.result.date === date
    // The shown list can be older than the page that names the paper, so only a new one may say
    // that the paper has gone.
    if (shown && (arxivId === null || view.result.papers.some((one) => one.arxivId === arxivId))) {
      this.beforeTarget = before
      this.openFrom(view.result, arxivId)
      return
    }
    // A format chosen for the shown edition could leave the paper out.
    this.format = null
    this.requestEdition(date, { target: arxivId })
    this.beforeTarget = before
  }

  private giveUpTarget(): void {
    const { beforeTarget: before, editionRequest: running } = this
    this.waitingTarget = null
    this.beforeTarget = null
    if (!before) return
    if (running && running.target !== false) {
      this.editionRequest = null
      this.view = before.view
      this.format = before.format
      // A read that this target replaced must run again, and a page from before the source could be
      // read is out of date.
      if (before.view.phase !== 'edition' && before.view.phase !== 'failed')
        this.requestEdition(dateOf(before.view))
    }
    this.dropPaper()
  }

  /** Opens the paper that a target named, in the edition on screen. */
  private openFrom(result: ReportReaderResult, arxivId: string | null): void {
    const listed = result.papers.find((paper) => paper.arxivId === arxivId)
    const { paper } = this
    if (listed && paper.phase !== 'closed' && paper.paper.arxivId === arxivId) return
    if (listed) {
      this.beginOpening(listed)
      return
    }
    this.dropPaper()
    this.beforeTarget = null
    if (arxivId !== null) this.notify('paper-gone')
  }

  private requestEdition(
    date: string | null,
    { reopen = false, target = false }: Partial<Pick<EditionRequest, 'reopen' | 'target'>> = {}
  ): void {
    const { paper, view } = this
    if (date === null || date !== dateOf(view)) this.format = null
    this.beforeTarget = null
    this.view = { phase: 'loading', date, dates: datesOf(view) }
    if (reopen && paper.phase !== 'closed') {
      this.paperRequest = null
      this.paper = { phase: 'loading', paper: paper.paper }
    } else this.dropPaper()
    this.sendEdition({ ...this.newRequest(), date, reopen, target, quiet: false })
  }

  /** The shown content is still right and only its ticket is void. A running read brings another. */
  private renewEdition(): void {
    if (this.ticket === null || this.reportTicket === null) return
    if (this.editionRequest || this.paperRequest) return
    if (this.view.phase === 'edition') this.change(() => this.refreshEdition('ticket'))
  }

  /** Reads what is on screen again, because the running and the shown reply are out of date. */
  private refreshEdition(quiet: 'content' | 'ticket'): void {
    const { editionRequest: open, view } = this
    if (open) this.sendEdition({ ...open, ...this.newRequest(), quiet: open.quiet && quiet })
    else if (view.phase === 'edition' || view.phase === 'failed') {
      const date = dateOf(view)
      this.sendEdition({ ...this.newRequest(), date, reopen: true, target: false, quiet })
    }
  }

  /** The open paper stays open without its old text. An answer on its way to it is not used. */
  private withdrawPaper(): void {
    const { paper } = this
    if (paper.phase === 'closed') return
    this.paperRequest = null
    this.paper = { phase: 'loading', paper: paper.paper }
  }

  private sendEdition(request: EditionRequest): void {
    this.editionRequest = request
    if (!request.sent) return
    const { date } = request
    this.read(
      date === null ? {} : { date },
      () => this.wanted(this.editionRequest, request),
      (reply) => {
        if (sourceMoved(reply, this.scope)) this.deps.source.check(this, request.resent)
        else this.finishEdition(request, reply.result, reply.ticket)
      },
      () => this.finishEdition(request, null)
    )
  }

  private finishEdition(
    request: EditionRequest,
    result: ReportReaderResult | null,
    reportTicket: string | null = null
  ): void {
    const { view, config, paper, format } = this
    const { date, reopen, target, quiet } = request
    this.editionRequest = null
    if (!config) return
    const { settings } = config
    const { kind } = this.deps
    const next = editionViewFor({ kind, result, date, dates: datesOf(view), settings, format })
    // The user opened it on the shown list while that list was read again, so it has its own read.
    const hasOwnRead = paper.phase !== 'closed' && paper.phase !== 'changed'
    const isPaperNewer = quiet && hasOwnRead && this.lastPaperId > request.id
    if (isPaperNewer && next.phase === 'failed') return
    const before = this.shownScope
    this.view = next
    this.reportTicket = next.phase === 'edition' ? reportTicket : null
    this.rememberLatest(next)
    this.requestMarks()
    if (target !== false) {
      if (next.phase === 'edition') this.openFrom(next.result, target)
      else this.beforeTarget = null
      return
    }
    // The user may have closed the paper while the edition was loading.
    if (!reopen || paper.phase === 'closed') return
    if (isPaperNewer && this.shownScope === before) return
    if (next.phase === 'failed') {
      // Only the ticket was void. The paper that the user reads stays, without what needs a ticket.
      const isUnread = next.code === 'request-failed' || next.code === 'unavailable'
      if (quiet !== 'ticket' || paper.phase !== 'open' || !isUnread) this.dropPaper()
      return
    }
    const listed = next.result.papers.find(({ arxivId }) => arxivId === paper.paper.arxivId)
    if (listed) this.requestPaper(listed, paper.phase === 'open' && quiet)
    else {
      this.dropPaper()
      this.notify('paper-gone')
    }
  }

  /** The navigation number belongs to the newest edition that was really read. */
  private rememberLatest(view: TodayView): void {
    const known = this.latest?.date ?? null
    if (view.phase === 'edition') {
      const { date } = view.result
      if (known === null || (date !== null && date >= known) || !view.dates.includes(known))
        this.latest = view.result
    } else if (view.phase === 'failed' && view.date === known) this.latest = null
  }

  // Papers ------------------------------------------------------------------------------------------

  private beginOpening(paper: ReportPaper): void {
    this.opening = { paper, readTried: false }
    this.requestPaper(paper)
  }

  private requestPaper(paper: ReportPaper, quiet: Quiet = false): void {
    if (!quiet) this.paper = { phase: 'loading', paper }
    this.sendPaper({ ...this.newRequest(), paper, quiet })
  }

  private sendPaper(request: PaperRequest): void {
    this.paperRequest = request
    this.lastPaperId = request.id
    const { view } = this
    if (!request.sent || view.phase !== 'edition') return
    const { arxivId } = request.paper
    const { result: edition } = view
    this.read(
      { ...(edition.date === null ? {} : { date: edition.date }), arxivId },
      () => this.wanted(this.paperRequest, request),
      (reply) => {
        const verdict = judgePaperReply({ reply, edition, scope: this.scope, arxivId })
        if (verdict.kind === 'moved') {
          this.deps.source.check(this, request.resent)
          return
        }
        this.paperRequest = null
        this.beforeTarget = null
        this.detail = reply
        if (reply.ticket && verdict.kind === 'open') this.reportTicket = reply.ticket
        this.paper =
          verdict.kind === 'open'
            ? { phase: 'open', paper: verdict.paper, note: verdict.note }
            : { phase: 'changed', paper: request.paper }
        this.markOpenedPaper()
      },
      () => this.failPaper(request)
    )
  }

  private failPaper({ paper, quiet }: PaperRequest): void {
    const { view, detail } = this
    this.paperRequest = null
    this.beforeTarget = null
    // The edition has a new ticket and is the same one, so nothing of the shown text is old.
    const token = view.phase === 'edition' && view.result.editionToken
    if (quiet === 'ticket' && token && detail?.result?.editionToken === token) return
    this.paper = { phase: 'failed', paper }
  }

  private dropPaper(): void {
    this.paperRequest = null
    this.opening = null
    this.paper = CLOSED
  }

  /**
   * At most one try for each opening, so the user can mark the open paper as unread again. A hidden
   * page and another tab than “reading” wait until the user sees the paper.
   */
  private markOpenedPaper(): void {
    const { opening, paper, view, reportTicket } = this
    const { library, shown, target, pause } = this.deps
    // The reader of a work knows where its writes go, so it marks the paper itself.
    if (
      target ||
      shown?.getSnapshot() === false ||
      pause?.getSnapshot().isOn === true ||
      paper.phase !== 'open' ||
      view.phase !== 'edition'
    )
      return
    if (!opening || opening.readTried || opening.paper.arxivId !== this.readingId) return
    const work = reportWork(opening.paper, view.result, reportTicket)
    const { status, works } = library.getSnapshot()
    if (!work || status?.phase !== 'ready' || !works.has(work.key)) return
    opening.readTried = true
    library.setMark(work, 'read', true, 'opening')
  }

  // Marks -------------------------------------------------------------------------------------------

  private get scope(): string | null {
    return this.ticket?.scope ?? null
  }

  /** The papers whose marks this page shows. */
  private get markedPapers(): readonly ReportPaper[] {
    const { view, latest } = this
    const shown = view.phase === 'edition' ? view.result.papers : []
    return latest && !samePapers(latest.papers, shown) ? [...shown, ...latest.papers] : shown
  }

  /** One edition, read in one format from one source, with the papers that it has now. */
  private get shownScope(): string | null {
    const { view, ticket } = this
    if (!ticket || view.phase !== 'edition') return null
    const { date, format, editionToken = null, papers } = view.result
    const ids = papers.map(({ arxivId }) => arxivId)
    return JSON.stringify([ticket.scope, date, format, editionToken, ids])
  }

  private requestMarks(): void {
    const keys = this.markedPapers.flatMap((paper) => workKeyOf(paper) ?? [])
    if (keys.length > 0) this.deps.library.request(keys)
  }

  // Shared helpers ----------------------------------------------------------------------------------

  private nextId(): number {
    return ++this.lastId
  }

  private notify(kind: TodayNotice['kind']): void {
    this.notice = { id: this.nextId(), kind }
  }

  private wanted(current: ReadRequest | null, request: ReadRequest): boolean {
    return this.active && !this.deps.source.paused && current?.id === request.id
  }

  private read(
    request: Omit<ReaderReportRequest, 'kind' | 'format'>,
    isValid: () => boolean,
    onReply: (reply: ReaderReportEnvelope) => void,
    onFailure: () => void
  ): void {
    const { api, kind, source } = this.deps
    const { format } = this
    void listen({
      call: async () => {
        if (!api.readReaderReport) throw new Error('Reader interface unavailable')
        return api.readReaderReport({ kind, ...request, ...(format === null ? {} : { format }) })
      },
      isValid,
      change: source.change,
      onReply,
      onFailure
    })
  }

  private change(step: () => void): void {
    if (this.active) this.deps.source.change(step)
  }

  private buildSnapshot(): TodaySnapshot {
    const { view, paper, notice, latest, ticket, format, markedPapers } = this
    const library = this.deps.library.getSnapshot()
    const reading = ticket ? readingOf(library, markedPapers) : LOADING
    const listed = view.phase === 'edition' ? view.result.papers : []
    const shown = this.lastConfirmed.follow(library, this.shownScope, listed)
    const marks = ticket ? marksOf(library, shown, markedPapers, this.marks) : NO_MARKS
    this.marks = marks
    const latestUnread =
      latest && reading.phase === 'ready'
        ? listedPapers(latest.papers, marks).filter(({ arxivId }) => !marks.read.has(arxivId))
            .length
        : null
    return {
      view,
      paper,
      reading,
      marks,
      notice,
      latestUnread,
      areMarksKnown: ticket !== null && view.phase === 'edition' && areMarksKnown(shown, listed),
      ticket,
      reportTicket: ticket && view.phase === 'edition' ? this.reportTicket : null,
      detail: paper.phase === 'open' ? this.detail : null,
      refreshing: Boolean(this.editionRequest?.quiet || this.paperRequest?.quiet),
      format
    }
  }
}

/** The logic of a report page, daily or weekly, without React. */
export function createTodayController(deps: TodayControllerDeps): TodayController {
  return new DefaultTodayController(deps)
}
