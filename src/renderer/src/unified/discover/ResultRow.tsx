import { useMemo, useRef, useState, type MouseEvent } from 'react'
import type { DiscoverResultItem } from '../../../../shared/discover'
import { workKeyOf } from '../../../../shared/library'
import { llmWikiArxivId } from '../../../../shared/llmWikiLibrary'
import { sourceMatchReasons } from '../../../../shared/sourceDate'
import { useRowSelection } from '../app/selection'
import { useAppServices } from '../app/services'
import type { WikiMatch } from '../app/wikiStatus'
import { useContextMenu, type MenuPosition } from '../components/useContextMenu'
import { matchReasonsText } from '../copy/reasons'
import { wikiRowText } from '../copy/wiki'
import { itemDate, itemOrigin } from '../copy/common'
import { toggleOf, useDetailActions } from '../paper/detailActions'
import { RowMenu } from '../paper/DetailMenus'
import { MarkButtons } from '../paper/MarkButtons'
import { useOwnRecord } from '../paper/reading/useOwnRecord'
import { itemKind, type ItemSubject } from '../paper/subject'
import { useFailedReading } from '../paper/useFailedReading'
import { isWikiProblem, useWikiProblem } from '../wiki/useWikiProblem'

interface ResultObject {
  readonly item: DiscoverResultItem
  readonly sessionId: string
  readonly onOpen: () => void
}

/** The saved record is read when the menu opens; until then its operations wait. */
function ResultMenu({
  item,
  sessionId,
  ...menu
}: ResultObject & { readonly position: MenuPosition; readonly onClose: () => void }) {
  const workKey = workKeyOf(item)
  // The row of a result can have become another paper; its content is then not used here.
  const { content, state, isRead, hasFailed } = useOwnRecord(item, workKey)
  useFailedReading(workKey, hasFailed)
  const subject = useMemo<ItemSubject>(
    () => ({
      kind: 'item',
      item: content ?? item,
      sessionId,
      workKey,
      opened: { itemId: item.id, state }
    }),
    [content, item, sessionId, workKey, state]
  )
  // The marks are of the work, so they wait only until its record was read, as in the reader.
  const marked = useMemo(() => ({ ...subject, checked: isRead }), [subject, isRead])
  const actions = useDetailActions(marked)
  return <RowMenu subject={subject} actions={actions} {...menu} />
}

/** One result: its title, why it matches, and where it comes from. */
export function ResultRow({
  item,
  sessionId,
  selected,
  wiki,
  onOpen
}: ResultObject & { readonly selected: boolean; readonly wiki: WikiMatch | undefined }) {
  const { shell } = useAppServices()
  const rowRef = useRef<HTMLLIElement>(null)
  const menu = useContextMenu()
  const [menuSession, setMenuSession] = useState(sessionId)
  // A retry keeps the row, but its open menu belongs to the search before.
  if (menuSession !== sessionId) {
    setMenuSession(sessionId)
    menu.close()
  }
  const subject = useMemo<ItemSubject>(() => ({ kind: 'item', item, sessionId }), [item, sessionId])
  const { work, save, dismissed } = useDetailActions(subject)
  const toggleSave = toggleOf(save)
  useRowSelection(
    {
      toggleSave,
      dismiss: toggleOf(dismissed),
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
    if (!(event.target as HTMLElement).closest('button, .tr-row-actions')) onOpen()
  }
  const reasons = matchReasonsText(sourceMatchReasons(item))
  const arxivId = llmWikiArxivId(item)
  const wikiText = wikiRowText(wiki, useWikiProblem(isWikiProblem(wiki)))
  const meta = [itemOrigin(item, itemKind(item), arxivId), itemDate(item), wikiText]
  return (
    <li
      className={selected ? 'tr-row tr-row--selected' : 'tr-row'}
      ref={rowRef}
      onClick={openFromRow}
      {...menu.handlers}
    >
      <button
        type="button"
        className="tr-row-title"
        data-result={item.id}
        aria-current={selected ? 'true' : undefined}
        onClick={onOpen}
      >
        {item.title}
      </button>
      {reasons && <div className="tr-row-reason">{reasons}</div>}
      <div className="tr-row-meta">{meta.filter(Boolean).join(' · ')}</div>
      <div className="tr-row-actions">
        <MarkButtons work={work} place="row" />
      </div>
      {menu.position && (
        <ResultMenu
          item={item}
          sessionId={sessionId}
          position={menu.position}
          onOpen={onOpen}
          onClose={menu.close}
        />
      )}
    </li>
  )
}
