import { describe, expect, it } from 'vitest'
import { fitText } from './cardText'

describe('the name on a card', () => {
  it('stays complete when it fits', () => {
    expect(fitText('PILOT', 13)).toBe('PILOT')
    expect(fitText('十三个汉字正好放得下这一行', 13)).toBe('十三个汉字正好放得下这一行')
  })

  it('is cut by the width of its characters and not by their number', () => {
    const [wide, narrow, chinese] = ['W', 'i', '宽'].map((letter) => fitText(letter.repeat(99), 13))
    expect(wide).toMatch(/^W{12}…$/u)
    expect(narrow!.length).toBeGreaterThan(30)
    expect(chinese).toMatch(/^宽{12}…$/u)
  })

  it('is never cut inside a character', () => {
    const family = '👩‍👩‍👧‍👦'
    expect(fitText(family.repeat(20), 13)).toBe(`${family.repeat(8)}…`)
    expect(fitText('e\u0301'.repeat(60), 13)).toMatch(/^(e\u0301)+…$/u)
  })
})
