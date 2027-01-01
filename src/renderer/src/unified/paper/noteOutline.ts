import {
  parseInlineMarkdownTokens,
  parseReaderMarkdownBlocks,
  type InlineToken
} from '../../../../shared/readerMarkdown'

export interface ContentsEntry {
  readonly id: string
  readonly label: string
}

/** Anchors use the position in the document; the heading text is untrusted and may repeat. */
export const noteHeadingIds =
  (prefix: string) =>
  (index: number, level: number): string | undefined =>
    level === 2 ? `${prefix}-section-${index}` : undefined

const compact = (value: string) => value.replace(/\s+/gu, ' ').trim()

function plainText(tokens: readonly InlineToken[]): string {
  return tokens
    .map((token) => (token.kind === 'link' ? plainText(token.label) : token.value))
    .join('')
}

const inlineText = (source: string) => compact(plainText(parseInlineMarkdownTokens(source)))

/** Formulas are shown as they are written: a button is not a place for a formula that scrolls. */
const headingLabel = (source: string): string => {
  const read = (tokens: readonly InlineToken[]): string =>
    tokens
      .map((token) => {
        if (token.kind === 'math') return token.source ?? token.value
        if (token.kind === 'link') return read(token.label)
        if (token.kind === 'bold' || token.kind === 'italic')
          return read(parseInlineMarkdownTokens(token.value, false, 'tex'))
        return token.value
      })
      .join('')
  return compact(read(parseInlineMarkdownTokens(source, true, 'tex')))
}

/** Drops the note's first line when it only repeats the paper title above it. */
export function withoutRepeatedTitle(body: string, title: string): string {
  const match = /^\s*#[ \t]+([^\n]+?)[ \t]*(?:\n|$)/u.exec(body)
  return match && inlineText(match[1]!) === compact(title) ? body.slice(match[0].length) : body
}

/** The second-level headings of a note, with the anchors that `noteHeadingIds` gives them. */
export function noteContents(body: string, prefix: string): readonly ContentsEntry[] {
  const headingId = noteHeadingIds(prefix)
  const parsed = parseReaderMarkdownBlocks(body, 'tex')
  if (parsed.kind !== 'blocks') return []
  return parsed.blocks.flatMap((block, index) => {
    if (block.kind !== 'heading') return []
    const id = headingId(index, block.level)
    return id ? [{ id, label: headingLabel(block.text) }] : []
  })
}
