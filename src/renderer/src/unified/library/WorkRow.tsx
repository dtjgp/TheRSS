import { useId, useMemo, useRef, type MouseEvent } from 'react'
import type { LibraryEntry } from '../../../../shared/library'
import { useRowSelection } from '../app/selection'
import { useAppServices, useObservable } from '../app/services'
import type { WikiMatch } from '../app/wikiStatus'
import { useContextMenu } from '../components/useContextMenu'
import {
  itemOrigin,
  listCopy,
  paperNumber,
  priorityLabel,
  readStateLabel,
  shortDate
} from '../copy/common'
import { wikiRowText } from '../copy/wiki'
import { toggleOf, useDetailActions } from '../paper/detailActions'
import { RowMenu } from '../paper/DetailMenus'
import { MarkButtons } from '../paper/MarkButtons'
import { workTitle, type WorkSubject } from '../paper/subject'
import { isWikiProblem, useWikiProblem } from '../wiki/useWikiProblem'

export interface WorkRowProps {
  readonly entry: LibraryEntry
  readonly selected: boolean
  /** Undefined while nobody has asked for it, and when the wiki cannot be read at all. */
  readonly wiki: WikiMatch | undefined
  readonly onOpen: () => void
}

/** One work: its title, why it was chosen, and where it comes from. */
export function WorkRow({ entry, selected, wiki, onOpen }: WorkRowProps) {
  const { library, shell } = useAppServices()
  const { key } = entry.state
  const { marks, noteCount } = useObservable(library).works.get(key) ?? entry.state
  const { arxivId, itemKind, source, priority, reason, date, title } = entry
  const wikiText = wikiRowText(wiki, useWikiProblem(isWikiProblem(wiki)))
  const metaId = useId()
  const rowRef = useRef<HTMLLIElement>(null)
  const menu = useContextMenu()
  const subject = useMemo<WorkSubject>(() => ({ kind: 'work', key, entry }), [key, entry])
  const actions = useDetailActions(subject)
  useRowSelection(
    {
      toggleSave: toggleOf(actions.save),
      dismiss: toggleOf(actions.dismissed),
      analyze: () => {
        onOpen()
        shell.requestTab('analysis')
      }
    },
    rowRef
  )
  const read = arxivId !== null || itemKind === 'paper' ? marks.read : null
  const origin = arxivId ? paperNumber(arxivId) : source && itemOrigin({ source }, itemKind, null)
  // Works without a title are told apart by their arXiv number, or else by the key as it is.
  const details = [
    origin,
    title === null && arxivId === null && key,
    date && shortDate(date),
    wikiText,
    noteCount > 0 && listCopy.hasNotes
  ].filter(Boolean)
  const openFromRow = (event: MouseEvent<HTMLElement>) => {
    if (!(event.target as HTMLElement).closest('button, .tr-row-actions')) onOpen()
  }
  const classes = [
    'tr-row',
    ...(selected ? ['tr-row--selected'] : []),
    ...(read === false ? ['tr-row--unread'] : [])
  ]
  return (
    <li className={classes.join(' ')} ref={rowRef} onClick={openFromRow} {...menu.handlers}>
      <button
        type="button"
        className="tr-row-title"
        data-work={key}
        aria-current={selected ? 'true' : undefined}
        aria-describedby={title === null ? metaId : undefined}
        onClick={onOpen}
      >
        {workTitle(entry)}
        <span className="tr-hidden">{readStateLabel(read)}</span>
      </button>
      {reason && <div className="tr-row-reason">{reason}</div>}
      <div className="tr-row-meta" id={metaId}>
        {priority && (
          <>
            {priority === 'direct' ? <b>{priorityLabel(priority)}</b> : priorityLabel(priority)}
            {details.length > 0 && ' · '}
          </>
        )}
        {details.join(' · ')}
      </div>
      <div className="tr-row-actions">
        <MarkButtons work={actions.work} place="row" />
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
