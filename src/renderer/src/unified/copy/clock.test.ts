import { afterEach, describe, expect, it, vi } from 'vitest'
import { clockTime, setClock } from './clock'
import { detailCopy } from './detail'
import { localTime as searchTime } from './discover'
import { localTime as wikiTime } from './wiki'
import { itemCopy } from './common'
import { setLanguage } from './language'

const at = (hours: number, minutes = 5) => new Date(2026, 11, 20, hours, minutes)

afterEach(() => {
  setClock('zh-CN')
  vi.unstubAllEnvs()
})

describe('the clock (section 7)', () => {
  it('has 24 hours until the system says something else', () => {
    expect([at(0), at(9), at(12), at(23)].map(clockTime)).toEqual([
      ...['00:05', '09:05', '12:05', '23:05']
    ])
  })

  it.each(['en-US', 'it-IT-u-hc-h12'])('has 12 hours for %s', (locale) => {
    setClock(locale)
    expect([at(0), at(9), at(12), at(23)].map(clockTime)).toEqual([
      ...['上午12:05', '上午9:05', '下午12:05', '下午11:05']
    ])
  })

  it.each(['it-IT', 'zh-CN', 'en-US-u-hc-h23'])('has 24 hours for %s', (locale) => {
    setClock('en-US')
    setClock(locale)
    expect(clockTime(at(23))).toBe('23:05')
  })

  it('is the same on every page, in the time zone of this computer', () => {
    vi.stubEnv('TZ', 'Asia/Shanghai')
    setClock('en-US')
    const time = '2026-12-20T16:30:00.000Z'
    const now = new Date('2026-12-27T12:00:00.000Z')
    expect(detailCopy.analysis.time(time)).toBe('2026年12月21日 上午12:30')
    expect(searchTime(time, now)).toBe('12月21日 上午12:30')
    expect(wikiTime(time)).toBe('12月21日 上午12:30')
    expect(itemCopy.obtained({ obtainedAt: '2025-01-05T06:00:00.000Z', about: false })).toBe(
      '取得于 2025年1月5日 下午2:00'
    )
  })
})

it('has the half of the day in the language of the interface', () => {
  const at = (hours: number) => clockTime(new Date(2026, 11, 20, hours, 5))
  setClock('en-US')
  expect([at(0), at(15)]).toEqual(['上午12:05', '下午3:05'])
  setLanguage('en')
  expect([at(0), at(15)]).toEqual(['12:05 AM', '3:05 PM'])
  setClock('zh-CN')
  expect(at(15)).toBe('15:05')
  setLanguage('zh')
})
