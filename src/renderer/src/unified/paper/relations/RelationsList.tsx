import { useState, type ReactNode } from 'react'
import type { LibrarySnapshot } from '../../app/library'
import { LinkButton, LoadingLine, Notice, StateBlock } from '../../components/controls'
import { detailCopy } from '../../copy/detail'
import { Icon } from '../../icons/Icon'
import type { IconName } from '../../icons/paths'
import { RetryButton } from '../RetryButton'
import { MOST_NODES, type Relation, type Relations, type RelationTarget } from './relations'
import { RelationsGraph } from './RelationsGraph'

const copy = detailCopy.relations

const ICONS: Readonly<Record<Relation['kind'], IconName>> = {
  project: 'folder',
  paper: 'article',
  other: 'article',
  daily: 'today',
  weekly: 'date_range',
  'note-link': 'description',
  tag: 'description'
}

/** Several rows can be opened, so each button names what it opens and where. */
const openName: Readonly<Record<RelationTarget['kind'], (label: string) => string>> = {
  daily: copy.openDaily,
  paper: copy.openPaper,
  work: copy.openPaper,
  project: copy.openProject,
  original: copy.openSource
}

/** Only the first word of the name is visible. */
function OpenName({ verb, children }: { readonly verb: string; readonly children: string }) {
  return (
    <>
      {verb} <span className="tr-hidden">{children.slice(verb.length + 1)}</span>
    </>
  )
}

/** Whether the library has told everything that the relations need. */
export function LibraryPart({
  known,
  isReady,
  hasFailed,
  onRetry
}: {
  readonly known: LibrarySnapshot
  readonly isReady: boolean
  readonly hasFailed: boolean
  readonly onRetry: () => void
}) {
  if (isReady) return null
  if (known.status?.phase !== 'failed' && !known.unread && !hasFailed)
    return <LoadingLine>{copy.loadingState}</LoadingLine>
  return (
    <Notice>
      {copy.stateFailed}
      <RetryButton onClick={onRetry} />
    </Notice>
  )
}

/** The graph and the list below it, which has everything that the graph has. */
export function RelationsList({
  title,
  relations: { relations, isEmpty, isCut },
  isComplete,
  canOpen = () => true,
  onOpen,
  children
}: {
  readonly title: string
  readonly relations: Relations
  /** Only then it can be said that there is nothing. */
  readonly isComplete: boolean
  readonly canOpen?: (target: RelationTarget) => boolean
  readonly onOpen: (target: RelationTarget) => void
  /** What is still read or could not be read. */
  readonly children: ReactNode
}) {
  const [chosen, setChosen] = useState<string | null>(null)
  const selected = (relations.find(({ id }) => id === chosen) ?? relations[0])?.id
  return (
    <>
      {children}
      {isEmpty ? (
        isComplete && <StateBlock {...copy.empty} />
      ) : (
        <>
          <RelationsGraph
            title={title}
            relations={relations}
            selected={selected}
            onSelect={setChosen}
          />
          <ul className="tr-lines" aria-label={copy.list}>
            {relations.map(({ id, kind, label, detail, open, isUnread }) => (
              <li key={id} className={id === selected ? 'tr-line--selected' : undefined}>
                <Icon name={ICONS[kind]} />
                <button
                  type="button"
                  className="tr-line-choice"
                  aria-pressed={id === selected}
                  onClick={() => setChosen(id)}
                >
                  {label}
                  <small>{`${copy.kinds[kind]} · ${detail}`}</small>
                </button>
                {open && (
                  <LinkButton disabled={!canOpen(open)} onClick={() => onOpen(open)}>
                    <OpenName verb={isUnread ? copy.openOriginal : copy.open}>
                      {(isUnread ? copy.openAnyway : openName[open.kind])(label)}
                    </OpenName>
                  </LinkButton>
                )}
              </li>
            ))}
          </ul>
          {isCut && <p className="tr-secondary">{copy.limit(MOST_NODES)}</p>}
          <p className="tr-secondary">{copy.boundary}</p>
        </>
      )}
    </>
  )
}
