/** Upper limits of the widths of the bundled font, in parts of the font size. */
const WIDTHS: readonly (readonly [RegExp, number])[] = [
  [/^[ !"'(),./:;Iijl[\\\]{|}]$/u, 0.35],
  [/^[-*1<>?^_`frstxz]$/u, 0.5],
  [/^[%@GMOQWmw]$/u, 0.95],
  [/^[#&ACDHKNUV0]$/u, 0.75],
  [/^[!-~]$/u, 0.62],
  [/^\p{Extended_Pictographic}/u, 1.5]
]
const OTHER = 1
const ELLIPSIS = '…'

const characters = new Intl.Segmenter('zh', { granularity: 'grapheme' })

/** Drawn text has no line end, so a name is cut before it is wider than `limit` font sizes. */
export function fitText(text: string, limit: number): string {
  let width = 0
  let end = 0
  for (const { segment, index } of characters.segment(text)) {
    width += WIDTHS.find(([pattern]) => pattern.test(segment))?.[1] ?? OTHER
    if (width > limit) return `${text.slice(0, end).trimEnd()}${ELLIPSIS}`
    if (width <= limit - OTHER) end = index + segment.length
  }
  return text
}
