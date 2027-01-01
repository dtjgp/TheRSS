import { describe, expect, it } from 'vitest'
import { graphNodeDisplayLabel } from './readerDisplay'
import { buildReaderGraph, type ReaderGraph } from './readerGraph'
import type { ReaderState } from './readerState'
import type { ReportReaderResult } from './reportReader'

const baseWeeklyResult: ReportReaderResult = {
  kind: 'weekly',
  dates: ['2026-12-20'],
  date: '2026-12-20',
  status: 'completed',
  format: 'json-v1',
  scanned: 100,
  selected: 2,
  coverageStart: '2026-12-14',
  coverageEnd: '2026-12-20',
  executedAt: '2026-12-21T07:00:00Z',
  papers: [
    {
      arxivId: '2601.00001',
      title: 'Sparse KV Compression',
      priority: 'direct',
      reason: 'Directly targets KV memory budget.',
      score: 9,
      sourceDate: '2026-11-05',
      related: ['2601.00002']
    },
    {
      arxivId: '2601.00002',
      title: 'Quantized Attention Kernels',
      priority: 'adjacent',
      reason: 'Adjacent quantization baseline.',
      score: 7
    }
  ],
  body: '',
  detail: 'Read weekly edition.',
  note: {
    status: 'available',
    arxivId: '2601.00001',
    body: '# Sparse KV Compression\n\nBody text.',
    level: 'L1',
    tags: ['kv-cache', 'quantization'],
    projects: ['PILOT'],
    related: ['2601.00003'],
    links: ['Neighbour_Note'],
    detail: 'Verified.'
  }
}

/** Conservative label and circle boxes in the 880x368 drawing space, as both renderers draw them. */
function drawnBoxes(graph: ReaderGraph) {
  const textWidth = (text: string) =>
    [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e80 ? 12 : 7), 0)
  return graph.nodes.flatMap((node) => {
    // The center title is 14.5px bold; the other labels are 11.5px to 12.5px.
    const width = textWidth(graphNodeDisplayLabel(node)) * (node.role === 'center' ? 1.3 : 1)
    const radius = node.role === 'center' ? 25 : node.role === 'hub' ? 20 : 8.5
    const circle = {
      id: node.id,
      left: node.x - radius,
      right: node.x + radius,
      top: node.y - radius,
      bottom: node.y + radius
    }
    if (node.role === 'satellite') {
      const left = node.x < 440 ? node.x - 13 - width : node.x + 13
      const label = { left, right: left + width, top: node.y - 7, bottom: node.y + 8 }
      return [circle, { id: node.id, ...label }]
    }
    const baseline = node.y + (node.role === 'center' ? 46 : 38)
    const label = { left: node.x - width / 2, right: node.x + width / 2 }
    return [circle, { id: node.id, ...label, top: baseline - 11, bottom: baseline + 3 }]
  })
}

function expectNoCollisions(graph: ReaderGraph) {
  const satellites = graph.nodes.filter((n) => n.role === 'satellite')
  expect(new Set(satellites.map(({ x, y }) => `${x},${y}`)).size).toBe(satellites.length)
  for (const node of satellites) {
    expect(node.y, node.id).toBeGreaterThanOrEqual(24)
    expect(node.y, node.id).toBeLessThanOrEqual(344)
  }
  const boxes = drawnBoxes(graph)
  for (const box of boxes) {
    expect(box.left, box.id).toBeGreaterThanOrEqual(0)
    expect(box.right, box.id).toBeLessThanOrEqual(880)
    expect(box.top, box.id).toBeGreaterThanOrEqual(0)
    expect(box.bottom, box.id).toBeLessThanOrEqual(368)
  }
  const overlaps = boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter(
        (b) =>
          a.id !== b.id &&
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom
      )
      .map((b) => `${a.id} / ${b.id}`)
  )
  expect(overlaps).toEqual([])
}

describe('buildReaderGraph', () => {
  it('builds deterministic evidence-backed nodes for sourceDate, explicit IDs, projects, links, and tags', () => {
    const state: ReaderState = {
      papers: [
        {
          arxivId: '2601.00001',
          bookmarked: true,
          read: true,
          projects: ['PILOT', 'DemoBench'],
          notes: ['Check ablation table']
        },
        {
          arxivId: '2601.00002',
          bookmarked: false,
          read: false,
          projects: ['DemoBench'],
          notes: []
        }
      ]
    }
    const graph = buildReaderGraph({
      result: baseWeeklyResult,
      paper: baseWeeklyResult.papers[0]!,
      state
    })

    expect(graph.centerId).toBe('paper:2601.00001')
    expect(graph.emptyReason).toBeNull()
    expect(graph.nodes.map((n) => n.id)).toContain('edition:daily:2026-11-05')
    expect(graph.nodes.map((n) => n.id)).toContain('paper:2601.00002')
    expect(graph.nodes.map((n) => n.id)).toContain('paper:2601.00003')
    expect(graph.nodes.map((n) => n.id)).toContain('project:PILOT')
    expect(graph.nodes.map((n) => n.id)).toContain('project:DemoBench')
    expect(graph.nodes.map((n) => n.id)).toContain('link:Neighbour_Note')
    expect(graph.nodes.map((n) => n.id)).toContain('tag:kv-cache')

    const inEdition = graph.nodes.find((n) => n.id === 'paper:2601.00002')
    expect(inEdition?.inCurrentEdition).toBe(true)
    const external = graph.nodes.find((n) => n.id === 'paper:2601.00003')
    expect(external?.inCurrentEdition).toBe(false)
    const editionNode = graph.nodes.find((n) => n.id === 'edition:daily:2026-11-05')
    expect(editionNode?.sourceDate).toBe('2026-11-05')
    expect(graph.noteBoundary).toContain('已验证的 L1 笔记')
    expect(graph.noteBoundary).toContain('关联日报日期')
    expect(graph.nodes.find((n) => n.id === 'project:DemoBench')?.explanation).toContain(
      '本地保存的项目关联中，另有 1 篇论文属于该项目（2601.00002）'
    )
    expect(graph.nodes.find((n) => n.id === 'project:PILOT')?.explanation).toContain(
      '本地保存的项目关联中，暂无其他论文'
    )
    expect(editionNode?.label).toBe('日报 2026-11-05')
    expect(inEdition?.explanation).toContain('2601.00002')
    expect(inEdition?.explanation).toContain('仅为记录的链接')
    for (const node of graph.nodes) expect(node.explanation).toMatch(/[\u4e00-\u9fff]/u)

    const undated = buildReaderGraph({
      result: baseWeeklyResult,
      paper: { ...baseWeeklyResult.papers[0]!, sourceDate: undefined },
      state
    })
    expect(undated.nodes.some((n) => n.kind === 'edition')).toBe(false)
    expect(undated.noteBoundary).not.toContain('关联日报日期')
  })

  it('places satellites on the reference wings without overlaps or clipped rows', () => {
    const tags = (count: number, prefix = 'tag') =>
      Array.from({ length: count }, (_, i) => `${prefix}-${i}`)
    const build = (count: number, prefix?: string) =>
      buildReaderGraph({
        result: {
          ...baseWeeklyResult,
          kind: 'daily',
          note: {
            ...baseWeeklyResult.note!,
            projects: [],
            related: [],
            links: [],
            tags: tags(count, prefix)
          }
        },
        paper: { ...baseWeeklyResult.papers[0]!, sourceDate: undefined, related: [] },
        state: { papers: [] }
      })
    const wings = (graph: ReaderGraph) =>
      graph.nodes
        .filter((n) => n.role === 'hub')
        .map((hub) => ({
          hub: [hub.x, hub.y],
          satellites: graph.nodes
            .filter((n) => n.role === 'satellite' && n.parentId === hub.id)
            .map(({ x, y }) => [x, y])
        }))

    expect(wings(build(5))[0]).toEqual({ hub: [287, 112], satellites: [[204, 112]] })
    // Short hub labels keep the exact satellite coordinates that the reference draws.
    expect(wings(build(16))).toEqual([
      {
        hub: [287, 112],
        satellites: [
          [226, 60],
          [204, 108],
          [230, 156]
        ]
      },
      {
        hub: [593, 112],
        satellites: [
          [654, 60],
          [676, 108],
          [650, 156]
        ]
      },
      {
        hub: [287, 256],
        satellites: [
          [226, 212],
          [204, 258],
          [230, 304]
        ]
      },
      {
        hub: [593, 256],
        satellites: [
          [654, 212],
          [676, 258],
          [650, 304]
        ]
      }
    ])
    expectNoCollisions(build(16))

    // A long hub label would touch the lower satellite, so only that row moves down.
    const longLabels = build(16, 'a-very-long-research-tag')
    expect(wings(longLabels)[0]!.satellites).toEqual([
      [226, 60],
      [204, 108],
      [230, 164]
    ])
    // Both sides of the width threshold: `#abcdefghij-0` is 13 wide and `#abcdefghijk-0` is 14 wide.
    const atLimit = build(16, 'abcdefghij')
    const pastLimit = build(16, 'abcdefghijk')
    expect(wings(atLimit)[0]!.satellites[2]).toEqual([230, 156])
    expect(wings(pastLimit)[0]!.satellites[2]).toEqual([230, 164])
    expectNoCollisions(atLimit)
    expectNoCollisions(pastLimit)
    for (const count of [5, 6, 9, 10, 12, 14]) {
      expectNoCollisions(build(count))
      expectNoCollisions(build(count, 'a-very-long-research-tag'))
    }
    expectNoCollisions(longLabels)
  })

  it('keeps every node and label box apart when one project links the whole edition', () => {
    const papers = Array.from({ length: 16 }, (_, i) => ({
      arxivId: `2601.${String(i + 1).padStart(5, '0')}`,
      title:
        i % 2 ? `面向端侧设备的键值缓存混合精度压缩方法第${i}号` : `Long Paper Title Number ${i}`,
      priority: 'direct' as const,
      reason: null,
      score: null
    }))
    const graph = buildReaderGraph({
      result: { ...baseWeeklyResult, kind: 'daily', papers, note: undefined },
      paper: papers[0]!,
      state: {
        papers: papers.map(({ arxivId }) => ({
          arxivId,
          bookmarked: false,
          read: false,
          projects: ['PILOT'],
          notes: []
        }))
      }
    })
    expect(graph.nodes.filter((n) => n.role === 'satellite').length).toBeGreaterThan(10)
    expectNoCollisions(graph)
  })

  it('keeps a long current-paper title clear of the hubs at its estimated width', () => {
    for (const [title, drawn] of [
      ['VeryLongMethodName-V2-Edge12: A Subtitle', 'VeryLongMethodName-V2-Edge12'],
      ['WideLatinTitleWithoutAnyColonInsideIt', 'WideLatinTitleWithoutAnyC…'],
      ['面向端侧设备的键值缓存混合精度压缩与调度方法', '面向端侧设备的键值缓存混合精度…']
    ] as const) {
      const graph = buildReaderGraph({
        result: baseWeeklyResult,
        paper: { ...baseWeeklyResult.papers[0]!, title },
        state: { papers: [] }
      })
      expect(graphNodeDisplayLabel(graph.nodes[0]!)).toBe(drawn)
      expectNoCollisions(graph)
    }
  })

  it('connects a co-linked paper through a shared local project when not directly linked', () => {
    const result: ReportReaderResult = {
      ...baseWeeklyResult,
      kind: 'daily',
      coverageStart: undefined,
      coverageEnd: undefined,
      executedAt: undefined,
      papers: [
        { arxivId: '2601.00001', title: 'Paper A', priority: 'direct', reason: null, score: 8 },
        { arxivId: '2601.00002', title: 'Paper B', priority: 'adjacent', reason: null, score: 6 }
      ],
      note: {
        status: 'missing',
        arxivId: '2601.00001',
        body: '',
        level: null,
        detail: 'No note found.'
      }
    }
    const state: ReaderState = {
      papers: [
        {
          arxivId: '2601.00001',
          bookmarked: false,
          read: false,
          projects: ['SharedProj'],
          notes: []
        },
        {
          arxivId: '2601.00002',
          bookmarked: false,
          read: false,
          projects: ['SharedProj'],
          notes: []
        }
      ]
    }
    const graph = buildReaderGraph({ result, paper: result.papers[0]!, state })
    expect(graph.nodes.some((n) => n.id === 'project:SharedProj')).toBe(true)
    expect(graph.nodes.some((n) => n.id === 'paper:2601.00002')).toBe(true)
    expect(
      graph.edges.some((e) => e.from === 'project:SharedProj' && e.to === 'paper:2601.00002')
    ).toBe(true)
    expect(graph.noteBoundary).toContain('仅摘要元数据（无 L1）')
    expect(graph.noteBoundary).toContain('No note found.')
  })

  it('explains honestly when no explicit links, tags, or projects exist', () => {
    const result: ReportReaderResult = {
      kind: 'daily',
      dates: ['2026-12-20'],
      date: '2026-12-20',
      status: 'completed',
      format: 'markdown',
      scanned: 10,
      selected: 1,
      papers: [
        {
          arxivId: '2601.00009',
          title: 'Standalone Paper',
          priority: 'weak',
          reason: null,
          score: null
        }
      ],
      body: '',
      detail: 'Read daily.'
    }
    const graph = buildReaderGraph({ result, paper: result.papers[0]!, state: { papers: [] } })
    expect(graph.nodes).toHaveLength(1)
    expect(graph.edges).toHaveLength(0)
    expect(graph.emptyReason).toContain('不会编造引用')
  })
})
