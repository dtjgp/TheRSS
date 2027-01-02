import { expect, it } from 'vitest'
import { localDay, resultCopy, searchCopy, searchDay } from './search'

/** Midday, so that the local day is the same in every usual time zone. */
const NOW = new Date(2026, 11, 27, 12)
const at = (year: number, month: number, day: number, ...time: number[]) =>
  new Date(year, month - 1, day, ...time).toISOString()

it('writes the local day, with the year when it is another one', () => {
  expect(localDay(at(2026, 12, 19, 0, 1), NOW)).toBe('12月19日')
  expect(localDay(at(2026, 12, 19, 23, 59), NOW)).toBe('12月19日')
  expect(localDay(at(2025, 12, 31, 23, 59), NOW)).toBe('2025年12月31日')
  expect(searchDay('2026-12-19', NOW)).toBe('12月19日')
  expect(searchDay('2025-12-31', NOW)).toBe('2025年12月31日')
})

it('names a few days of the daily reports, and then only their number', () => {
  const year = new Date().getFullYear()
  const days = (count: number) =>
    Array.from({ length: count }, (_, index) => `${year}-12-${String(20 - index)}`)
  expect(resultCopy.daily(days(1))).toBe('日报 12月20日')
  expect(resultCopy.daily(days(3))).toBe('日报 12月20日、12月19日、12月18日')
  expect(resultCopy.daily(days(5))).toBe('日报 12月20日、12月19日、12月18日等 5 期')
})

it('names the number of sources only when it is known', () => {
  expect(searchCopy.discover('KV', 22)).toBe('在 22 个来源中检索“KV”')
  expect(searchCopy.discover('KV', null)).toBe('到发现页检索“KV”')
})

it('advises a scope only when one of them has more', () => {
  expect(searchCopy.truncated(true)).toBe(
    '还有更多结果没有显示。请换用更具体的词，或选择一个范围。'
  )
  expect(searchCopy.truncated(false)).toBe('还有更多结果没有显示。请换用更具体的词。')
})

it('has a scope for every group except the one for all other works', () => {
  expect(Object.values(searchCopy.scopes)).toEqual([
    '全部',
    '日报论文',
    '收藏',
    '检索结果',
    '摘记',
    '项目',
    '分析'
  ])
  expect(searchCopy.groups.other).toBe('待读和其他')
})

it('says how much of the daily reports was read, and never a number that is not known', () => {
  const { index } = searchCopy
  expect(index({ state: 'running', done: 12, total: 40 })).toBe(
    '日报还在整理，已完成 12 / 40 期，结果可能不全。'
  )
  expect(index({ state: 'running', done: 0, total: 0 })).toBe('日报还在整理，结果可能不全。')
  expect(index({ state: 'failed', done: 7, total: 8 })).toBe('日报没有整理完，结果可能不全。')
  expect(index({ state: 'done', done: 8, total: 8 })).toBeNull()
  expect(index({ state: 'none', done: 0, total: 0 })).toBeNull()
})
