import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useAppServices, useObservable } from '../app/services'
import { useSelection } from '../app/selection'
import { useSurface } from '../app/surface'
import { useTitleFocus, type TitleFocus } from '../app/titleFocus'
import { Button, IconButton, StateBlock } from '../components/controls'
import { Tabs } from '../components/Tabs'
import { readerCopy, tabName, TAB_NAMES, type PaperTabId } from '../copy/common'
import { Icon } from '../icons/Icon'
import { ReturnButton } from '../shell/ReturnButton'
import { AnalysisTab } from './analysis/AnalysisTab'
import { offOf, toggleOf, type DetailActions } from './detailActions'
import { MoreMenu, ProjectButton } from './DetailMenus'
import { MarkButtons } from './MarkButtons'
import { NotesTab } from './notes/NotesTab'
import { ReaderFrame } from './ReaderFrame'
import { RelationsTab } from './relations/RelationsTab'
import { useSavedUpdate } from './savedUpdate'
import { subjectWork, type DetailSubject } from './subject'
import { useWorkRecord } from './useWorkRecord'
import { WorkInfo } from './WorkInfo'

const ALL_TABS = Object.keys(TAB_NAMES) as PaperTabId[]
const ONLY_ANALYSIS: readonly PaperTabId[] = ['analysis']

export interface DetailSteps {
  readonly previous: string | null
  readonly next: string | null
  readonly onOpen: (id: string) => void
}

export interface DetailPaneProps {
  /** Null while the edition itself is read again; the other tabs then wait. */
  readonly subject: DetailSubject | null
  /** What the notes are about while there is no `subject`: they belong to the work. */
  readonly notesSubject?: DetailSubject
  /** Another object starts at its first tab and at the top. */
  readonly objectKey: string
  /** From where the title of another object takes the focus; by default from the same page. */
  readonly titleFocus?: TitleFocus
  readonly title: string
  /** The line below the title. */
  readonly meta: ReactNode
  /** The content of the tab “reading”. */
  readonly reading: ReactNode
  readonly actions: DetailActions
  readonly steps?: DetailSteps
  /** Shown in place of the whole paper; all its actions are then gone. */
  readonly replaced?: { readonly heading: string; readonly onReload: () => void } | null
  readonly initialTab?: PaperTabId
  /** The analysis that must be open in the tab “analysis”. */
  readonly analysisId?: string
  /** The note that must be visible in the tab “notes”. */
  readonly noteId?: string
  readonly focusMode: boolean
  readonly onToggleFocus: () => void
  readonly onClose: () => void
}

function TabContent({
  tab,
  subject,
  notesSubject,
  reading,
  analysisId,
  noteId
}: Pick<DetailPaneProps, 'reading' | 'analysisId' | 'noteId'> & {
  readonly tab: PaperTabId
  readonly subject: DetailSubject | null
  readonly notesSubject: DetailSubject | null
}) {
  if (tab === 'reading') return reading
  if (tab === 'notes')
    return (
      notesSubject && (
        <NotesTab subject={notesSubject} {...(noteId === undefined ? {} : { noteId })} />
      )
    )
  if (!subject) return null
  if (tab === 'relations') return <RelationsTab subject={subject} />
  return <AnalysisTab subject={subject} {...(analysisId === undefined ? {} : { analysisId })} />
}

/** A menu belongs to one object of one source and edition, or of one search. */
function menuKey(objectKey: string, subject: DetailSubject): string {
  const origin =
    subject.kind === 'report'
      ? [subject.ticket.scope, subject.ticket.epoch, subject.edition.kind, subject.edition.date]
      : [subject.kind === 'item' ? subject.sessionId : null]
  return JSON.stringify([objectKey, ...origin])
}

/** The number of saved notes; null while it is unknown. */
function useNoteCount(subject: DetailSubject | null): number | null {
  const { works } = useObservable(useAppServices().library)
  const key = subject && subjectWork(subject)?.key
  return (key && works.get(key)?.noteCount) ?? null
}

/** One object beside its list, on every page: a report paper, a local item or an old analysis. */
export function DetailPane({
  subject,
  notesSubject = subject ?? undefined,
  objectKey,
  titleFocus = 'page',
  title,
  meta,
  reading,
  actions,
  steps,
  replaced = null,
  initialTab = 'reading',
  analysisId,
  noteId,
  focusMode,
  onToggleFocus,
  onClose
}: DetailPaneProps) {
  const { shell } = useAppServices()
  const { active } = useSurface()
  const tabs = subject?.kind === 'analysis' ? ONLY_ANALYSIS : ALL_TABS
  const [shown, setShown] = useState({ objectKey, tab: initialTab })
  const { tabRequest } = useObservable(shell)
  const requested = active ? tabRequest : null
  const wanted = requested ?? (shown.objectKey === objectKey ? shown.tab : initialTab)
  if (shown.objectKey !== objectKey || shown.tab !== wanted) setShown({ objectKey, tab: wanted })
  const tab = tabs.includes(shown.tab) ? shown.tab : tabs[0]!
  const titleRef = useRef<HTMLHeadingElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const noteCount = useNoteCount(notesSubject ?? null)
  // The notes and versions are read with the object, so that every tab and menu has them.
  useWorkRecord(actions.work?.key ?? null)
  const { work, save, dismissed, url } = actions
  const isReplaced = replaced !== null
  const update = useSavedUpdate(subject)
  const showTab = (next: PaperTabId) => setShown({ objectKey, tab: next })

  useTitleFocus(titleRef, { object: objectKey, state: isReplaced, from: titleFocus })
  // The tab that another place asked for is shown now; the focus goes to its first action.
  useEffect(() => {
    if (requested === null) return
    const panel = panelRef.current
    const target = panel?.querySelector<HTMLElement>('[data-tab-focus]') ?? panel
    target?.focus()
    shell.requestTab(null)
  }, [requested, shell])
  useSelection(
    isReplaced
      ? null
      : {
          toggleSave: toggleOf(save),
          dismiss: toggleOf(dismissed),
          analyze: () => shell.requestTab('analysis')
        },
    active
  )

  return (
    <ReaderFrame
      region={readerCopy.paperRegion}
      leading={<ReturnButton />}
      focusMode={focusMode}
      onToggleFocus={onToggleFocus}
      scrollKey={objectKey}
      onClose={onClose}
      steps={
        steps && (
          <span className="tr-reader-steps">
            <IconButton
              icon="keyboard_arrow_up"
              label={readerCopy.previous}
              disabled={steps.previous === null}
              onClick={() => steps.previous && steps.onOpen(steps.previous)}
            />
            <IconButton
              icon="keyboard_arrow_down"
              label={readerCopy.next}
              disabled={steps.next === null}
              onClick={() => steps.next && steps.onOpen(steps.next)}
            />
          </span>
        )
      }
      actions={
        !isReplaced && (
          <>
            {save && (
              <>
                <MarkButtons work={work} place="toolbar" {...offOf(save)} />
                <ProjectButton actions={actions} />
              </>
            )}
            {url && (
              <a
                className="tr-icon-button"
                href={url}
                target="_blank"
                rel="noreferrer"
                title={readerCopy.openOriginal}
                aria-label={readerCopy.openOriginal}
              >
                <Icon name="open_in_new" />
              </a>
            )}
          </>
        )
      }
      more={
        !isReplaced &&
        subject && (
          <MoreMenu
            key={menuKey(objectKey, subject)}
            subject={subject}
            actions={actions}
            update={update.entry}
          />
        )
      }
    >
      {replaced ? (
        <StateBlock heading={replaced.heading} headingRef={titleRef}>
          <div className="tr-state-actions">
            <Button onClick={replaced.onReload}>{readerCopy.reload}</Button>
          </div>
        </StateBlock>
      ) : (
        <>
          <h1 ref={titleRef} tabIndex={-1}>
            {title}
          </h1>
          <div className="tr-article-meta">
            {meta}
            {update.notice}
            <WorkInfo actions={actions} titleRef={titleRef} />
          </div>
          <Tabs
            label={readerCopy.tabs}
            tabs={tabs.map((id) => ({ id, name: tabName(id, noteCount) }))}
            active={tab}
            panelId={panelId}
            onChange={showTab}
          />
          <div
            ref={panelRef}
            id={panelId}
            role="tabpanel"
            tabIndex={-1}
            aria-labelledby={`${panelId}-${tab}`}
          >
            <TabContent
              tab={tab}
              subject={subject}
              notesSubject={notesSubject ?? null}
              reading={reading}
              {...(analysisId === undefined ? {} : { analysisId })}
              {...(noteId === undefined ? {} : { noteId })}
            />
          </div>
        </>
      )}
    </ReaderFrame>
  )
}
