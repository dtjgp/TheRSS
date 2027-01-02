import { describe, expect, it } from 'vitest'
import {
  MAX_MARKDOWN_LINES,
  parseInlineMarkdownTokens,
  parseReaderMarkdownBlocks,
  type InlineToken
} from './readerMarkdown'

/** Every formula has its own part of the text, with the signs; the tests below leave it out. */
function withoutSource<T extends object>(item: T, text: string): T {
  if (!('kind' in item) || item.kind !== 'math') return item
  const { source, ...rest } = item as unknown as { readonly source: string }
  expect(source).toMatch(/^(?:\$|\\[([])[^]*(?:\$|\\[)\]])$/u)
  expect(text).toContain(source)
  return rest as unknown as T
}

const inline = (text: string): readonly InlineToken[] =>
  parseInlineMarkdownTokens(text, true, 'tex').map((token) =>
    token.kind === 'link'
      ? { ...token, label: token.label.map((part) => withoutSource(part, text)) }
      : withoutSource(token, text)
  )
const formulas = (tokens: readonly InlineToken[]) =>
  tokens.flatMap((token) => (token.kind === 'math' ? [token.value] : []))
const blocks = (source: string) => {
  const parsed = parseReaderMarkdownBlocks(source, 'tex')
  if (parsed.kind !== 'blocks') throw new Error('Expected blocks')
  return parsed.blocks.map((block) => withoutSource(block, source))
}

describe('inline formulas', () => {
  it.each([
    ['其中 $s_l$ 表示敏感度，$\\tau_l$ 控制速度。', ['s_l', '\\tau_l']],
    ['$x$', ['x']],
    ['推理快 3$\\times$，内存为 $0.5$ 倍', ['\\times', '0.5']],
    ['top-$k$ 和 $k$-means', ['k', 'k']],
    ['行内 \\(a + b\\) 也可以', ['a + b']],
    ['\\( \\left(x\\right) \\)', ['\\left(x\\right)']],
    ['$5 \\times 10^{-3}$', ['5 \\times 10^{-3}']],
    ['$a \\$ b$', ['a \\$ b']],
    ['$\\text{准确率} = 1$', ['\\text{准确率} = 1']]
  ])('finds the formulas in %s', (source, expected) => {
    expect(formulas(inline(source))).toEqual(expected)
  })

  it.each([
    '价格是 $5 和 $10。',
    '价格是 $5和$10',
    '从$5到$10，共$15',
    '预算 $5，其余 $x 不变',
    '花费 $5亿，占比$x',
    'US$5，HK$6',
    '费用为 5$、10$。',
    'Set $PATH and $HOME first',
    '$ x $',
    '$$',
    '只有一个 $ 符号',
    '转义 \\$x\\$ 不是公式',
    '`$x$` 和 ``$y$``',
    '`echo $HOME` 与 `$PATH`',
    '见 [价格](https://example.org/?q=$USD$)',
    '如 \\[12\\] 所示',
    '\\[ \\] 未完成',
    '\\[x^2\\](https://example.org)',
    '\\(没有结束',
    '\\(\\)'
  ])('leaves %s without a formula', (source) => {
    expect(formulas(inline(source))).toEqual([])
  })

  it.each([
    // Amounts with a unit, next to Chinese text and before a real formula.
    ['试用价 $5/月，预算$B$', ['B']],
    ['每小时$5/卡，基线为$x$', ['x']],
    ['价格 $5/month+$x$', ['x']],
    ['价格 $5–$x$', ['x']],
    ['共$5M和$\\alpha$', ['\\alpha']],
    // The second sign starts the next formula when the text before it cannot end one.
    ['价格 $5/h+$x$', ['x']],
    ['每小时 $5+$B$', ['B']],
    ['共 $5*$n$，$5/h ($x$)，$5>$-y$', ['n', 'x', '-y']],
    ['价格 $5/h+$8/h', []],
    ['总价 $5×$n$，其中 $n$ 是数量。', ['n', 'n']],
    ['费用 $5/h×$t$，成本 $5+$Δt$', ['t', 'Δt']],
    ['$5÷$a$，$5−$b$，$5·$c$，$5±$σ$', ['a', 'b', 'c', 'σ']],
    ['报价 $5/month$x$', ['x']],
    ['延迟 $5 ms$', []],
    // The end of a formula never starts the next one, also when it cannot be typeset.
    ['误差 $90%$±$\\sigma$，值 $$90%$$ 与 $$x$$', ['90%', '\\sigma', '90%', 'x']],
    [
      '$2*3*5%$、\\( a `b \\)、$$[c](d)$$、\\[ e_1 % f \\]',
      ['2*3*5%', 'a `b', '[c](d)', 'e_1 % f']
    ],
    // Names of environment variables and parts of paths.
    ['路径 $HOME/bin:$PATH', []],
    ['$HOME/$USER/data', []],
    ['${HOME}/${USER} 与 $x$', ['x']],
    ['配置 $PATH和$HOME。', []],
    ['在 $HOME/bin和$x$ 中', ['x']],
    ['在 $HOME_DIR目录和$\\alpha$ 中', ['\\alpha']],
    ['$dir/$name.txt', []],
    ['$a/$b', []],
    ['$HOME/$(pwd)', []],
    // Formulas that look a little like them.
    ['$0.5$、top-$k$、$k$NN、$i$th、$x_i$th', ['0.5', 'k', 'k', 'i', 'x_i']],
    ['$3/4$ 与 $2ab$，$n=5$', ['3/4', '2ab', 'n=5']],
    ['$准确率 = 0.9$ 和 $\\text{预算，元}$', ['准确率 = 0.9', '\\text{预算，元}']],
    ['当 $n=$ 5 时 $R^+$D，$[0,1)$x，$3.2\\times$', ['n=', 'R^+', '[0,1)', '3.2\\times']],
    ['$x$-$y$，$\\mathbb{R}_+$D，$x^-$y', ['x', 'y', '\\mathbb{R}_+', 'x^-']]
  ])('keeps every character of amounts and names in %s', (source, expected) => {
    const tokens = parseInlineMarkdownTokens(source, true, 'tex')
    expect(formulas(tokens)).toEqual(expected)
    const shown = tokens.map((token) =>
      token.kind === 'math' ? token.source : token.kind === 'text' ? token.value : ''
    )
    expect(shown.join('')).toBe(source)
  })

  it.each([
    ['``a ` $x$ ` b`` 与 $y$', ['a ` $x$ ` b'], ['y']],
    ['``$x$`` 和 ```$y$ `` $z$```', ['$x$', '$y$ `` $z$'], []],
    ['说明 \\(x `$y$` z\\) 与 $w$', ['$y$'], ['w']],
    ['$a `b$ c` $d$', ['b$ c'], ['d']],
    ['`没有结束 $x$', [], ['x']],
    ['``也没有` 结束 $x$', [], ['x']],
    ['**粗体 `a*b` 与 $x$**', [], []]
  ])('lets inline code win over formulas in %s', (source, code, expected) => {
    const tokens = inline(source)
    expect(tokens.flatMap((token) => (token.kind === 'code' ? [token.value] : []))).toEqual(code)
    expect(formulas(tokens)).toEqual(expected)
  })

  it.each([
    ['\\[ a \\\\[2pt] b^2 \\]', 'a \\\\[2pt] b^2'],
    ['\\( a \\\\(b) \\)', 'a \\\\(b)']
  ])('does not take the line break of %s for a new formula', (source, expected) => {
    expect(formulas(inline(`前 ${source}`))).toEqual([expected])
  })

  it('does not end emphasis with a star in code', () => {
    expect(inline('*斜体 `a*b` 后*')).toEqual([{ kind: 'italic', value: '斜体 `a*b` 后' }])
  })

  it('marks a displayed formula inside a paragraph', () => {
    expect(inline('前 $$x^2$$ 后 \\[y = 1\\]')).toEqual([
      { kind: 'text', value: '前 ' },
      { kind: 'math', value: 'x^2', display: true },
      { kind: 'text', value: ' 后 ' },
      { kind: 'math', value: 'y = 1', display: true }
    ])
  })

  it('shows an escaped dollar sign without the backslash', () => {
    expect(inline('共 \\$5')).toEqual([
      { kind: 'text', value: '共 ' },
      { kind: 'text', value: '$5' }
    ])
  })

  it('does not take the star of a formula for emphasis', () => {
    expect(inline('**最优值 $x^*$** 和 $y^*$')).toEqual([
      { kind: 'bold', value: '最优值 $x^*$' },
      { kind: 'text', value: ' 和 ' },
      { kind: 'math', value: 'y^*' }
    ])
    expect(formulas(inline('5 * 3 与 $x^*$ 和 $y^*$'))).toEqual(['x^*', 'y^*'])
  })

  it('finds a formula in the label of a link but not in its address', () => {
    expect(inline('[方法 $O(n)$](https://example.org/$a$)')).toEqual([
      {
        kind: 'link',
        label: [
          { kind: 'text', value: '方法 ' },
          { kind: 'math', value: 'O(n)' }
        ],
        url: 'https://example.org/$a$'
      }
    ])
  })

  it.each([
    ['openings and then only spaces', '\\('.repeat(8_192) + ' '.repeat(16_383) + 'a'],
    ['openings before a line end', '\\('.repeat(8_192) + '\n' + ' '.repeat(16_000) + '\\)'],
    ['brackets around one long word', '\\[' + 'a'.repeat(32_000) + '\\]'],
    ['brackets around many calls', '\\[' + 'ab('.repeat(10_000) + '\\]'],
    ['brackets around words', '\\['.repeat(8_192) + '词'.repeat(16_000) + '\\]'],
    ['runs of backticks', Array.from({ length: 240 }, (_, n) => '`'.repeat(n + 1)).join(' ')]
  ])('stays fast on %s', (_name, source) => {
    const start = performance.now()
    for (let count = 0; count < 20; count++) inline(source)
    expect(performance.now() - start).toBeLessThan(400)
  })

  it.each(['$', '$a ', '\\(', '\\[', '$$', '](', '`$', '$5 '])(
    'stays fast on a long run of %s',
    (part) => {
      const source = part.repeat(Math.floor(32_000 / part.length))
      const start = performance.now()
      inline(source)
      expect(performance.now() - start).toBeLessThan(500)
    }
  )
})

describe('displayed formulas', () => {
  it.each([
    ['$$ x^2 $$', 'x^2'],
    ['$$\nx^2\n+ y\n$$', 'x^2\n+ y'],
    ['$$ x\n+ y $$', 'x\n+ y'],
    ['\\[ x^2 \\]', 'x^2'],
    ['  \\[\n  x^2\n  \\]', '  x^2'],
    ['\\[x\\]', 'x'],
    ['\\[ a-b \\]', 'a-b'],
    ['\\[-1\\]', '-1'],
    ['\\[2/3\\]', '2/3'],
    ['\\[f(x)\\]', 'f(x)'],
    ['\\[0.5\\]', '0.5'],
    ['\\[KL(p,q)\\]', 'KL(p,q)'],
    ['\\[KL(p, q) / 2\\]', 'KL(p, q) / 2'],
    ['\\[ReLU(x)\\]', 'ReLU(x)'],
    ['\\[MSE(y, yhat)\\]', 'MSE(y, yhat)'],
    ['\\[log(det(A))\\]', 'log(det(A))'],
    ['\\[AB/CD\\]', 'AB/CD'],
    ['\\[TP / FP\\]', 'TP / FP']
  ])('reads %j', (source, expr) => {
    expect(blocks(source)).toEqual([{ kind: 'math', expr }])
  })

  it.each([
    '\\[12\\]',
    '\\[1, 3-5\\]',
    '\\[R2\\]',
    '\\[^1\\]',
    '\\[...\\]',
    '\\[sic\\]',
    '\\[见附录\\]',
    '\\[Smith 2020\\]',
    '\\[Smith(2020)\\]',
    '\\[Smith (2020a), Lee (2021)\\]',
    '\\[Fig. 2(a)\\]',
    '\\[see (the appendix)\\]',
    '\\[and/or\\]',
    '\\[citation needed\\]',
    '\\[KL\\]',
    '\\[x\\](https://example.org)'
  ])('keeps the brackets of %s', (source) => {
    expect(blocks(source)).toEqual([{ kind: 'paragraph', text: source }])
    expect(formulas(inline(`前 ${source}`))).toEqual([])
    const lines = source.replace('\\[', '\\[\n').replace('\\]', '\n\\]')
    expect(blocks(lines)).toEqual([{ kind: 'paragraph', text: lines.replaceAll('\n', ' ') }])
  })

  it('uses the same rule for brackets inside a line and over several lines', () => {
    const source = '当 \\[x\\] 与 \\[a-b\\]、\\[KL(p,q)\\]、\\[AB/CD\\] 时'
    expect(formulas(inline(source))).toEqual(['x', 'a-b', 'KL(p,q)', 'AB/CD'])
    expect(blocks('\\[\nKL(p,q)\n\\]')).toEqual([{ kind: 'math', expr: 'KL(p,q)' }])
  })

  it.each([
    ['$$ 错了', { kind: 'literal-block', text: '$$ 错了' }],
    ['\\[ 错了', { kind: 'paragraph', text: '\\[ 错了' }]
  ])('ends %s at a code block or a section', (open, first) => {
    const code = { kind: 'code', lang: 'sh', code: '$$ y $$\n\\[ z^2 \\]' }
    const heading = { kind: 'heading', level: 2, text: '下一节' }
    const fence = '```sh\n$$ y $$\n\\[ z^2 \\]\n```'
    expect(blocks(`${open}\n${fence}\n## 下一节\n正文 $q$`)).toEqual([
      first,
      code,
      heading,
      { kind: 'paragraph', text: '正文 $q$' }
    ])
    expect(blocks(`${open}\n## 下一节\n$$ w $$`)).toEqual([
      first,
      heading,
      { kind: 'math', expr: 'w' }
    ])
  })

  it('does not join an unclosed formula with the next one', () => {
    expect(blocks('$$ x\n$$ y $$\n正文')).toEqual([
      { kind: 'literal-block', text: '$$ x' },
      { kind: 'math', expr: 'y' },
      { kind: 'paragraph', text: '正文' }
    ])
    expect(blocks('\\[ a\n\\[ b^2 \\]\n正文')).toEqual([
      { kind: 'paragraph', text: '\\[ a' },
      { kind: 'math', expr: 'b^2' },
      { kind: 'paragraph', text: '正文' }
    ])
  })

  it('does not end a formula in code, and ends an open one before code', () => {
    const text = { kind: 'paragraph', text: '`echo $$ \\]` 正文 $x$' }
    const rest = '`echo $$ \\]`\n正文 $x$'
    expect(blocks(`$$ 未闭合\n${rest}`)).toEqual([
      { kind: 'literal-block', text: '$$ 未闭合' },
      text
    ])
    expect(blocks(`\\[ 未闭合\n${rest}`)).toEqual([
      { kind: 'paragraph', text: `\\[ 未闭合 ${text.text}` }
    ])
    // Also when the code is in the line where the formula starts or ends.
    for (const source of ['$$ `$x$` $$', '$$ 见 ``a ` $$`` 与 b $$', '\\[ `x^2 \\]` \\]']) {
      expect(blocks(source)).toEqual([{ kind: 'paragraph', text: source }])
      expect(formulas(inline(source))).toEqual([])
    }
    expect(blocks('$$\nx^2 $$ 见 `$$`')).toEqual([
      { kind: 'math', expr: 'x^2' },
      { kind: 'paragraph', text: '见 `$$`' }
    ])
  })

  it('ends an open formula before one with other signs', () => {
    expect(blocks('$$ 未闭合\n\\[x^2\\]\n正文 $y$')).toEqual([
      { kind: 'literal-block', text: '$$ 未闭合' },
      { kind: 'math', expr: 'x^2' },
      { kind: 'paragraph', text: '正文 $y$' }
    ])
    expect(blocks('\\[ 未闭合\n$$ x^2 $$\n正文')).toEqual([
      { kind: 'paragraph', text: '\\[ 未闭合' },
      { kind: 'math', expr: 'x^2' },
      { kind: 'paragraph', text: '正文' }
    ])
    expect(blocks('\\[ 未闭合\n$$\nx^2\n$$')).toEqual([
      { kind: 'paragraph', text: '\\[ 未闭合' },
      { kind: 'math', expr: 'x^2' }
    ])
    // The line break of TeX can have a length, which looks similar.
    expect(blocks('$$\na \\\\[2pt]\n\\\\[2pt] b\n$$')).toEqual([
      { kind: 'math', expr: 'a \\\\[2pt]\n\\\\[2pt] b' }
    ])
  })

  it('gives the lines of a formula as they are written', () => {
    const formula = '$$ a % 说明\n- b*c*\n  $$'
    const parsed = parseReaderMarkdownBlocks(`${formula} 后文\n\n  \\[ x_1\\]`, 'tex')
    expect(parsed).toMatchObject({
      blocks: [
        { kind: 'math', source: formula },
        { kind: 'paragraph', text: '后文' },
        { kind: 'math', source: '\\[ x_1\\]' }
      ]
    })
  })

  it('ends fenced code only at a fence that is as long as the first', () => {
    const source = '$$ 超时\n````md\n```\n$$ y $$\n```\n````\n## 后文'
    expect(blocks(source)).toEqual([
      { kind: 'literal-block', text: '$$ 超时' },
      { kind: 'code', lang: 'md', code: '```\n$$ y $$\n```' },
      { kind: 'heading', level: 2, text: '后文' }
    ])
  })

  it('loses no text next to a fence', () => {
    expect(blocks('```\na\n``` b\n```\n文字\n```x``` 与 $y$')).toEqual([
      { kind: 'code', lang: '', code: 'a\n``` b' },
      { kind: 'paragraph', text: '文字 ```x``` 与 $y$' }
    ])
    // The name of a language is not shown, so anything else after the fence is a line of the code.
    expect(blocks('```c++\na\n```\n``` 见下文 x\nb')).toEqual([
      { kind: 'code', lang: 'c++', code: 'a' },
      { kind: 'code', lang: '', code: '见下文 x\nb' }
    ])
  })

  it.each([
    ...['> 85%（基线）', '- 5% = 85%', '+ 5% = 95%', '* 2', '2025. 结果', '- [x] 完成'],
    ...['# 5', '#### 5', '---', '***', '___', '```', '```sh']
  ])('reads "%s" after the end of a formula as a sentence', (after) => {
    for (const formula of ['$$\n90%\n$$', '\\[\nx^2\n\\]', '$$ a\n+ b $$'])
      for (const space of ['', ' ']) {
        const [math, ...rest] = blocks(`${formula}${space}${after}\n## 后文`)
        expect(math).toMatchObject({ kind: 'math' })
        expect(rest).toEqual([
          { kind: 'paragraph', text: after },
          { kind: 'heading', level: 2, text: '后文' }
        ])
      }
  })

  it('reads the next line after such a sentence by the usual rules', () => {
    expect(blocks('$$ 未闭合\n准确率 90%，$$- 5$$')).toEqual([
      { kind: 'math', expr: '未闭合\n准确率 90%，' },
      { kind: 'paragraph', text: '- 5$$' }
    ])
    expect(blocks('$$\nx\n$$ > 85%\n> 引用\n\n$$\nx\n$$ - 5\n继续\n- 列表')).toEqual([
      { kind: 'math', expr: 'x' },
      { kind: 'paragraph', text: '> 85%' },
      { kind: 'blockquote', text: '引用' },
      { kind: 'math', expr: 'x' },
      { kind: 'paragraph', text: '- 5 继续' },
      { kind: 'ul', items: [{ text: '列表' }] }
    ])
    expect(blocks('$$\nx\n$$ | a | b |\n| --- | --- |')).toEqual([
      { kind: 'math', expr: 'x' },
      { kind: 'paragraph', text: '| a | b | | --- | --- |' }
    ])
  })

  it('keeps text that follows the formula on the same line', () => {
    expect(blocks('$$x^2$$ 是平方。\n\n$$y$$')).toEqual([
      { kind: 'paragraph', text: '$$x^2$$ 是平方。' },
      { kind: 'math', expr: 'y' }
    ])
    expect(blocks('$$\nx^2\n$$ 是平方。\n下一行')).toEqual([
      { kind: 'math', expr: 'x^2' },
      { kind: 'paragraph', text: '是平方。 下一行' }
    ])
  })

  it('limits an unclosed formula to its own paragraph', () => {
    expect(blocks('$$ x = y\n+ z\n\n## 下一节\n\n$$ w $$')).toEqual([
      { kind: 'literal-block', text: '$$ x = y\n+ z' },
      { kind: 'heading', level: 2, text: '下一节' },
      { kind: 'math', expr: 'w' }
    ])
  })

  it('loses no line that only looks like the start of a formula', () => {
    expect(blocks('文字\n$$x$$ 与 $$y$$\n\\[1\\] 参考\n\\[ 没有结束\n\n$$$$')).toEqual([
      { kind: 'paragraph', text: '文字 $$x$$ 与 $$y$$ \\[1\\] 参考 \\[ 没有结束' },
      { kind: 'paragraph', text: '$$$$' }
    ])
  })

  it('leaves formulas in fenced code alone', () => {
    expect(blocks('```\n$$ x $$\n\\[ y^2 \\]\n```')).toEqual([
      { kind: 'code', lang: '', code: '$$ x $$\n\\[ y^2 \\]' }
    ])
  })

  it('finds the next formula after a start without an end', () => {
    expect(blocks('\\[ a\n\\[ b\n\n\\[\nc^2\n\\]')).toEqual([
      { kind: 'paragraph', text: '\\[ a \\[ b' },
      { kind: 'math', expr: 'c^2' }
    ])
  })

  it('stays fast on many starts without an end', () => {
    const start = performance.now()
    blocks('$$ x\n'.repeat(MAX_MARKDOWN_LINES - 1))
    blocks('\\[ x\n'.repeat(MAX_MARKDOWN_LINES - 1))
    blocks('\\[ x\n' + 'y\n'.repeat(MAX_MARKDOWN_LINES - 2))
    blocks('\\[\n12\n\\]\n'.repeat(MAX_MARKDOWN_LINES / 3 - 1))
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('the syntax of the old interfaces', () => {
  it('does not change without the option', () => {
    expect(parseInlineMarkdownTokens('价格 $5 和 $10')).toEqual([
      { kind: 'text', value: '价格 ' },
      { kind: 'math', value: '5 和 ' },
      { kind: 'text', value: '10' }
    ])
    expect(parseInlineMarkdownTokens('\\(x\\) \\$ $$y$$')).toEqual([
      { kind: 'text', value: '\\(x\\) \\' },
      { kind: 'math', value: ' ' },
      { kind: 'math', value: 'y' },
      { kind: 'text', value: '$' }
    ])
    expect(parseReaderMarkdownBlocks('\\[ x^2 \\]')).toEqual({
      kind: 'blocks',
      blocks: [{ kind: 'paragraph', text: '\\[ x^2 \\]' }]
    })
    expect(parseReaderMarkdownBlocks('$$ x\n\n后文')).toEqual({
      kind: 'blocks',
      blocks: [{ kind: 'literal-block', text: '$$ x\n\n后文' }]
    })
    expect(parseReaderMarkdownBlocks('````md\n```\n正文')).toEqual({
      kind: 'blocks',
      blocks: [
        { kind: 'code', lang: '`md', code: '' },
        { kind: 'paragraph', text: '正文' }
      ]
    })
  })
})
