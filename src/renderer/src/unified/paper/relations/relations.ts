import type { LibraryEntry, Project, WorkKey, WorkState } from '../../../../../shared/library'
import type { ReaderState } from '../../../../../shared/readerState'
import { buildReaderGraph, type ReaderGraphNode } from '../../../../../shared/readerGraph'
import type { ReportPaper, ReportReaderResult } from '../../../../../shared/reportReader'
import { detailCopy } from '../../copy/detail'
import { itemCopy, itemOrigin, paperNumber } from '../../copy/common'

const copy = detailCopy.relations

export type RelationTarget =
  /** Another paper of the shown edition. */
  | { readonly kind: 'paper'; readonly arxivId: string }
  /** A paper that has a record on this computer. */
  | { readonly kind: 'work'; readonly key: WorkKey }
  | { readonly kind: 'project'; readonly id: string }
  | { readonly kind: 'original'; readonly arxivId: string }
  | { readonly kind: 'daily'; readonly date: string }

export interface Relation {
  readonly id: string
  readonly kind: keyof typeof copy.kinds
  readonly label: string
  readonly detail: string
  readonly side: 'left' | 'right'
  readonly open: RelationTarget | null
  /** Its local record could not be read, so only the original is certain. */
  readonly isUnread?: boolean
}

export interface Relations {
  readonly relations: readonly Relation[]
  /** Nothing but the shown edition itself is known. */
  readonly isEmpty: boolean
  /** The list has the largest number of entries, so there may be more. */
  readonly isCut: boolean
}

/** The largest number of nodes beside the paper itself, set by `buildReaderGraph`. */
export const MOST_NODES = 16

type Known = Pick<Relation, 'kind' | 'label' | 'detail' | 'open' | 'isUnread'>

function editionRelation({ kind, date, coverageStart, coverageEnd }: ReportReaderResult): Relation {
  const isWeekly = kind === 'weekly'
  return {
    id: 'edition:shown',
    kind,
    label:
      isWeekly && coverageStart && coverageEnd
        ? copy.period(coverageStart, coverageEnd)
        : copy.day(date),
    detail: isWeekly ? copy.detail.weeklyEdition : copy.detail.dailyEdition,
    side: 'right',
    open: null
  }
}

/** The names of the graph are cut for its own small labels; the identifiers have them complete. */
const nameIn = ({ id }: Pick<ReaderGraphNode, 'id'>): string => id.slice(id.indexOf(':') + 1)

/** What the library knows of the things that a report or a note names. */
export interface LocalFacts {
  /** The own projects of the user. Others are only written in the note. */
  readonly projects: readonly Project[]
  /** Papers with a record on this computer, by their number; the title can be unknown. */
  readonly works: ReadonlyMap<string, { readonly key: WorkKey; readonly title: string | null }>
  /** Papers of which nobody knows now whether they have one. */
  readonly unread: ReadonlySet<string>
  readonly dismissed: ReadonlySet<string>
}
const NO_FACTS: LocalFacts = {
  projects: [],
  works: new Map(),
  unread: new Set(),
  dismissed: new Set()
}

function relationOf(
  node: ReaderGraphNode,
  project: string | null,
  titles: ReadonlyMap<string, string>,
  own: ReadonlySet<string>,
  local: LocalFacts
): Known | null {
  switch (node.kind) {
    case 'edition': {
      const date = node.sourceDate!
      return {
        kind: 'daily',
        label: copy.day(date),
        detail: copy.detail.source,
        open: { kind: 'daily', date }
      }
    }
    case 'related-paper': {
      const arxivId = nameIn(node)
      const title = titles.get(arxivId)
      const work = local.works.get(arxivId)
      const detail = project === null ? copy.detail.recorded : copy.detail.sameProject(project)
      return {
        kind: 'paper',
        label: title ?? work?.title ?? paperNumber(arxivId),
        detail: local.dismissed.has(arxivId) ? copy.dismissed(detail) : detail,
        open:
          title !== undefined
            ? { kind: 'paper', arxivId }
            : work
              ? { kind: 'work', key: work.key }
              : { kind: 'original', arxivId },
        isUnread: title === undefined && !work && local.unread.has(arxivId)
      }
    }
    case 'project': {
      const name = nameIn(node)
      const id = own.has(name) ? local.projects.find((one) => one.name === name)?.id : undefined
      return {
        kind: 'project',
        label: name,
        detail: own.has(name) ? copy.detail.project : copy.detail.noteProject,
        open: id === undefined ? null : { kind: 'project', id }
      }
    }
    case 'note-link':
    case 'tag':
      return { kind: node.kind, label: nameIn(node), detail: copy.detail[node.kind], open: null }
    case 'paper':
      return null
  }
}

const ORDER = Object.keys({
  project: 0,
  paper: 0,
  other: 0,
  weekly: 0,
  daily: 0,
  'note-link': 0,
  tag: 0
} satisfies Record<Relation['kind'], 0>)

/**
 * What the records say about one paper: projects and papers on the left, editions, links and tags
 * on the right. None of it is a citation.
 */
export function relationsOf(input: {
  readonly result: ReportReaderResult
  readonly paper: ReportPaper
  readonly state: ReaderState
  readonly local?: LocalFacts
}): Relations {
  const { nodes, edges, emptyReason } = buildReaderGraph(input)
  const titles = new Map(input.result.papers.map(({ arxivId, title }) => [arxivId, title]))
  const mine = input.state.papers.find(({ arxivId }) => arxivId === input.paper.arxivId)
  const own = new Set(mine?.projects)
  const parents = new Map(edges.map(({ from, to }) => [to, from]))
  const found = nodes.flatMap((node): Relation[] => {
    const parent = parents.get(node.id) ?? ''
    const project = parent.startsWith('project:') ? nameIn({ id: parent }) : null
    const known = relationOf(node, project, titles, own, input.local ?? NO_FACTS)
    if (!known) return []
    const side = known.kind === 'project' || known.kind === 'paper' ? 'left' : 'right'
    return [{ id: node.id, side, ...known }]
  })
  const isDismissed = ({ id, kind }: Relation) =>
    kind === 'paper' && input.local?.dismissed.has(nameIn({ id })) === true
  const place = (one: Relation) => ORDER.indexOf(one.kind) + (isDismissed(one) ? 0.5 : 0)
  const relations = [editionRelation(input.result), ...found].sort(
    (one, other) => place(one) - place(other)
  )
  return { relations, isEmpty: emptyReason !== null, isCut: found.length >= MOST_NODES }
}

/** Papers that the report or its note names and that are not in the edition. */
export const outsidePapers = (
  relations: readonly Relation[],
  { papers }: ReportReaderResult
): readonly string[] => {
  const inside = new Set(papers.map(({ arxivId }) => arxivId))
  return relations.flatMap(({ id, kind }) => {
    const arxivId = nameIn({ id })
    return kind === 'paper' && !inside.has(arxivId) ? [arxivId] : []
  })
}

/** A work that a list of a project has named. */
export interface Peer {
  readonly entry: LibraryEntry
}

const entryLabel = ({ title, arxivId, source, itemKind }: LibraryEntry): string =>
  title?.text ??
  (arxivId
    ? paperNumber(arxivId)
    : source
      ? itemOrigin({ source }, itemKind, null)
      : itemCopy.unknownTitle)

/** What the library says about a work that no report shows. `peers` can have more than fits. */
export function workRelationsOf({
  projects,
  peers,
  works,
  editions
}: {
  /** The present projects of the work, with their present names. */
  readonly projects: readonly Project[]
  readonly peers: readonly Peer[]
  /** The present states. A list can be older than a change that was made since. */
  readonly works: ReadonlyMap<WorkKey, WorkState>
  /** The days of the daily reports of the present source. */
  readonly editions: readonly string[]
}): Relations {
  const present = peers.flatMap(({ entry }) => {
    const { projectIds, marks } = works.get(entry.state.key) ?? entry.state
    const project = projects.find(({ id }) => projectIds.includes(id))
    return project ? [{ entry, project: project.name, isDismissed: marks.dismissed }] : []
  })
  const sorted = present.sort((one, other) => Number(one.isDismissed) - Number(other.isDismissed))
  const relations: readonly Relation[] = [
    ...projects.map(({ id, name }): Relation => ({
      id: `project:${id}`,
      kind: 'project',
      label: name,
      detail: copy.detail.project,
      side: 'left',
      open: { kind: 'project', id }
    })),
    ...sorted.slice(0, MOST_NODES).map(({ entry, project, isDismissed }): Relation => {
      const detail = copy.detail.sameProject(project)
      const { key } = entry.state
      return {
        id: `work:${key}`,
        kind: entry.itemKind === 'paper' ? 'paper' : 'other',
        label: entryLabel(entry),
        detail: isDismissed ? copy.dismissed(detail) : detail,
        side: 'left',
        open: { kind: 'work', key }
      }
    }),
    ...editions.map((date): Relation => ({
      id: `edition:${date}`,
      kind: 'daily',
      label: copy.day(date),
      detail: copy.detail.dailyEdition,
      side: 'right',
      open: { kind: 'daily', date }
    }))
  ]
  return { relations, isEmpty: relations.length === 0, isCut: present.length >= MOST_NODES }
}
