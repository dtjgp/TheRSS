/** Source errors are cut to this length before they are stored. */
export const STORED_ERROR_LIMIT = 500

/**
 * Each rule reads the original text and only reports which parts to hide; all parts are replaced
 * together at the end. So no rule can hide the start of something that another rule must find. From
 * a home folder to the end of its line everything is hidden, because nobody can tell where a path
 * with spaces ends. When it is not certain where a credential ends, more text is hidden, not less.
 */

const HIDDEN = '[redacted credential]'
const LOCAL_PATH = '[local path]'
/** Stands for HIDDEN while the rules run: one character without a space, which no rule can split. */
const MARK = '\uE000'
const HOME_FOLDER = /\/(?:Users|home)\/(?=[^\n\r])|\[local path\]/gu

interface Span {
  readonly start: number
  readonly end: number
  /** A home folder. Otherwise a credential. */
  readonly isHome?: boolean
  /** The opening quotation mark before the start stays, unless a home folder hides the closing one. */
  readonly isQuoted?: boolean
}

// ---- Web addresses, and where a home folder starts ----

/** The scheme starts at the first possible character, so that a long word is read only once. */
const URL_START = /(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\//giu
const URL_RUN = /\S*/uy
const CLOSING_QUOTES: Readonly<Record<string, string>> = { '"': '"', "'": "'", '<': '>', '`': '`' }

const PLAIN_HOST = /^(?:\[[0-9a-f:.%]+\]|[^:@[]*)(?::\d{0,5})?$/iu
/** No user name looks like this, so a later "@" belongs to the path or to the query. */
const CERTAIN_HOST = /^(?:|localhost(?::\d+)?|\[[^\]]+\](?::\d+)?|[^:@]+\.[^:@]+(?::\d+)?)$/iu

const part = (url: string, end: RegExp): string => url.slice(0, url.search(end) >>> 0)

/** Ends the address before a closing quotation mark, bracket or full stop of the sentence. */
function withoutPunctuation(url: string): string {
  const counts: Record<string, number> = {}
  for (const [character] of url.matchAll(/[()[\]{}]/gu))
    counts[character] = (counts[character] ?? 0) + 1
  let end = url.length
  for (; end > 0; end -= 1) {
    const last = url[end - 1]!
    const open = { ')': '(', ']': '[', '}': '{' }[last]
    if (open ? counts[last]! <= (counts[open] ?? 0) : !/[.,;:!?'"<>`\\]/u.test(last)) break
    if (open) counts[last]! -= 1
  }
  return url.slice(0, end)
}

/** A quoted address ends at its quotation mark, unless a user name can still follow. */
function endOfQuoted(run: string, quote: string): number {
  let at = 0
  let scheme = 0
  const find = (text: string, from: number) => run.indexOf(text, from) >>> 0
  for (let end = run.indexOf(quote); end >= 0; end = run.indexOf(quote, end + 1)) {
    // A replaced query was complete.
    if (run.endsWith(`?${MARK}`, end) || run.endsWith(`#${MARK}`, end)) return end
    if (at < end) at = find('@', end)
    if (scheme < end) scheme = find('://', end)
    if (!/\w/u.test(run[end + 1] ?? '') && at >= Math.min(scheme, run.length)) return end
  }
  return run.length
}

type Range = readonly [start: number, end: number]

/** The query and the fragment. */
function findQuery(url: string, from = 0): Range[] {
  const position = url.slice(from).search(/[?#]/u)
  return position < 0 ? [] : [[from + position + 1, url.length]]
}

/** The credentials in the address. Null when nothing of it can be shown. */
function findUrlCredentials(url: string, isCut: boolean): Range[] | null {
  const authority = part(url, /[/?#]/u)
  const isCertain = CERTAIN_HOST.test(authority)
  if (PLAIN_HOST.test(authority)) {
    if (isCut && (authority === url || !isCertain)) return null
    const path = part(url, /[?#]/u).slice(authority.length)
    // After "host:123" an "@" can end a password, but "/@scope" is the start of a package name.
    const inPath = path.replaceAll('/@', '/').includes('@')
    if (isCertain ? !inPath || !/:\d+$/u.test(authority) : !url.includes('@')) return findQuery(url)
  }
  // A password may contain "/", "?", "#" or "@".
  const first = url.indexOf('@')
  if (first < 0) return null
  const at = first + part(url.slice(first), /[?#]/u).lastIndexOf('@')
  const rest = url.slice(at + 1)
  const host = part(rest, /[/?#]/u)
  if (!PLAIN_HOST.test(host) || (rest.includes('@') && !CERTAIN_HOST.test(host))) return null
  return [[0, at], ...findQuery(url, at + 1)]
}

interface Address {
  readonly index: number
  readonly scheme: string
  /** Where the address continues after its scheme. */
  readonly start: number
  /** Everything up to the next space. */
  readonly run: string
  readonly url: string
  readonly quote: string | undefined
}

function findAddresses(line: string): Address[] {
  const addresses: Address[] = []
  let position = 0
  let open: string | undefined
  let openEnd = 0
  for (const { index, 0: scheme } of line.matchAll(URL_START)) {
    if (index < position || !/[a-z]/iu.test(scheme)) continue
    const start = index + scheme.length
    URL_RUN.lastIndex = start
    let run = URL_RUN.exec(line)?.[0] ?? ''
    // Between quotation marks, a second address ends at the same mark as the first.
    const quote = CLOSING_QUOTES[line[index - 1] ?? ''] ?? (index < openEnd ? open : undefined)
    let url = withoutPunctuation(quote ? run.slice(0, endOfQuoted(run, quote)) : run)
    if (quote && !run.includes(quote)) {
      open = quote
      openEnd = line.indexOf(quote, start)
      if (openEnd < 0) openEnd = line.length
      // A path and a query can contain spaces, so the query lasts until the quotation mark.
      const next = line.indexOf('://', start + run.length) >>> 0
      const rest = line.slice(start + run.length, Math.min(openEnd, next))
      if (/[?#]/u.test(url) || (run.includes('/') && /[?#](?=.)/u.test(rest)))
        run = url = line.slice(start, openEnd)
    }
    position = start + url.length
    addresses.push({ index, scheme, start, run, url, quote })
  }
  return addresses
}

/** Where a web address certainly ends: at a character that it cannot contain, or a file address. */
function endOfOrdinary({ start, url, quote }: Address): { index: number; file: number } {
  const found = /[\s"<>`]|file:\/\//iu.exec(url)
  const index = Math.min(found?.index ?? url.length, quote ? url.indexOf(quote) >>> 0 : Infinity)
  const isFile = found?.index === index && found[0].length > 1
  return { index: start + index, file: isFile ? start + index + found[0].length : 0 }
}

/** The start of the first home folder. In a web address, "/home/" is an ordinary path. */
function findHome(line: string, addresses: readonly Address[]): number {
  let next = 0
  let checked: Address | undefined
  let end = { index: 0, file: 0 }
  for (const { index, 0: found } of line.matchAll(HOME_FOLDER)) {
    while (next < addresses.length && addresses[next]!.start + addresses[next]!.url.length <= index)
      next += 1
    const address = addresses[next]
    if (!address || index < address.index) return index
    // Also when the scheme is joined to the word before it.
    if (/file:\/\/$/iu.test(address.scheme)) return address.start
    if (checked !== address) end = endOfOrdinary(address)
    checked = address
    if (index >= end.index) return end.file || index
    if (found === LOCAL_PATH) return index
  }
  return line.length
}

function* findInLine(line: string, offset: number, atLimit: boolean): Generator<Span> {
  const addresses = findAddresses(line)
  const home = findHome(line, addresses)
  let position = 0
  for (const { index, start, run, url } of addresses) {
    if (index < position || start >= home) continue
    const isCut = atLimit && start + run.length === line.length
    let shown = isCut ? run : url
    let found = findUrlCredentials(shown, isCut)
    if (found === null) {
      shown = withoutPunctuation(run)
      found = [[0, shown.length]]
    }
    position = start + shown.length
    const base = offset + start
    for (const [from, to] of found) yield { start: base + from, end: base + to }
  }
  if (home < line.length) yield { start: offset + home, end: offset + line.length, isHome: true }
}

// ---- Named values ----

/** Lasts until its quotation mark, or until the end of the text when that was cut off. */
const QUOTED = String.raw`"(?:\\[^]|[^"\\]|\\$)*(?="|$)|'(?:\\[^]|[^'\\]|\\$)*(?='|$)`
const UNQUOTED = String.raw`[^\s&]*[^\s&,;:.!?"'<>)\]}\\]`
/** What a parser says about a token, for example that it is unexpected or that a comma is missing. */
const PARSER_ERROR = String.raw`(?<=\b(?:unexpected|invalid|missing|illegal|unknown|unrecognized|parse) token\s*:\s*)["']?(?:(?:expected|at|in|near|null|true|false|undefined|eof|end|identifier|string|number|comma|colon)\b|[^\w\s"']{1,3})["']?(?=[\s,.;:)]|$)`

interface Rule {
  readonly name: RegExp
  /** The first group is a quoted value. */
  readonly value: RegExp
  /** When there is no such value. Its end does not depend on where it starts. */
  readonly otherwise: RegExp
}

const RULES: readonly Rule[] = [
  {
    name: /authorization\\*["']?\s*[:=]\s*\\*/giu,
    value: new RegExp(
      String.raw`(${QUOTED})|${MARK}|(?:Basic|Bearer|Token|ApiKey|Negotiate)\s+\\*(?:(?:${QUOTED})["']?|${UNQUOTED})`,
      'iuy'
    ),
    otherwise: /[^\n\r]+/uy
  },
  {
    name: /\bBearer\s+\\*(?!(?:token|authentication|authorization|auth|scheme)\b(?![\w.=:+/~-]))/giu,
    value: new RegExp(`(${QUOTED})`, 'uy'),
    otherwise: new RegExp(UNQUOTED, 'uy')
  },
  {
    name: new RegExp(
      String.raw`(?:api[_-]?key|token|secret|password)\\*["']?\s*[:=]\s*\\*(?!in JSON\b|${PARSER_ERROR})`,
      'giu'
    ),
    value: new RegExp(`(${QUOTED})`, 'uy'),
    otherwise: new RegExp(UNQUOTED, 'uy')
  }
]

/** Also finds a name in the value of another name, because either of them can be ordinary text. */
function* findValues(text: string, { name, value, otherwise }: Rule): Generator<Span> {
  let end = 0
  for (const { index, 0: found } of text.matchAll(name)) {
    const start = index + found.length
    value.lastIndex = start
    const match = value.exec(text)
    if (match) {
      const isQuoted = match[1] !== undefined
      yield { start: start + (isQuoted ? 1 : 0), end: start + match[0].length, isQuoted }
    } else if (start >= end) {
      otherwise.lastIndex = start
      end = start + (otherwise.exec(text)?.[0].length ?? 0)
      if (end > start) yield { start, end }
    }
  }
}

const STANDALONE =
  /(?<!\w)(?:(?:hf|ghp|gho|ghs|github_pat)_[A-Za-z0-9_-]+|(?<!-)sk-[A-Za-z0-9_-]{16,})/gu
const CUT_PLACEHOLDER = /\[redacted[ a-z]*$/u
const CUT_STANDALONE = /(?<![\w-])sk-[A-Za-z0-9_-]{1,15}$/gu

// ---- All together ----

function* findSpans(text: string, atLimit: boolean): Generator<Span> {
  for (const { index, 0: line } of text.matchAll(/[^\n\r]+/gu))
    yield* findInLine(line, index, atLimit && index + line.length === text.length)
  for (const rule of RULES) yield* findValues(text, rule)
  for (const pattern of atLimit ? [STANDALONE, CUT_STANDALONE] : [STANDALONE])
    for (const { index, 0: found } of text.matchAll(pattern))
      yield { start: index, end: index + found.length }
}

function redactOnce(text: string, atLimit: boolean): string {
  const spans = [...findSpans(text, atLimit)].sort(
    (a, b) => a.start - b.start || Number(a.isHome ?? false) - Number(b.isHome ?? false)
  )
  let result = ''
  let position = 0
  for (let next = 0; next < spans.length;) {
    const { start } = spans[next]!
    let end = start
    let isQuoted = false
    let hasHome = false
    let hasCredential = false
    // Parts that overlap are replaced as one.
    do {
      const span = spans[next]!
      if (span.start === start && span.isQuoted) isQuoted = true
      if (span.isHome) hasHome = true
      else if (!hasHome) hasCredential = true
      end = Math.max(end, span.end)
      // The credential can go on after the line of the home folder.
      if (hasHome) end += part(text.slice(end), /[\n\r]/u).length
      next += 1
    } while (next < spans.length && spans[next]!.start < end)
    result += text.slice(position, hasHome && isQuoted ? start - 1 : start)
    result += (hasCredential ? HIDDEN : '') + (hasHome ? LOCAL_PATH : '')
    position = end
  }
  return (result + text.slice(position)).replaceAll(MARK, HIDDEN)
}

/**
 * Replaces credentials, and a home folder with the rest of its line, in an error text of a source.
 * Everything else stays as it is, and the text is not shortened. `storedLimit` is the length at
 * which a stored text was cut: a text that long may end in half a credential, so an uncertain end is
 * hidden too.
 */
export function redactSourceError(text: string, storedLimit = Infinity): string {
  const atLimit = text.length >= storedLimit
  const input = text.replaceAll(MARK, '')
  const complete = atLimit ? input.replace(CUT_PLACEHOLDER, HIDDEN) : input
  const first = redactOnce(complete.replaceAll(HIDDEN, MARK), atLimit)
  // Without one part, another part of an unusual text can become an address with a credential.
  return first === input ? first : redactOnce(first.replaceAll(HIDDEN, MARK), false)
}
