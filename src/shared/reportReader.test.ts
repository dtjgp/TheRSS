import { describe, expect, it } from 'vitest'
import {
  reportExecutedAtSchema,
  isSafeReportRelativeDir,
  reportReaderQuerySchema,
  reportReaderResultSchema,
  reportWeeklyExportV1Schema,
  type ReportReaderResult
} from './reportReader'

const base: ReportReaderResult = {
  kind: 'daily',
  dates: ['2026-12-21', '2026-12-20'],
  date: '2026-12-21',
  status: 'completed',
  format: 'markdown',
  scanned: 10,
  selected: 1,
  papers: [{ arxivId: '2612.00001', title: 'T', priority: 'direct', reason: null, score: 8 }],
  body: '# Report',
  detail: 'Read the daily edition.'
}

describe('report reader query schema', () => {
  it('accepts the frozen query shape and normalizes the arXiv version', () => {
    expect(
      reportReaderQuerySchema.parse({
        kind: 'weekly',
        date: '2026-12-20',
        arxivId: '2612.00001v2',
        format: 'json',
        dailyDir: 'Literatures/Digests/ArXiv_Daily',
        weeklyDir: 'My Weekly',
        notesDir: 'Notes',
        linkNotes: false
      })
    ).toMatchObject({ arxivId: '2612.00001' })
    expect(reportReaderQuerySchema.parse({ kind: 'daily' })).toEqual({ kind: 'daily' })
  })

  it('keeps the internal daily-reference switch absent unless it is an explicit boolean', () => {
    const query = { kind: 'weekly', includeDailyReferences: true }
    expect(reportReaderQuerySchema.parse(query)).toEqual(query)
    expect(reportReaderQuerySchema.parse({ kind: 'weekly' })).not.toHaveProperty(
      'includeDailyReferences'
    )
    expect(
      reportReaderQuerySchema.safeParse({ ...query, includeDailyReferences: 'yes' }).success
    ).toBe(false)
  })

  it('rejects unknown keys, unsafe relative mappings, and malformed values', () => {
    const bad = [
      { kind: 'monthly' },
      { kind: 'daily', root: '/Users/x' },
      { kind: 'daily', notePath: 'Notes/x.md' },
      { kind: 'daily', date: '2026-13-01' },
      { kind: 'daily', arxivId: '../../etc' },
      { kind: 'daily', format: 'html' },
      { kind: 'daily', dailyDir: '' },
      { kind: 'daily', notesDir: 'a/../b' }
    ]
    for (const query of bad) expect(reportReaderQuerySchema.safeParse(query).success).toBe(false)
  })

  it('accepts only bounded, relative, non-hidden folder mappings', () => {
    for (const ok of ['Notes', 'Literatures/Notes', 'My Notes/2026', 'Ünïcode/目录']) {
      expect(isSafeReportRelativeDir(ok)).toBe(true)
    }
    for (const bad of [
      '',
      '/abs',
      'trailing/',
      'a//b',
      './a',
      'a/..',
      '.obsidian',
      'a\\b',
      'C:/x',
      'file:x',
      '~/x',
      ' padded',
      'a\u0000b',
      'a/'.repeat(9) + 'z',
      'x'.repeat(257)
    ]) {
      expect(isSafeReportRelativeDir(bad)).toBe(false)
    }
  })
})

describe('report reader result schema', () => {
  it('accepts a coherent result and rejects contradictory states', () => {
    expect(reportReaderResultSchema.parse(base)).toEqual(base)
    const contradictions: Array<Partial<ReportReaderResult>> = [
      { status: 'missing' },
      { status: 'invalid', body: '' },
      { status: 'no-results' },
      { status: 'completed', format: null },
      { status: 'completed', date: null },
      { selected: 2 },
      { dates: ['2026-12-20', '2026-12-21'] },
      { dates: ['2026-12-21', '2026-12-21'] },
      { date: '2026-12-22' },
      {
        papers: [
          { arxivId: '2612.00001', title: 'T', priority: 'direct', reason: null, score: 8 },
          { arxivId: '2612.00001', title: 'U', priority: 'weak', reason: null, score: null }
        ],
        selected: 2
      },
      { coverageStart: '2026-12-20', coverageEnd: '2026-12-14' },
      { coverageStart: '2026-12-14' },
      { executedAt: 'yesterday' },
      { note: { status: 'missing', arxivId: '2612.00001', body: 'leak', level: null } },
      { note: { status: 'available', arxivId: '2612.00009', body: 'x', level: 'L1' } }
    ]
    for (const change of contradictions) {
      expect(reportReaderResultSchema.safeParse({ ...base, ...change }).success).toBe(false)
    }
  })

  it('allows failed states with an empty projection and a weekly selection summary', () => {
    for (const status of ['missing', 'unavailable', 'invalid'] as const) {
      expect(
        reportReaderResultSchema.safeParse({
          ...base,
          status,
          scanned: null,
          selected: null,
          papers: [],
          body: ''
        }).success
      ).toBe(true)
    }
    expect(
      reportReaderResultSchema.safeParse({
        ...base,
        kind: 'weekly',
        selected: 20,
        coverageStart: '2026-12-14',
        coverageEnd: '2026-12-20',
        executedAt: '2026-12-21 07:30:00 Europe/Rome',
        note: {
          status: 'available',
          arxivId: '2612.00001',
          body: '# Note',
          level: 'L1',
          tags: ['a'],
          links: ['B']
        }
      }).success
    ).toBe(true)
  })

  it('keeps the weekly export strict', () => {
    const weekly = {
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: '2026-12-20',
      coverageStart: '2026-12-14',
      coverageEnd: '2026-12-20',
      runStatus: 'completed',
      selected: 1,
      scanned: null,
      papers: [
        {
          arxivId: '2612.00001',
          title: 'T',
          priority: 'direct',
          score: null,
          reason: null,
          sourceDate: null
        }
      ]
    }
    expect(reportWeeklyExportV1Schema.safeParse(weekly).success).toBe(true)
    expect(
      reportWeeklyExportV1Schema.safeParse({ ...weekly, runStatus: 'no-source' }).success
    ).toBe(false)
    expect(
      reportWeeklyExportV1Schema.safeParse({
        ...weekly,
        papers: [weekly.papers[0], weekly.papers[0]]
      }).success
    ).toBe(false)
  })
})

describe('recorded execution time', () => {
  it('keeps every supported legal form', () => {
    for (const value of [
      '2026-12-21',
      '2026-12-21 07:30',
      '2026-12-21T07:30Z',
      '2026-12-21T23:59:59.123456Z',
      '2026-12-21T00:00:00+0100',
      '2026-12-21T07:30:00+14:00',
      '2026-12-21T07:30:00-12:00',
      '2026-12-21T07:30:00+05:45',
      '2026-12-21 07:30:00 Europe/Rome',
      '2028-02-29T07:30:00Z'
    ])
      expect({ value, ok: reportExecutedAtSchema.safeParse(value).success }).toEqual({
        value,
        ok: true
      })
  })

  it('rejects impossible clock times and offsets', () => {
    for (const value of [
      '2026-12-21T25:61:99+29:90',
      '2026-12-21T24:00:00Z',
      '2026-12-21T07:60Z',
      '2026-12-21T07:30:60Z',
      '2026-12-21T07:30:00+14:01',
      '2026-12-21T07:30:00+15:00',
      '2026-12-21T07:30:00-12:30',
      '2026-12-21T07:30:00-13:00',
      '2026-12-21T07:30:00+0160',
      '2026-02-29T07:30:00Z'
    ])
      expect({ value, ok: reportExecutedAtSchema.safeParse(value).success }).toEqual({
        value,
        ok: false
      })
  })
})
