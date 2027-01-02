import { llmWikiArxivId } from '../../shared/llmWikiLibrary'
import { REPORT_READER_MAX_REFS } from '../../shared/reportReader'

/**
 * Linear-time Markdown link scanning for untrusted report text. No filesystem access.
 *
 * One left-to-right pass recognizes `[[target|alias]]` wiki links and `[label](target)` links.
 * Each "next `]`/`)`/newline" lookup is cached and only ever moves forward, so unclosed brackets
 * cost O(1) each instead of a rescan of the remaining line. Anything that is not a complete link
 * stays literal text.
 */

export interface Link {
  readonly target: string
  readonly wiki: boolean
  /** The destination has an unpaired angle bracket: it says what was meant, but is not usable. */
  readonly malformed?: true
}

interface Token {
  readonly start: number
  readonly end: number
  readonly wiki: boolean
  /** Plain-text replacement for the whole token. */
  readonly label: string
  /** Wiki target, or the Markdown destination when it has a valid link form; else null. */
  readonly target: string | null
  readonly malformed: boolean
  readonly image: boolean
}

/** Forward-only cache for the next index of one character. */
function nextFinder(text: string, character: string) {
  let from = -1
  let found = -1
  return (position: number): number => {
    // No occurrence lies in [from, found), so the cached answer holds for any later start before it.
    if (position >= from && position <= found) return found
    from = position
    const index = text.indexOf(character, position)
    found = index < 0 ? Number.POSITIVE_INFINITY : index
    return found
  }
}

const MARKDOWN_TARGET = /^(<?)([^\s>]+)(>?)(?:\s+"[^"\n]*")?$/u

/** A destination needs both angle brackets or neither. */
function destination(inner: string): { target: string | null; malformed: boolean } {
  const [, open = '', target = null, close = ''] = MARKDOWN_TARGET.exec(inner) ?? []
  const paired = (open === '<') === (close === '>') && !target?.includes('<')
  return { target, malformed: target !== null && !paired }
}

function wikiToken(content: string, start: number, end: number): Token {
  const bar = content.indexOf('|')
  const rawTarget = bar < 0 ? content : content.slice(0, bar).replace(/\\$/u, '')
  const alias = bar < 0 ? '' : content.slice(bar + 1)
  const target = rawTarget.split(/[#^]/u)[0]!.trim()
  const label = (alias || rawTarget.split('/').at(-1)!).split('#')[0]!
  return { start, end, wiki: true, label, target, malformed: false, image: false }
}

function scan(text: string): Token[] {
  const nextBracket = nextFinder(text, ']')
  const nextParen = nextFinder(text, ')')
  const nextLine = nextFinder(text, '\n')
  const markdownTargets = new Map<number, ReturnType<typeof destination>>()
  const tokens: Token[] = []
  let position = text.indexOf('[')
  while (position >= 0) {
    const close = nextBracket(position + 1)
    const lineEnd = nextLine(position)
    let token: Token | null = null
    if (close < lineEnd) {
      if (text[position + 1] === '[' && close > position + 2 && text[close + 1] === ']') {
        token = wikiToken(text.slice(position + 2, close), position, close + 2)
      } else if (text[close + 1] === '(') {
        const paren = nextParen(close + 2)
        if (paren < nextLine(close)) {
          if (!markdownTargets.has(close)) {
            const inner = text.slice(close + 2, paren)
            markdownTargets.set(close, destination(inner))
          }
          token = {
            start: position,
            end: paren + 1,
            wiki: false,
            label: text.slice(position + 1, close),
            ...markdownTargets.get(close)!,
            image: text[position - 1] === '!'
          }
        }
      }
    }
    if (token) tokens.push(token)
    position = text.indexOf('[', token ? token.end : position + 1)
  }
  return tokens
}

/** Present Markdown inline syntax as text: link labels stay, markup is not interpreted. */
export function plainText(markdown: string, limit: number): string {
  let text = ''
  let cursor = 0
  for (const token of scan(markdown)) {
    text += markdown.slice(cursor, token.start) + token.label
    cursor = token.end
  }
  text += markdown.slice(cursor)
  return text
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit)
    .trim()
}

/** Wiki links and non-image Markdown links with a valid destination, in text order. */
export function linksIn(text: string): Link[] {
  const links: Link[] = []
  for (const token of scan(text)) {
    if (token.image || !token.target) continue
    const { target, wiki, malformed } = token
    links.push({ target, wiki, ...(malformed ? { malformed } : {}) })
  }
  return links
}

const WEB_DESTINATION = /\]\(<?(?:https?|mailto):/iu

/**
 * Whether the text holds link syntax that is not one complete local link: an unclosed or empty
 * wiki link, a wiki link inside another, a stray closing `]]`, a Markdown link with a missing or
 * malformed destination, or a reference-style link. A malformed web link is still only a remark.
 */
export function hasBrokenLink(text: string): boolean {
  const outside: string[] = []
  let cursor = 0
  for (const { start, end, wiki, target, image } of scan(text)) {
    outside.push(text.slice(cursor, start))
    cursor = end
    const raw = text.slice(start, end)
    if (raw.slice(wiki ? 2 : 0).includes('[[')) return true
    if (!target && !image && !WEB_DESTINATION.test(raw)) return true
  }
  outside.push(text.slice(cursor))
  return outside.some((part) => /\[\[|\]\]|\]\(|\]\[/u.test(part))
}

const ARXIV_URL = /https:\/\/[^\s<>\])|"'`]+/gu

/** Distinct normalized arXiv IDs from official HTTPS abstract URLs only. */
export function arxivIdsIn(text: string): string[] {
  const ids = new Set<string>()
  for (const match of text.matchAll(ARXIV_URL)) {
    if (match[0].length > 80) continue
    const id = llmWikiArxivId({ source: 'arxiv', url: match[0] })
    if (id) ids.add(id)
  }
  return [...ids]
}

export function wikiNames(text: string): string[] {
  const names = linksIn(text)
    .filter(({ wiki }) => wiki)
    .map(({ target }) => target.split('/').at(-1)!.replace(/\.md$/u, '').trim().slice(0, 200))
    .filter(Boolean)
  return [...new Set(names)].slice(0, REPORT_READER_MAX_REFS * 2)
}
