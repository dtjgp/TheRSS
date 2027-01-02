import { describe, expect, it } from 'vitest'
import { redactSourceError } from './redactSourceError'

const HIDDEN = '[redacted credential]'

// Built at run time, so that no secret scanner reports this file.
const secret = 'q9'.repeat(12)
const NAME = 'password'

describe('redactSourceError', () => {
  it.each([
    [
      'URL user and password',
      `GET https://ada:${secret}@api.example/v1 failed`,
      `GET https://${HIDDEN}@api.example/v1 failed`
    ],
    ['URL user', `https://${secret}@api.example/`, `https://${HIDDEN}@api.example/`],
    [
      'URL password with a slash',
      `https://ada:x/${secret}@api.example/`,
      `https://${HIDDEN}@api.example/`
    ],
    [
      'URL password with a hash',
      `https://ada:x#${secret}@api.example/`,
      `https://${HIDDEN}@api.example/`
    ],
    [
      'URL password cut before the host',
      `failed: https://ada:${secret}`,
      `failed: https://${HIDDEN}`
    ],
    [
      'URL query',
      `(https://api.example/v1?key=${secret}&b=1).`,
      `(https://api.example/v1?${HIDDEN}).`
    ],
    ['URL fragment', `https://api.example/v1#${secret} x`, `https://api.example/v1#${HIDDEN} x`],
    [
      'URL query and fragment',
      `https://api.example/?a=1#${secret}`,
      `https://api.example/?${HIDDEN}`
    ],
    [
      'Authorization Basic',
      `Authorization: Basic ${secret} was refused`,
      `Authorization: ${HIDDEN} was refused`
    ],
    [
      'Authorization Bearer',
      `authorization: Bearer ${secret}, 401`,
      `authorization: ${HIDDEN}, 401`
    ],
    [
      'Authorization in JSON',
      `{"Authorization":"Custom ${secret}","a":1}`,
      `{"Authorization":"${HIDDEN}","a":1}`
    ],
    [
      'Authorization with an unknown scheme',
      `Authorization: Custom ${secret}\nnext`,
      `Authorization: ${HIDDEN}\nnext`
    ],
    ['Bearer', `sent Bearer ${secret} to host`, `sent Bearer ${HIDDEN} to host`],
    ['Hugging Face', `bad hf_${secret}.`, `bad ${HIDDEN}.`],
    ['GitHub ghp', `bad ghp_${secret}`, `bad ${HIDDEN}`],
    ['GitHub gho', `bad gho_${secret}`, `bad ${HIDDEN}`],
    ['GitHub ghs', `bad ghs_${secret}`, `bad ${HIDDEN}`],
    ['GitHub fine-grained', `bad github_pat_${secret}`, `bad ${HIDDEN}`],
    ['sk- with 16 characters', `bad sk-${secret.slice(0, 16)}`, `bad ${HIDDEN}`],
    ['api_key', `api_key=${secret}&x`, `api_key=${HIDDEN}&x`],
    ['apikey', `apikey: ${secret}, x`, `apikey: ${HIDDEN}, x`],
    ['access_token', `access_token = ${secret}`, `access_token = ${HIDDEN}`],
    ['camel case token', `accessToken=${secret}`, `accessToken=${HIDDEN}`],
    ['token in JSON', `{"token":"${secret} \\" b","a":1}`, `{"token":"${HIDDEN}","a":1}`],
    ['secret', `client_secret:${secret}`, `client_secret:${HIDDEN}`],
    ['password', `Password: '${secret}' x`, `Password: '${HIDDEN}' x`],
    ['unclosed quote', `${NAME}="${secret} and`, `${NAME}="${HIDDEN}`],
    [
      'token in escaped JSON',
      `body {\\"token\\":\\"${secret}\\"}`,
      `body {\\"token\\":\\"${HIDDEN}`
    ],
    ['macOS home', `ENOENT /Users/ada/x.json: missing`, `ENOENT [local path]`],
    ['Linux home', `open '/home/ada/x'`, `open '[local path]`],
    ['quoted Bearer', `Bearer "${secret}" x`, `Bearer "${HIDDEN}" x`],
    ['single-quoted Bearer', `Bearer '${secret}'`, `Bearer '${HIDDEN}'`],
    [
      'Authorization with a quoted Bearer',
      `Authorization: Bearer "${secret}" x`,
      `Authorization: ${HIDDEN} x`
    ],
    [
      'Authorization Digest',
      `Authorization: Digest username="${secret}", response="${secret}"\nnext`,
      `Authorization: ${HIDDEN}\nnext`
    ],
    [
      'URL query with an at sign',
      `https://user:pass@api.example/path?email=abc@${secret}`,
      `https://${HIDDEN}@api.example/path?${HIDDEN}`
    ],
    [
      'URL query with an at sign, without a user',
      `https://api.example/path?email=abc@${secret} x`,
      `https://api.example/path?${HIDDEN} x`
    ],
    [
      'URL password with a slash, and a query with an at sign',
      `https://ada:pa/ss@api.example/path?email=a@${secret}`,
      `https://${HIDDEN}@api.example/path?${HIDDEN}`
    ],
    [
      'URL password with an at sign and a slash',
      `https://ada:p@${secret}/x@api.example/`,
      `https://${HIDDEN}@api.example/`
    ],
    [
      'numeric start of a URL password',
      `https://ada:123/${secret}@api.example/`,
      `https://${HIDDEN}@api.example/`
    ],
    [
      'URL password with an apostrophe',
      `https://ada:it's${secret}@api.example/path x`,
      `https://${HIDDEN}@api.example/path x`
    ],
    [
      'quoted URL password with an apostrophe',
      `get 'https://ada:it's${secret}@api.example/path' x`,
      `get 'https://${HIDDEN}@api.example/path' x`
    ],
    [
      'URL password with an apostrophe, cut before the host',
      `https://ada:it's${secret} x`,
      `https://${HIDDEN} x`
    ],
    [
      'URL query with an apostrophe',
      `https://api.example/?q=it's${secret} x`,
      `https://api.example/?${HIDDEN} x`
    ],
    [
      'quoted URL query with a space',
      `"https://api.example/?q=two ${secret}" x`,
      `"https://api.example/?${HIDDEN}" x`
    ],
    ['file URL query', `file:///tmp/test?q=${secret}#x`, `file:///tmp/test?${HIDDEN}`],
    ['file URL user', `file://ada:${secret}@h.example/p`, `file://${HIDDEN}@h.example/p`],
    [
      'quoted home with a space',
      `ENOENT "/Users/first last/${secret}/data.txt" x`,
      `ENOENT "[local path]`
    ],
    [
      'unclosed home with a space',
      `ENOENT '/Users/first last/${secret}/da`,
      `ENOENT '[local path]`
    ],
    [
      'quoted file URL with a space',
      `open "file:///Users/first last/${secret}/x" y`,
      `open "file://[local path]`
    ],
    ['value with a semicolon', `${NAME}=xyz;${secret} x`, `${NAME}=${HIDDEN} x`],
    ['value with a bracket', `api_key=xyz]<${secret}>, x`, `api_key=${HIDDEN}>, x`],
    ['refused token', `Invalid token: ${secret}`, `Invalid token: ${HIDDEN}`],
    ['file URL', `file:///Users/ada/x.json failed`, `file://[local path]`],
    ...(
      [
        ['ENOENT /Users/ada/Library/Application Support/@/@.json', 'ENOENT [local path]'],
        ['open /home/ada/My Files/@ x.txt: denied (13)', 'open [local path]'],
        ['first\n(see /Users/ada/a @) x\r\nlast', 'first\n(see [local path]\r\nlast'],
        ['/Users/ada/@\n/home/ada/@ x\n\nend', '[local path]\n[local path]\n\nend'],
        ['无法读取 /Users/ada/Private @，请重试', '无法读取 [local path]'],
        ['read /Users/ada/Smith, @, /Users/ada/@ c', 'read [local path]'],
        [`scandir '/Users/ada/Parents' @'`, `scandir '[local path]`],
        [`open '/Users/ada/it's my/@' x`, `open '[local path]`],
        ['open “/Users/ada/parents’ files/@.pdf” x', 'open “[local path]'],
        ['{"path":"/Users/ada/Draft \\"A\\" files/@.json"}', '{"path":"[local path]'],
        [
          'open file:///Users/ada/Application%20Support/@/x.json failed',
          'open file://[local path]'
        ],
        ['open file:///Users/ada/Application Support/@/x.json: no', 'open file://[local path]'],
        ['file:///Users/ada/Application Support (https://api.example/@)', 'file://[local path]'],
        ['file://localhost/home/ada/a b/@, no', 'file://[local path]'],
        ['file://ada:@§h.example/Users/ada/@ x', 'file://[local path]'],
        ['https://api.example/home/a /Users/ada/@', 'https://api.example/home/a [local path]'],
        ['[local path] Support/@ x\nnext', '[local path]\nnext'],
        // Credentials after the path, before it, and with the path as their value.
        ...[
          'Authorization: Basic @',
          'Authorization: Token @',
          'token: @',
          `${NAME}: @`,
          'api_key: @',
          'secret: @',
          'Bearer @',
          'https://ada:@§api.example/v1'
        ].map((value) => [`ENOENT /Users/ada/file.txt ${value}`, 'ENOENT [local path]'] as const),
        ['Authorization: Basic @ /Users/ada/@', `Authorization: ${HIDDEN} [local path]`],
        ['token: @ in /Users/ada/a @', `token: ${HIDDEN} in [local path]`],
        ['Bearer @ /Users/ada/@', `Bearer ${HIDDEN} [local path]`],
        [
          'https://ada:@§api.example/v1 /Users/ada/@',
          `https://${HIDDEN}@api.example/v1 [local path]`
        ],
        ['/Users/ada/x token: "a\n@" b\nend', '[local path]\nend'],
        ['api_key: /Users/ada/My Keys/@', `api_key: ${HIDDEN}[local path]`],
        [`${NAME}='/Users/ada/it's my/@' x\n"b"`, `${NAME}=${HIDDEN}[local path]\n"b"`],
        [`${NAME}="/Users/ada/a @" x\nplain "b" c`, `${NAME}=${HIDDEN}[local path]\nplain "b" c`]
      ] as const
    ).map(([input, expected]) => [
      `home with spaces: ${input}`,
      // "§" stands for a real "@".
      input.replaceAll('@', secret).replaceAll('§', '@'),
      expected
    ])
  ])('replaces only the fragment: %s', (_name, input, expected) => {
    expect(redactSourceError(input)).toBe(expected)
    expect(redactSourceError(expected)).toBe(expected)
  })

  it('replaces several fragments and does not shorten the text', () => {
    const tail = 'plain text '.repeat(200)
    const input = `https://a:${secret}@h.example/p?q=${secret} Bearer ${secret} token=${secret} /Users/ada/f\n${tail}`
    expect(redactSourceError(input)).toBe(
      `https://${HIDDEN}@h.example/p?${HIDDEN} Bearer ${HIDDEN} token=${HIDDEN} [local path]\n${tail}`
    )
  })

  it.each([
    'Unexpected token < in JSON at position 0',
    `Unexpected token '<', "<!doctype "... is not valid JSON`,
    'Unexpected token : in JSON at position 4',
    'Install sk-learn first',
    'https://api.example:8443/v1/search returned 503, retry later.',
    'https://api.example/home/index.html, http://[::1]:80/x',
    'https://registry.example/@scope/name',
    'The Bearer token is missing',
    '来源返回了错误：超时（30 秒）\n  第二行',
    'tokens: 5',
    'GET https://[::1]',
    '(see https://[::1]), [https://api.example/v1], {https://api.example/a_(b)}',
    '"https://api.example/v1" and \'https://api.example/v2\', done',
    '{"url":"https://api.example/v1","owner":"team@api.example"}',
    '"https://api.example returned 503"',
    'https://registry.example/react@19.0.0/index.js',
    'https://localhost:4873/@scope/name',
    'file:///tmp/a@b.txt',
    'Unexpected token: expected a string',
    'Unexpected token: null',
    'Unexpected token: "}", expected "]"',
    'Unexpected token : at 0',
    'missing token: expected comma',
    'Invalid token: expected identifier',
    'Tokenizer failed to parse token: true',
    'The Bearer scheme is invalid',
    ''
  ])('keeps ordinary text: %s', (text) => {
    expect(redactSourceError(text)).toBe(text)
    expect(redactSourceError(text, 500)).toBe(text)
  })

  it('changes nothing more when it runs again', () => {
    const parts = [
      `/Users/ada/a b`,
      `file:///home/ada/x`,
      `https://ada:${secret}@api.example/home/p?q=1`,
      'https://api.example/v1',
      `token: ${secret}`,
      'Authorization: ',
      `Bearer "${secret}"`,
      `${NAME}='`,
      '"',
      "it's",
      '\\"',
      '(',
      ')',
      '”',
      '\n',
      ', '
    ]
    for (const first of parts)
      for (const second of parts)
        for (const third of parts)
          for (const space of ['', ' ']) {
            const input = [first, second, third, 'end'].join(space)
            const once = redactSourceError(input)
            expect(redactSourceError(once), JSON.stringify(input)).toBe(once)
            // Without a space, the path is a part of the web address before it.
            if (space) expect(once).not.toMatch(new RegExp(`ada|${secret}`, 'u'))
          }
  })

  describe('shows nothing after the start of a home folder, and no credential', () => {
    // Each word after the start of a home folder contains PRIVATE.
    const PRIVATE = 'Q7'
    const folders = [
      `/Users/${PRIVATE}a/${PRIVATE}b.json`,
      `/home/${PRIVATE}a/${PRIVATE}b ${PRIVATE}c/${PRIVATE}d.json`,
      `/Users/ ${PRIVATE}a/${PRIVATE}b's ${PRIVATE}c@${PRIVATE}d?${PRIVATE}e`,
      `file:///Users/${PRIVATE}a/${PRIVATE}b ${PRIVATE}c/${PRIVATE}d.json`,
      `file:///Users/${PRIVATE}a/${PRIVATE}b%20${PRIVATE}c/${PRIVATE}d.json`,
      `file://${PRIVATE}u:${PRIVATE}p@h.example/home/${PRIVATE}a ${PRIVATE}b`
    ]
    const fields = [
      'token',
      'API_KEY',
      'client_secret',
      NAME,
      'Authorization',
      'Unexpected token',
      'Error reading secret'
    ]
    const separators = [': ', '=', ':', ' = ', '":']
    const wrappers = ['|', '"|"', "'|'", '<|>', '`|`', '@|', '@"|"', '\\"|\\"', '"|', '(|)']
    const addresses = [
      '',
      '"https://api.example/v1" ',
      '"https://api.example/v1?q=1", ',
      '"https://api.example/?q=1 "',
      "'https://api.example/home/a b' ",
      `<https://ada:${secret}@api.example/home/a> `,
      '{"url":"https://api.example/x","path":"'
    ]

    const check = (input: string) => {
      const result = redactSourceError(input)
      for (const hidden of [PRIVATE, secret])
        if (result.includes(hidden)) expect.fail(`${JSON.stringify(input)} gives ${result}`)
      const again = redactSourceError(result)
      if (again !== result) expect.fail(`${JSON.stringify(input)} gives ${result}, then ${again}`)
      return result
    }

    it.each(fields)('in each combination with %s', (field) => {
      for (const separator of separators)
        for (const wrapper of wrappers)
          for (const address of addresses)
            for (const folder of folders) {
              const wrap = (value: string) => wrapper.replace('|', () => value)
              const credential = field + separator + wrap(secret)
              for (const text of [
                `${address}${field}${separator}${wrap(folder)}`,
                `${address}open ${wrap(folder)}`,
                `${address}${credential} open ${wrap(folder)}`,
                `${address}open ${wrap(folder)} ${credential}`,
                `${address}${credential}\n${wrap(folder)} ${credential}`
              ]) {
                const result = check(`${text} ${PRIVATE}z`)
                if (!result.endsWith('[local path]')) expect.fail(`${text} gives ${result}`)
              }
            }
    })

    it.each([
      'token: <file:///Users/ada/Library/Application Support/Q7/key.json>',
      'Unexpected token: <file:///Users/ada/Library/Application Support/Q7/key.json>',
      'API_KEY=@"file:///Users/ada/Library/Application Support/Q7/key.json"',
      'Error reading secret: file:///Users/ada/Library/Application Support/Q7/key.json',
      'open <file:///Users/ada/Library/Application Support/Q7/key.json>',
      `${NAME}: "file:///Users/ada/Library/Application Support/Q7/key.json"`,
      '"https://api.example/?q=1 "file:///Users/ada/Library/Application Support/Q7/key.json"',
      'GET "https://host.example/home/Report 1.pdf?sig=Q7"',
      'GET "https://host.example/Users/Report 1.pdf?X-Amz-Signature=Q7"',
      'GET "https://host.example/home/Report 1.pdf?sig=Q7',
      'GET "https://host.example/home/Report https://b.example/ 1.pdf?sig=Q7"',
      'open "/Users/ Q7/My Folder"',
      // The credential goes on after the line of the path.
      'open /Users/ada/x token: "a\nQ7" b',
      'open file:///Users/ada/x?token="a\nQ7" b',
      // One rule must not hide the start of what another rule looks for.
      'Bearer https://api.example/v1?q=1 /Users/ada/Q7 Q7',
      'token: https://api.example/v1?q=Q7,[redacted credential] /Users/ada/Q7',
      `"https://api.example/v1 failed? ${NAME}="Q7"`,
      `"https://api.example/v1?x=1 API_KEY=@"Q7"`,
      `Bearer token: Q7`,
      `/Users/ada/x Authorization: ${NAME}="a\nQ7" b`,
      // The home folder is inside another address, or inside its quotation marks.
      '"https://api.example/v1 cannot read /Users/ada/Q7 x?y"',
      '"https://api.example/v1 for https://ada:Q7@api.example/?q=1"',
      '{"url":"https://api.example/x","path":"/Users/ada/a@Q7 Q7"}',
      'https://api.example/v1?from=file:///Users/ada/a Q7',
      'https://ada:file:///Users/x@Q7.example Q7',
      'https://api.example/v1[local path] Q7'
    ])('in the sample: %s', (input) => {
      check(input)
    })

    it.each([
      [
        'GET "https://host.example/home/a b.pdf?x=1" y',
        `GET "https://host.example/home/a b.pdf?${HIDDEN}" y`
      ],
      ['token: <file:///Users/ada/a b>', `token: ${HIDDEN}[local path]`],
      [`${NAME}="" for ada, token: ${secret} x`, `${NAME}="${HIDDEN}" for ada, token: ${HIDDEN} x`],
      ['https://home/a and "https://api.example/Users/a b"', undefined],
      ["'https://localhost:3000 refused. Retry?'", undefined],
      ['"https://api.example/v1 failed. Retry?"', undefined]
    ])('and keeps the other text: %s', (input, expected) => {
      expect(redactSourceError(input)).toBe(expected ?? input)
    })

    it('removes the internal mark from the text before it looks for credentials', () => {
      const input = `a\uE000b tok\uE000en: ${secret} /Users\uE000/ada/x\nc\uE000 d`
      expect(redactSourceError(input)).toBe(`ab token: ${HIDDEN} [local path]\nc d`)
    })
  })

  it.each([
    ['brackets in a path', '/Users/a/tmp/', ')'],
    ['brackets in an address', 'https://api.example/', ')'],
    ['quotation marks in an address', '"https://api.example/', '"@'],
    ['one long word', '', 'a'],
    ['paths', '', "'/Users/a/b' "],
    ['lines', '', '/Users/a/b\n'],
    ['quoted addresses', '', '<https://a.example/b '],
    ['folders in an address', 'https://a.example', '/home/'],
    ['names in one word', '', 'token='],
    ['headers', '', 'Authorization: '],
    ['quoted values', '', `${NAME}="/Users/a/b" `],
    ['open values', '', `${NAME}='a "`]
  ])('takes linear time: %s', (_name, start, repeated) => {
    const text = start + repeated.repeat(32_768 / repeated.length) + 'X'
    const times = [1, 2, 3].map(() => {
      const before = performance.now()
      redactSourceError(text)
      return performance.now() - before
    })
    // About 1 ms; a quadratic search needs far more than this limit.
    expect(Math.min(...times)).toBeLessThan(50)
  })

  describe('a stored text that has reached its limit', () => {
    const cut = (end: string) => 'x '.repeat(300).slice(0, 499 - end.length) + ' ' + end
    it.each([
      ['a short sk- value', 'sk-abc', HIDDEN],
      ['a URL without a path', 'https://ada', `https://${HIDDEN}`],
      ['a numeric password', 'https://ada:123', `https://${HIDDEN}`],
      ['a cut placeholder', '[redacted cre', HIDDEN],
      ['an unclosed Bearer', `Bearer "${secret}`, `Bearer "${HIDDEN}`],
      ['an unclosed header', `Authorization: Bearer "${secret}`, `Authorization: ${HIDDEN}`],
      ['a cut escape', `${NAME}="${secret}\\`, `${NAME}="${HIDDEN}`],
      ['a cut path', `open '/Users/ada/it's my/${secret}`, `open '[local path]`],
      ['a cut file address', `file:///Users/ada/a b/${secret}`, 'file://[local path]'],
      ['a cut numeric password', 'https://ada:12/ab', `https://${HIDDEN}`]
    ])('hides an uncertain end: %s', (_name, end, expected) => {
      const stored = cut(end)
      expect(stored).toHaveLength(500)
      const redacted = redactSourceError(stored, 500)
      expect(redacted).toBe(stored.slice(0, -end.length) + expected)
      expect(redactSourceError(`${end} more`, 500)).toBe(
        end.startsWith('[') ? `${end} more` : redactSourceError(`${end} more`)
      )
    })

    it('keeps the end when it cannot be a credential', () => {
      const stored = cut('https://api.example/v1')
      expect(redactSourceError(stored, 500)).toBe(stored)
    })
  })
})
