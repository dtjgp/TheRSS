import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { capture, resizeTo, unified, withReading } from './support/unifiedReading'

const DAY = '2026年12月17日'
const PAPER = 'Example 01'
/** The note of `Example 01`, relative to the source folder. */
const NOTE = 'Literatures/Notes/2601.00101_Example_Layer_Budgets.md'

async function openNote(page: Page): Promise<Locator> {
  const ui = unified(page)
  await ui.day(DAY).click()
  await ui.row(PAPER).click()
  await expect(ui.reader.getByRole('heading', { level: 1 })).toBeFocused()
  return ui.reader
}

/** Puts a note with this text in place of the note of `Example 01`. */
const writeNote = (root: string, ...parts: readonly string[]) =>
  writeFile(join(root, NOTE), ["---\narxiv_id: '2601.00101'\n---\n# 测试", ...parts].join('\n\n'))

const sideways = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector('.tr-reader .tr-scroll') ?? document.documentElement
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scroller.scrollWidth - scroller.clientWidth
    )
  })

test('完整笔记排版公式，写错的公式和金额保持原文', async () => {
  await withReading(
    async ({ page }) => {
      const reader = await openNote(page)
      await expect(reader.locator('.tr-formula--display math')).toHaveCount(5)
      await expect(reader.locator('math munderover').first()).toBeVisible()
      await expect(reader.locator('math mfrac').first()).toBeVisible()
      await expect(reader.locator('math msub').first()).toBeVisible()
      await expect(reader.locator('math mtable')).toHaveCount(2)
      await expect(reader.locator('.tr-formula--display mtr')).toHaveCount(6)

      // One faulty formula stays as it is written; the text after it is complete and shows no error.
      await expect(reader.locator('.tr-formula-source')).toHaveText([
        String.raw`$$ w_l = \frac{s_l}{\sum_{j=1}^{L} s_j $$`
      ])
      await expect(reader.getByText('示例设备的价格从 $5 到 $10 不等。')).toBeVisible()
      await expect(reader.getByRole('heading', { name: '敏感度估计' })).toBeVisible()
      expect(await reader.innerText()).not.toMatch(/ParseError|Expected|merror/u)

      // The formulas really use the macOS math font.
      const fonts = await page.context().newCDPSession(page)
      const { root } = await fonts.send('DOM.getDocument')
      await fonts.send('CSS.enable')
      const { nodeId } = await fonts.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '.tr-formula--display mi'
      })
      const used = await fonts.send('CSS.getPlatformFontsForNode', { nodeId })
      expect(used.fonts.map((font) => font.familyName)).toContain('STIX Two Math')
    },
    { longEdition: true }
  )
})

test('行内公式与文字对齐，不明显撑高行距', async () => {
  await withReading(
    async ({ page }) => {
      const reader = await openNote(page)
      const simple = await reader
        .locator('li', { hasText: '是层数' })
        .evaluate((item) => item.getBoundingClientRect().height)
      const plain = await reader.locator('li', { hasText: '是层数' }).evaluate((item) => {
        const copy = item.cloneNode(false) as HTMLElement
        copy.textContent = '文字'
        item.after(copy)
        const { height } = copy.getBoundingClientRect()
        copy.remove()
        return height
      })
      expect(simple - plain).toBeLessThanOrEqual(1)

      const offset = await reader.locator('li', { hasText: '是层数' }).evaluate((item) => {
        const mark = () => {
          const box = document.createElement('span')
          box.style.cssText = 'display:inline-block;width:1px;height:0'
          return box
        }
        const formula = item.querySelector('.tr-formula')!
        const text = mark()
        formula.before(text)
        const inner = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'mspace')
        formula.querySelector('mrow, mi')!.parentElement!.append(inner)
        const difference =
          text.getBoundingClientRect().bottom - inner.getBoundingClientRect().bottom
        text.remove()
        inner.remove()
        return Math.abs(difference)
      })
      expect(offset).toBeLessThanOrEqual(1)
    },
    { longEdition: true }
  )
})

/** The share of columns in the box that contain a light pixel, measured from the window's picture. */
async function inkedColumns(
  application: ElectronApplication,
  page: Page,
  path: string,
  box: { x: number; y: number; width: number; height: number },
  zoom: number
): Promise<number> {
  const picture = await capture(application, page, path)
  return application.evaluate(
    ({ nativeImage }, input) => {
      const image = nativeImage.createFromBuffer(Buffer.from(input.png, 'base64'))
      const { width } = image.getSize()
      const pixels = image.toBitmap()
      const scale = (width / input.windowWidth) * input.zoom
      const at = (value: number) => Math.round(value * scale)
      let inked = 0
      const columns = at(input.box.width)
      for (let x = 0; x < columns; x++) {
        for (let y = 0; y < at(input.box.height); y++) {
          const offset = ((at(input.box.y) + y) * width + at(input.box.x) + x) * 4
          if (pixels[offset + 1]! > 110) {
            inked++
            break
          }
        }
      }
      return inked / columns
    },
    { png: picture.toString('base64'), box, zoom, windowWidth: 820 }
  )
}

test('过宽的公式只在自己的区域内横向滚动，150% 缩放时花括号完整', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'therss-formula-'))
  try {
    await withReading(
      async ({ application, page }) => {
        await application.evaluate(({ nativeTheme }) => {
          nativeTheme.themeSource = 'dark'
        })
        const reader = await openNote(page)
        const wide = reader.locator('.tr-formula--display', { hasText: '通信' })
        for (const [width, height, zoom] of [
          [1360, 900, 1],
          [820, 600, 1],
          [820, 600, 1.5]
        ] as const) {
          await resizeTo(application, page, width, height, zoom)
          expect(await sideways(page)).toBeLessThanOrEqual(0)
          const ends = await wide.evaluate((area) => {
            const box = area.getBoundingClientRect()
            const formula = area.querySelector('math')!
            area.scrollLeft = 0
            const start = formula.getBoundingClientRect().left - box.left
            area.scrollLeft = area.scrollWidth
            const end = formula.getBoundingClientRect().right - box.right
            area.scrollLeft = 0
            const style = getComputedStyle(area)
            return { start, end, more: area.scrollWidth - area.clientWidth, y: style.overflowY }
          })
          expect(ends.more).toBeGreaterThan(0)
          expect(Math.abs(ends.start)).toBeLessThanOrEqual(1)
          expect(Math.abs(ends.end)).toBeLessThanOrEqual(1)
          expect(ends.y).toBe('hidden')
        }
        // Chromium paints only a part of a long brace unless the style sheet makes its area larger.
        const box = await wide.evaluate((area) => {
          area.scrollIntoView({ block: 'center' })
          const brace = [...area.querySelectorAll('mo')].find((mark) => mark.textContent === '⏟')!
          const { y, height } = brace.getBoundingClientRect()
          const { x, width } = brace.parentElement!.getBoundingClientRect()
          return { x, y, width, height }
        })
        const share = await inkedColumns(application, page, join(folder, 'brace.png'), box, 1.5)
        expect(share).toBeGreaterThan(0.97)
      },
      { longEdition: true }
    )
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test('标题、目录、任务列表和表格中的过宽公式不让文章横向移动', async () => {
  await withReading(
    async ({ application, page, rootA }) => {
      const wide = `$${'x_i+'.repeat(58)}y$`
      await writeNote(
        rootA,
        '## 开始',
        `## 过宽 ${wide}`,
        `- [ ] 待办 ${wide}\n- [x] 完成 ${wide}\n\n- 普通 ${wide}\n\n1. 编号 ${wide}`,
        `> 引用 ${wide}`,
        `| 列 1 | 列 2 |\n|---|---|\n| ${wide} | 0 |`,
        '末尾'
      )
      const reader = await openNote(page)
      await expect(reader.getByText('末尾')).toBeVisible()
      for (const zoom of [1, 1.5]) {
        await resizeTo(application, page, 820, 600, zoom)
        expect(await sideways(page)).toBeLessThanOrEqual(0)
        const areas = await reader.locator('.tr-formula').evaluateAll((formulas) =>
          formulas
            .filter((formula) => !formula.closest('table'))
            .map((formula) => {
              const article = formula.closest('.tr-article')!.getBoundingClientRect()
              const content = formula.querySelector('math')!
              formula.scrollLeft = formula.scrollWidth
              const box = formula.getBoundingClientRect()
              const end = Math.abs(content.getBoundingClientRect().right - box.right)
              formula.scrollLeft = 0
              const start = Math.abs(content.getBoundingClientRect().left - box.left)
              const more = formula.scrollWidth - formula.clientWidth
              return { more: more > 0, inside: box.right <= article.right, end, start }
            })
        )
        expect(areas).toHaveLength(6)
        for (const { more, inside, end, start } of areas) {
          expect([more, inside]).toEqual([true, true])
          expect(Math.max(end, start)).toBeLessThanOrEqual(1)
        }
      }
      // The contents show the source, which has line breaks, and still move to the section.
      const entry = reader.getByRole('navigation', { name: '目录' }).getByRole('button').nth(2)
      await expect(entry).toContainText('过宽 $x_i+x_i+')
      await entry.click()
      await expect(reader.locator('h3', { hasText: '过宽' })).toBeFocused()
    },
    { longEdition: true }
  )
})

test('论文中常见的写法都能排版，相近的文字和代码保持原文', async () => {
  await withReading(
    async ({ page, rootA }) => {
      const inline = [
        ...['x', 'n=5', '5\\%', '10^{-3}', '3.2\\times', 'O(n\\log n)', '\\mathbb{R}^{d}', 'k'],
        ...['KL', 'Acc_{top1}', '2', 'B']
      ]
      const environments = Object.entries({
        cases: '1 & x>0 \\\\ 0 & x\\le 0',
        array: '{cc} a & b \\\\ c & d',
        split: 'f(x)&=a+b \\\\ &=c',
        gather: 'a=b \\\\ c=d',
        bmatrix: '1&2\\\\3&4'
      }).map(([name, content]) => `\\begin{${name}}${content}\\end{${name}}`)
      await writeNote(
        rootA,
        `常见 ${inline.map((tex) => `$${tex}$`).join('、')}。`,
        ...environments.map((tex) => `$$ ${tex} $$`),
        '价格 $5/h+$x$，每小时 $5+$B$',
        '\\[KL(p,q)\\]',
        '\\[\nKL(p,q)\n\\]',
        '\\[ReLU(x)\\]',
        '\\[AB/CD\\]',
        '引用 \\[12\\]、\\[sic\\]',
        '$$ 未闭合\n`echo $$`\n正文 $z$',
        '$$ 未闭合\n\\[x^2\\]',
        '总价 $5×$n$，费用 $5/h×$t$，成本 $5+$Δt$',
        '$$ 未闭合\n准确率 90%（基线 85%），公式 $$y$$',
        '乘积 $2*3*5%$，误差 $90%$±$\\sigma$，代码 $`a%$，*强调 $*b*\\bad$*',
        '$$\n90%\n$$ > 85%（基线甲）',
        '\\[\nx^2\n\\] - 5 = 基线乙',
        '$$ 未闭合\n基线丙 90%，$$- 5$$',
        '`echo\n$$ 50% DONE`\n$$\nx^2\n$$',
        '$$ 超时\n````md\n```\n$$ y $$\n````\n## 后文'
      )
      const reader = await openNote(page)
      await expect(reader.getByRole('heading', { name: '后文' })).toBeVisible()
      const sources = (formulas: Locator) =>
        formulas.evaluateAll((all) =>
          all.map((one) => (one.querySelector('math') ? one.getAttribute('data-tex') : null))
        )
      const common = reader.locator('p', { hasText: '常见' })
      expect(await sources(common.locator('[data-tex]'))).toEqual(inline)
      expect(await sources(reader.locator('.tr-formula--display'))).toEqual([
        ...environments,
        ...['KL(p,q)', 'KL(p,q)', 'ReLU(x)', 'AB/CD', 'x^2', 'x^2']
      ])
      await expect(reader.locator('mtr')).toHaveCount(10)
      await expect(reader.locator('p', { hasText: '价格' })).toHaveText('价格 $5/h+x，每小时 $5+B')
      await expect(reader.locator('p', { hasText: '总价' })).toHaveText(
        '总价 $5×n，费用 $5/h×t，成本 $5+Δt'
      )
      // TeX would hide what follows the percent sign, so these stay as they are written.
      const shown = (await reader.innerText()).replace(/\n+/gu, '\n')
      expect(shown).toContain('$$ 未闭合\n准确率 90%（基线 85%），公式 $$\ny$$')
      expect(shown).toContain('`echo\n$$ 50% DONE`\n$$\n')
      // What follows the end of a formula is a sentence, also with a sign of a quote or a list.
      expect(shown).toContain('$$\n90%\n$$\n> 85%（基线甲）\n')
      await expect(reader.locator('p', { hasText: '基线乙' })).toHaveText('- 5 = 基线乙')
      expect(shown).toContain('基线丙 90%，$$\n- 5$$')
      const product = reader.locator('p', { hasText: '乘积' })
      await expect(product).toHaveText('乘积 $2*3*5%$，误差 $90%$±σ，代码 $`a%$，强调 $*b*\\bad$')
      await expect(product.locator('.tr-formula-source')).toHaveCount(4)
      await expect(reader.getByText('引用 \\[12\\]、\\[sic\\]')).toBeVisible()
      await expect(reader.locator('p code:not(.tr-formula-source)')).toHaveText('echo $$')
      await expect(reader.locator('pre').filter({ hasText: '$$ y $$' })).toHaveCount(1)
    },
    { longEdition: true }
  )
})

test('完整报告按同一规则显示括号、金额、路径和代码', async () => {
  await withReading(async ({ page, rootA }) => {
    await appendFile(
      join(rootA, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-18.md'),
      [
        '',
        '## 验证',
        '\\[x\\]',
        '\\[a-b\\]',
        '\\[12\\] 是引用',
        '试用价 $5/月，预算$B$，路径 $HOME/bin:$PATH',
        '说明 ``a ` $x$ ` b``',
        '$$ 错了\n```sh\n$$ y $$\n```\n## 下一节\n正文 $q$'
      ].join('\n\n')
    )
    const ui = unified(page)
    await ui.day('2026年12月18日').click()
    await ui.list.getByRole('button', { name: '查看完整报告' }).click()
    await expect(ui.report.getByRole('heading', { name: '下一节' })).toBeVisible()
    await expect(ui.report.locator('.tr-formula--display math')).toHaveText(['x', 'a−b'])
    await expect(ui.report.getByText('\\[12\\] 是引用')).toBeVisible()
    await expect(ui.report.locator('p', { hasText: '试用价' })).toHaveText(
      '试用价 $5/月，预算B，路径 $HOME/bin:$PATH'
    )
    await expect(ui.report.locator('p code')).toHaveText('a ` $x$ ` b')
    await expect(ui.report.locator('pre').filter({ hasText: '$$ y $$' })).toHaveCount(1)
    await expect(ui.report.locator('p', { hasText: '正文' }).locator('math')).toHaveCount(1)
  })
})

test('复制得到 LaTeX，旁白能读到公式的结构', async () => {
  await withReading(
    async ({ page }) => {
      const reader = await openNote(page)
      // A synthetic event keeps the system clipboard of the user untouched.
      const copied = await reader.locator('p', { hasText: '归一化权重' }).evaluate((paragraph) => {
        getSelection()!.selectAllChildren(paragraph)
        const data = new DataTransfer()
        paragraph.dispatchEvent(
          new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })
        )
        getSelection()!.removeAllRanges()
        return data.getData('text/plain')
      })
      expect(copied).toBe(
        String.raw`当 $\alpha > 0$ 且 $\beta \le \frac{1}{2}$ 时，归一化权重为 $w_l = \frac{s_l}{\sum_{j=1}^{L} s_j}$，并满足 $\sum_{l} w_l = 1$。这几个行内公式用于检查中文段落的行距。`
      )

      const session = await page.context().newCDPSession(page)
      const { nodes } = await session.send('Accessibility.getFullAXTree')
      const named = (role: string) => nodes.filter((node) => node.role?.value === role)
      expect(named('MathMLMath').length).toBeGreaterThan(10)
      expect(named('MathMLFraction').length).toBeGreaterThan(3)
      expect(named('MathMLTable')).toHaveLength(2)
      // Chromium gives one-letter variables as mathematical italic characters; NFKC removes the style.
      const spoken = new Set(nodes.map((node) => String(node.name?.value ?? '').normalize('NFKC')))
      for (const symbol of ['∑', 'α', 'θ', '任务']) expect([...spoken]).toContain(symbol)
    },
    { longEdition: true }
  )
})

test('恶意和超长的公式不产生链接、请求或停顿', async () => {
  await withReading(
    async ({ page, rootA }) => {
      const requests: string[] = []
      page.on('request', (request) => {
        if (/^https?:/u.test(request.url())) requests.push(request.url())
      })
      const hostile = [
        String.raw`\href{https://evil.example/a}{x}`,
        String.raw`\url{https://evil.example/b}`,
        String.raw`\includegraphics{https://evil.example/c.png}`,
        String.raw`\class{tr-button}{x}`,
        String.raw`\style{position:fixed}{x}`,
        String.raw`\id{root}{x}`,
        String.raw`\def\a{\a\a}\a`,
        String.raw`\begin{alignedat}{100000000}x&=y\end{alignedat}`,
        `\\begin{matrix}${'&'.repeat(64)}x${'\\\\a'.repeat(64)}\\end{matrix}`,
        String.raw`${'\\cancelto{1}{'.repeat(20)}x${'}'.repeat(20)}`,
        `${'{'.repeat(900)}x${'}'.repeat(900)}`,
        'x + '.repeat(5_000) + 'x'
      ]
      await writeNote(rootA, ...hostile.map((tex) => `$$ ${tex} $$`), '正文 $x^2$ 结束')
      const started = Date.now()
      const reader = await openNote(page)
      await expect(reader.getByText('结束')).toBeVisible()
      expect(Date.now() - started).toBeLessThan(5_000)
      await expect(reader.locator('.tr-formula-source')).toHaveCount(hostile.length)
      await expect(reader.locator('.tr-formula')).toHaveCount(1)
      await expect(reader.locator('a[href*="evil"], img, .tr-article [id="root"]')).toHaveCount(0)
      expect(requests).toEqual([])
      expect(await sideways(page)).toBeLessThanOrEqual(0)
    },
    { longEdition: true }
  )
})
