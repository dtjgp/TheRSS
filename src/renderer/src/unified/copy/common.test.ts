import { describe, expect, it } from 'vitest'
import { edition, note, paper, FIRST } from '../today/today.testSupport'
import {
  dayLabel,
  editionTitle,
  failureCopy,
  filterLabel,
  itemDate,
  itemOrigin,
  itemProvenance,
  readStateLabel,
  readingCopy,
  scanSummary
} from './common'

describe('dates', () => {
  it('adds the year only when it differs from the newest edition', () => {
    expect(editionTitle('2026-12-20', '2026-12-31')).toBe('12月20日')
    expect(editionTitle('2025-12-20', '2026-12-31')).toBe('2025年12月20日')
    expect(editionTitle('2026-12-20', undefined)).toBe('12月20日')
    expect(editionTitle(null, undefined)).toBe('今日')
  })

  it('shortens a day only within the month of the title', () => {
    expect(dayLabel('2026-12-05', '2026-12-20')).toBe('5')
    expect(dayLabel('2026-11-10', '2026-12-20')).toBe('11月10日')
    expect(dayLabel('2025-12-20', '2026-12-20')).toBe('12月20日')
  })
})

describe('numbers', () => {
  it('leaves an unknown number out instead of writing 0', () => {
    expect(scanSummary({ scanned: 18, selected: 2 })).toBe('扫描 18 篇，入选 2 篇')
    expect(scanSummary({ scanned: null, selected: 0 })).toBe('入选 0 篇')
    expect(scanSummary({ scanned: 0, selected: null })).toBe('扫描 0 篇')
    expect(scanSummary({ scanned: null, selected: null })).toBe('')
    expect(filterLabel('unread', null)).toBe('未读')
    expect(filterLabel('unread', 0)).toBe('未读 0')
    expect(readStateLabel(null)).toBe('')
  })
})

describe('failures', () => {
  it('explains an empty folder by the saved format', () => {
    const both = ['Literatures/Digests/ArXiv_Daily', 'Literature/Digests/ArXiv_Daily']
    expect(failureCopy('empty', 'auto', both)).toEqual({
      heading: '没有找到日报',
      text: `查找过的位置：${both.join('、')}`
    })
    expect(failureCopy('empty', 'auto', [])).toEqual({ heading: '没有找到日报' })
    expect(failureCopy('empty', 'json', both)).toEqual({
      heading: '没有找到 JSON 格式的日报',
      text: '阅读设置只读取 JSON，文件夹中可能有其他格式的日报。可以在“设置”的“阅读资料”中修改。'
    })
    expect(failureCopy('empty', 'markdown', both).heading).toBe('没有找到 Markdown 格式的日报')
    expect(failureCopy('interrupted', 'auto', [])).toEqual({ heading: '日报来源已改变' })
  })

  it('does not blame the settings for a format that was chosen for one edition', () => {
    expect(failureCopy('empty', 'markdown', [], true)).toEqual({
      heading: '没有找到 Markdown 格式的日报',
      text: '这一期现在只读取 Markdown，文件夹中可能有其他格式的日报。'
    })
    expect(failureCopy('missing', 'json', [], true)).toEqual({
      heading: '没有找到这一期日报',
      text: '这一期现在只读取 JSON，文件夹中可能有其他格式的日报。'
    })
    expect(failureCopy('missing', 'json', [])).toEqual({ heading: '没有找到这一期日报' })
  })
})

describe('provenance', () => {
  it('names each known value and leaves the unknown ones out', () => {
    const cells = readingCopy.provenanceCells({
      result: edition({ format: 'markdown', executedAt: '2026-12-20T08:30:00.000Z' }),
      paper: paper(FIRST),
      note: note(FIRST)
    })
    expect(cells.map(({ name }) => name)).toEqual([
      'arXiv 编号',
      '日报日期',
      '文件格式',
      '评分',
      '扫描执行时间',
      '笔记等级'
    ])
    const few = readingCopy.provenanceCells({
      result: edition({ format: null, date: null }),
      paper: paper(FIRST, { score: null }),
      note: undefined
    })
    expect(few).toEqual([{ name: 'arXiv 编号', value: FIRST }])
  })
})

describe('an item of a search or of the saved items', () => {
  const NOW = new Date('2026-12-27T12:00:00.000Z')
  const dated = (publishedAt: string) => ({ source: 'arxiv', publishedAt }) as const
  const monthly = {
    source: 'folo:611',
    publishedAt: '2026-11-01T00:00:00.000Z',
    summary: '2026年11月',
    url: 'https://example.org/one'
  } as const

  it('has the year only when it is not the current one', () => {
    expect(itemDate(dated('2026-12-19T00:00:00.000Z'), NOW)).toBe('12月19日')
    expect(itemDate(dated('2025-12-19T00:00:00.000Z'), NOW)).toBe('2025年12月19日')
  })

  it('gets no day when its source gives only a month', () => {
    expect(itemDate(monthly, NOW)).toBe('2026年11月')
    expect(itemProvenance(monthly, null)).toEqual([
      { name: '来源', value: expect.any(String) as string },
      { name: '地址', value: 'https://example.org/one' },
      { name: '发布日期', value: '2026年11月，来源只提供月份' }
    ])
  })

  it('names its number, or its source and kind', () => {
    expect(itemOrigin({ source: 'arxiv' }, 'paper', '2612.24109')).toBe('arXiv 2612.24109')
    expect(itemOrigin({ source: 'github' }, 'repository', null)).toBe('GitHub 仓库')
    expect(
      itemProvenance(
        {
          ...dated('2026-12-19T00:00:00.000Z'),
          url: 'https://arxiv.org/abs/2612.24109v2',
          updatedAt: '2026-12-20T00:00:00.000Z'
        },
        '2612.24109v2'
      ).map(({ name, value }) => `${name} ${value}`)
    ).toEqual([
      '来源 arXiv',
      '编号 2612.24109v2',
      '地址 https://arxiv.org/abs/2612.24109v2',
      '发布日期 2026年12月19日',
      '更新日期 2026年12月20日'
    ])
  })
})
