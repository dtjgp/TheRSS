import { describe, expect, it } from 'vitest'
import { blockMessage, localTime, sourceOutcome } from '../copy/discover'

describe('time', () => {
  it('uses the clock of this computer and names another year', () => {
    const time = new Date(2026, 11, 9, 8, 5)
    expect(localTime(time.toISOString(), new Date(2026, 11, 27))).toBe('12月9日 08:05')
    expect(localTime(time.toISOString(), new Date(2027, 0, 1))).toBe('2026年12月9日 08:05')
    expect(localTime('unknown')).toBe('unknown')
  })
})

describe('states', () => {
  it('gives no number for a source that was not searched', () => {
    const outcome = (status: 'not_searched' | 'partial') =>
      sourceOutcome({ status, resultCount: 0, error: null })
    expect(outcome('not_searched')).toBe('未检索')
    expect(outcome('partial')).toBe('部分完成，0 条')
  })

  it('names every reason why a search cannot start', () => {
    const texts = (
      [
        'question',
        'sources-loading',
        'sources-failed',
        'no-source',
        'runner-loading',
        'runner-failed',
        'runner-unavailable',
        'no-runner'
      ] as const
    ).map((block) => blockMessage(block, '本机 Codex'))
    expect(new Set(texts).size).toBe(8)
    expect(texts[6]).toMatch(/^本机 Codex现在不可用。/u)
  })
})
