import { describe, expect, it } from 'vitest'
import {
  formatZhDayNum,
  formatZhFullDate,
  formatZhMonth,
  formatZhMonthDay,
  formatZhTimestamp,
  graphNodeDisplayLabel,
  paperShortName,
  parseReaderNote,
  selectVisibleDateStrip,
  zhNoteBadge
} from './readerDisplay'

describe('readerDisplay Chinese formatting and truthful projection', () => {
  it('formats ISO calendar dates deterministically in UTC and handles missing/malformed dates', () => {
    expect(formatZhMonth('2026-12-21')).toBe('2026年12月')
    expect(formatZhMonthDay('2026-12-21')).toBe('12月21日')
    expect(formatZhFullDate('2026-12-21')).toBe('2026年12月21日')
    expect(formatZhDayNum('2026-12-21')).toBe('21')

    expect(formatZhMonth(null)).toBe('无日期')
    expect(formatZhMonth(undefined)).toBe('无日期')
    expect(formatZhMonthDay(null)).toBe('—')
    expect(formatZhFullDate(undefined)).toBe('—')
    expect(formatZhDayNum('bad')).toBe('bad')
  })

  it('selects up to 5 real available dates chronologically around the active date', () => {
    const dates = [
      '2026-12-22',
      '2026-12-21',
      '2026-12-20',
      '2026-12-19',
      '2026-12-18',
      '2026-12-17'
    ]
    expect(selectVisibleDateStrip(dates, '2026-12-21')).toEqual([
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22'
    ])
    expect(selectVisibleDateStrip(dates, '2026-12-22')).toEqual([
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22'
    ])
    expect(selectVisibleDateStrip(dates, '2026-12-17')).toEqual([
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21'
    ])
    expect(selectVisibleDateStrip(['2026-12-20', '2026-12-18'], '2026-12-20')).toEqual([
      '2026-12-18',
      '2026-12-20'
    ])
    expect(selectVisibleDateStrip([], '')).toEqual([])
  })

  it('maps real note statuses and paper names without fabricating claims', () => {
    expect(zhNoteBadge(undefined)).toEqual({ label: '未检查笔记', tone: 'neutral' })
    expect(
      zhNoteBadge({ status: 'available', arxivId: '2601.00001', body: 'ok', level: 'L1' })
    ).toEqual({ label: 'L1 完整笔记可用', tone: 'accent' })
    expect(
      zhNoteBadge({ status: 'mismatch', arxivId: '2601.00001', body: '', level: null })
    ).toEqual({ label: '笔记身份不匹配', tone: 'danger' })
    expect(
      zhNoteBadge({ status: 'missing', arxivId: '2601.00001', body: '', level: null })
    ).toEqual({ label: '仅摘要元数据（无 L1）', tone: 'neutral' })

    expect(paperShortName('ExampleKV: Synthetic Title About Caches', '2601.00001')).toBe(
      'ExampleKV'
    )
    expect(
      paperShortName('A Very Long Title Without Any Colon That Exceeds Short Cap', '2601.00001')
    ).toMatch(/…$/u)
  })

  it('shortens graph labels to paper names and marks every truncation', () => {
    expect(
      graphNodeDisplayLabel({
        kind: 'related-paper',
        label: 'Demo-Codec: Synthetic Title About C…',
        arxivId: '2601.00002'
      })
    ).toBe('Demo-Codec')
    expect(graphNodeDisplayLabel({ kind: 'project', label: 'KV Cache' })).toBe('KV Cache')
    expect(graphNodeDisplayLabel({ kind: 'tag', label: '#a-very-long-tag-name' }, 12)).toBe(
      '#a-very-lon…'
    )
    expect(graphNodeDisplayLabel({ kind: 'related-paper', label: 'arXiv:2601.00003' })).toBe(
      'arXiv:2601.00003'
    )
  })

  it('cuts graph labels by estimated width at the exact Latin, Chinese and mixed limits', () => {
    const label = (text: string) => graphNodeDisplayLabel({ kind: 'tag', label: text })
    expect(label('a'.repeat(20))).toBe('a'.repeat(20))
    expect(label('a'.repeat(21))).toBe(`${'a'.repeat(19)}…`)
    expect(label('压'.repeat(11))).toBe('压'.repeat(11))
    expect(label('压'.repeat(12))).toBe(`${'压'.repeat(10)}…`)
    expect(label(`KV${'压'.repeat(10)}`)).toBe(`KV${'压'.repeat(10)}`)
    expect(label(`KV${'压'.repeat(11)}`)).toBe(`KV${'压'.repeat(9)}…`)
  })

  it('reads only known note categories and keeps other bracketed text in the note', () => {
    expect(parseReaderNote('[方法] 核对公式\n核对表格')).toEqual({
      category: '方法',
      text: '核对公式\n核对表格'
    })
    expect(parseReaderNote('[Demo-Codec] 显式关联')).toEqual({
      category: null,
      text: '[Demo-Codec] 显式关联'
    })
    expect(parseReaderNote('普通摘记')).toEqual({ category: null, text: '普通摘记' })
  })

  it('formats execution times without converting or hiding the recorded time zone', () => {
    expect(formatZhTimestamp('2026-12-21T07:30:00Z')).toBe('2026年12月21日 07:30 UTC')
    expect(formatZhTimestamp('2026-12-21T07:30:00.120+08:00')).toBe(
      '2026年12月21日 07:30 UTC+08:00'
    )
    expect(formatZhTimestamp('2026-12-21T07:30')).toBe('2026年12月21日 07:30')
    expect(formatZhTimestamp('Monday morning')).toBe('Monday morning')
  })
})
