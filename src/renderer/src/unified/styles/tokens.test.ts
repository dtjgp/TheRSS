import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src/renderer/src/unified/styles/tokens.css'), 'utf8')

type Rgb = readonly [number, number, number]
type Theme = Readonly<Record<string, string>>

function declarations(block: string): Theme {
  return Object.fromEntries(
    [...block.matchAll(/--tr-([a-z0-9-]+):\s*([^;]+);/gu)].map((match) => [
      match[1]!,
      match[2]!.replace(/\s+/gu, ' ').trim()
    ])
  )
}

const darkStart = css.indexOf('@media (prefers-color-scheme: dark)')
const contrastStart = css.indexOf('@media (prefers-contrast: more)')
const light = declarations(css.slice(0, darkStart))
const dark = { ...light, ...declarations(css.slice(darkStart, contrastStart)) }

function parse(value: string): { readonly rgb: Rgb; readonly alpha: number } {
  const hex = /^#([0-9a-f]{6})$/u.exec(value)
  if (hex) {
    const number = Number.parseInt(hex[1]!, 16)
    return { rgb: [number >> 16, (number >> 8) & 255, number & 255], alpha: 1 }
  }
  const parts = /^rgba?\(([^)]+)\)$/u.exec(value)?.[1]?.split(',').map(Number)
  if (!parts) throw new Error(`Unexpected color: ${value}`)
  return { rgb: [parts[0]!, parts[1]!, parts[2]!], alpha: parts[3] ?? 1 }
}

/** Composites over `surface` in sRGB and rounds each channel, as the specification requires. */
function solid(theme: Theme, token: string): Rgb {
  const { rgb, alpha } = parse(theme[token]!)
  const under = parse(theme.surface!).rgb
  return rgb.map((channel, index) =>
    Math.round(alpha * channel + (1 - alpha) * under[index]!)
  ) as unknown as Rgb
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function ratio(theme: Theme, first: string, second: string): number {
  const values = [luminance(solid(theme, first)), luminance(solid(theme, second))]
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
}

/** Token, background, light ratio, dark ratio and minimum from section 2 of the specification. */
const pairs = [
  ['text-1', 'surface', 16.48, 12.86, 4.5],
  ['text-1', 'bg', 15.76, 14.47, 4.5],
  ['text-1', 'hover', 14.33, 10.16, 4.5],
  ['text-2', 'surface', 9.39, 9.69, 4.5],
  ['text-3', 'surface', 6.05, 6.86, 4.5],
  ['text-3', 'bg', 5.79, 7.72, 4.5],
  ['text-3', 'field', 5.19, 5.99, 4.5],
  ['text-3', 'hover', 5.26, 5.42, 4.5],
  ['on-sel', 'sel', 12.57, 7.2, 4.5],
  ['accent', 'surface', 6.39, 9.6, 4.5],
  ['accent', 'hover', 5.55, 7.58, 4.5],
  ['on-accent', 'accent', 6.39, 7.5, 4.5],
  ['error', 'surface', 6.54, 9.67, 4.5],
  ['on-snack', 'snack', 11.79, 12.84, 4.5],
  ['snack-action', 'snack', 7.68, 4.98, 4.5],
  ['star', 'surface', 3.1, 11.77, 3],
  ['star-on-fill', 'hover', 4.04, 9.3, 3],
  ['star-on-fill', 'sel', 3.58, 6.67, 3]
] as const

describe('unified color tokens', () => {
  it('keeps the values of the specification', () => {
    const spec = readFileSync(join(process.cwd(), 'docs/UNIFIED_UI_SPEC.md'), 'utf8')
    const rows = [...spec.matchAll(/^\| `([a-z0-9-]+)`\s*\| `([^`]+)`\s*\| `([^`]+)`\s*\|/gmu)]
    expect(rows).toHaveLength(22)
    const compact = (value: string) => value.replace(/\s|(?<![\d])0(?=\.)/gu, '')
    for (const [, token, lightValue, darkValue] of rows) {
      expect(compact(light[token!] ?? ''), `${token} light`).toBe(compact(lightValue!))
      expect(compact(dark[token!] ?? ''), `${token} dark`).toBe(compact(darkValue!))
    }
  })

  it('composites the hovered row as specified', () => {
    expect(solid(light, 'hover')).toEqual([239, 239, 239])
    expect(solid(dark, 'hover')).toEqual([48, 49, 50])
  })

  it.each(pairs)(
    '%s on %s reaches its minimum',
    (first, second, lightRatio, darkRatio, minimum) => {
      for (const [theme, expected] of [
        [light, lightRatio],
        [dark, darkRatio]
      ] as const) {
        const actual = ratio(theme, first, second)
        expect(actual).toBeGreaterThanOrEqual(minimum)
        expect(actual).toBeCloseTo(expected, 1)
      }
    }
  )

  it('strengthens outlines on request', () => {
    const block = css.slice(contrastStart)
    expect(block).toMatch(/--tr-border:\s*var\(--tr-text-3\)/u)
    expect(block).toMatch(/--tr-line:\s*var\(--tr-text-3\)/u)
  })
})
