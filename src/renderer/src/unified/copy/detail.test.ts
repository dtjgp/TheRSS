import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detailCopy } from './detail'
import { itemDate } from './common'

const NOW = new Date('2026-12-27T12:00:00.000Z')

describe('the time of an analysis', () => {
  beforeEach(() => vi.stubEnv('TZ', 'Asia/Shanghai'))
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['Asia/Shanghai', '2026-12-20T16:30:00.000Z', '12月21日', '2026年12月21日 00:30'],
    ['Asia/Shanghai', '2026-12-20T15:59:00.000Z', '12月20日', '2026年12月20日 23:59'],
    ['America/New_York', '2026-12-20T04:30:00.000Z', '12月19日', '2026年12月19日 23:30'],
    ['Europe/Rome', '2026-07-20T22:30:00.000Z', '7月21日', '2026年7月21日 00:30']
  ])('is on the clock of this computer in %s for %s', (zone, time, day, full) => {
    vi.stubEnv('TZ', zone)
    expect(detailCopy.analysis.day(time, NOW)).toBe(day)
    expect(detailCopy.analysis.time(time)).toBe(full)
  })

  it('has the local year, which appears when it is not the current one', () => {
    expect(detailCopy.analysis.day('2025-12-31T16:30:00.000Z', NOW)).toBe('1月1日')
    expect(detailCopy.analysis.day('2025-12-31T15:30:00.000Z', NOW)).toBe('2025年12月31日')
  })

  it('stays as it is when it cannot be read', () => {
    expect(detailCopy.analysis.day('unknown', NOW)).toBe('unknown')
    expect(detailCopy.analysis.time('unknown')).toBe('unknown')
  })

  it('does not change the day that a source or a report gives', () => {
    const item = {
      source: 'arxiv',
      externalId: '2601.00001v2',
      publishedAt: '2026-12-18T17:59:00.000Z',
      url: 'https://arxiv.org/abs/2601.00001v2'
    } as unknown as Parameters<typeof itemDate>[0]
    expect(itemDate(item, NOW)).toBe('12月18日')
    expect(detailCopy.relations.day('2026-12-20')).toBe('12月20日')
    expect(detailCopy.plainText.edition(false, '2026-12-20')).toBe('日报 2026年12月20日')
  })
})
