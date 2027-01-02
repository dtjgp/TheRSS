import {
  DISCOVER_SOURCE_IDS,
  type DiscoverSearchRequest,
  type DiscoverSnapshot
} from '../../../../shared/discover'
import type { DiscoverSessionSummary } from '../../../../shared/discoverHistory'
import { orderedDiscoverSources } from '../../../../shared/discoverSourcePreference'
import { workKeyOf } from '../../../../shared/library'
import { hasMessage, isKeyUnreadable } from '../app/callErrors'
import { Published } from '../app/observable'
import type { BaseServices } from '../app/services'
import { messageCopy } from '../copy/common'
import { discoverCopy } from '../copy/discover'
import { LastConfirmed, type ShownWorks } from '../today/lastConfirmed'
import {
  listedResults,
  lostResults,
  nextRequest,
  paperIds,
  repeatable,
  resultRows,
  unfinishedSources
} from './resultList'
import type {
  DiscoverController,
  DiscoverFilters,
  DiscoverRun,
  DiscoverState,
  ShownSession,
  SourceChoice
} from './types'

export type { DiscoverController } from './types'

export const MAX_QUESTION = 2_000
export const PAGE_ROWS = 24
/** A press on the button this soon after a run may have been meant for “cancel”. */
const SETTLE_MS = 500
/** The owner of the undo that gives a replaced question back. */
const QUESTION = 'question'

const DEFAULT_FILTERS: DiscoverFilters = {
  kind: 'all',
  timeRange: 'all',
  sortOrder: 'relevance',
  wiki: 'all'
}

const isCanceled = (error: unknown) => hasMessage(error, 'Discover search canceled')
const isBusy = (error: unknown) =>
  hasMessage(error, 'A Discover run is already active for this window')

/** What the page and the message say about a search that failed. */
export const problemText = (problem: NonNullable<DiscoverState['problem']>): string =>
  problem === 'key' ? messageCopy.keyUnreadable : discoverCopy.problems[problem]

/**
 * The search page outside React, so that a run goes on while another page is shown. The draft, the
 * run, the shown session and the session that can be retried are separate and never derived from
 * each other. Only `search` calls a model, and only a user action calls `search`.
 */
class DefaultDiscoverController implements DiscoverController {
  private state: DiscoverState = {
    selectedSources: null,
    draft: { text: '', revision: 0 },
    sources: { phase: 'loading', selected: [], defaults: [] },
    run: null,
    settling: false,
    session: null,
    works: new Map(),
    latestId: null,
    latest: 'idle',
    problem: null,
    failed: null,
    history: null,
    filled: null,
    recent: [],
    filters: DEFAULT_FILTERS,
    referenceTime: 0,
    limit: PAGE_ROWS,
    open: null
  }
  private readonly published = new Published<DiscoverState>(this.state)
  private readonly lastConfirmed = new LastConfirmed()
  private prepared = false
  private started = false
  private active = false
  private sourceReads = 0
  private latestReads = 0
  private recentReads = 0
  private historyReads = 0
  /** The user changed the sources since the defaults were read or restored. */
  private isChosen = false
  private settleTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly base: BaseServices) {}

  readonly getSnapshot = this.published.getSnapshot

  /** The first listener needs the sources and the runner, on whatever page it is. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.prepare()
    return this.published.subscribe(listener)
  }

  readonly start = (): void => {
    if (this.started) return
    this.started = true
    this.prepare()
    this.retryLatest()
    void this.readRecent()
  }

  readonly setActive = (active: boolean): void => {
    this.active = active
  }

  readonly open = (intent: string, run: boolean): void => {
    this.prepare()
    this.fill(intent)
    if (run) this.search()
  }

  readonly setQuestion = (text: string): void => {
    this.setDraft(text)
    if (this.state.history) this.forgetHistory()
  }

  readonly submit = (): void => this.search()

  readonly searchAgain = (): void => {
    const request = repeatable(this.state, this.base.runners.getSnapshot())
    if (request) this.send(request)
  }

  readonly cancel = (): void => {
    const { run } = this.state
    if (!run || run.canceling) return
    const action = this.base.beginAction()
    this.changeRun(run.id, { canceling: true })
    // The answer only says whether the request arrived; the end of the search call is the end.
    this.base.api.cancelDiscover(run.id).catch(() => {
      if (this.state.run?.id !== run.id) return
      this.changeRun(run.id, { canceling: false })
      this.base.notify({ text: () => discoverCopy.notCanceled }, action)
    })
  }

  readonly retry = (): void => {
    const { session, latestId, run } = this.state
    if (run || !session || session.snapshot.id !== latestId) return
    const { snapshot } = session
    const sources = unfinishedSources(snapshot)
    if (sources.length === 0) return
    const { intent, runner } = snapshot
    void this.execute(
      { kind: 'retry', phase: 'searching', intent, runner, sources },
      (runId) => this.base.api.retryDiscover(snapshot.id, sources, runId),
      snapshot
    )
  }

  readonly toggleSource: DiscoverController['toggleSource'] = (source) => {
    const { selected } = this.state.sources
    this.select(
      selected.includes(source) ? selected.filter((id) => id !== source) : [...selected, source]
    )
  }
  readonly selectAllSources = (): void => this.select(DISCOVER_SOURCE_IDS)
  readonly restoreDefaultSources = (): void => this.select(this.state.sources.defaults, false)

  readonly retrySources = (): void => void this.readSources()

  readonly defaultsSaved: DiscoverController['defaultsSaved'] = (sources) => {
    // Nothing was read yet, so the first read has them.
    if (!this.prepared) return
    this.sourceReads += 1
    const defaults = orderedDiscoverSources(sources)
    const { selected } = this.state.sources
    this.setSources({ phase: 'ready', selected: this.isChosen ? selected : defaults, defaults })
  }

  readonly openRecent = (summary: DiscoverSessionSummary): void => {
    if (this.state.run) return
    this.fill(summary.intent)
    const { id: sessionId, firstItemId } = summary
    if (firstItemId === null) {
      this.forgetHistory()
      // What failed before stays named, but it is not offered beside another question.
      return this.change({ filled: this.state.draft.revision, failed: null })
    }
    this.change({
      history: { summary, phase: 'reading' },
      problem: null,
      failed: null,
      filled: null
    })
    const request = ++this.historyReads
    const isWanted = () => request === this.historyReads
    this.base.api.getLocalResearch({ kind: 'discover', sessionId, itemId: firstItemId }).then(
      (record) => {
        if (!isWanted()) return
        if (record?.kind === 'discover')
          this.show({ snapshot: record.snapshot, isStored: true, lost: 0 })
        else this.change({ history: { summary, phase: 'missing' } })
      },
      () => {
        if (isWanted()) this.change({ history: { summary, phase: 'failed' } })
      }
    )
  }

  readonly retryLatest = (): void => void this.readLatest()

  readonly setFilters = (change: Partial<DiscoverFilters>): void =>
    this.change({
      filters: { ...this.state.filters, ...change },
      referenceTime: Date.now(),
      limit: PAGE_ROWS
    })
  readonly clearFilters = (): void => this.setFilters(DEFAULT_FILTERS)
  readonly showMore = (): void => this.change({ limit: this.state.limit + PAGE_ROWS })

  readonly keepShown = (itemId: string): void => {
    // The library may tell this caller first.
    this.followLibrary()
    const { session, works, open, filters, referenceTime, limit } = this.state
    const { wikiStatus } = this.base
    const { rows } = resultRows({
      items: listedResults(session?.snapshot.items ?? [], works),
      filters,
      referenceTime,
      statuses: wikiStatus.getSnapshot(),
      openId: open?.item.id ?? null,
      limit: Infinity
    })
    const needed = rows.findIndex(({ id }) => id === itemId) + 1
    if (needed > limit) this.change({ limit: needed })
  }

  readonly openResult = (itemId: string): void => {
    const { session } = this.state
    const item = session?.snapshot.items.find(({ id }) => id === itemId)
    if (session && item) this.change({ open: { item, sessionId: session.snapshot.id } })
  }
  readonly closeResult = (): void => this.change({ open: null })

  private prepare(): void {
    if (this.prepared) return
    this.prepared = true
    this.base.library.subscribe(this.followLibrary)
    this.base.runners.refresh()
    void this.readSources()
  }

  private readonly followLibrary = (): void => {
    if (this.shownWorks(this.state.session) !== this.state.works) this.change({})
  }

  private shownWorks(session: ShownSession | null): ShownWorks {
    const { id = null, items = [] } = session?.snapshot ?? {}
    const scope = id && JSON.stringify([id, items.map((item) => item.id)])
    return this.lastConfirmed.follow(this.base.library.getSnapshot(), scope, items)
  }

  /** The only way to a model call. A reason that goes away later starts nothing. */
  private search(): void {
    const { draft, sources } = this.state
    const runners = this.base.runners.getSnapshot()
    const request = nextRequest({ question: draft.text, sources, runners })
    if (request) this.send(request)
  }

  private send(request: DiscoverSearchRequest): void {
    if (this.state.run) return
    void this.execute({ kind: 'search', phase: 'planning', ...request }, (runId) =>
      this.base.api.searchDiscover(request, runId)
    )
  }

  private async execute(
    details: Pick<DiscoverRun, 'kind' | 'phase' | 'intent' | 'runner' | 'sources'>,
    send: (runId: string) => Promise<DiscoverSnapshot>,
    previous: DiscoverSnapshot | null = null
  ): Promise<void> {
    const { api, localPapers } = this.base
    const id = `unified:${crypto.randomUUID()}`
    const action = this.base.beginAction()
    this.historyReads += 1
    clearTimeout(this.settleTimer)
    this.change({
      settling: false,
      run: { ...details, id, completed: 0, canceling: false },
      problem: null,
      failed: null,
      history: null,
      ...(previous ? {} : { open: null })
    })
    const stopListening = api.onDiscoverProgress((progress) => {
      if (progress.runId === id && progress.phase === 'searching')
        this.changeRun(id, { phase: 'searching', completed: progress.completedSources })
    })
    try {
      const snapshot = await send(id)
      this.finish()
      // A read of the last search that is still on its way knows less than this.
      this.latestReads += 1
      this.change({ latestId: snapshot.id, latest: 'ready', filled: null })
      const lost = previous ? lostResults(previous.items, snapshot.items) : 0
      this.show({ snapshot, isStored: false, lost }, previous !== null)
      this.announce(snapshot, action)
      void this.readRecent()
    } catch (error) {
      const { run } = this.state
      this.finish()
      this.fail(error, run, action)
    } finally {
      stopListening()
      localPapers.invalidate()
    }
  }

  private finish(): void {
    this.change({ run: null, settling: true })
    this.settleTimer = setTimeout(() => this.change({ settling: false }), SETTLE_MS)
  }

  private fail(error: unknown, run: DiscoverRun | null, action: number): void {
    const { notify } = this.base
    if (isCanceled(error)) {
      notify({ text: () => discoverCopy.nothingNew }, action)
      return
    }
    const problem = isBusy(error)
      ? 'busy'
      : isKeyUnreadable(error)
        ? 'key'
        : run?.kind === 'retry'
          ? 'retry'
          : run?.phase === 'searching'
            ? 'search'
            : 'plan'
    const isOffered = run?.kind === 'search' && problem !== 'busy'
    const failed = isOffered
      ? { intent: run.intent, runner: run.runner, sources: [...run.sources] }
      : null
    this.change({ problem, failed })
    if (!this.active) this.tell(() => problemText(problem), action)
  }

  /** The page shows the end itself; elsewhere a message does, unless a newer action has it. */
  private announce(snapshot: DiscoverSnapshot, action: number): void {
    if (this.active) return
    const { status, items } = snapshot
    const unfinished = unfinishedSources(snapshot).length
    this.tell(
      () =>
        status === 'canceled'
          ? discoverCopy.canceled(unfinished)
          : status === 'failed'
            ? discoverCopy.allFailed
            : unfinished > 0
              ? discoverCopy.partlyFinished(unfinished, items.length)
              : discoverCopy.finished(items.length),
      action
    )
  }

  private tell(text: () => string, action: number): void {
    const { notify, navigate } = this.base
    const view = { label: () => discoverCopy.view, run: () => navigate.openPage('discover') }
    notify({ text, action: view }, action)
  }

  /** Shows one session. Its marks come from the library, not from the list. */
  private show(session: ShownSession, keepView = false): void {
    const { items, id: sessionId } = session.snapshot
    const { open } = this.state
    const item = keepView && open ? items.find(({ id }) => id === open.item.id) : undefined
    this.base.library.request(items.flatMap((item) => workKeyOf(item) ?? []))
    this.base.wikiStatus.request(paperIds(items))
    this.change({
      session,
      history: null,
      referenceTime: Date.now(),
      ...(keepView
        ? { open: item ? { item, sessionId } : open }
        : { open: null, filters: DEFAULT_FILTERS, limit: PAGE_ROWS })
    })
  }

  private async readSources(): Promise<void> {
    const request = ++this.sourceReads
    this.isChosen = false
    this.setSources({ phase: 'loading', selected: [], defaults: [] })
    try {
      const { sources } = await this.base.api.getDiscoverSourcePreference()
      const defaults = orderedDiscoverSources(sources)
      if (request === this.sourceReads)
        this.setSources({ phase: 'ready', selected: defaults, defaults })
    } catch {
      if (request === this.sourceReads)
        this.setSources({ phase: 'failed', selected: [], defaults: [] })
    }
  }

  /** The last search and its question, unless something newer is already there. */
  private async readLatest(): Promise<void> {
    const request = ++this.latestReads
    this.change({ latest: 'reading' })
    try {
      const snapshot = await this.base.api.getLatestDiscover()
      if (request !== this.latestReads) return
      this.change({ latest: 'ready', latestId: this.state.latestId ?? snapshot?.id ?? null })
      if (!snapshot || this.state.session || this.state.history) return
      const { draft, run } = this.state
      if (draft.revision === 0) this.setDraft(snapshot.intent)
      this.show({ snapshot, isStored: true, lost: 0 }, run !== null)
    } catch {
      if (request === this.latestReads) this.change({ latest: 'failed' })
    }
  }

  private async readRecent(): Promise<void> {
    const request = ++this.recentReads
    try {
      const recent = (await this.base.api.getRecentDiscover?.()) ?? []
      if (request === this.recentReads) this.change({ recent })
    } catch {
      // The list is only a shortcut; without it the page works in the same way.
    }
  }

  /** Another place sets the question. A question that was not searched yet can be taken back. */
  private fill(intent: string): void {
    const { draft, session, run } = this.state
    const old = draft.text.trim()
    const isUnsearched =
      old !== '' && old !== session?.snapshot.intent && (!run || old !== run.intent)
    if (!this.setDraft(intent)) return
    if (this.state.history) this.forgetHistory()
    if (!isUnsearched) return
    const { undo, notify } = this.base
    const { revision } = this.state.draft
    undo.set({
      owner: QUESTION,
      isValid: () => this.state.draft.revision === revision,
      run: async () => {
        this.setQuestion(draft.text)
        return 'done'
      }
    })
    notify({ text: () => discoverCopy.replaced, action: 'undo' })
  }

  /** False when the text is the same already. */
  private setDraft(given: string): boolean {
    const text = given.slice(0, MAX_QUESTION)
    const { draft } = this.state
    if (text === draft.text) return false
    this.change({ draft: { text, revision: draft.revision + 1 } })
    this.base.undo.expire(QUESTION)
    return true
  }

  private forgetHistory(): void {
    this.historyReads += 1
    this.change({ history: null })
  }

  private select(wanted: Iterable<string>, isChosen = true): void {
    const { run, sources } = this.state
    if (run || sources.phase !== 'ready') return
    this.isChosen = isChosen
    this.setSources({ ...sources, selected: orderedDiscoverSources(wanted) })
  }

  private setSources(sources: SourceChoice): void {
    this.change({
      sources,
      selectedSources: sources.phase === 'ready' ? sources.selected.length : null
    })
  }

  private changeRun(id: string, change: Partial<DiscoverRun>): void {
    const { run } = this.state
    if (run?.id === id) this.change({ run: { ...run, ...change } })
  }

  private change(next: Partial<DiscoverState>): void {
    const state = { ...this.state, ...next }
    this.state = { ...state, works: this.shownWorks(state.session) }
    this.published.publish(this.state)
  }
}

export const createDiscoverController = (base: BaseServices): DiscoverController =>
  new DefaultDiscoverController(base)
