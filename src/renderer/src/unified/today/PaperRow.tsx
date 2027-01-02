import { useRef, type MouseEvent } from 'react'
import { useAppServices } from '../app/services'
import { useRowSelection } from '../app/selection'
import { useContextMenu } from '../components/useContextMenu'
import { listCopy, paperNumber, priorityLabel, readStateLabel, shortDate } from '../copy/common'
import { toggleOf, useReportActions } from '../paper/detailActions'
import { RowMenu } from '../paper/DetailMenus'
import { MarkButtons } from '../paper/MarkButtons'
import { SourceDateButton } from '../paper/SourceDateButton'
import type { ReportSubject } from '../paper/subject'

export interface PaperRowProps {
  readonly subject: ReportSubject
  /** The edition is read again in the background; its links to other editions may be old. */
  readonly refreshing?: boolean
  readonly selected: boolean
  readonly hasNotes: boolean
  readonly onOpen: () => void
}

/** A paper of a daily or weekly report. A weekly paper names its daily edition last. */
export function PaperRow({
  subject,
  refreshing = false,
  selected,
  hasNotes,
  onOpen
}: PaperRowProps) {
  const { shell } = useAppServices()
  const { paper, edition } = subject
  const { arxivId, sourceDate } = paper
  const rowRef = useRef<HTMLLIElement>(null)
  const menu = useContextMenu()
  const actions = useReportActions(subject, paper)
  const { work } = actions
  const read = actions.read?.value ?? null
  const toggleSave = toggleOf(actions.save)
  useRowSelection(
    {
      toggleSave,
      dismiss: toggleOf(actions.dismissed),
      analyze: () => {
        onOpen()
        shell.requestTab('analysis')
      }
    },
    rowRef
  )
  const openFromRow = (event: MouseEvent<HTMLElement>) => {
    // The rest of a double click can meet another row, which took the place of the first one.
    if (event.detail > 1) return
    // A disabled star lets the pointer through, so the whole area of the actions is left out.
    if (!(event.target as HTMLElement).closest('button, .tr-row-actions')) onOpen()
  }
  const classes = [
    'tr-row',
    ...(selected ? ['tr-row--selected'] : []),
    ...(read === false ? ['tr-row--unread'] : [])
  ]
  const priority = priorityLabel(paper.priority)
  const isWeekly = edition.kind === 'weekly'
  const details = [
    paperNumber(arxivId),
    ...(isWeekly ? [] : [shortDate(edition.date!)]),
    ...(hasNotes ? [listCopy.hasNotes] : [])
  ]
  return (
    <li className={classes.join(' ')} ref={rowRef} onClick={openFromRow} {...menu.handlers}>
      <button
        type="button"
        className="tr-row-title"
        data-paper={arxivId}
        aria-current={selected ? 'true' : undefined}
        onClick={onOpen}
      >
        {paper.title}
        <span className="tr-hidden">{readStateLabel(read)}</span>
      </button>
      {paper.reason && <div className="tr-row-reason">{paper.reason}</div>}
      <div className="tr-row-meta">
        {paper.priority === 'direct' ? <b>{priority}</b> : priority}
        {` · ${details.join(' · ')}`}
        {isWeekly && sourceDate && (
          <>
            {' · '}
            <SourceDateButton date={sourceDate} arxivId={arxivId} disabled={refreshing} />
          </>
        )}
      </div>
      <div className="tr-row-actions">
        <MarkButtons work={work} place="row" />
      </div>
      {menu.position && (
        <RowMenu
          subject={subject}
          actions={actions}
          position={menu.position}
          onOpen={onOpen}
          onClose={menu.close}
        />
      )}
    </li>
  )
}
