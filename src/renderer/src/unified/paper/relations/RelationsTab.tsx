import { useMemo } from 'react'
import { workKeyOf } from '../../../../../shared/library'
import { readerPaperArxivUrl } from '../../../../../shared/readerWorkspace'
import { readerPapers } from '../../app/readerPapers'
import { useObservable, useServices } from '../../app/services'
import { LoadingLine, Notice } from '../../components/controls'
import { detailCopy } from '../../copy/detail'
import type { TodayController } from '../../today/types'
import { openOriginal } from '../detailActions'
import { useReportPage } from '../reportPage'
import { RetryButton } from '../RetryButton'
import {
  subjectWork,
  workArxivId,
  type DetailSubject,
  type ItemSubject,
  type ReportSubject,
  type WorkSubject
} from '../subject'
import { useWorkRecord } from '../useWorkRecord'
import { outsidePapers, relationsOf, workRelationsOf, type RelationTarget } from './relations'
import { LibraryPart, RelationsList } from './RelationsList'
import { useLocalWorks } from './useLocalWorks'
import { useProjectPeers, useProjectWorks } from './useProjectWorks'

const copy = detailCopy.relations

function PaperRelations({
  subject,
  page
}: {
  readonly subject: ReportSubject
  readonly page: TodayController
}) {
  const { navigate, library } = useServices()
  const known = useObservable(library)
  const { paper: view, refreshing } = useObservable(page)
  const { paper } = subject
  const result = subject.detail?.result ?? subject.edition
  const papers = useMemo(() => readerPapers(known), [known])
  const key = workKeyOf(paper)
  const own = key ? known.works.get(key) : undefined
  const { phase, retry } = useProjectWorks(own?.projectIds)
  const isReady = (own !== undefined || !key) && known.projects !== null && phase === 'ready'
  const input = useMemo(() => ({ result, paper, state: { papers } }), [result, paper, papers])
  const {
    isKnown,
    works,
    unread,
    retry: readLocal
  } = useLocalWorks(
    useMemo(() => outsidePapers(relationsOf(input).relations, result), [input, result])
  )
  const dismissed = useMemo(
    () =>
      new Set(
        [...known.works].flatMap(([work, { marks }]) =>
          marks.dismissed ? (workArxivId(work) ?? []) : []
        )
      ),
    [known]
  )
  // The relations have texts, so they are made again with every change of the language.
  const local = { projects: known.projects ?? [], works, unread, dismissed }
  const relations = relationsOf({ ...input, local })

  const open = (target: RelationTarget) => {
    if (target.kind === 'daily') navigate.openSourceDaily(target.date, paper.arxivId)
    else if (target.kind === 'paper') page.openPaper(target.arxivId)
    else if (target.kind === 'work') navigate.openWork(target.key)
    else if (target.kind === 'project') navigate.openProject(target.id)
    else openOriginal(readerPaperArxivUrl(target.arxivId))
  }
  // Until it is known whether a paper is here, its button could lead to the wrong place.
  const canOpen = ({ kind }: RelationTarget) =>
    kind === 'daily' ? !refreshing : kind !== 'original' || isKnown
  return (
    <RelationsList
      title={paper.title}
      relations={relations}
      isComplete={isReady && subject.detail !== null}
      canOpen={canOpen}
      onOpen={open}
    >
      {view.phase === 'loading' && <LoadingLine>{copy.loadingPaper}</LoadingLine>}
      {view.phase === 'failed' && (
        <Notice>
          {copy.paperFailed}
          <RetryButton onClick={page.retry} />
        </Notice>
      )}
      <LibraryPart
        known={known}
        isReady={isReady}
        hasFailed={phase === 'failed'}
        onRetry={() => {
          library.retry()
          retry()
          readLocal()
        }}
      />
      {isReady && unread.size > 0 && (
        <Notice>
          {copy.localFailed}
          <RetryButton onClick={readLocal} />
        </Notice>
      )}
    </RelationsList>
  )
}

/** The relations of a work that no report shows: they come from the library only. */
function WorkRelations({
  subject,
  workKey
}: {
  readonly subject: ItemSubject | WorkSubject
  readonly workKey: NonNullable<ReturnType<typeof workKeyOf>>
}) {
  const { navigate, library, records } = useServices()
  const known = useObservable(library)
  const { phase: reading, record } = useWorkRecord(workKey)
  const own = known.works.get(workKey)
  const projects = useMemo(
    () => known.projects?.filter(({ id }) => own?.projectIds.includes(id)) ?? [],
    [known.projects, own]
  )
  const { phase, peers, isPartial, retry } = useProjectPeers(
    workKey,
    projects.map(({ id }) => id)
  )
  const { works } = known
  const relations = workRelationsOf({ projects, peers, works, editions: record?.editions ?? [] })
  const arxivId = workArxivId(workKey)
  const open = (target: RelationTarget) => {
    if (target.kind === 'project') navigate.openProject(target.id)
    else if (target.kind === 'work') navigate.openWork(target.key)
    else if (target.kind === 'daily' && arxivId) navigate.openSourceDaily(target.date, arxivId)
  }
  const isReady =
    own !== undefined && known.projects !== null && phase === 'ready' && reading === 'ready'
  return (
    <RelationsList
      title={subjectWork(subject)?.label ?? ''}
      relations={relations}
      isComplete={isReady}
      onOpen={open}
    >
      <LibraryPart
        known={known}
        isReady={isReady}
        hasFailed={phase === 'failed' || reading === 'failed'}
        onRetry={() => {
          library.retry()
          records.read(workKey)
          retry()
        }}
      />
      {isPartial && <p className="tr-secondary">{copy.partial}</p>}
    </RelationsList>
  )
}

/** What the local records say about a paper or another work. None of it is a citation. */
export function RelationsTab({ subject }: { readonly subject: DetailSubject }) {
  const page = useReportPage(subject)
  if (subject.kind === 'report')
    return <PaperRelations key={subject.paper.arxivId} subject={subject} page={page} />
  const work = subjectWork(subject)
  if (subject.kind === 'analysis' || !work) return <p>{copy.noWork}</p>
  return <WorkRelations key={work.key} subject={subject} workKey={work.key} />
}
