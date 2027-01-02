import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { DiscoverSnapshot, DiscoverSource } from '../src/shared/discover'
import { resizeTo } from './support/unifiedReading'
import { prepareTrial, startTrial, withTrial, type OpenTrial } from './support/unifiedTrial'

/** The discover page with the simulated plan, the simulated sources and a real database. */

const QUESTION = '小设备上的结构化剪枝'
const PAPERS = [
  '【模拟】Sparse Memory Routing',
  '【模拟】Layer Budgets for Small Devices',
  '【模拟】Measured Energy of Pruned Networks'
]
const ONLY_ARXIV = ['arXiv']

function discover(page: Page) {
  const pane = page.getByRole('region', { name: '发现', exact: true })
  const button = (name: string | RegExp) => pane.getByRole('button', { name, exact: true })
  return {
    pane,
    button,
    question: pane.getByRole('textbox', { name: '研究问题' }),
    rows: pane.locator('[data-result]'),
    row: (title: string) => pane.getByRole('button', { name: title, exact: true }),
    meta: pane.locator('.tr-row-meta'),
    filter: (name: string) => pane.getByRole('combobox', { name }),
    count: (text: string) => pane.getByRole('heading', { name: text, exact: true }),
    text: (text: string | RegExp) => pane.getByText(text),
    sources: pane.getByRole('button', { name: /个来源$/u }),
    notice: (text: string | RegExp) => pane.locator('.tr-notice').filter({ hasText: text }),
    detail: (name: string) =>
      pane
        .locator('.tr-search-details dl > div')
        .filter({ has: page.getByText(name, { exact: true }) })
        .locator('dd'),
    reader: page.getByRole('region', { name: '论文详情' })
  }
}
type Discover = ReturnType<typeof discover>

const openPage = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click()

async function openDiscover(page: Page): Promise<Discover> {
  await openPage(page, '发现')
  const ui = discover(page)
  await expect(ui.sources).toBeEnabled()
  return ui
}

/** Leaves only these sources chosen, by the names in the menu. */
async function chooseSources(page: Page, ui: Discover, names: readonly string[]): Promise<void> {
  await ui.sources.click()
  const menu = page.getByRole('menu', { name: '选择来源' })
  for (const item of await menu.getByRole('menuitemcheckbox').all()) {
    const wanted = names.includes(await item.innerText())
    if (((await item.getAttribute('aria-checked')) === 'true') !== wanted) await item.click()
  }
  await page.keyboard.press('Escape')
  await expect(ui.sources).toHaveText(`${names.length} / 22 个来源`)
}

async function search(ui: Discover, question: string): Promise<void> {
  await ui.question.fill(question)
  await ui.question.press('Enter')
}

const latest = (page: Page): Promise<DiscoverSnapshot> =>
  page.evaluate(async () => (await window.therss!.getLatestDiscover())!)
const sourceName = (source: DiscoverSource) => `source:${source}` as const

/** The time as the page writes it, on the clock of this computer. */
function written(value: string): string {
  const time = new Date(value)
  const two = (part: number) => String(part).padStart(2, '0')
  return `${time.getMonth() + 1}月${time.getDate()}日 ${two(time.getHours())}:${two(time.getMinutes())}`
}

interface ItemChange {
  readonly externalId: string
  readonly title: string
  readonly publishedAt?: string
  readonly source?: DiscoverSource
  readonly kind?: string
}
/** One result that the fixed plan finds. */
const itemOf = ({
  externalId,
  title,
  publishedAt = '2026-12-18T00:00:00.000Z',
  source = 'arxiv',
  kind = 'paper'
}: ItemChange) => ({
  id: `${source}:${externalId}`,
  source,
  kind,
  externalId,
  title,
  summary: 'Synthetic text about edge intelligence.',
  url:
    source === 'arxiv'
      ? `https://arxiv.org/abs/${externalId}`
      : source === 'github'
        ? `https://github.com/${externalId}`
        : `https://synthetic.example/${externalId}`,
  publishedAt,
  updatedAt: publishedAt,
  authors: [],
  categories: [],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
})

test('B1: 一个来源失败时结果可用，只重试该来源，不重新生成计划', async () => {
  await withTrial(async ({ page, control }) => {
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ['arXiv', 'GitHub', 'Hugging Face', 'OpenAI'])
    await search(ui, QUESTION)
    await expect(ui.count('5 条结果')).toBeVisible()
    for (const title of PAPERS) await expect(ui.row(title)).toBeVisible()
    await expect(ui.notice('1 个来源没有完成：GitHub（失败）')).toBeVisible()
    const before = await latest(page)

    await ui.button('重试未完成的来源').click()
    await expect(ui.count('7 条结果')).toBeVisible()
    await expect(ui.row('【模拟】trial-example/edge-routing')).toBeVisible()
    await expect(ui.text(/没有完成/u)).toHaveCount(0)
    await expect(ui.text(/不在新的结果中/u)).toHaveCount(0)
    await ui.row(PAPERS[0]!).click()
    await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(PAPERS[0]!)

    expect(await control('calls')).toEqual({
      plan: 1,
      'source:arxiv': 1,
      'source:github': 2,
      'source:folo:64': 1,
      'source:folo:182': 1
    })
    const after = await latest(page)
    expect(after.id).not.toBe(before.id)
    expect(after.plan).toEqual(before.plan)
    expect(after.provenance).toEqual(before.provenance)
    expect(Object.values(await control('blocked')).filter((count) => count > 0)).toEqual([])
  })
})

test('B2: 取消检索后保留已返回的结果，重新启动后仍是同一个会话', async () => {
  const trial = await prepareTrial()
  try {
    const first = await startTrial(trial)
    let id: string
    let titles: readonly string[]
    try {
      const { page, control } = first
      const ui = await openDiscover(page)
      await chooseSources(page, ui, [
        'arXiv',
        'Hugging Face',
        'OpenAI',
        'MDPI',
        'TechCrunch',
        'The Verge',
        'WIRED',
        'Solidot'
      ])
      // The sources are asked in groups of four in a fixed order; these are the second group.
      for (const source of ['folo:79', 'folo:172', 'folo:257', 'folo:312'] as const)
        await control('pause', sourceName(source))
      await search(ui, QUESTION)
      await expect(ui.text('已完成 4 / 8 个来源')).toBeVisible()
      await expect(ui.rows).toHaveCount(0)
      await ui.button('取消').click()
      await expect(ui.text('检索已取消。4 个来源没有完成。')).toBeVisible()
      for (const title of PAPERS) await expect(ui.row(title)).toBeVisible()
      await expect(ui.button('检索')).toBeEnabled()
      ;({ id } = await latest(page))
      titles = await ui.rows.allInnerTexts()
    } finally {
      await first.application.close()
    }

    const again = await startTrial(trial)
    try {
      const ui = await openDiscover(again.page)
      await expect(ui.text('检索已取消。4 个来源没有完成。')).toBeVisible()
      await expect(ui.question).toHaveValue(QUESTION)
      expect(await ui.rows.allInnerTexts()).toEqual(titles)
      expect((await latest(again.page)).id).toBe(id)
      expect(await again.control('calls')).toEqual({})
    } finally {
      await again.application.close()
    }
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

test('生成计划时取消：不产生会话，运行中写的问题保留，不会自动再次检索', async () => {
  await withTrial(async ({ page, control }) => {
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ONLY_ARXIV)
    await search(ui, '第一个问题')
    await expect(ui.count('3 条结果')).toBeVisible()
    const { id } = await latest(page)

    await control('pause', 'plan')
    await search(ui, '第二个问题')
    await expect(ui.text('正在生成检索计划')).toBeVisible()
    await expect(ui.sources).toBeDisabled()
    await expect(ui.button('第一个问题')).toBeDisabled()
    await ui.question.fill('第三个问题')
    // Another page and back: the run and the new text are still there.
    await openPage(page, '今日')
    await openPage(page, '发现')
    await expect(ui.text('正在生成检索计划')).toBeVisible()
    await ui.button('取消').click()
    await expect(page.getByRole('status').getByText('已取消，没有产生新结果。')).toBeVisible()
    await expect(ui.question).toHaveValue('第三个问题')
    await expect(ui.notice('尚未检索。下面是“第一个问题”的结果。')).toBeVisible()
    await expect(ui.rows).toHaveCount(3)
    await control('release', 'plan')

    expect((await latest(page)).id).toBe(id)
    expect((await control('calls')).plan).toBe(2)
    await expect(ui.button('检索')).toBeEnabled()

    // A second click at the place of “cancel” is no new search; other words and Enter are.
    await control('answer', 'plan', { error: 'Synthetic failure of the plan' })
    await search(ui, '第四个问题')
    await expect(ui.notice('没有生成检索计划。问题和选择都已保留。')).toBeVisible()
    await expect(ui.question).toHaveValue('第四个问题')
    await expect(ui.rows).toHaveCount(3)
    expect((await control('calls')).plan).toBe(3)
  })
})

test('生成计划失败后，运行中写的新问题不会被“重试”发送', async () => {
  await withTrial(async ({ page, control }) => {
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ONLY_ARXIV)
    const failure = ui.notice('没有生成检索计划。问题和选择都已保留。')
    const fail = () => control('answer', 'plan', { error: 'Synthetic failure of the plan' })
    await fail()
    await control('pause', 'plan')
    await search(ui, '甲问题')
    await expect(ui.text('正在生成检索计划')).toBeVisible()
    await ui.question.fill('乙问题')
    await control('release', 'plan')
    await expect(failure).toBeVisible()
    await expect(ui.button('重试')).toHaveCount(0)
    await expect(ui.question).toHaveValue('乙问题')
    expect((await control('calls')).plan).toBe(1)

    // The same question again: now the failed search can be repeated as it was.
    await fail()
    await search(ui, '乙问题')
    await expect(failure.getByRole('button', { name: '重试' })).toBeVisible()
    await failure.getByRole('button', { name: '重试' }).click()
    await expect(ui.count('3 条结果')).toBeVisible()
    expect((await control('calls')).plan).toBe(3)
    expect((await latest(page)).intent).toBe('乙问题')
  })
})

test('按住 Enter 只检索一次，也不会取消', async () => {
  await withTrial(async ({ page, control }) => {
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ONLY_ARXIV)
    await ui.question.fill(QUESTION)
    await control('pause', 'plan')
    await ui.button('检索').focus()
    // Without a release in between, the browser sees the later ones as repeats of the same press.
    for (let press = 0; press < 4; press += 1) {
      await page.keyboard.down('Enter')
      await page.waitForTimeout(300)
    }
    await expect(ui.button('取消')).toBeFocused()
    expect((await control('calls')).plan).toBe(1)
    await control('release', 'plan')
    await expect(ui.count('3 条结果')).toBeVisible()
    await page.waitForTimeout(600)
    await page.keyboard.down('Enter')
    await expect(ui.text('正在生成检索计划')).toHaveCount(0)
    await page.keyboard.up('Enter')
    expect((await control('calls')).plan).toBe(1)

    // Another press is another action.
    await control('pause', 'plan')
    await page.keyboard.press('Enter')
    await expect(ui.text('正在生成检索计划')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status').getByText('已取消，没有产生新结果。')).toBeVisible()
    await control('release', 'plan')
    expect((await control('calls')).plan).toBe(2)
  })
})

test('滚动后改写问题，仍写明下面是哪个问题的结果', async () => {
  await withTrial(async ({ application, page, control }) => {
    await control('answer', 'source:arxiv', {
      value: Array.from({ length: 30 }, (_, index) =>
        itemOf({
          externalId: `2601.4${String(index).padStart(4, '0')}v1`,
          title: `Paper ${index} on edge intelligence`
        })
      )
    })
    await resizeTo(application, page, 1360, 760)
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ONLY_ARXIV)
    await search(ui, '原来的问题')
    await expect(ui.count('显示 24 / 30 条')).toBeVisible()
    const owner = ui.notice('尚未检索。下面是“原来的问题”的结果。')
    for (const [width, height, zoom] of [
      [1360, 760, 1],
      [820, 600, 1],
      [820, 600, 1.5]
    ] as const) {
      await resizeTo(application, page, width, height, zoom)
      await ui.question.fill('新的问题')
      await ui.rows.last().focus()
      await ui.rows.last().scrollIntoViewIfNeeded()
      await expect(ui.rows.last()).toBeInViewport({ ratio: 1 })
      await expect(owner).toBeInViewport({ ratio: 1 })
      // A focused row above the others is not below that line.
      await ui.rows.nth(12).focus()
      const covered = await page.evaluate(() => {
        const line = document.querySelector('.tr-owner')!.getBoundingClientRect()
        return document.activeElement!.getBoundingClientRect().top < line.bottom
      })
      expect(covered).toBe(false)
      expect(await overflows(page)).toEqual([])
      await ui.question.fill('原来的问题')
      await expect(owner).toHaveCount(0)
    }
  })
})

test('C3: 收录状态在列表、详情和筛选中一致，可以单独重新检查', async () => {
  const trial = await prepareTrial()
  const records = join(trial.vault, 'raw/paper_records')
  const notes = 'Literature/Paper_Notes/L2_Structured/Model_Compression'
  const record = (name: string, id: string, note?: string) =>
    writeFile(
      join(records, `${name}.md`),
      `---\narxiv_id: "${id}"\n${note ? `paper_note: "${note}"\n` : ''}---\n`
    )
  // The identifier, what the list and the information line say, and whether it counts as recorded.
  const cases = [
    ['2601.10001', '已收录', '已收录到知识库', true],
    ['2601.10002', '已收录，无笔记', '已收录到知识库，只有记录，没有笔记', true],
    ['2601.10003', '笔记缺失', '知识库有记录，但笔记文件已不存在', false],
    ['2601.10004', '记录重复', '知识库中有多条记录对应这篇论文', false],
    ['2601.10005', '', '知识库中没有', false],
    ['2601.10006', '读不到知识库', '读不到知识库', false]
  ] as const
  try {
    await mkdir(records, { recursive: true })
    await writeFile(
      join(trial.vault, notes, 'one.md'),
      `---\narxiv_id: "${cases[0][0]}"\n---\n# 模拟笔记\n`
    )
    await record('one', cases[0][0], `${notes}/one.md`)
    await record('two', cases[1][0])
    await record('three', cases[2][0], `${notes}/three.md`)
    await record('four-a', cases[3][0])
    await record('four-b', cases[3][0])
    await record('six', cases[5][0], '../outside.md')
    const { application, page, control } = await startTrial(trial)
    try {
      const titleOf = (id: string) => `Synthetic paper ${id} about edge intelligence`
      await control('answer', 'source:arxiv', {
        value: cases.map(([id]) => itemOf({ externalId: `${id}v2`, title: titleOf(id) }))
      })
      const ui = await openDiscover(page)
      await chooseSources(page, ui, ONLY_ARXIV)

      // Nothing can be read at first, so the filter says nothing about a single paper.
      const schema = join(trial.vault, '_schema.md')
      await rename(schema, `${schema}.away`)
      // A result of another year is shown with its year, so the page has one day in every run.
      await page.clock.setFixedTime(new Date(2026, 11, 31, 12))
      await search(ui, QUESTION)
      await expect(ui.rows).toHaveCount(6)
      await expect(ui.notice('读不到知识库')).toBeVisible()
      await expect(ui.filter('知识库')).toBeDisabled()
      await rename(`${schema}.away`, schema)
      await ui.notice('读不到知识库').getByRole('button', { name: '重新检查' }).click()
      await expect(ui.filter('知识库')).toBeEnabled()

      const lineOf = (id: string, status: string) =>
        [`arXiv ${id}`, '12月18日', ...(status ? [status] : [])].join(' · ')
      const lines = () => ui.meta.allInnerTexts()
      const expected = cases.map(([id, status]) => lineOf(id, status))
      expect((await lines()).sort()).toEqual([...expected].sort())
      await ui.filter('知识库').selectOption('已收录')
      await expect(ui.count('显示 2 / 6 条')).toBeVisible()
      expect((await lines()).sort()).toEqual(expected.slice(0, 2))
      await ui.filter('知识库').selectOption('未收录或未确认')
      await expect(ui.count('显示 4 / 6 条')).toBeVisible()
      await ui.filter('知识库').selectOption('全部')

      const wikiLine = (text: string) => ui.reader.getByText(`${text} 重新检查`, { exact: true })
      for (const [id, , detail] of cases) {
        await ui.row(titleOf(id)).click()
        await expect(wikiLine(detail)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(ui.row(titleOf(id))).toBeFocused()
      }

      // Two records change; only the paper that is checked again changes on the page.
      await rm(join(records, 'four-b.md'))
      await record('five', cases[4][0])
      await ui.row(titleOf(cases[4][0])).click()
      await ui.reader.getByRole('button', { name: '重新检查' }).click()
      await expect(wikiLine(cases[1][2])).toBeVisible()
      await page.keyboard.press('Escape')
      const changed = cases.map(([id, status]) =>
        lineOf(id, id === cases[4][0] ? '已收录，无笔记' : status)
      )
      expect((await lines()).sort()).toEqual([...changed].sort())
    } finally {
      await application.close()
    }
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

test('C5: 检索详情默认收起，内容完整，重试后只有检索时间改变', async () => {
  await withTrial(async ({ page, control }) => {
    const plan = {
      version: 'discover-plan-v1',
      intentSummary: '<b>模拟</b>的计划摘要',
      arxiv: {
        categories: ['cs.LG', 'cs.AR'],
        keywords: ['edge intelligence', 'sparse memory routing'],
        excludeKeywords: ['survey']
      },
      github: {
        keywords: ['edge intelligence'],
        topics: ['edge-intelligence'],
        languages: ['Python']
      },
      constraintGroups: [['edge intelligence', 'small device'], ['synthetic']],
      rationale: '模拟的计划理由'
    }
    await control('answer', 'plan', {
      value: { content: JSON.stringify(plan), inputTokens: null, outputTokens: null }
    })
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ['arXiv', 'GitHub', '科学网'])
    await search(ui, QUESTION)
    await expect(ui.count('3 条结果')).toBeVisible()
    const details = ui.pane.locator('details')
    await expect(details).not.toHaveAttribute('open')
    await ui.text('检索详情').click()

    const before = await latest(page)
    const { provenance } = before
    for (const [name, value] of [
      ['检索时间', written(before.createdAt)],
      ['状态', '部分完成'],
      ['研究问题', QUESTION],
      ['计划摘要', '<b>模拟</b>的计划摘要'],
      ['计划理由', '模拟的计划理由'],
      ['arXiv 类别', 'cs.LG、cs.AR'],
      ['arXiv 关键词', 'edge intelligence、sparse memory routing'],
      ['排除的关键词', 'survey'],
      ['GitHub 关键词', 'edge intelligence'],
      ['GitHub 主题', 'edge-intelligence'],
      ['GitHub 语言', 'Python'],
      ['必须同时满足', 'edge intelligence 或 small devicesynthetic'],
      ['arXiv', '完成，3 条'],
      ['GitHub', '失败，0 条模拟的失败：GitHub 第一次总是失败，重试会成功。'],
      ['科学网', '没有结果'],
      ['OpenAI', '未检索'],
      ['执行方式', '模型服务（模拟模型服务）'],
      ['模型', provenance.model],
      ['提示词版本', provenance.promptVersion],
      ['使用研究背景', '否'],
      ['输入校验值', provenance.inputHash],
      ['计划生成时间', written(provenance.createdAt)]
    ] as const)
      expect(await ui.detail(name).textContent(), name).toBe(value)

    await ui.button('重试未完成的来源').click()
    await expect(ui.count('5 条结果')).toBeVisible()
    const after = await latest(page)
    expect(after.createdAt).not.toBe(before.createdAt)
    expect(after.provenance.createdAt).toBe(provenance.createdAt)
    await ui.text('检索详情').click()
    await expect(ui.detail('检索时间')).toHaveText(written(after.createdAt))
    await expect(ui.detail('计划生成时间')).toHaveText(written(provenance.createdAt))
    await expect(ui.detail('状态')).toHaveText('完成')
  })
})

test('C6: 类型、时间和排序的结果和数量正确，清除后恢复', async () => {
  await withTrial(async ({ page, control }) => {
    const now = Date.now()
    const MINUTE = 60_000
    const DAY = 86_400_000
    const at = (age: number) => new Date(now - age).toISOString()
    // The limits are 7 and 30 days before the moment at which the results are shown.
    const items = {
      inWeek: at(7 * DAY - 10 * MINUTE),
      beforeWeek: at(7 * DAY + MINUTE),
      inMonth: at(30 * DAY - 10 * MINUTE),
      beforeMonth: at(30 * DAY + MINUTE),
      same: at(20 * DAY)
    }
    const paper = (externalId: string, title: string, publishedAt: string) =>
      itemOf({ externalId, title, publishedAt })
    await control('answer', 'source:arxiv', {
      value: [
        paper('2601.20001v1', 'Paper within the week', items.inWeek),
        paper('2601.20002v1', 'Paper before the month', items.beforeMonth),
        paper('2601.20003v1', 'Twin paper number one', items.same),
        paper('2601.20004v1', 'Twin paper number two', items.same)
      ]
    })
    const repository = { source: 'github', kind: 'repository' } as const
    await control('answer', 'source:github', {
      value: [
        itemOf({
          ...repository,
          externalId: 'trial-example/week',
          title: 'Repository before the week',
          publishedAt: items.beforeWeek
        })
      ]
    })
    const article = itemOf({
      source: 'folo:182',
      kind: 'article',
      externalId: 'month',
      title: 'Article within the month',
      publishedAt: items.inMonth
    })
    await control('answer', 'source:folo:182', { value: [article] })
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ['arXiv', 'GitHub', 'OpenAI'])
    await search(ui, QUESTION)
    await expect(ui.count('6 条结果')).toBeVisible()
    const relevance = await ui.rows.allInnerTexts()
    const snapshot = await latest(page)
    expect(relevance).toEqual(snapshot.items.map(({ title }) => title))
    const scoreOf = (title: string) => snapshot.items.find((item) => item.title === title)!.score
    const [one, two] = ['Twin paper number one', 'Twin paper number two']
    expect(scoreOf(one!)).toBe(scoreOf(two!))

    const inOrder = (titles: readonly string[]) => expect(ui.rows).toHaveText([...titles])
    const only = (...titles: string[]) => relevance.filter((title) => titles.includes(title))
    await ui.filter('时间').selectOption('近 7 天')
    await inOrder(['Paper within the week'])
    await expect(ui.count('显示 1 / 6 条')).toBeVisible()
    await ui.filter('时间').selectOption('近 30 天')
    await inOrder(relevance.filter((title) => title !== 'Paper before the month'))
    await expect(ui.count('显示 5 / 6 条')).toBeVisible()
    await ui.filter('时间').selectOption('全部')

    await ui.filter('类型').selectOption('论文')
    await inOrder(only('Paper within the week', 'Paper before the month', one!, two!))
    await ui.filter('类型').selectOption('代码仓库')
    await inOrder(['Repository before the week'])
    await ui.filter('类型').selectOption('其他')
    await inOrder(['Article within the month'])
    await ui.filter('时间').selectOption('近 7 天')
    await expect(ui.count('没有符合条件的结果')).toBeVisible()
    await ui.button('清除筛选').click()
    await inOrder(relevance)

    await ui.filter('排序').selectOption('最新')
    await inOrder([
      'Paper within the week',
      'Repository before the week',
      ...only(one!, two!),
      'Article within the month',
      'Paper before the month'
    ])
    await ui.filter('排序').selectOption('相关度')
    await inOrder(relevance)
    expect((await control('calls')).plan).toBe(1)
  })
})

/** The entry of the real menu, as its keyboard shortcut chooses it outside a text field. */
const undoCommand = (application: ElectronApplication) =>
  application.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? [])
    items.find((item) => String(item.accelerator) === 'CommandOrControl+Z')!.click()
  })

test('C9: 草稿保留，写明尚未检索，撤销只恢复文字', async () => {
  await withTrial(async ({ application, page, control }) => {
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ONLY_ARXIV)
    await search(ui, '较早的问题')
    await expect(ui.count('3 条结果')).toBeVisible()
    await search(ui, '最近的问题')
    await expect(ui.button('较早的问题')).toBeEnabled()
    await expect(ui.count('3 条结果')).toBeVisible()
    await expect(ui.text(/尚未检索/u)).toHaveCount(0)

    const unsearched = ui.notice('尚未检索。下面是“最近的问题”的结果。')
    await ui.question.fill('改写后的问题')
    await expect(unsearched).toBeVisible()
    await openPage(page, '今日')
    await openPage(page, '发现')
    await expect(ui.question).toHaveValue('改写后的问题')
    await expect(unsearched).toBeVisible()
    await ui.question.fill('  最近的问题 ')
    await expect(ui.text(/尚未检索/u)).toHaveCount(0)

    // A recent search replaces the text, and undo gives only the text back.
    const undo = page.getByRole('button', { name: '撤销', exact: true })
    await ui.question.fill('还没有检索的问题')
    await ui.button('较早的问题').click()
    await expect(ui.question).toHaveValue('较早的问题')
    await expect(ui.text(/^检索于 /u)).toBeVisible()
    await expect(page.getByRole('status').getByText('已替换问题')).toBeVisible()
    await undo.click()
    await expect(ui.question).toHaveValue('还没有检索的问题')
    await expect(ui.notice('尚未检索。下面是“较早的问题”的结果。')).toBeVisible()

    // Later text ends the undo, also for the menu command.
    await ui.button('较早的问题').click()
    await expect(undo).toBeVisible()
    await ui.question.fill('之后写的新问题')
    await expect(undo).toHaveCount(0)
    await ui.button('检索').focus()
    await undoCommand(application)
    await expect(ui.question).toHaveValue('之后写的新问题')

    // In the field the shortcut stays the undo of the text field.
    await ui.question.fill('')
    await ui.question.pressSequentially('abc')
    await page.keyboard.press('ControlOrMeta+z')
    await expect(ui.question).not.toHaveValue('abc')
    expect((await control('calls')).plan).toBe(2)
  })
})

/** Names what scrolls sideways or ends outside the window. An open menu may leave the card. */
const overflows = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const scrolling = [
      document.documentElement,
      document.body,
      ...document.querySelectorAll('.tr-scroll, .tr-menu')
    ].filter((element) => element.scrollWidth > element.clientWidth)
    const outside = [
      ...document.querySelectorAll('.tr-ask, .tr-ask *, .tr-row, .tr-filter')
    ].filter((element) => element.getBoundingClientRect().right >= innerWidth + 1)
    return [...scrolling, ...outside].map(
      (element) => `${element.className || element.tagName} ${element.scrollWidth}`
    )
  })

async function useMenus({ application, page, control }: OpenTrial): Promise<void> {
  const long = 'Averyveryverylongtitlewithoutanyspace'.repeat(8)
  await control('answer', 'source:arxiv', {
    value: [itemOf({ externalId: '2601.30001v1', title: `${long} edge intelligence` })]
  })
  await resizeTo(application, page, 820, 600, 1.5)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const ui = await openDiscover(page)
  expect(await overflows(page)).toEqual([])

  // Only the keyboard: the sources, the way to plan, the question and the search.
  await ui.sources.focus()
  await page.keyboard.press('Enter')
  const sources = page.getByRole('menu', { name: '选择来源' })
  await expect(sources.getByRole('menuitem', { name: '全选' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(sources.getByRole('menuitemcheckbox').last()).toBeFocused()
  await expect(sources.getByRole('menuitemcheckbox').last()).toBeInViewport({ ratio: 1 })
  expect(await overflows(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(ui.sources).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  const runners = page.getByRole('menu', { name: '选择生成计划的方式' })
  await expect(runners.getByRole('menuitemradio', { name: /模拟模型服务/u }).first()).toBeFocused()
  expect(await overflows(page)).toEqual([])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(ui.button('计划：模拟 Claude Code')).toBeFocused()

  await chooseSources(page, ui, ONLY_ARXIV)
  await ui.question.fill('很长的问题'.repeat(500))
  expect(await ui.question.inputValue()).toHaveLength(2_000)
  await expect(ui.text('最多 2,000 字')).toBeVisible()
  expect(await overflows(page)).toEqual([])

  // The long question leaves little room below the buttons, so the menu opens above them.
  const opener = ui.button(/^计划：/u)
  const choose = async (name: string, key: string) => {
    await opener.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press(key)
    await page.keyboard.press('Enter')
    await expect(ui.button(`计划：${name}`)).toBeFocused()
  }
  await choose('模拟 Codex CLI', 'End')
  await page.keyboard.press('Enter')
  const chosen = runners.getByRole('menuitemradio', { name: /模拟 Codex/u })
  await expect(chosen).toBeFocused()
  await expect(chosen).toBeInViewport({ ratio: 1 })
  await expect(runners.getByText('生成检索计划可能产生费用。')).toBeInViewport({ ratio: 1 })
  const inMenu = await chosen.evaluate((element) => {
    const item = element.getBoundingClientRect()
    const menu = element.closest('.tr-menu')!.getBoundingClientRect()
    return item.top >= menu.top && item.bottom <= menu.bottom
  })
  expect(inMenu).toBe(true)
  expect(await overflows(page)).toEqual([])
  await page.keyboard.press('Escape')
  await choose('模拟 Claude Code', 'ArrowUp')

  await control('pause', 'plan')
  await ui.question.press('Enter')
  await expect(ui.text('正在生成检索计划')).toBeVisible()
  expect(await overflows(page)).toEqual([])
  await control('release', 'plan')
  await expect(ui.rows).not.toHaveCount(0)
  expect(await overflows(page)).toEqual([])
  await ui.text('检索详情').click()
  await expect(ui.detail('执行方式')).toHaveText('本机 Claude Code（模拟 Claude Code）')
  expect(await overflows(page)).toEqual([])

  // The question scrolls away in this low window, and the list comes back to its place.
  const row = ui.row(`${long} edge intelligence`)
  // The whole row, because closing the reader shows all of it.
  await row.evaluate((element) => element.closest('li')!.scrollIntoView({ block: 'end' }))
  await row.focus()
  const top = () => ui.pane.evaluate((element) => element.scrollTop)
  const before = await top()
  expect(before).toBeGreaterThan(0)
  await page.keyboard.press('Enter')
  await expect(ui.reader).toBeVisible()
  expect(await overflows(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1)
}

test('论文旁边的窄列表中，两个菜单都在列表内', async () => {
  await withTrial(async ({ application, page }) => {
    await resizeTo(application, page, 1040, 760)
    const ui = await openDiscover(page)
    await chooseSources(page, ui, ONLY_ARXIV)
    await search(ui, QUESTION)
    await ui.row(PAPERS[0]!).click()
    await expect(ui.reader).toBeVisible()
    for (const opener of [ui.sources, ui.button(/^计划：/u)]) {
      await opener.click()
      const inside = await page.evaluate(() => {
        const menu = document.querySelector('.tr-menu')!.getBoundingClientRect()
        const pane = document.querySelector('.tr-discover')!.getBoundingClientRect()
        return menu.left >= pane.left && menu.right <= pane.right && menu.bottom <= innerHeight
      })
      expect(inside).toBe(true)
      expect(await overflows(page)).toEqual([])
      await page.keyboard.press('Escape')
    }
  })
})

test('最小窗口、150% 缩放、2,000 字的问题和键盘操作', async () => {
  await withTrial(useMenus)
})
