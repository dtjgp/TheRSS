import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { WorkKey } from '../../../../../shared/library'
import type { AnalysisArtifact, AnalysisArtifactState } from '../../../../../shared/models'
import type { RunnerSnapshot } from '../../app/runners'
import { useObservable, useServices } from '../../app/services'
import { Button, LinkButton, LoadingLine, Notice } from '../../components/controls'
import { Select } from '../../components/Select'
import { detailCopy } from '../../copy/detail'
import { textOf } from '../../copy/language'
import { useKeptFocus, useOnePress } from '../../components/onePress'
import { PaperInfo } from '../PaperInfo'
import {
  subjectWork,
  workArxivId,
  type DetailSubject,
  type ItemSubject,
  type ReportSubject,
  type WorkSubject
} from '../subject'
import { useWorkRecord } from '../useWorkRecord'
import { RetryButton } from '../RetryButton'
import { AnalysisEntry } from './AnalysisEntry'
import type { AnalysisMark, AnalysisRecord } from './analysisRuns'
import { FetchedInfo } from './FetchedInfo'
import { useAnalysisItem, type AnalysisItem, type Obstacle } from './useAnalysisItem'
import { usePanelFocus } from './usePanelFocus'
import { versionLabels } from './versions'

const copy = detailCopy.analysis
const PAGE = 10
const UNREAD: AnalysisRecord = { mark: 'checking', artifact: null }
const MISMATCH: AnalysisRecord = { mark: 'mismatch', artifact: null }
const UNKNOWN: AnalysisRecord = { mark: 'failed', artifact: null }
const NONE: readonly string[] = []

function runnerObstacle(
  { phase, runners }: RunnerSnapshot,
  current: string | null,
  onRetry: () => void
): Obstacle | null {
  if (phase === 'loading') return { text: copy.noRunnerYet }
  if (phase === 'failed')
    return { text: copy.runnersFailed, action: { label: copy.retry, run: onRetry } }
  if (!runners.some(({ available }) => available)) return { text: copy.noRunner }
  const chosen = runners.find(({ id }) => id === current)
  return chosen && !chosen.available ? { text: copy.runnerUnavailable(chosen.name) } : null
}

function StartForm({
  item,
  onStart
}: {
  readonly item: AnalysisItem
  /** The user wants an analysis. It can be impossible at once, or after the record was read again. */
  readonly onStart: () => void
}) {
  const { analysis, runners } = useServices()
  const reasonId = useId()
  const { runs, runner: common, runners: own } = useObservable(analysis)
  const snapshot = useObservable(runners)
  const { current } = snapshot
  useEffect(() => runners.refresh(), [runners])
  useEffect(() => {
    if (current) analysis.suggest(current)
  }, [analysis, current])
  const { isPaper, target, isEmpty } = item
  const runner = (target && own.get(target.itemId)) ?? common ?? current
  const service = snapshot.runners.find(({ id, available }) => available && id === runner)
  const run = target ? runs.get(target.itemId) : undefined
  const isRunning = run?.phase === 'running'
  const obstacle =
    item.obstacle ?? (isEmpty ? null : runnerObstacle(snapshot, runner, runners.refresh))
  const canRun = !isEmpty && target !== null && runner !== null
  const isBlocked = isRunning || obstacle !== null || !(canRun || isEmpty)
  const onePress = useOnePress()
  const buttonRef = useKeptFocus()
  const boxRef = useRef<HTMLDivElement>(null)
  usePanelFocus(boxRef)
  return (
    <div ref={boxRef}>
      <p>{copy.content(isPaper)}</p>
      {item.record && <p className="tr-secondary">{item.record}</p>}
      <div className="tr-analysis-start" {...onePress}>
        {snapshot.runners.length > 0 && (
          <Select
            label={copy.runner}
            value={runner ?? snapshot.runners[0]!.id}
            // A choice belongs to one item, so there is none until the item is known.
            disabled={isRunning || item.isSearching || !canRun}
            options={snapshot.runners.map(({ id, name, available, detail }) => ({
              value: id,
              label: available ? name : copy.runnerOption(name, detail),
              disabled: !available
            }))}
            onChange={(next) => target && analysis.choose(next, target.itemId)}
          />
        )}
        {/* It keeps the focus while it cannot be used, so the command can put the focus here. */}
        <button
          // Another element when it can start or would start something else: see `useKeptFocus`.
          key={isBlocked ? 'blocked' : isEmpty ? 'empty' : `${target?.itemId} ${runner}`}
          ref={buttonRef}
          type="button"
          className="tr-button tr-button--primary"
          data-tab-focus
          aria-disabled={isBlocked}
          aria-describedby={reasonId}
          onClick={() => {
            if (isBlocked) return
            onStart()
            if (canRun) analysis.start(target, runner)
          }}
        >
          {copy.start}
        </button>
      </div>
      <div id={reasonId} className="tr-analysis-state" {...onePress}>
        {service && <p className="tr-secondary">{service.detail}</p>}
        <p className="tr-secondary">{copy.cost(isPaper)}</p>
        {isRunning ? (
          <LoadingLine>{copy.running}</LoadingLine>
        ) : (
          <>
            {run?.phase === 'failed' && (
              <p className="tr-field-error" role="status">
                {run.unsent === undefined ? copy.failed : textOf(run.unsent)}
              </p>
            )}
            {obstacle && (
              <Notice>
                {obstacle.text}
                {obstacle.action && (
                  <LinkButton
                    paused={obstacle.action.isPaused ?? false}
                    onClick={obstacle.action.run}
                  >
                    {obstacle.action.label}
                  </LinkButton>
                )}
              </Notice>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** Explains the mark of the latest analysis; the lines below have only its name. */
function MarkNotice({
  mark,
  onRetry
}: {
  readonly mark: AnalysisMark
  readonly onRetry?: (() => void) | undefined
}) {
  if (mark === 'current' || mark === 'checking' || mark === 'gone' || mark === 'mismatch')
    return null
  return (
    <Notice>
      {copy.explanations[mark]}
      {mark === 'failed' && onRetry && <RetryButton onClick={onRetry} />}
    </Notice>
  )
}

function History({
  itemId,
  workKey,
  isPaper,
  given
}: {
  /** The shown version, else the work. The newest analysis of the version is explained. */
  readonly itemId: string
  /** Null when nobody can name the work; the other analyses then cannot be found. */
  readonly workKey: WorkKey | null
  readonly isPaper: boolean
  /** The analysis that another place asked for. */
  readonly given: string | undefined
}) {
  const { analysis, library } = useServices()
  const { histories, records, owners } = useObservable(analysis)
  const { status } = useObservable(library)
  // Another version of the same work can be found later. Until its lines are taken from the record,
  // the ones that the work has stay on the page.
  const history = histories.get(itemId) ?? histories.get(workKey ?? itemId)
  // It is followed here too, so the record is asked for before the history is taken from it.
  const { record: work, hasFailed } = useWorkRecord(workKey)
  const isUnavailable = workKey !== null && (hasFailed || status?.phase === 'failed')
  const labels = versionLabels(work)
  const [limit, setLimit] = useState(PAGE)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(given === undefined ? [] : [given]))
  const [lastGiven, setLastGiven] = useState(given)
  if (given !== lastGiven) {
    setLastGiven(given)
    if (given !== undefined) setOpen(new Set([given]))
  }
  const known = history?.ids ?? NONE
  const isLoading = (history?.phase ?? 'loading') === 'loading'
  const isApart = given !== undefined && !known.includes(given)
  // The given one can be further down than the lines that are shown at first.
  const listed = known.filter((id, index) => index < limit || id === given)
  const shown = isApart ? [given, ...listed] : listed
  const wanted = shown.join('\n')

  // Marks that are left from an earlier visit get old first; then the shown ones are read.
  useEffect(() => void analysis.refresh(itemId, workKey, true), [analysis, itemId, workKey])
  useEffect(
    () => analysis.check(wanted ? wanted.split('\n') : [], itemId),
    [analysis, itemId, wanted]
  )

  /** The proven work of an analysis stays. Its row can be of another paper by now. */
  const isOwn = ({ id, itemId: madeFrom }: AnalysisArtifact): boolean => {
    const owner = owners.get(id)
    if (workKey === null) return madeFrom === itemId
    return owner
      ? owner === workKey
      : work?.versions.some((version) => version.itemId === madeFrom) === true
  }
  /**
   * Nothing of another work is shown here, also when it was asked for by its number. Without the
   * library only an analysis whose last check found it current is certain to be of this work.
   */
  const recordOf = (id: string): AnalysisRecord => {
    const record = records.get(id) ?? UNREAD
    if (isUnavailable && record.mark !== 'current')
      return record.mark === 'checking' ? UNREAD : UNKNOWN
    if (!record.artifact || isOwn(record.artifact)) return record
    // Only the record of the work can tell.
    if (isLoading) return UNREAD
    return history?.phase === 'failed' ? UNKNOWN : MISMATCH
  }
  const retryOf = (id: string) =>
    recordOf(id) === UNKNOWN ? undefined : () => void analysis.recheck([id])
  const toggle = (id: string) => {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    setOpen(next)
  }
  // An analysis of another version says nothing about the text on screen.
  const latest = work
    ? work.analyses.find(({ artifact }) => artifact.itemId === itemId)?.artifact.id
    : known[0]
  return (
    <section className="tr-analysis-history">
      {latest !== undefined && (
        <MarkNotice mark={recordOf(latest).mark} onRetry={retryOf(latest)} />
      )}
      {history?.phase === 'failed' && (
        <Notice>
          {!work && known.length > 0 ? copy.onlyProven : copy.historyFailed}
          <RetryButton onClick={() => void analysis.refresh(itemId, workKey)} />
        </Notice>
      )}
      {shown.length > 0 && (
        <ul className="tr-lines" aria-label={copy.history}>
          {shown.map((id) => (
            <AnalysisEntry
              key={id}
              record={recordOf(id)}
              isPaper={isPaper}
              version={labels.get(records.get(id)?.artifact?.itemId ?? '') ?? null}
              open={open.has(id)}
              onToggle={() => toggle(id)}
              onRetry={retryOf(id)}
            />
          ))}
        </ul>
      )}
      {known.length > listed.length && (
        <Button onClick={() => setLimit(limit + PAGE)}>{copy.more}</Button>
      )}
      {isLoading && shown.length === 0 && <LoadingLine>{copy.loadingHistory}</LoadingLine>}
      {history?.phase === 'ready' && shown.length === 0 && (
        <p className="tr-secondary">{copy.noHistory}</p>
      )}
      {workKey === null && <p className="tr-secondary">{copy.onlyLatest}</p>}
    </section>
  )
}

/** Why nothing can be analyzed, and how the paper can get an abstract. */
function EmptyWork({
  workKey,
  isPaper
}: {
  readonly workKey: WorkKey | null
  readonly isPaper: boolean
}) {
  const arxivId = workKey && workArxivId(workKey)
  if (!workKey || !arxivId) return <Notice>{copy.nothingToAnalyze(isPaper)}</Notice>
  return (
    <>
      <Notice>{copy.noSummary}</Notice>
      <PaperInfo workKey={workKey} arxivId={arxivId} isExplained={false} />
    </>
  )
}

function WorkAnalysis({
  subject,
  analysisId
}: {
  readonly subject: ReportSubject | ItemSubject | WorkSubject
  readonly analysisId: string | undefined
}) {
  const { infos } = useServices().analysis
  const asked = useObservable(infos)
  const item = useAnalysisItem(subject)
  const workKey = useMemo(() => subjectWork(subject)?.key ?? null, [subject])
  const [isWanted, setIsWanted] = useState(false)
  // The answer of arXiv is still here when the user comes back.
  const showsEmpty = item.isEmpty && (isWanted || (workKey !== null && asked.has(workKey)))
  // What can be analyzed now decides only about a new analysis. The old ones are of the work, and
  // they stay as they are while its version is looked up again.
  const [lastItem, setLastItem] = useState(item.target?.itemId)
  if (item.target && item.target.itemId !== lastItem) setLastItem(item.target.itemId)
  const historyOf = item.target?.itemId ?? lastItem ?? workKey
  return (
    <>
      {workKey && <FetchedInfo workKey={workKey} />}
      <StartForm item={item} onStart={() => setIsWanted(true)} />
      {showsEmpty && <EmptyWork workKey={workKey} isPaper={item.isPaper} />}
      {historyOf && (
        <History
          // The lines are of the work, whichever version is on screen.
          key={workKey ?? historyOf}
          itemId={historyOf}
          workKey={workKey}
          isPaper={item.isPaper}
          given={analysisId}
        />
      )}
    </>
  )
}

/** An analysis whose item has gone: it can only be read. */
function OnlyAnalysis({
  state,
  analysisId
}: {
  readonly state: AnalysisArtifactState
  readonly analysisId: string | undefined
}) {
  const [open, setOpen] = useState(true)
  const { artifact, freshness } = state
  const isWanted = analysisId === undefined || analysisId === artifact.id
  const record = isWanted ? { mark: freshness, artifact } : MISMATCH
  return (
    <>
      <MarkNotice mark={record.mark} />
      <ul className="tr-lines" aria-label={copy.history}>
        <AnalysisEntry record={record} isPaper open={open} onToggle={() => setOpen(!open)} />
      </ul>
    </>
  )
}

/** Runs the one kind of analysis that exists and shows the stored ones of the same work. */
export function AnalysisTab({
  subject,
  analysisId
}: {
  readonly subject: DetailSubject
  readonly analysisId?: string
}) {
  if (subject.kind === 'analysis')
    return <OnlyAnalysis state={subject.state} analysisId={analysisId} />
  // A row can be proven after the work was shown, and the page stays the same one then.
  const id =
    subject.kind === 'report'
      ? `report ${subject.paper.arxivId}`
      : (subjectWork(subject)?.key ?? (subject.kind === 'item' ? subject.item.id : subject.key))
  return <WorkAnalysis key={id} subject={subject} analysisId={analysisId} />
}
