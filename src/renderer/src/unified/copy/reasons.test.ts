import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLanguage } from './language'
import { matchReasonText, sourceProblemText } from './reasons'

const SOURCES = join(process.cwd(), 'src/core/sources')
const OWN_ERRORS =
  /must be (?:between|a credential-free)|cannot be empty|is required|Duplicate configured|is not (?:configured|a dated feed|an active external|valid)|does not use bounded|^Expected /u

/** What the clients of the sources write for a token that cannot be sent, from their own code. */
function refusedToken(source: string): string {
  const code = readFileSync(join(SOURCES, 'bearerHeader.ts'), 'utf8')
  const message = /new Error\(\s*`([^`]+)`/u.exec(code)![1]!
  expect(message).toContain('${source}')
  return message.replace('${source}', source)
}

/** Each sentence of the ranking code, with what it writes and what the page shows. */
const SENTENCES: readonly (readonly [template: string, written: string, shown: string])[] = [
  ['Title matches “${keyword}”', 'Title matches “KV cache”', '标题包含“KV cache”'],
  [
    'Summary matches “${keyword}”',
    'Summary matches “edge intelligence”',
    '摘要包含“edge intelligence”'
  ],
  ['arXiv category ${category}', 'arXiv category cs.LG', 'arXiv 分类 cs.LG'],
  ['GitHub topic ${topic}', 'GitHub topic edge-ai', 'GitHub 主题 edge-ai'],
  ['Primary language ${item.language}', 'Primary language C++', '主要语言 C++'],
  [
    'Covers all ${total} intent constraints',
    'Covers all 3 intent constraints',
    '涵盖全部 3 项检索条件'
  ],
  [
    'Covers ${matched} of ${total} intent constraints',
    'Covers 2 of 3 intent constraints',
    '涵盖 3 项检索条件中的 2 项'
  ],
  [
    'Partial match: ${matched} of ${total} intent constraints',
    'Partial match: 1 of 3 intent constraints',
    '部分匹配：涵盖 3 项检索条件中的 1 项'
  ],
  ['${dateKind} today', 'Published today', '检索前 24 小时内发布'],
  ['${dateKind} today', 'Updated today', '检索前 24 小时内更新'],
  [
    "${dateKind} ${roundedAgeDays} ${roundedAgeDays === 1 ? 'day' : 'days'} ago",
    'Published 9 days ago',
    '检索前 9 天发布'
  ],
  [
    "${dateKind} ${roundedAgeDays} ${roundedAgeDays === 1 ? 'day' : 'days'} ago",
    'Updated 1 day ago',
    '检索前 1 天更新'
  ],
  ['${popularity.toLocaleString()} GitHub stars', '1,234 GitHub stars', '1,234 个 GitHub 星标'],
  ['${popularity.toLocaleString()} downloads', '56,789 downloads', '56,789 次下载'],
  ['${popularity.toLocaleString()} likes', '7 likes', '7 次点赞'],
  ['Excluded keyword: ${keyword}', 'Excluded keyword: survey', '包含排除词：survey']
]

describe('the reasons of a search result', () => {
  // The days are counted from the search, which can be old when the reader sees them.
  it.each(SENTENCES)('translates %s', (_template, written, shown) => {
    expect(matchReasonText(written)).toBe(shown)
  })

  it('knows every sentence of the ranking code', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/core/ranking/rankDiscoveryItem.ts'),
      'utf8'
    )
    const templates = [...source.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!)
    // The other templates are the short values beside a sentence, such as `2/3` and `9d`.
    const sentences = templates.filter((template) => /\s/u.test(template))
    expect([...new Set(sentences)].sort()).toEqual(
      [...new Set(SENTENCES.map(([template]) => template))].sort()
    )
  })

  it.each([
    ['Title matches “says “hi” and $& $1”', '标题包含“says “hi” and $& $1”'],
    ['Summary matches “图神经网络”', '摘要包含“图神经网络”'],
    ['GitHub topic today', 'GitHub 主题 today'],
    ['Excluded keyword: 9 likes', '包含排除词：9 likes'],
    ['Updated 9007199254740993 days ago', '检索前 9007199254740993 天更新']
  ])('keeps the term of %s as it is', (written, shown) => {
    expect(matchReasonText(written)).toBe(shown)
  })

  // The number is written for the region of the computer that ran the search.
  it.each([
    '0',
    '1234',
    '1234567',
    '1.234',
    '1 234',
    '1\u202f234',
    '1’234',
    '1,234,567',
    '1.234.567',
    '12,34,567',
    '1,23,45,678',
    '١٬٢٣٤'
  ])('keeps the number %s as it is', (number) => {
    expect(matchReasonText(`${number} downloads`)).toBe(`${number} 次下载`)
    expect(matchReasonText(`${number} likes`)).toBe(`${number} 次点赞`)
    expect(matchReasonText(`${number} GitHub stars`)).toBe(`${number} 个 GitHub 星标`)
  })

  it('knows how every region writes a number', () => {
    const regions = ['en-US', 'en-IN', 'de-DE', 'de-CH', 'fr-FR', 'it-IT', 'es-ES', 'pl-PL']
    const others = ['pt-PT', 'zh-CN', 'ja-JP', 'ar-EG', 'fa-IR', 'hi-IN', 'bn-BD', 'my-MM', 'sv-SE']
    for (const region of [...regions, ...others])
      for (const count of [0, 7, 999, 1_234, 56_789, 123_456, 12_345_678]) {
        const number = count.toLocaleString(region)
        expect(matchReasonText(`${number} likes`), region).toBe(`${number} 次点赞`)
      }
  })

  it.each([
    '1/2 likes',
    '1–2 downloads',
    '1-2 downloads',
    '10:20 GitHub stars',
    '1,2 likes',
    '1,2345 likes',
    '1234,567 likes',
    '1,234.567 likes',
    '1,,234 likes',
    '1.5 likes',
    '1, 234 likes',
    '12 34 likes'
  ])('shows a count that is not certain unchanged: %s', (reason) => {
    expect(matchReasonText(reason)).toBe(reason)
  })

  it.each([
    '',
    'constructor',
    'A new kind of reason',
    'Title matches KV cache',
    'title matches “KV cache”',
    'Published 9 days ago by someone',
    'Published some days ago',
    'Covers most of 3 intent constraints',
    'many likes',
    'Not an arXiv category cs.LG',
    '检索前 9 天发布'
  ])('shows an unknown sentence unchanged: %s', (reason) => {
    expect(matchReasonText(reason)).toBe(reason)
  })
})

const EXACT = 'Covers 1,234 of 9,007,199,254,740,991 search conditions'

describe('the counts of a region in English (R1-02)', () => {
  beforeEach(() => setLanguage('en'))
  afterEach(() => setLanguage('zh'))

  it.each([
    ['1 GitHub stars', '1 GitHub star'],
    ['1.000 GitHub stars', '1,000 GitHub stars'],
    ['1.234.567 GitHub stars', '1,234,567 GitHub stars'],
    ['1’234 GitHub stars', '1,234 GitHub stars'],
    ['1\u202f234 downloads', '1,234 downloads'],
    ['1234 downloads', '1,234 downloads'],
    ['12,34,567 downloads', '1,234,567 downloads'],
    ['١ GitHub stars', '1 GitHub star'],
    ['١٬٠٠٠ GitHub stars', '1,000 GitHub stars'],
    ['۱ likes', '1 like'],
    ['۲ likes', '2 likes'],
    ['१ downloads', '1 download'],
    ['၁ downloads', '1 download']
  ])('writes %s as %s', (written, shown) => expect(matchReasonText(written)).toBe(shown))

  it('gives the same English number for every region', () => {
    const regions = ['en-US', 'en-IN', 'de-DE', 'de-CH', 'fr-FR', 'it-IT', 'es-ES', 'pl-PL']
    const others = ['pt-PT', 'zh-CN', 'ja-JP', 'ar-EG', 'fa-IR', 'hi-IN', 'bn-BD', 'my-MM', 'sv-SE']
    // Regions with digits of their own that are written only when a person chooses them.
    const digits = ['ar-EG-u-nu-arab', 'mr-IN-u-nu-deva', 'dz-BT-u-nu-tibt', 'ff-Adlm-GN-u-nu-adlm']
    for (const region of [...regions, ...others, ...digits])
      for (const count of [0, 1, 7, 999, 1_000, 56_789, 123_456, 12_345_678])
        expect(matchReasonText(`${count.toLocaleString(region)} likes`), region).toBe(
          `${count.toLocaleString('en-US')} ${count === 1 ? 'like' : 'likes'}`
        )
  })

  // No region writes a whole number so. The stored sentence is shown and no number is guessed.
  it.each([
    '1.5 likes',
    '0.123 likes',
    '007 likes',
    '1٢٣ likes',
    '1,234.567 likes',
    '99999999999999999999 likes',
    '1/2 likes',
    'many likes'
  ])('shows a count that is not certain unchanged: %s', (reason) =>
    expect(matchReasonText(reason)).toBe(reason)
  )

  // Every other count, too: a number that cannot be kept exactly is not written again (review R2-03).
  it.each([
    ['Covers all 1 intent constraints', 'Covers the 1 search condition'],
    ['Covers 1234 of 9007199254740991 intent constraints', EXACT],
    ['Updated 1234 days ago', 'Updated 1,234 days before the search']
  ])('writes the count of %s', (written, shown) => expect(matchReasonText(written)).toBe(shown))
  it.each(
    ['9007199254740993', '9'.repeat(320), '0001'].flatMap((count) => [
      `Covers all ${count} intent constraints`,
      `Covers ${count} of 3 intent constraints`,
      `Covers 2 of ${count} intent constraints`,
      `Partial match: ${count} of 3 intent constraints`,
      `Partial match: 1 of ${count} intent constraints`,
      `Published ${count} days ago`,
      `Updated ${count} days ago`
    ])
  )('shows the stored sentence: %s', (reason) => expect(matchReasonText(reason)).toBe(reason))

  it.each([
    'All 9007199254740993 source entries were rejected; cached content was retained',
    `All ${'9'.repeat(320)} source entries were rejected`,
    '9007199254740993 entries omitted. Official article access denied (HTTP 401)',
    '9007199254740993 invalid entries were ignored',
    'Stored items left unchanged because they are damaged: 9007199254740993',
    '3 entries omitted. Stored items left unchanged because they are damaged: 9007199254740993',
    'Stored items left unchanged, a: 9007199254740991. Stored items left unchanged, b: 2',
    // One count that is not a whole number leaves the sum open, also beside a certain one.
    ...['1.5', '0001', '1,234', '1 234', '1e3', '4x', '5%', '１'].flatMap((count) => [
      `Stored items left unchanged, a: ${count}. Stored items left unchanged, b: 2`,
      `Stored items left unchanged, a: 2. Stored items left unchanged, b: ${count}`
    ]),
    'Stored items left unchanged because they are damaged: 1.5',
    '3 entries omitted. Stored items left unchanged because they are damaged: 0001',
    // No other count is shown beside one that cannot be read at all (review R1-03 of M5-0e).
    ...['１', '-1', 'unknown', '', '٣'].flatMap((count) => [
      `Stored items left unchanged because they are damaged: ${count}`,
      `3 entries omitted. Stored items left unchanged because they are damaged: ${count}`,
      `All 3 source entries were rejected. Stored items left unchanged, a: ${count}`,
      `${count} entries omitted. Stored items left unchanged because they are damaged: 2`,
      `${count} invalid entries were ignored. Stored items left unchanged, a: 2`
    ]),
    '3 entries omitted. Stored items left unchanged',
    // A number of the next sentence is not the count of this one (review R2-02 of M5-0e).
    ...[
      '. HTTP status: 429',
      '; other count: 8',
      '\nOther: 7',
      '! Other: 7',
      '? Other: 7.',
      // Other ends of a line and of a sentence (review R3-02 of M5-0e).
      ...['\u0085', '\u2028', '\u2029', '。', '；', '！', '？'].map(
        (end) => `${end}HTTP status: 429`
      )
    ].flatMap((next) => [
      `Stored items left unchanged because they are damaged${next}`,
      `3 entries omitted. Stored items left unchanged${next}`,
      `All 3 source entries were rejected. Stored items left unchanged${next}`,
      `Stored items left unchanged, a: 1. Stored items left unchanged${next}`,
      `Stored items left unchanged${next}. Stored items left unchanged, b: 1`
    ])
  ])('gives no number for %s', (written) =>
    expect(sourceProblemText(written)).toBe('Unknown reason')
  )

  it.each([
    [
      'Stored items left unchanged because they are damaged: 1',
      '1 record on this Mac was not updated'
    ],
    [
      'Stored items left unchanged, a: 1200. Stored items left unchanged, b: 34.',
      '1,234 records on this Mac were not updated'
    ],
    [
      '3 invalid entries were ignored. Stored items left unchanged, a: 1; Stored items left unchanged, b: 2',
      '3 incomplete items were not used; 3 records on this Mac were not updated'
    ]
  ])('adds the whole numbers of %s', (written, shown) =>
    expect(sourceProblemText(written)).toBe(shown)
  )

  it('calls the text of any item a summary', () => {
    expect(matchReasonText('Summary matches “edge”')).toBe('Summary contains “edge”')
  })
})

describe('why a source failed (S1, S3)', () => {
  afterEach(() => setLanguage('zh'))

  it.each([
    ['arXiv request failed with status 429', '请求太多，来源暂时限制了访问'],
    ['Configured source folo:77 request failed with status 503', '来源的服务暂时不可用'],
    ['GitHub request failed with status 403', '来源拒绝了访问'],
    ['Configured source folo:84 request failed with status 404', '来源的地址已失效'],
    ['Article request failed with status 418', '来源没有正常回复'],
    [
      'Official article access denied (HTTP 403); unstarted detail requests were skipped',
      '来源拒绝了访问'
    ],
    ['The operation was aborted due to timeout', '来源没有及时回复'],
    ['Configured source folo:77 request failed: fetch failed', '连接不上来源'],
    ['fetch failed', '连接不上来源'],
    [
      'Configured source folo:64 redirected outside its fixed HTTPS origin',
      '来源转到了其他地址，没有读取'
    ],
    ['Hugging Face models response exceeds the 5000000 byte safety limit', '内容过大，没有读取'],
    ['Configured source folo:93 returned unexpected content type text/html', '来源的内容格式不对'],
    ['Unexpected token < in JSON at position 0', '来源的内容格式不对'],
    [
      'All 12 source entries were rejected; cached content was retained. 12 entries lack a publication month; issue numbers were not converted to dates',
      '12 条内容都不完整，没有采用'
    ],
    ['3 invalid entries were ignored', '3 条内容不完整，没有采用'],
    [
      '2 entries omitted. Official article access denied (HTTP 401); unstarted detail requests were skipped',
      '2 条内容不完整，没有采用'
    ],
    [
      '3 invalid entries were ignored. Stored items left unchanged because they are damaged: 1. Stored items left unchanged because they are other items: 2',
      '3 条内容不完整，没有采用；3 条本机记录没有更新'
    ],
    ['Stored items left unchanged because they are damaged: 4', '4 条本机记录没有更新'],
    ['Stored items left unchanged because they are damaged: 1.5', '1 条本机记录没有更新'],
    ['Stored items left unchanged because they are damaged: 0001', '1 条本机记录没有更新'],
    ['Something new', '原因未知'],
    [null, '原因未知']
  ])('%s', (written, shown) => expect(sourceProblemText(written)).toBe(shown))

  it.each(['GitHub', 'Hugging Face'])('knows the refused token of %s', (source) => {
    const written = refusedToken(source)
    expect(sourceProblemText(written)).toBe('令牌的格式不对，没有发出请求')
    setLanguage('en')
    expect(sourceProblemText(written)).toBe(
      'The token for the source has the wrong format, so nothing was requested'
    )
  })

  it.each([
    // A source answered this, so a request was sent.
    [
      'Configured source folo:93 returned unexpected content type credential has a space',
      '来源的内容格式不对'
    ],
    [`Configured source folo:93 request failed: ${refusedToken('GitHub')}`, '连接不上来源'],
    [`${refusedToken('GitHub')} fetch failed`, '连接不上来源'],
    [refusedToken('Other'), '原因未知']
  ])('does not take a part of that message for it: %s', (written, shown) =>
    expect(sourceProblemText(written)).toBe(shown)
  )

  it('has a class for every error of the sources, and shows none of their words', () => {
    const files = readdirSync(SOURCES, { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.ts') && !/\.(?:test|testSupport)\.ts$/u.test(file)
    )
    const written = files.flatMap((file) =>
      [
        ...readFileSync(join(SOURCES, file), 'utf8').matchAll(
          /new Error\(\s*(?:'([^']+)'|`([^`]+)`)/gu
        )
      ].map((match) =>
        (match[1] ?? match[2]!)
          .replace('The ${source} credential', 'The GitHub credential')
          .replaceAll(/\$\{[^}]*\}/gu, '7')
      )
    )
    // The programming errors of the application itself are not failures of a source.
    const failures = written.filter((text) => !OWN_ERRORS.test(text))
    expect(failures.length).toBeGreaterThan(50)
    for (const text of failures) {
      const shown = sourceProblemText(text)
      expect(shown, text).not.toBe('原因未知')
      expect(shown, text).not.toMatch(/[A-Za-z]/u)
    }
  })
})
