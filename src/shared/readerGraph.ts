import type { ReaderState } from './readerState'
import type { ReportNote, ReportPaper, ReportReaderResult } from './reportReader'
import {
  estimateLabelWidth,
  graphNodeDisplayLabel,
  zhNoteBadge,
  ZH_PRIORITY_LABELS
} from './readerDisplay'

export type ReaderGraphNodeKind =
  'paper' | 'related-paper' | 'edition' | 'project' | 'note-link' | 'tag'

export interface ReaderGraphNode {
  readonly id: string
  readonly kind: ReaderGraphNodeKind
  readonly label: string
  readonly subtitle: string
  readonly source: string
  readonly explanation: string
  readonly role?: 'center' | 'hub' | 'satellite'
  readonly tone?: 'violet' | 'teal'
  readonly parentId?: string
  /** If set, selecting "Open paper" switches to this arXiv ID in the edition (or arXiv URL). */
  readonly arxivId?: string
  /** True when the related paper is present in the currently loaded edition. */
  readonly inCurrentEdition?: boolean
  /** If set, selecting "Open daily edition" loads this daily date for the paper. */
  readonly sourceDate?: string
  readonly x: number
  readonly y: number
}

export interface ReaderGraphEdge {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly relation: string
  readonly source: string
}

export interface ReaderGraph {
  readonly centerId: string
  readonly nodes: readonly ReaderGraphNode[]
  readonly edges: readonly ReaderGraphEdge[]
  readonly emptyReason: string | null
  readonly noteBoundary: string
}

const MAX_SECONDARY_NODES = 16
const CENTER_X = 440
const CENTER_Y = 184
// Left wing coordinates from the approved reference; the right wing mirrors them.
const WING_OUTER_X = 204
const WING_ROW_X = [226, 204, 230] as const
const UPPER_ROW_OFFSETS = [-52, -4, 44] as const
const LOWER_ROW_OFFSETS = [-44, 2, 48] as const
// A hub label is drawn at y+27..y+41. Up to this width (in Latin characters) it ends before the
// lowest satellite; a wider label needs the full row step below the hub.
const MAX_CLEAR_HUB_LABEL = 13
const WING_ROW_STEP = 52
const WING_MIN_Y = 28
const WING_MAX_Y = 340

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

const HUB_ANCHORS: readonly {
  readonly x: number
  readonly y: number
  readonly tone: 'teal' | 'violet'
}[] = [
  { x: 287, y: 112, tone: 'teal' },
  { x: 593, y: 112, tone: 'teal' },
  { x: 287, y: 256, tone: 'violet' },
  { x: 593, y: 256, tone: 'violet' }
]

function positionNodes(
  nodes: Omit<ReaderGraphNode, 'x' | 'y'>[],
  edges: readonly ReaderGraphEdge[],
  centerId: string
): ReaderGraphNode[] {
  const parentById = new Map<string, string>()
  for (const edge of edges) parentById.set(edge.to, edge.from)

  const direct = nodes.filter(
    (node) => node.id !== centerId && parentById.get(node.id) === centerId
  )
  const nested = nodes.filter(
    (node) => node.id !== centerId && parentById.get(node.id) !== centerId
  )

  // Promote up to 4 direct children to Demo-style quadrant hubs; overflow direct children become
  // outer-wing satellites anchored visually around the 4 quadrants so labels never collide.
  const hubs = direct.slice(0, 4)
  const overflowDirect = direct.slice(4)

  const coords = new Map<
    string,
    {
      x: number
      y: number
      role: 'center' | 'hub' | 'satellite'
      tone: 'teal' | 'violet'
      parentId?: string
    }
  >()
  coords.set(centerId, { x: CENTER_X, y: CENTER_Y, role: 'center', tone: 'violet' })

  hubs.forEach((hub, idx) => {
    const anchor = HUB_ANCHORS[idx] ?? HUB_ANCHORS[0]!
    coords.set(hub.id, { x: anchor.x, y: anchor.y, role: 'hub', tone: anchor.tone })
  })

  // Group satellites (explicit nested children + overflow direct nodes) by their anchor hub.
  const satGroups = new Map<string, Omit<ReaderGraphNode, 'x' | 'y'>[]>()
  for (const child of nested) {
    const parent = parentById.get(child.id) ?? hubs[0]?.id ?? centerId
    const targetHub = coords.get(parent)?.role === 'hub' ? parent : (hubs[0]?.id ?? centerId)
    const list = satGroups.get(targetHub) ?? []
    list.push(child)
    satGroups.set(targetHub, list)
  }
  overflowDirect.forEach((extra, idx) => {
    const targetHub = hubs[idx % Math.max(1, hubs.length)]?.id ?? centerId
    const list = satGroups.get(targetHub) ?? []
    list.push(extra)
    satGroups.set(targetHub, list)
  })

  for (const isLeft of [true, false]) {
    const wing = hubs.flatMap((hub) => {
      const hubPos = coords.get(hub.id)!
      return hubPos.x < CENTER_X === isLeft
        ? [{ hubId: hub.id, hubPos, sats: satGroups.get(hub.id) ?? [] }]
        : []
    })
    const mirrorX = (leftX: number) => (isLeft ? leftX : CENTER_X * 2 - leftX)
    // A crowded wing becomes one evenly spaced column so its rows cannot run into the other hub's.
    const isCrowded = wing.some(({ sats }) => sats.length > 3)
    const rowCount = wing.reduce((sum, { sats }) => sum + sats.length, 0)
    const step = Math.min(WING_ROW_STEP, (WING_MAX_Y - WING_MIN_Y) / Math.max(1, rowCount - 1))
    const span = step * (rowCount - 1)
    const anchorY =
      wing.reduce((sum, { hubPos, sats }) => sum + hubPos.y * sats.length, 0) /
      Math.max(1, rowCount)
    const startY = Math.max(WING_MIN_Y, Math.min(WING_MAX_Y - span, anchorY - span / 2))
    let row = 0
    for (const { hubId, hubPos, sats } of wing) {
      const hub = hubs.find((node) => node.id === hubId)!
      const hasWideLabel = estimateLabelWidth(graphNodeDisplayLabel(hub)) > MAX_CLEAR_HUB_LABEL
      const rowOffsets = hubPos.y < CENTER_Y ? UPPER_ROW_OFFSETS : LOWER_ROW_OFFSETS
      sats.forEach((sat, idx) => {
        let x = WING_OUTER_X
        let y = hubPos.y + (idx - (sats.length - 1) / 2) * WING_ROW_STEP
        if (isCrowded) {
          y = startY + step * row
        } else if (sats.length === 3) {
          x = WING_ROW_X[idx]!
          // Only the lowest row can touch a wide hub label, so only that row moves down.
          y = hubPos.y + (idx === 2 && hasWideLabel ? WING_ROW_STEP : rowOffsets[idx]!)
        }
        row += 1
        coords.set(sat.id, {
          x: mirrorX(x),
          y: Math.round(y),
          role: 'satellite',
          tone: hubPos.tone,
          parentId: hubId
        })
      })
    }
  }

  return nodes.map((node) => {
    const pos = coords.get(node.id) ?? {
      x: CENTER_X,
      y: CENTER_Y,
      role: 'hub' as const,
      tone: 'violet' as const
    }
    return {
      ...node,
      role: pos.role,
      tone: pos.tone,
      ...(pos.parentId ? { parentId: pos.parentId } : {}),
      x: pos.x,
      y: pos.y
    }
  })
}

/**
 * Build a deterministic, evidence-backed research association graph for one selected paper.
 * Only explicit IDs, edition source dates, verified note links/tags/projects, and local SQLite
 * project links are included. Similarity is never inferred as a citation or finding.
 */
export function buildReaderGraph(input: {
  readonly result: ReportReaderResult
  readonly paper: ReportPaper
  readonly state: ReaderState
}): ReaderGraph {
  const { result, paper, state } = input
  const note: ReportNote | undefined =
    result.note?.arxivId === paper.arxivId ? result.note : undefined
  const verifiedNote = note?.status === 'available' ? note : null
  const paperState = state.papers.find((entry) => entry.arxivId === paper.arxivId)
  const editionById = new Map(result.papers.map((entry) => [entry.arxivId, entry]))
  const centerId = `paper:${paper.arxivId}`

  const rawNodes: Omit<ReaderGraphNode, 'x' | 'y'>[] = []
  const edges: ReaderGraphEdge[] = []
  const seenIds = new Set<string>([centerId])

  const addNode = (
    node: Omit<ReaderGraphNode, 'x' | 'y'>,
    relation: string,
    edgeSource: string
  ): boolean => {
    if (seenIds.has(node.id)) return false
    if (rawNodes.length >= MAX_SECONDARY_NODES + 1) return false
    seenIds.add(node.id)
    rawNodes.push(node)
    edges.push({
      id: `${centerId}->${node.id}`,
      from: centerId,
      to: node.id,
      relation,
      source: edgeSource
    })
    return true
  }

  const centerParts = [
    `arXiv:${paper.arxivId}`,
    ZH_PRIORITY_LABELS[paper.priority],
    paper.score !== null ? `${paper.score}/10` : null,
    paperState?.read ? '已读' : '未读',
    paperState?.bookmarked ? '已收藏' : null,
    zhNoteBadge(note).label
  ].filter(Boolean)

  rawNodes.push({
    id: centerId,
    kind: 'paper',
    label: truncate(paper.title, 44),
    subtitle: `arXiv:${paper.arxivId}`,
    source: `${result.kind === 'weekly' ? '周报' : '日报'} ${result.date ?? '（无日期）'}`,
    explanation: `${centerParts.join(' · ')}。${paper.reason ? `推荐理由：${paper.reason}` : ''}`,
    arxivId: paper.arxivId,
    inCurrentEdition: true
  })

  // 1. Related daily edition of a weekly entry (can be older than the latest 10 daily editions). The
  // date may be stated or inferred from the only matching daily, so the wording stays neutral.
  if (result.kind === 'weekly' && paper.sourceDate) {
    addNode(
      {
        id: `edition:daily:${paper.sourceDate}`,
        kind: 'edition',
        label: `日报 ${paper.sourceDate}`,
        subtitle: '来源日报',
        source: '关联日报',
        explanation: `可打开关联的 ${paper.sourceDate} 日报查看原始语境，再用「返回」回到这里。`,
        arxivId: paper.arxivId,
        sourceDate: paper.sourceDate
      },
      '关联日报',
      '关联日报'
    )
  }

  // 2. Explicit related arXiv IDs from the edition entry and verified note.
  const explicitRelated = new Map<string, string[]>()
  for (const id of paper.related ?? []) {
    if (id !== paper.arxivId) explicitRelated.set(id, ['本期条目'])
  }
  for (const id of verifiedNote?.related ?? []) {
    if (id !== paper.arxivId) {
      const existing = explicitRelated.get(id) ?? []
      if (!existing.includes('已验证笔记')) existing.push('已验证笔记')
      explicitRelated.set(id, existing)
    }
  }
  for (const [targetId, origins] of explicitRelated) {
    const inEdition = editionById.get(targetId)
    const originText = origins.join(' + ')
    addNode(
      {
        id: `paper:${targetId}`,
        kind: 'related-paper',
        label: inEdition ? truncate(inEdition.title, 36) : `arXiv:${targetId}`,
        subtitle: inEdition ? `arXiv:${targetId} · 本期论文` : `arXiv:${targetId}`,
        source: originText,
        explanation: inEdition
          ? `${originText}通过 arXiv 编号（${targetId}）明确关联此论文，它也在本期中（${ZH_PRIORITY_LABELS[inEdition.priority]}）。仅为记录的链接，引用前请核对原文。`
          : `${originText}通过 arXiv 编号（${targetId}）明确关联此论文，但它不在当前这一期。可在 arXiv 打开原始记录核对。`,
        arxivId: targetId,
        inCurrentEdition: Boolean(inEdition)
      },
      '明确的 arXiv 链接',
      originText
    )
  }

  // 3. Projects from verified note frontmatter and local SQLite ReaderState, plus shared-project papers.
  const projectOrigins = new Map<string, Set<string>>()
  for (const name of verifiedNote?.projects ?? []) {
    const set = projectOrigins.get(name) ?? new Set()
    set.add('已验证笔记的元数据')
    projectOrigins.set(name, set)
  }
  for (const name of paperState?.projects ?? []) {
    const set = projectOrigins.get(name) ?? new Set()
    set.add('本地项目关联')
    projectOrigins.set(name, set)
  }

  for (const [projectName, origins] of projectOrigins) {
    const coLinkedIds = state.papers
      .filter((entry) => entry.arxivId !== paper.arxivId && entry.projects.includes(projectName))
      .map((entry) => entry.arxivId)
    const originLabel = [...origins].join(' + ')
    const sharedDetail = coLinkedIds.length
      ? `在你为此来源本地保存的项目关联中，另有 ${coLinkedIds.length} 篇论文属于该项目（${coLinkedIds.slice(0, 4).join('、')}${coLinkedIds.length > 4 ? ' 等' : ''}）。`
      : '在你为此来源本地保存的项目关联中，暂无其他论文属于该项目。'
    const projectNodeId = `project:${projectName}`
    addNode(
      {
        id: projectNodeId,
        kind: 'project',
        label: truncate(projectName, 30),
        subtitle: coLinkedIds.length ? `项目 · 另有 ${coLinkedIds.length} 篇` : '项目',
        source: originLabel,
        explanation: `「${projectName}」是${originLabel}中明确记录的项目归类。${sharedDetail}同属一个项目只是整理信息，不是经过验证的引用。`
      },
      '项目关联',
      originLabel
    )
    for (const coId of coLinkedIds) {
      const peer = editionById.get(coId)
      if (!peer) continue
      const peerNodeId = `paper:${coId}`
      if (!seenIds.has(peerNodeId) && rawNodes.length < MAX_SECONDARY_NODES + 1) {
        seenIds.add(peerNodeId)
        rawNodes.push({
          id: peerNodeId,
          kind: 'related-paper',
          label: truncate(peer.title, 36),
          subtitle: `arXiv:${coId} · 同一项目`,
          source: `共同项目：${projectName}`,
          explanation: `与当前论文同属本地项目「${projectName}」。这只是整理上的关联，不是经过验证的引用。`,
          arxivId: coId,
          inCurrentEdition: true
        })
        edges.push({
          id: `${projectNodeId}->${peerNodeId}`,
          from: projectNodeId,
          to: peerNodeId,
          relation: `共同项目（${truncate(projectName, 18)}）`,
          source: '本地项目关联'
        })
      }
    }
  }

  // 4. Explicit wiki-links from verified note.
  for (const linkName of verifiedNote?.links ?? []) {
    addNode(
      {
        id: `link:${linkName}`,
        kind: 'note-link',
        label: truncate(linkName, 32),
        subtitle: '笔记双链',
        source: verifiedNote?.level ? `已验证的 ${verifiedNote.level} 笔记` : '已验证笔记',
        explanation: `arXiv:${paper.arxivId} 的已验证笔记中明确写有 [[${linkName}]] 链接。`
      },
      '笔记双链',
      '已验证笔记'
    )
  }

  // 5. Explicit tags from verified note frontmatter.
  for (const tag of verifiedNote?.tags ?? []) {
    addNode(
      {
        id: `tag:${tag}`,
        kind: 'tag',
        label: `#${truncate(tag, 28)}`,
        subtitle: '笔记标签',
        source: '已验证笔记的元数据',
        explanation: `已验证笔记的元数据中明确记录了标签「${tag}」。`
      },
      '笔记标签',
      '已验证笔记的元数据'
    )
  }

  const dateSource = rawNodes.some((node) => node.kind === 'edition') ? '关联日报日期、' : ''
  const noteBoundary = verifiedNote
    ? `已载入 arXiv:${paper.arxivId} 的${verifiedNote.level ? `已验证的 ${verifiedNote.level} 笔记` : '已验证笔记'}。连线只来自${dateSource}明确的论文编号、笔记双链、标签和项目关联。`
    : `${
        note
          ? `笔记状态：${zhNoteBadge(note).label}（${note.detail ?? '无详细说明'}），已略去来自笔记的链接、标签和项目。`
          : '此论文未载入已验证笔记。'
      }连线只来自${dateSource}本期条目中的论文编号和本地项目关联。`

  const emptyReason =
    rawNodes.length <= 1
      ? '此论文没有记录明确的研究链接、关联日报、笔记双链、标签或项目关联。TheRSS 不会编造引用或相似关系。'
      : null

  return {
    centerId,
    nodes: positionNodes(rawNodes, edges, centerId),
    edges,
    emptyReason,
    noteBoundary
  }
}
