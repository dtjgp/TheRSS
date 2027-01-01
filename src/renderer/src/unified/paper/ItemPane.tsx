import { useEffect, useMemo } from 'react'
import type { WorkKey } from '../../../../shared/library'
import { llmWikiArxivId } from '../../../../shared/llmWikiLibrary'
import { sourceMatchReasons } from '../../../../shared/sourceDate'
import { useObservable, useServices } from '../app/services'
import { useFocusReading } from '../app/surface'
import { LinkButton, LoadingLine, Notice } from '../components/controls'
import { Disclosure } from '../components/Disclosure'
import { FormulaText } from '../components/FormulaText'
import { detailCopy } from '../copy/detail'
import { matchReasonText } from '../copy/reasons'
import { wikiMatchText } from '../copy/wiki'
import {
  itemCopy,
  itemDate,
  itemOrigin,
  itemProvenance,
  paperNumber,
  readerCopy,
  wikiStatusCopy,
  type PaperTabId
} from '../copy/common'
import { isWikiProblem, useWikiProblem } from '../wiki/useWikiProblem'
import { hasSummary } from './analysis/versions'
import { DetailPane, type DetailSteps } from './DetailPane'
import { useDetailActions } from './detailActions'
import { useOwnRecord } from './reading/useOwnRecord'
import { OnShown } from './OnShown'
import { RetryButton } from './RetryButton'
import {
  itemExternalId,
  itemKind,
  itemWorkKey,
  workArxivId,
  workTitle,
  type ItemSubject,
  type Opened,
  type ResearchItem,
  type WorkSubject
} from './subject'
import { useFailedReading } from './useFailedReading'
import { useWorkRecord } from './useWorkRecord'
import { uncertainNoteOrigin } from './useWriteOrigin'

const isSameContent = (one: ResearchItem, other: ResearchItem): boolean =>
  one.title === other.title &&
  one.summary === other.summary &&
  one.url === other.url &&
  one.publishedAt === other.publishedAt

/** The place of a paper in the wiki, shared with the result list. */
export function WikiLine({ arxivId }: { readonly arxivId: string }) {
  const { wikiStatus } = useServices()
  const match = useObservable(wikiStatus).get(arxivId)
  useEffect(() => wikiStatus.request([arxivId]), [wikiStatus, arxivId])
  const problem = useWikiProblem(isWikiProblem(match))
  return (
    <span>
      {wikiMatchText(match, problem)}{' '}
      {match !== undefined && match !== 'pending' && (
        <LinkButton onClick={() => wikiStatus.refresh([arxivId])}>
          {wikiStatusCopy.recheck}
        </LinkButton>
      )}
    </span>
  )
}

/** The text that a source gave, why it matched and where it comes from. */
export function ItemReading({ item }: { readonly item: ResearchItem }) {
  const reasons = sourceMatchReasons(item)
  return (
    <div className="tr-reading">
      <p>{itemKind(item) === 'paper' ? itemCopy.abstractOnly : itemCopy.summaryOnly}</p>
      {item.summary.trim() ? <FormulaText text={item.summary} /> : <p>{itemCopy.noSummary}</p>}
      {reasons.length > 0 && (
        <section aria-label={itemCopy.reasons}>
          <h2 className="reader-md-h2">{itemCopy.reasons}</h2>
          <ul>
            {reasons.map((reason) => (
              <li key={reason}>{matchReasonText(reason)}</li>
            ))}
          </ul>
        </section>
      )}
      <Disclosure label={itemCopy.provenance}>
        <dl className="tr-provenance">
          {itemProvenance(item, itemExternalId(item)).map(({ name, value }, index) => (
            <div key={index}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
    </div>
  )
}

export interface ItemPaneProps {
  /** What a search found, or a saved item. The saved record replaces it when there is one. */
  readonly item: ResearchItem
  readonly sessionId: string | null
  /** The key that the main process returned with the item. */
  readonly workKey?: WorkKey | null
  readonly steps?: DetailSteps
  readonly initialTab?: PaperTabId
  readonly analysisId?: string
  /** Hears the item whose proven content the tab “reading” shows; null when it shows none. */
  readonly onReading?: (itemId: string | null) => void
  readonly onClose: () => void
}

/** A search result, a saved item or the item of an analysis. */
export function ItemPane({
  item: given,
  sessionId,
  workKey: givenKey = null,
  onReading,
  onClose,
  ...pane
}: ItemPaneProps) {
  const { focusMode, onToggleFocus } = useFocusReading()
  const workKey = useMemo(() => givenKey ?? itemWorkKey(given), [givenKey, given])
  const own = useOwnRecord(given, workKey)
  const { saved, content, state, isRead, isReadAgain, isKnown, retry } = own
  const { record, hasFailed: isWorkFailed } = useWorkRecord(workKey)
  const hasFailed = own.hasFailed || isWorkFailed
  useFailedReading(workKey, hasFailed)
  const { library, records } = useServices()
  const { works } = useObservable(library)
  /** An analysis names only a row. Without a work nobody can say that the row is still its source. */
  const isUnnamed = workKey === null && pane.analysisId !== undefined
  const opened = useMemo<Opened>(
    () => ({ itemId: given.id, state: isUnnamed ? 'unknown' : state }),
    [given.id, isUnnamed, state]
  )
  // Without a proven content only the work itself is known. Its marks and notes can be used.
  const subject = useMemo<ItemSubject | WorkSubject>(
    () =>
      content || !workKey
        ? { kind: 'item', item: content ?? given, sessionId, workKey, opened }
        : { kind: 'work', key: workKey, entry: null, opened },
    [content, given, sessionId, workKey, opened]
  )
  // The marks are of the work and not of its record, so they do not wait until that was compared.
  // The main process refuses what it cannot do.
  const marked = useMemo<ItemSubject | WorkSubject>(
    () => (subject.kind === 'item' ? { ...subject, checked: isRead, isReadAgain } : subject),
    [subject, isRead, isReadAgain]
  )
  const known = useDetailActions(marked)
  const actions = isUnnamed ? { ...known, copyNumber: null } : known
  const noteOrigin = uncertainNoteOrigin(
    hasFailed || state === 'unknown' || state === 'other',
    subject.kind === 'item' && sessionId !== null,
    workKey === null ? undefined : works.get(workKey)
  )
  const notesSubject = useMemo(
    () => (noteOrigin ? { ...subject, origin: noteOrigin } : subject),
    [subject, noteOrigin]
  )
  const item = subject.kind === 'item' ? subject.item : null
  /** Its proven text is there, and nothing says that it can be old. */
  const isReadable =
    item !== null && hasSummary(item) && state === 'own' && !isUnnamed && !hasFailed
  const arxivId = item ? llmWikiArxivId(item) : workKey && workArxivId(workKey)
  return (
    <DetailPane
      {...pane}
      subject={subject}
      notesSubject={notesSubject}
      objectKey={given.id}
      // The library knows the title of the work also while nobody knows what the row is.
      title={
        item?.title ??
        (state === 'checking' && !record ? itemCopy.record : workTitle(record?.entry ?? null))
      }
      meta={
        <>
          {item ? (
            <>
              <span>{itemOrigin(item, itemKind(item), arxivId)}</span>
              <span>{itemDate(item)}</span>
            </>
          ) : (
            arxivId && <span>{paperNumber(arxivId)}</span>
          )}
          {arxivId && <WikiLine arxivId={arxivId} />}
          {saved && !isSameContent(saved, given) && <span>{itemCopy.savedVersion}</span>}
        </>
      }
      reading={
        <>
          {(state === 'unknown' || state === 'other' || isWorkFailed) && (
            <Notice>
              {state === 'other'
                ? detailCopy.reading.otherRecord
                : isKnown
                  ? itemCopy.mayHaveChanged
                  : itemCopy.recordUnknown}
              <RetryButton
                onClick={() => {
                  if (workKey) records.read(workKey)
                  retry()
                }}
              />
            </Notice>
          )}
          {isReadable && onReading && <OnShown id={given.id} onShown={onReading} />}
          {item ? (
            <ItemReading item={item} />
          ) : (
            state === 'checking' && <LoadingLine>{readerCopy.loadingPaper}</LoadingLine>
          )}
        </>
      }
      actions={actions}
      focusMode={focusMode}
      onToggleFocus={onToggleFocus}
      onClose={onClose}
    />
  )
}
