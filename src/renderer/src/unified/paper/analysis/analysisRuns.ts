import type {
  AnalysisArtifact,
  AnalysisArtifactState,
  AnalysisFreshness,
  AnalysisRunner
} from '../../../../../shared/models'
import type { DashboardItem } from '../../../../../shared/api'
import type { DiscoverResultItem } from '../../../../../shared/discover'
import type { WorkKey, WorkRecord, WorkVersion } from '../../../../../shared/library'
import { llmWikiArxivId } from '../../../../../shared/llmWikiLibrary'
import { isKeyUnreadable } from '../../app/callErrors'
import { Published, type Observable } from '../../app/observable'
import type { BaseServices } from '../../app/services'
import type { ItemSource, ItemTarget } from '../../app/triage'
import type { WorkDetail } from '../../app/workRecords'
import { detailCopy } from '../../copy/detail'
import { messageCopy } from '../../copy/common'
import type { LiveText } from '../../copy/language'
import { itemExternalId, itemWorkKey, workArxivId } from '../subject'
import { createActionLines, type ActionLines } from './actionLines'
import { createPaperInfos, type PaperInfos } from './paperInfos'
import { createSavedUpdates, type SavedUpdates } from './savedUpdates'
import { hasSummary, isSameRow } from './versions'

/** A finished run has no entry; its result is in the history. */
export interface AnalysisRun {
  readonly phase: 'running' | 'failed'
  /**
   * Another reason than that the analysis did not finish: the key could not be read, or nothing was
   * sent and the message bar already belonged to something newer.
   */
  readonly unsent?: LiveText
}

export interface AnalysisHistory {
  readonly phase: 'loading' | 'ready' | 'failed'
  /** The newest first. After a failure these are the ones known before. */
  readonly ids: readonly string[]
}

/** `mismatch`: the answer is another analysis or belongs to another item. */
export type AnalysisMark = AnalysisFreshness | 'checking' | 'failed' | 'gone' | 'mismatch'

/** One analysis. The text stays while its mark is read again. */
export interface AnalysisRecord {
  readonly mark: AnalysisMark
  readonly artifact: AnalysisArtifact | null
}

export interface AnalysisSnapshot {
  readonly runs: ReadonlyMap<string, AnalysisRun>
  readonly histories: ReadonlyMap<string, AnalysisHistory>
  readonly records: ReadonlyMap<string, AnalysisRecord>
  /** The works of the analyses that a run here made from a search or that a record named. */
  readonly owners: ReadonlyMap<string, WorkKey>
  /** The default for items without an own one. Null until it is known; then it stays. */
  readonly runner: AnalysisRunner | null
  /** What the user chose for an item, or what its run used. Other items never change it. */
  readonly runners: ReadonlyMap<string, AnalysisRunner>
}

/** The page shows the row of this computer, or what a search found. Only that one may be sent. */
export interface AnalysisTarget extends ItemTarget {
  readonly shows: 'stored' | 'search'
  /** The text of that row as the page shows it. The result of a search never changes. */
  readonly summary: string | null
}

/** Running analyses and what is known of the stored ones. It outlives the reader and the pages. */
export interface AnalysisRuns extends Observable<AnalysisSnapshot> {
  /** The runner of the search, as the first value. Later calls change nothing. */
  readonly suggest: (runner: AnalysisRunner) => void
  /**
   * The settings have another default now; null when it is automatic. A run goes on with the runner
   * it started with. The next one uses the newest default, unless the user chose another runner for
   * this item after that.
   */
  readonly setDefault: (runner: AnalysisRunner | null) => void
  /** The choice of the user for one item. */
  readonly choose: (runner: AnalysisRunner, itemId: string) => void
  /** Sends one request; does nothing while this item already runs. */
  readonly start: (target: AnalysisTarget, runner: AnalysisRunner) => void
  /**
   * Reads the marks of the shown analyses of an item and the history of its work, which has the
   * analyses of all versions; hidden ones wait. Null for a work that nobody can name. With `isOpen`
   * the record that the reader follows is new enough.
   */
  readonly refresh: (itemId: string, workKey: WorkKey | null, isOpen?: boolean) => Promise<void>
  /**
   * Reads the analyses that `itemId` shows now, when they were not read since the last change.
   * They follow every change until the returned function is called.
   */
  readonly check: (ids: readonly string[], itemId: string) => () => void
  readonly recheck: (ids: readonly string[]) => Promise<void>
  readonly infos: PaperInfos
  readonly updates: SavedUpdates
  /** What is said beside an action, in the reader of its object. */
  readonly lines: ActionLines
}

const BATCH = 10

type Analyses = WorkRecord['analyses']
const NONE: Analyses = []
const FRESHNESS: ReadonlySet<AnalysisMark | undefined> = new Set<AnalysisFreshness>([
  'current',
  'stale',
  'source_missing',
  'legacy_unavailable'
])

type WorkMarks = ReadonlyMap<string, AnalysisFreshness>
/** The answers about one work, in the order of all requests here. */
interface WorkAnswers {
  readonly detail: WorkDetail
  /** When the request that is on its way was sent. */
  readonly sent: number
  /** The newest answer, and when it was asked for and arrived. */
  readonly last: { readonly sent: number; readonly came: number; readonly marks: WorkMarks } | null
}

interface Shown {
  readonly itemId: string
  readonly ids: readonly string[]
}

/** The row was read just now. Without a number it proves nothing, and the record tells later. */
function isOtherPaper(item: DashboardItem, workKey: WorkKey | null): boolean {
  const number = llmWikiArxivId(item)
  const wanted = workKey && workArxivId(workKey)
  return number !== null && wanted !== null && number !== wanted
}

/** Nothing was sent, and `reason` says why. */
class NotSent extends Error {
  constructor(readonly reason: () => string) {
    super('The analysis was not sent')
  }
}

class DefaultAnalysisRuns implements AnalysisRuns {
  private readonly published = new Published<AnalysisSnapshot>({
    runs: new Map(),
    histories: new Map(),
    records: new Map(),
    owners: new Map(),
    runner: null,
    runners: new Map()
  })
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot
  private lastRequest = 0
  /** What the histories were made from, so that an unchanged record publishes nothing. */
  private readonly taken = new Map<
    string,
    { readonly phase: WorkDetail['phase']; readonly analyses: Analyses }
  >()
  /** The newest request for a history or an analysis; older answers are dropped. */
  private readonly requests = new Map<string, number>()

  private readonly answers = new Map<WorkKey, WorkAnswers>()

  /** Items whose history was read, with their works. */
  private readonly works = new Map<string, WorkKey | null>()
  private changes: ReadonlyMap<string, number> = new Map()
  private readonly shown = new Set<Shown>()
  /** The item that showed an analysis, for the time until its own answer names it. */
  private readonly askedBy = new Map<string, string>()
  /** Analyses that must be read again before their mark can be shown. */
  private readonly outdated = new Set<string>()
  /** Items whose run has its answer and reads the marks and the history itself. */
  private readonly settling = new Set<string>()
  /** Running items whose runner is older than the default. It gives way when the run ends. */
  private superseded: ReadonlySet<string> = new Set()

  readonly infos: PaperInfos
  readonly updates: SavedUpdates
  readonly lines: ActionLines

  constructor(private readonly base: BaseServices) {
    this.infos = createPaperInfos(base)
    this.lines = createActionLines(base)
    this.updates = createSavedUpdates(base, this.lines)
    base.triage.subscribe(this.followChanges)
    base.records.subscribe(this.followRecords)
  }

  readonly suggest = (runner: AnalysisRunner): void => {
    if (this.getSnapshot().runner === null) this.change({ runner })
  }

  readonly setDefault = (runner: AnalysisRunner | null): void => {
    const { runs, runners } = this.getSnapshot()
    const running = [...runners].filter(([itemId]) => runs.get(itemId)?.phase === 'running')
    this.superseded = new Set(running.map(([itemId]) => itemId))
    this.change({ runner, runners: new Map(running) })
  }

  readonly choose = (runner: AnalysisRunner, itemId: string): void => {
    this.keepRunner(itemId)
    this.change({ runners: new Map(this.getSnapshot().runners).set(itemId, runner) })
  }

  private keepRunner(itemId: string): void {
    this.superseded = new Set([...this.superseded].filter((id) => id !== itemId))
  }

  readonly start = (target: AnalysisTarget, runner: AnalysisRunner): void => {
    const { itemId } = target
    if (this.getSnapshot().runs.get(itemId)?.phase === 'running') return
    if (this.base.triage.getSnapshot().busy.has(itemId)) {
      this.base.notify({ text: () => messageCopy.undoBusy })
      return
    }
    void this.run(target, runner)
  }

  readonly refresh = (itemId: string, workKey: WorkKey | null, isOpen = false): Promise<void> =>
    this.readAll(itemId, workKey, [], isOpen)

  /** `added` names analyses that are read even when they are not shown yet. */
  private async readAll(
    itemId: string,
    workKey: WorkKey | null,
    added: readonly string[],
    isOpen = false
  ): Promise<void> {
    this.works.set(itemId, workKey)
    const shown = new Set([...added, ...this.shownBy(itemId)])
    this.outdate(itemId, shown)
    const reading = this.recheck([...shown])
    await (workKey ? this.readWork(itemId, workKey, isOpen) : this.readLatest(itemId))
    await reading
  }

  /** The record brings the history by itself, see `followRecords`. This waits for its answer. */
  private readWork(itemId: string, workKey: WorkKey, isOpen: boolean): Promise<void> {
    const { records } = this.base
    if (!isOpen || !records.getSnapshot().has(workKey)) records.read(workKey)
    this.takeHistory(itemId, records.getSnapshot().get(workKey))
    return new Promise((resolve) => {
      const look = () => {
        if (records.getSnapshot().get(workKey)?.phase === 'loading') return
        stop()
        resolve()
      }
      const stop = records.subscribe(look)
      look()
    })
  }

  private readonly followRecords = (): void => {
    const known = this.base.records.getSnapshot()
    for (const [itemId, workKey] of this.works)
      if (workKey) this.takeHistory(itemId, known.get(workKey))
  }

  private takeHistory(itemId: string, detail: WorkDetail | undefined): void {
    if (!detail) return
    const { phase, record } = detail
    const workKey = this.works.get(itemId)
    if (workKey) this.order(workKey, detail)
    const analyses = record?.analyses ?? NONE
    const last = this.taken.get(itemId)
    if (last?.phase === phase && last.analyses === analyses) return
    this.taken.set(itemId, { phase, analyses })
    if (record)
      this.own(
        record.entry.state.key,
        analyses.map(({ artifact }) => artifact.id)
      )
    // The record has the newest first, and it stays when it could not be read again.
    this.putHistory(itemId, { phase, ids: analyses.map(({ artifact }) => artifact.id) })
    // Another process can have changed a source; then the record knows more than a shown mark.
    const { records } = this.getSnapshot()
    const now = new Map(analyses.map(({ artifact, freshness }) => [artifact.id, freshness]))
    const isWrong = (id: string) => {
      const freshness = now.get(id)
      const mark = records.get(id)?.mark
      return freshness !== undefined && mark !== freshness && FRESHNESS.has(mark)
    }
    if (phase === 'failed' && !record && workKey) void this.readProven(itemId, workKey)
    if (phase === 'ready') void this.recheck(this.shownBy(itemId).filter(isWrong))
  }

  /**
   * The library cannot be read, and with it the history. A single analysis has the row that it was
   * made from. It is of this paper when that row has the number of the paper and still the content
   * that was analyzed; an old one can be of a paper that had the row before. The newest one of the
   * item and the shown ones are asked for; all others stay unknown.
   */
  private async readProven(itemId: string, workKey: WorkKey): Promise<void> {
    const { api, records } = this.base
    const isNewest = this.request(`proven ${itemId}`)
    const latest = await api.getLatestAnalysis(itemId).catch(() => null)
    const ids = new Set([...(latest ? [latest.id] : []), ...this.shownBy(itemId)])
    const found = await Promise.all(
      [...ids].map(async (analysisId) => {
        const reply = await api.getLocalResearch({ kind: 'analysis', analysisId }).catch(() => null)
        if (reply?.kind !== 'analysis' || !reply.item) return []
        const { item, state } = reply
        const { id, itemId: madeFrom } = state.artifact
        const number = llmWikiArxivId(item)
        const isSame = id === analysisId && madeFrom === item.id && state.freshness === 'current'
        return isSame && number !== null && number === workArxivId(workKey) ? [state] : []
      })
    )
    const detail = records.getSnapshot().get(workKey)
    if (!isNewest() || detail?.phase !== 'failed' || detail.record) return
    const states = found.flat()
    if (states.length === 0) return
    this.own(
      workKey,
      states.map(({ artifact }) => artifact.id)
    )
    this.putHistory(itemId, { phase: 'failed', ids: states.map(({ artifact }) => artifact.id) })
  }

  /** Puts the answers about a work in one order with the checks of single analyses. */
  private order(workKey: WorkKey, detail: WorkDetail): void {
    const known = this.answers.get(workKey)
    if (known?.detail === detail) return
    const { phase, record } = detail
    const now = ++this.lastRequest
    const sent = phase === 'loading' ? now : (known?.sent ?? 0)
    const analyses = record?.analyses ?? NONE
    const marks = new Map(analyses.map(({ artifact, freshness }) => [artifact.id, freshness]))
    const last = phase === 'ready' ? { sent, came: now, marks } : (known?.last ?? null)
    this.answers.set(workKey, { detail, sent, last })
  }

  /**
   * The record of the work has the marks too. One that was asked for after this check is newer, and
   * its mark stays. When the two crossed nobody knows which one is newer, so it is checked again.
   */
  private judge(
    id: string,
    asked: number,
    { mark }: AnalysisRecord
  ): AnalysisFreshness | 'again' | null {
    const owner = this.getSnapshot().owners.get(id)
    const last = owner && this.answers.get(owner)?.last
    const other = last?.marks.get(id)
    if (!last || other === undefined || other === mark || !FRESHNESS.has(mark)) return null
    return asked < last.sent ? other : asked < last.came ? 'again' : null
  }

  /** Without its work only the newest analysis of the item itself can be found. */
  private async readLatest(itemId: string): Promise<void> {
    const isNewest = this.request(`item ${itemId}`)
    const known = this.getSnapshot().histories.get(itemId)?.ids ?? []
    this.putHistory(itemId, { phase: 'loading', ids: known })
    const latest = await this.base.api.getLatestAnalysis(itemId).then(
      (found) => (found?.itemId === itemId ? [found.id] : []),
      () => null
    )
    if (isNewest())
      this.putHistory(itemId, { phase: latest ? 'ready' : 'failed', ids: latest ?? known })
  }

  readonly check = (ids: readonly string[], itemId: string): (() => void) => {
    const { records } = this.getSnapshot()
    const shown: Shown = { itemId, ids }
    this.shown.add(shown)
    for (const id of ids) this.askedBy.set(id, itemId)
    void this.recheck(ids.filter((id) => !records.has(id) || this.outdated.has(id)))
    return () => void this.shown.delete(shown)
  }

  private shownBy(itemId: string): readonly string[] {
    return [...this.shown].flatMap((shown) => (shown.itemId === itemId ? shown.ids : []))
  }

  /** Hidden analyses lose their mark, and an answer on its way to them has no value any more. */
  private outdate(itemId: string, shown: ReadonlySet<string>): void {
    const records = new Map(this.getSnapshot().records)
    const ids = new Set(this.getSnapshot().histories.get(itemId)?.ids)
    for (const [id, { artifact }] of records) {
      const isOwn =
        ids.has(id) || (artifact ? artifact.itemId === itemId : this.askedBy.get(id) === itemId)
      if (!isOwn || shown.has(id)) continue
      this.request(`analysis ${id}`)
      this.outdated.add(id)
      records.set(id, { mark: 'checking', artifact })
    }
    this.change({ records })
  }

  readonly recheck = async (ids: readonly string[]): Promise<void> => {
    if (ids.length === 0) return
    const records = new Map(this.getSnapshot().records)
    for (const id of ids)
      records.set(id, { mark: 'checking', artifact: records.get(id)?.artifact ?? null })
    this.change({ records })
    const checks = ids.map((id) => {
      this.outdated.delete(id)
      return { id, isNewest: this.request(`analysis ${id}`), asked: this.lastRequest }
    })
    for (let start = 0; start < checks.length; start += BATCH)
      await Promise.all(
        checks.slice(start, start + BATCH).map(async ({ id, isNewest, asked }) => {
          if (!isNewest()) return
          const record = await this.readRecord(id)
          if (!isNewest()) return
          const newer = this.judge(id, asked, record)
          if (newer === 'again') await this.recheck([id])
          else this.putRecord(id, newer ? { ...record, mark: newer } : record)
        })
      )
  }

  /** Another operation may have replaced the stored item, and with it the marks. */
  private readonly followChanges = (): void => {
    const { changes } = this.base.triage.getSnapshot()
    if (changes === this.changes) return
    const old = this.changes
    this.changes = changes
    for (const [itemId, count] of changes) {
      if (count === old.get(itemId)) continue
      for (const shown of this.shownWith(itemId))
        if (!this.settling.has(shown)) void this.refresh(shown, this.works.get(shown) ?? null)
    }
  }

  /** The items on screen with analyses of this item: itself and the other versions of its work. */
  private shownWith(itemId: string): readonly string[] {
    const { records } = this.base
    const versionsOf = (key: WorkKey | null) =>
      (key && records.getSnapshot().get(key)?.record?.versions) || []
    return [...new Set([...this.shown].map((shown) => shown.itemId))].filter(
      (shown) =>
        shown === itemId ||
        versionsOf(this.works.get(shown) ?? null).some((version) => version.itemId === itemId)
    )
  }

  /**
   * The only gate before a request, for the source that is really used. It was read just now, it is
   * the one on screen, it is of this work, it has a text, and this text is what the user has seen. In
   * every other case nothing is sent, and no other source takes its place.
   */
  private async verify(target: AnalysisTarget, source: ItemSource): Promise<void> {
    const { itemId, itemKind, workKey = null, shows } = target
    const isPaper = itemKind === 'paper'
    if (!isPaper && source.kind !== 'saved') throw new NotSent(() => detailCopy.analysis.saveFirst)
    /** Every page reads the item again, because what it shows is not true any more. */
    const refuse = (reason: () => string) => {
      this.base.triage.hold(itemId)(true)
      this.base.localPapers.invalidate()
      return new NotSent(reason)
    }
    if ((source.kind === 'session' ? 'search' : 'stored') !== shows)
      throw refuse(() => detailCopy.analysis.changed)
    const rows =
      source.kind === 'saved' ? [{ ...source.item, externalId: itemExternalId(source.item) }] : []
    const row = await (source.kind === 'session'
      ? this.findResult(source.sessionId, target)
      : this.findRow(itemId, workKey))
    const isOther = rows.some((item) => isOtherPaper(item, workKey))
    // A saved item whose work nobody can name has only its own row.
    const isUnnamed = source.kind === 'saved' && workKey === null
    if (isOther || (!row && !isUnnamed)) throw refuse(() => messageCopy.recordUnknown)
    const read = [...rows, ...(row ? [row] : [])]
    if (!read.every(hasSummary)) throw refuse(() => detailCopy.analysis.notStarted(isPaper))
    if (source.kind !== 'session' && !read.every((now) => isSameRow(target, now)))
      throw refuse(() => detailCopy.analysis.changed)
  }

  /** The stored row, only when the record of the work names it. */
  private async findRow(itemId: string, workKey: WorkKey | null): Promise<WorkVersion | undefined> {
    const work = workKey && (await this.base.library.readWork(workKey))
    if (work === 'failed') throw new NotSent(() => messageCopy.recordUnknown)
    return work?.versions.find((version) => version.itemId === itemId)
  }

  /** The result as its search has it, only when it is of the same paper and version. */
  private async findResult(
    sessionId: string,
    { itemId, externalId, workKey = null }: AnalysisTarget
  ): Promise<DiscoverResultItem | undefined> {
    const reply = await this.base.api.getLocalResearch({ kind: 'discover', sessionId, itemId })
    const items = reply?.kind === 'discover' ? reply.snapshot.items : []
    return items.find(
      (item) =>
        item.id === itemId &&
        (externalId === null || item.externalId === externalId) &&
        (workKey === null || itemWorkKey(item) === workKey)
    )
  }

  private async run(target: AnalysisTarget, runner: AnalysisRunner): Promise<void> {
    const { api, library, triage, navigate, notify } = this.base
    const { itemId, title, workKey = null } = target
    const action = this.base.beginAction()
    this.choose(runner, itemId)
    this.putRun(itemId, { phase: 'running' })
    let isSent = false
    /** A stored result of a search never changes. A stored row can be of another paper by now. */
    let isProven = false
    try {
      const { id } = await triage.withSource(
        target,
        (source) => {
          isSent = true
          isProven = source.kind === 'session'
          const answer =
            source.kind === 'session'
              ? api.analyzeDiscoverResult(source.sessionId, itemId, runner)
              : api.analyzeItem(itemId, runner)
          return answer.finally(() => this.settling.add(itemId))
        },
        (source) => this.verify(target, source)
      )
      // Of all others only the record of the work can tell, which is read next.
      if (workKey && isProven) this.own(workKey, [id])
      await this.settle(itemId, workKey, [id])
      this.putRun(itemId, null)
      const view = {
        label: () => detailCopy.analysis.view,
        run: () => navigate.openRecord({ kind: 'analysis', analysisId: id }, workKey ?? undefined)
      }
      notify({ text: () => detailCopy.analysis.done(title), action: view }, action)
    } catch (error) {
      // The raw error of a tool may contain a path or a part of the prompt.
      const unsent = isKeyUnreadable(error)
        ? () => messageCopy.keyUnreadable
        : isSent
          ? null
          : error instanceof NotSent
            ? error.reason
            : () => messageCopy.recordUnknown
      const failed: AnalysisRun = { phase: 'failed', ...(unsent ? { unsent } : {}) }
      this.putRun(itemId, isSent ? failed : null)
      const isTold = notify({ text: unsent ?? (() => detailCopy.analysis.failed) }, action)
      if (!isTold && !isSent) this.putRun(itemId, failed)
      // The request can have replaced the stored item, so the old marks may be wrong now.
      if (isSent) await this.settle(itemId, workKey, [])
    } finally {
      // The work can be new in the library, and it has one more analysis.
      if (isSent && workKey) library.request([workKey], true)
    }
  }

  /** Reads until nothing changed meanwhile, so that no old mark is left at the end. */
  private async settle(
    itemId: string,
    workKey: WorkKey | null,
    added: readonly string[]
  ): Promise<void> {
    const count = () => this.base.triage.getSnapshot().changes.get(itemId)
    let last: number | undefined
    do {
      last = count()
      await this.readAll(itemId, workKey, added)
    } while (count() !== last)
    this.settling.delete(itemId)
  }

  private async readRecord(id: string): Promise<AnalysisRecord> {
    let state: AnalysisArtifactState | null
    const known = this.getSnapshot().records.get(id)?.artifact ?? null
    try {
      state = await this.base.api.getAnalysisArtifact(id)
    } catch {
      return { mark: 'failed', artifact: known }
    }
    if (!state) return { mark: 'gone', artifact: null }
    return state.artifact.id === id
      ? { mark: state.freshness, artifact: state.artifact }
      : { mark: 'mismatch', artifact: null }
  }

  private request(name: string): () => boolean {
    const mine = ++this.lastRequest
    this.requests.set(name, mine)
    return () => this.requests.get(name) === mine
  }

  /** The first proof stays: the row of an analysis can become another paper later. */
  private own(workKey: WorkKey, ids: readonly string[]): void {
    const { owners } = this.getSnapshot()
    const added = ids.filter((id) => !owners.has(id))
    if (added.length > 0)
      this.change({ owners: new Map([...owners, ...added.map((id) => [id, workKey] as const)]) })
  }

  private putRun(itemId: string, run: AnalysisRun | null): void {
    const { runs: known, runners: chosen } = this.getSnapshot()
    const runs = new Map(known)
    if (run) runs.set(itemId, run)
    else runs.delete(itemId)
    if (run?.phase === 'running' || !this.superseded.has(itemId)) return this.change({ runs })
    this.keepRunner(itemId)
    this.change({ runs, runners: new Map([...chosen].filter(([id]) => id !== itemId)) })
  }

  private putHistory(itemId: string, history: AnalysisHistory): void {
    this.change({ histories: new Map(this.getSnapshot().histories).set(itemId, history) })
  }

  private putRecord(id: string, record: AnalysisRecord): void {
    this.change({ records: new Map(this.getSnapshot().records).set(id, record) })
  }

  private change(next: Partial<AnalysisSnapshot>): void {
    this.published.publish({ ...this.getSnapshot(), ...next })
  }
}

export function createAnalysisRuns(base: BaseServices): AnalysisRuns {
  return new DefaultAnalysisRuns(base)
}
