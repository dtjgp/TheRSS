import { describe, expect, it } from 'vitest'
import {
  formatEnCoverage,
  formatEnFullDate,
  formatEnMonth,
  formatEnMonthDay,
  formatEnTimestamp
} from './en/dates'

describe('English dates', () => {
  it('are written as in the contract', () => {
    expect(formatEnMonthDay('2026-12-30')).toBe('Dec 30')
    expect(formatEnMonthDay('2026-05-04')).toBe('May 4')
    expect(formatEnFullDate('2026-12-30')).toBe('Dec 30, 2026')
    expect(formatEnMonth('2026-11-01')).toBe('Nov 2026')
  })

  it.each([
    ['2026-12-24', '2026-12-30', true, 'Dec 24–30, 2026'],
    ['2026-12-24', '2026-12-30', false, 'Dec 24–30'],
    ['2026-11-28', '2026-12-04', false, 'Nov 28 – Dec 4'],
    ['2026-11-28', '2026-12-04', true, 'Nov 28 – Dec 4, 2026'],
    ['2026-12-28', '2027-01-03', false, 'Dec 28, 2026 – Jan 3, 2027'],
    ['2026-12-30', '2026-12-30', true, 'Dec 30, 2026']
  ])('name the time from %s to %s (year: %s)', (start, end, year, text) => {
    expect(formatEnCoverage(start, end, { year })).toBe(text)
  })

  it('leave a text that is no date as it is, and name a missing one', () => {
    expect(formatEnFullDate('soon')).toBe('soon')
    expect(formatEnMonthDay('2026-13-01')).toBe('2026-13-01')
    expect(formatEnMonthDay(null)).toBe('—')
    expect(formatEnMonth(undefined)).toBe('No date')
    expect(formatEnCoverage('soon', '2026-12-30')).toBe('soon – Dec 30')
  })

  it('show a stored time with its own zone', () => {
    expect(formatEnTimestamp('2026-12-20T08:30:00.000Z')).toBe('Dec 20, 2026, 08:30 UTC')
    expect(formatEnTimestamp('2026-12-20T08:30+01:00')).toBe('Dec 20, 2026, 08:30 UTC+01:00')
    expect(formatEnTimestamp('2026-12-20T08:30')).toBe('Dec 20, 2026, 08:30')
    expect(formatEnTimestamp('unknown')).toBe('unknown')
  })
})
