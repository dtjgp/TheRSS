import { useEffect, useMemo, useRef, useState } from 'react'
import type { WorkKey } from '../../../../shared/library'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type { AnalysisArtifactState } from '../../../../shared/models'
import { canTakeFocus } from '../app/focus'
import type { OpenRecord, WorkTarget } from '../app/navigator'
import { useServices } from '../app/services'
import { useEscape, useFocusReading, useSurface } from '../app/surface'
import { Button, LoadingLine, StateBlock } from '../components/controls'
import { LibraryNotice } from '../components/LibraryNotice'
import { recordCopy } from '../copy/search'
import { useOpenedPaper } from '../discover/useOpenedPaper'
import { NO_ACTIONS } from '../paper/detailActions'
import { DetailPane } from '../paper/DetailPane'
import { ItemPane } from '../paper/ItemPane'
import type { DetailSubject, ResearchItem } from '../paper/subject'
import { WorkPane } from '../paper/WorkPane'
import { ReturnButton } from '../shell/ReturnButton'

type Shown =
  | {
      readonly kind: 'item'
      readonly origin: () => string
      readonly item: ResearchItem
      readonly sessionId: string | null
      readonly analysisId?: string
    }
  | {
      readonly kind: 'analysis'
      readonly origin: () => string
      readonly state: AnalysisArtifactState
      readonly title: () => string
    }

type State =
  | { readonly phase: 'loading' | 'gone' | 'failed' }
  | { readonly phase: 'shown'; readonly record: Shown }

/**
 * What the page shows for exactly this record; null when the item is not in it. The texts are read
 * with every render, because the record stays when the language changes.
 */
function shownRecord(record: LocalResearchRecord, workKey: WorkKey | undefined): Shown | null {
  switch (record.kind) {
    case 'saved':
      return {
        kind: 'item',
        origin: () => recordCopy.fromSaved,
        item: record.item,
        sessionId: null
      }
    case 'discover': {
      const { id, intent, createdAt, items } = record.snapshot
      const item = items.find((one) => one.id === record.itemId)
      if (!item) return null
      return {
        kind: 'item',
        origin: () => recordCopy.fromDiscover(createdAt, intent),
        item,
        sessionId: id
      }
    }
    case 'analysis': {
      const { state, item } = record
      const origin = () => recordCopy.fromAnalysis
      // Without a work nothing proves that the row is still what was analyzed.
      const isUncertain = item !== null && workKey === undefined
      if (!item || isUncertain)
        return {
          kind: 'analysis',
          origin,
          state,
          title: () => (isUncertain ? recordCopy.sourceUncertain : recordCopy.sourceMissing)
        }
      return { kind: 'item', origin, item, sessionId: null, analysisId: state.artifact.id }
    }
  }
}

/** An analysis whose item has gone, or can be something else now: it can only be read. */
function AnalysisPane({
  state,
  title,
  onClose
}: {
  readonly state: AnalysisArtifactState
  readonly title: string
  readonly onClose: () => void
}) {
  const subject = useMemo<DetailSubject>(() => ({ kind: 'analysis', state }), [state])
  const { id } = state.artifact
  return (
    <DetailPane
      subject={subject}
      objectKey={id}
      title={title}
      meta={null}
      reading={null}
      actions={NO_ACTIONS}
      initialTab="analysis"
      analysisId={id}
      {...useFocusReading()}
      onClose={onClose}
    />
  )
}

/** The page before a record can be shown, or without one. */
function RecordState({
  phase,
  onRetry
}: {
  readonly phase: 'loading' | 'gone' | 'failed'
  readonly onRetry: () => void
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const isNew = useRef(true)
  useEffect(() => {
    // Later the user can be somewhere else already, for example in a new search.
    if (isNew.current || !canTakeFocus(document.activeElement))
      headingRef.current?.focus({ preventScroll: true })
    isNew.current = false
  }, [phase])
  return (
    <section className="tr-pane" aria-label={recordCopy.record}>
      <div className="tr-reader-toolbar">
        <ReturnButton />
      </div>
      {phase === 'loading' ? (
        <>
          <h1 ref={headingRef} className="tr-hidden" tabIndex={-1}>
            {recordCopy.record}
          </h1>
          <LoadingLine>{recordCopy.loading}</LoadingLine>
        </>
      ) : (
        <StateBlock heading={recordCopy[phase]} headingRef={headingRef}>
          {phase === 'failed' && (
            <div className="tr-state-actions">
              <Button onClick={onRetry}>{recordCopy.retry}</Button>
            </div>
          )}
        </StateBlock>
      )}
    </section>
  )
}

/** A work of the library. Its reader reads the content and says when there is none. */
function WorkRecordPage({
  target: { key, tab, noteId, itemId, origin }
}: {
  readonly target: WorkTarget
}) {
  const { navigate } = useServices()
  const pageRef = useRef<HTMLElement>(null)
  useEscape(navigate.goBack)
  // Its reader takes the focus only from its own page, and the search field is not on it.
  useEffect(() => {
    pageRef.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [])
  return (
    <main ref={pageRef} className="tr-main tr-record">
      <LibraryNotice />
      <WorkPane
        workKey={key}
        entry={null}
        {...(tab === undefined ? {} : { initialTab: tab })}
        {...(noteId === undefined ? {} : { noteId })}
        {...(itemId === undefined ? {} : { itemId })}
        {...(origin === undefined ? {} : { origin })}
        onClose={navigate.goBack}
      />
    </main>
  )
}

function LocalRecordPage({
  target,
  workKey
}: {
  readonly target: LocalResearchTarget
  readonly workKey: WorkKey | undefined
}) {
  const { api, navigate } = useServices()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [readingId, setReadingId] = useState<string | null>(null)
  const { active } = useSurface()
  const opened = useMemo(() => {
    if (state.phase !== 'shown' || state.record.kind !== 'item') return null
    const { item, sessionId } = state.record
    return { item, sessionId, workKey: workKey ?? null }
  }, [state, workKey])
  useOpenedPaper(opened, readingId, active)
  useEscape(navigate.goBack)
  useEffect(() => {
    let wanted = true
    const show = (next: State) => {
      if (wanted) setState(next)
    }
    api.getLocalResearch(target).then(
      (reply) => {
        const record = reply && shownRecord(reply, workKey)
        show(record ? { phase: 'shown', record } : { phase: 'gone' })
      },
      () => show({ phase: 'failed' })
    )
    return () => {
      wanted = false
    }
  }, [api, target, workKey, attempt])

  if (state.phase !== 'shown') {
    return (
      <main className="tr-main">
        <RecordState
          phase={state.phase}
          onRetry={() => {
            setState({ phase: 'loading' })
            setAttempt(attempt + 1)
          }}
        />
      </main>
    )
  }
  const { record } = state
  return (
    <main className="tr-main tr-record">
      <LibraryNotice />
      <p className="tr-record-origin">{record.origin()}</p>
      {record.kind === 'analysis' ? (
        <AnalysisPane state={record.state} title={record.title()} onClose={navigate.goBack} />
      ) : (
        <ItemPane
          item={record.item}
          sessionId={record.sessionId}
          {...(workKey === undefined ? {} : { workKey })}
          {...(record.analysisId === undefined
            ? {}
            : { initialTab: 'analysis', analysisId: record.analysisId })}
          onReading={setReadingId}
          onClose={navigate.goBack}
        />
      )}
    </main>
  )
}

/** One local record in front of the page it was opened from. Each record gets a new instance. */
export function RecordPage({
  target,
  workKey
}: {
  readonly target: OpenRecord['target']
  readonly workKey?: OpenRecord['workKey'] | undefined
}) {
  return target.kind === 'work' ? (
    <WorkRecordPage target={target} />
  ) : (
    <LocalRecordPage target={target} workKey={workKey} />
  )
}
