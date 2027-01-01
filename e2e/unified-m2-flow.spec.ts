import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type Page } from '@playwright/test'
import type { DiscoverSnapshot } from '../src/shared/discover'
import { menuCommand } from './support/unifiedMenu'
import { capture, resizeTo, unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import {
  PAPER,
  REPOSITORY,
  button,
  dialogOf,
  expectNothingBlocked,
  gateOf,
  heading,
  listing,
  openPage,
  openPreview,
  receipts,
  search
} from './support/unifiedWiki'

/** Steps that need the pages and the commands of more than one part of milestone 2. */

function triageOf({ trial }: OpenTrial, itemId: string): unknown {
  const database = new Database(join(trial.profile, 'therss.sqlite'), { readonly: true })
  try {
    return database
      .prepare('SELECT triage_state FROM discovery_item WHERE id = ?')
      .pluck()
      .get(itemId)
  } finally {
    database.close()
  }
}

test('确认写入期间，查找、收藏、不感兴趣、分析和撤销命令都不起作用，之后也不补做', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await search(open)
    const { reader } = unified(page)
    await page.getByRole('main').getByRole('button', { name: PAPER.title }).first().click()
    await button(reader, '收藏').click()
    await expect(button(reader, '取消收藏')).toBeEnabled()
    await expect.poll(() => triageOf(open, PAPER.id)).toBe('saved')
    await expect(reader).toContainText('知识库中没有')

    const gates = [
      await gateOf(open, 'library.change'),
      await gateOf(open, 'library.undo'),
      await gateOf(open, 'analyzeItem'),
      await gateOf(open, 'analyzeDiscoverResult'),
      await gateOf(open, 'library.search'),
      await gateOf(open, 'searchDiscover')
    ]
    const dialog = await openPreview(page, 'promotion')
    await open.answerDialogs(1)
    await control('pause', 'lease')
    await button(dialog, '写入知识库…').click()
    await expect.poll(() => control('waiting', 'lease')).toBe(1)

    const state = async () => ({
      triage: triageOf(open, PAPER.id),
      services: await control('calls'),
      requests: await Promise.all(gates.map((gate) => gate.calls())),
      page: await page.evaluate(() => ({
        focus: document.activeElement?.outerHTML,
        inDialog: document.activeElement?.closest('[role="dialog"]') !== null,
        headings: [...document.querySelectorAll('.tr-surface:not([hidden]) h1')].map(
          ({ textContent }) => textContent
        ),
        tab: document.querySelector('.tr-surface:not([hidden]) [aria-selected="true"]')
          ?.textContent,
        dialogs: document.querySelectorAll('[role="dialog"]').length
      }))
    })
    const before = await state()
    expect(before.page.inDialog).toBe(true)
    expect(before.page.tab).toBe('阅读')
    for (const label of [
      '查找',
      '收藏或取消收藏',
      '不感兴趣',
      '分析',
      '撤销收藏或不感兴趣',
      '撤销'
    ]) {
      await menuCommand(open.application, label)
      // The commands arrive in order, so the page has handled this one after two more turns.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      )
      expect(await state(), label).toEqual(before)
    }

    await control('release', 'lease')
    await expect(heading(page, '已写入知识库')).toBeVisible()
    expect(receipts(open, 'promotion').map(({ status }) => status)).toEqual(['completed'])
    await page.keyboard.press('Escape')
    await expect(dialogOf(page)).toHaveCount(0)
    // The new state of the wiki is read again without a restart.
    await expect(reader).toContainText('已收录到知识库')
    const after = await state()
    expect(after.triage).toBe('saved')
    expect(after.requests).toEqual(before.requests)
    expect(after.page.headings).toEqual(before.page.headings)
    expect(after.page.tab).toBe('阅读')

    // The same command works now, so it did nothing before because of the write.
    await menuCommand(open.application, '收藏或取消收藏')
    await expect.poll(() => triageOf(open, PAPER.id)).toBe('viewed')
    await expectNothingBlocked(open)
  })
})

const NOTED = { id: '2601.00001', title: 'Sparse Memory Routing' }
const OTHER = { id: '2601.00002', title: 'Quantized Attention' }

/** One value of the database file of this trial. */
function stored({ trial }: OpenTrial, sql: string, ...values: readonly string[]): unknown {
  const database = new Database(join(trial.profile, 'therss.sqlite'), { readonly: true })
  try {
    return database.prepare(sql).get(...values)
  } finally {
    database.close()
  }
}
const notesIn = (open: OpenTrial, arxivId: string): readonly string[] => {
  const row = stored(
    open,
    'SELECT notes_json AS notes FROM reader_paper_state WHERE arxiv_id = ?',
    arxivId
  ) as { notes: string } | undefined
  return row ? (JSON.parse(row.notes) as string[]) : []
}
const savedRow = (open: OpenTrial, itemId: string) =>
  stored(open, 'SELECT * FROM discovery_item WHERE id = ?', itemId)

const resultsOf = (page: Page) => page.getByRole('region', { name: '发现', exact: true })
const questionOf = (page: Page) => page.getByRole('textbox', { name: '研究问题' })
const latestOf = (page: Page): Promise<DiscoverSnapshot> =>
  page.evaluate(async () => (await window.therss!.getLatestDiscover())!)
const tabOf = (page: Page, name: string) =>
  unified(page).reader.getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
const titleOf = (page: Page) => unified(page).reader.getByRole('heading', { level: 1 })
const noteRows = (page: Page) =>
  unified(page).reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
const analysisRows = (page: Page) =>
  unified(page).reader.getByRole('list', { name: '分析记录' }).locator(':scope > li')
const noteField = (page: Page) =>
  unified(page).reader.getByRole('textbox', { name: '摘记', exact: true })
const editField = (page: Page) => unified(page).reader.getByRole('textbox', { name: '编辑摘记' })

/** Pictures of the present state in both sizes and appearances; afterwards the window is wide. */
function photographer({ application, page }: OpenTrial) {
  let last: Buffer | undefined
  const appear = (theme: 'light' | 'dark') =>
    application.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source
    }, theme)
  return async (name: string) => {
    for (const [width, height] of [
      [1360, 860],
      [820, 600]
    ] as const) {
      await resizeTo(application, page, width, height)
      for (const theme of ['light', 'dark'] as const) {
        await appear(theme)
        const path = test.info().outputPath(`${name}-${width}-${theme}.png`)
        last = await capture(application, page, path, last)
      }
    }
    await resizeTo(application, page, 1360, 860)
    await appear('light')
  }
}

test('试用步骤：检索、重试、取消、分析、摘记、周报、搜索，最后写入测试知识库', async () => {
  test.setTimeout(240_000)
  await withTrial(async (open) => {
    const { page, control, trial } = open
    const ui = unified(page)
    const pane = resultsOf(page)
    const shoot = photographer(open)
    const vault = await listing(trial.vault)
    await button(page, '使用这个文件夹').click()
    await expect(ui.title).toHaveText('12月20日')

    await test.step('检索：GitHub 失败，其他结果可用，只重试它', async () => {
      await openPage(page, '发现')
      await expect(pane.getByRole('button', { name: '全部 22 个来源' })).toBeEnabled()
      await questionOf(page).fill('小设备上的结构化剪枝')
      await questionOf(page).press('Enter')
      await expect(pane.getByText('1 个来源没有完成：GitHub（失败）')).toBeVisible({
        timeout: 20_000
      })
      const before = await latestOf(page)
      await expect(
        pane.getByRole('heading', { name: `${before.items.length} 条结果` })
      ).toBeVisible()
      await shoot('discover-failed')
      await button(pane, '重试未完成的来源').click()
      await expect(
        pane.getByRole('heading', { name: `${before.items.length + 2} 条结果` })
      ).toBeVisible()
      await expect(pane.getByText(/没有完成/u)).toHaveCount(0)
      const calls = await control('calls')
      expect(calls).toMatchObject({ plan: 1, 'source:arxiv': 1, 'source:github': 2 })
      expect(Object.keys(calls)).toHaveLength(23)
      expect((await latestOf(page)).plan).toEqual(before.plan)
    })

    await test.step('取消：已返回的结果保留', async () => {
      await control('pause', 'source:folo:312')
      await questionOf(page).fill('端侧模型的能耗测量')
      await questionOf(page).press('Enter')
      await expect.poll(() => control('waiting', 'source:folo:312'), { timeout: 20_000 }).toBe(1)
      await button(pane, '取消').click()
      await expect(pane.getByText(/^检索已取消。[1-9]\d* 个来源没有完成。/u)).toBeVisible()
      await control('release', 'source:folo:312')
      await expect(button(pane, PAPER.title)).toBeVisible()
      await expect(button(pane, '检索')).toBeEnabled()
      expect((await latestOf(page)).intent).toBe('端侧模型的能耗测量')
      await shoot('discover-canceled')
    })

    await test.step('分析：离开页面，完成后用“查看”打开', async () => {
      await button(pane, PAPER.title).click()
      await tabOf(page, '分析').click()
      expect((await control('calls')).analysis).toBeUndefined()
      await control('pause', 'analysis')
      await button(ui.reader, '开始分析').click()
      await expect(ui.reader.getByText(/^正在分析。可以离开这一页/u)).toBeVisible()
      await openPage(page, '今日')
      await expect.poll(() => control('waiting', 'analysis')).toBe(1)
      await control('release', 'analysis')
      await expect(page.getByRole('status').getByText(`分析已完成：${PAPER.title}`)).toBeVisible()
      await button(page, '查看').click()
      await expect(titleOf(page)).toHaveText(PAPER.title)
      await expect(page.getByText('来自分析记录')).toBeVisible()
      await expect(analysisRows(page)).toHaveCount(1)
      await expect(analysisRows(page)).toContainText('这段文字是固定的，只用来检查分析的显示。')
      await expect(analysisRows(page).locator('math')).not.toHaveCount(0)
      expect((await control('calls')).analysis).toBe(1)
      await shoot('analysis')
      await button(page, '返回').click()
      await expect(ui.title).toHaveText('12月20日')
    })

    await test.step('摘记：在日报论文中保存', async () => {
      await ui.row(NOTED.title).click()
      await tabOf(page, '摘记').click()
      await noteField(page).fill('核对 $E = P \\cdot t$ 的测量边界')
      await button(ui.reader, '方法').click()
      await button(ui.reader, '保存').click()
      await expect(noteRows(page)).toHaveCount(1)
      await expect(noteRows(page).locator('math')).toHaveCount(1)
      expect(notesIn(open, NOTED.id)).toEqual(['[方法] 核对 $E = P \\cdot t$ 的测量边界'])
      await shoot('notes')
    })

    await test.step('周报：同一条摘记，打开来源日报再返回', async () => {
      await openPage(page, '周报')
      await expect(ui.title).toHaveText('12月20日至26日')
      await ui.row(NOTED.title).click()
      await expect(titleOf(page)).toHaveText(NOTED.title)
      await shoot('weekly')
      await tabOf(page, '摘记').click()
      await expect(noteRows(page)).toHaveCount(1)
      const source = ui.reader.getByRole('button', { name: '来自 12月20日日报' })
      await source.click()
      await expect(ui.title).toHaveText('12月20日')
      await expect(titleOf(page)).toHaveText(NOTED.title)
      await button(page, '返回周报').click()
      await expect(ui.title).toHaveText('12月20日至26日')
      await expect(titleOf(page)).toHaveText(NOTED.title)
      await expect(tabOf(page, '摘记')).toHaveAttribute('aria-selected', 'true')
      await expect(noteRows(page)).toHaveCount(1)
      await expect(source).toBeFocused()
    })

    await test.step('搜索：打开检索结果中的准确记录', async () => {
      await page.keyboard.press('Meta+k')
      await page.keyboard.type('【模拟】Sparse')
      const options = page.getByRole('option')
      // One row for the paper with everything it is in, and the row that searches again.
      const record = options.filter({ hasText: PAPER.title })
      await expect(record).toHaveCount(1)
      await expect(record).toContainText(/已读，有摘记，\d+月\d+日的检索，分析$/u)
      await expect(options.last()).toHaveText('在 22 个来源中检索“【模拟】Sparse”')
      await shoot('search')
      await record.click()
      await expect(titleOf(page)).toHaveText(PAPER.title)
      await expect(page.locator('.tr-record')).toBeVisible()
      // The work itself with its text, and not one analysis or the page of one search.
      await expect(tabOf(page, '阅读')).toHaveAttribute('aria-selected', 'true')
      await expect(ui.reader).toContainText('arXiv 2601.00001')
      await expect(page.locator('.tr-record-origin')).toHaveCount(0)
      await button(page, '返回').click()
      await expect(ui.title).toHaveText('12月20日至26日')
    })

    await test.step('写入测试知识库：先取消，再同意，列表和详情都变为“已收录”', async () => {
      await openPage(page, '发现')
      const row = pane.locator('[data-result]').filter({ hasText: PAPER.title })
      const line = pane.getByRole('listitem').filter({ has: page.getByText(PAPER.title) })
      await expect(row.first()).toBeVisible()
      await expect(line.locator('.tr-row-meta').first()).not.toContainText('已收录')
      const dialog = await openPreview(page, 'promotion')
      await shoot('wiki-preview')
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, '已取消，没有写入知识库。')).toBeVisible()
      expect(await listing(trial.vault)).toEqual(vault)
      await button(dialog, '关闭').last().click()

      await open.answerDialogs(1)
      // The line below is written again with the date of its paper. A date of another year is shown
      // with its year, so the page has one day in every run.
      await page.clock.setFixedTime(new Date(2026, 11, 31, 12))
      await openPreview(page, 'promotion')
      await button(dialog, '写入知识库…').click()
      await expect(heading(page, '已写入知识库')).toBeVisible()
      await shoot('wiki-written')
      const receipt = receipts(open, 'promotion').at(-1)!
      expect(receipt.status).toBe('completed')
      const after = await listing(trial.vault)
      expect(receipt.created.filter((path) => !after.has(path) || vault.has(path))).toEqual([])
      await button(dialog, '关闭').last().click()
      await expect(ui.reader.getByText('已收录到知识库')).toBeVisible()
      await expect(line.locator('.tr-row-meta').first()).toHaveText(
        'arXiv 2601.00001 · 12月18日 · 已收录'
      )
      await shoot('discover-recorded')
      await page.keyboard.press('Escape')
      await pane.getByRole('combobox', { name: '知识库' }).selectOption('已收录')
      await expect(pane.locator('[data-result]')).toHaveCount(1)
    })
    await expectNothingBlocked(open)
    expect(await control('opened')).toEqual([])
  })
})

test('B4 摘记的草稿和编辑经过真实的周报和发现页后都在，数据库不变', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const ui = unified(page)
    await button(page, '使用这个文件夹').click()
    await ui.row(NOTED.title).click()
    await tabOf(page, '摘记').click()
    const twins = ['相同的摘记', '相同的摘记']
    for (const [index, text] of twins.entries()) {
      await noteField(page).fill(text)
      await button(ui.reader, '保存').click()
      await expect(noteRows(page)).toHaveCount(index + 1)
    }
    await noteField(page).fill('甲的新草稿')
    await button(noteRows(page).nth(0), '编辑').click()
    await editField(page).fill('改过的摘记')
    await button(noteRows(page).nth(0), '实验').click()
    await ui.row(OTHER.title).click()
    await expect(titleOf(page)).toHaveText(OTHER.title)
    await tabOf(page, '摘记').click()
    await noteField(page).fill('乙的草稿')

    const expectEdit = async () => {
      await expect(editField(page)).toHaveValue('改过的摘记')
      await expect(button(noteRows(page).nth(0), '实验')).toHaveAttribute('aria-pressed', 'true')
      await expect(noteField(page)).toHaveValue('甲的新草稿')
      await expect(noteField(page)).toBeDisabled()
      expect(notesIn(open, NOTED.id)).toEqual(twins)
      expect(notesIn(open, OTHER.id)).toEqual([])
    }
    // The weekly has the same two papers, and they have the same drafts there.
    await openPage(page, '周报')
    await ui.row(NOTED.title).click()
    await expect(titleOf(page)).toHaveText(NOTED.title)
    await tabOf(page, '摘记').click()
    await expectEdit()
    await ui.row(OTHER.title).click()
    await expect(titleOf(page)).toHaveText(OTHER.title)
    await tabOf(page, '摘记').click()
    await expect(noteField(page)).toHaveValue('乙的草稿')

    await openPage(page, '发现')
    await questionOf(page).fill('另一个问题')
    // Leaving a page closes its paper, but not what was written there.
    await openPage(page, '今日')
    await expect(ui.reader).toHaveCount(0)
    await ui.row(OTHER.title).click()
    await tabOf(page, '摘记').click()
    await expect(noteField(page)).toHaveValue('乙的草稿')
    await ui.row(NOTED.title).click()
    await expect(titleOf(page)).toHaveText(NOTED.title)
    await tabOf(page, '摘记').click()
    await expectEdit()
    await button(ui.reader, '保存修改').click()
    await expect(editField(page)).toHaveCount(0)
    const edited = ['相同的摘记', '[实验] 改过的摘记']
    expect(notesIn(open, NOTED.id)).toEqual(edited)
    await expect(noteField(page)).toHaveValue('甲的新草稿')
    await openPage(page, '发现')
    await expect(questionOf(page)).toHaveValue('另一个问题')
    // The other page shows what was saved here.
    await openPage(page, '周报')
    await ui.row(NOTED.title).click()
    await tabOf(page, '摘记').click()
    await expect(noteRows(page).nth(0)).toContainText('改过的摘记')
    await expect(noteField(page)).toHaveValue('甲的新草稿')
    expect(notesIn(open, OTHER.id)).toEqual([])
    await expectNothingBlocked(open)
  })
})

test('C2 所选格式没有文件时，在今日和周报中恢复自动；不同格式的期次仍可切换', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const ui = unified(page)
    const choose = async (name: string) => {
      await button(ui.reader, '更多').click()
      await page
        .getByRole('menu')
        .getByRole('menuitemradio', { name: `报告格式：${name}`, exact: true })
        .click()
    }
    const reset = button(ui.list, '恢复自动')
    await button(page, '使用这个文件夹').click()
    // The newest daily has only JSON.
    await ui.row(NOTED.title).click()
    await choose('Markdown')
    await expect(ui.list.getByRole('heading', { name: '没有找到这一期日报' })).toBeVisible()
    await expect(ui.reader).toHaveCount(0)
    await expect(ui.day('2026年12月18日')).toBeVisible()
    await reset.click()
    await expect(ui.row(NOTED.title)).toBeVisible()
    await expect(reset).toHaveCount(0)

    // The newest weekly has only Markdown, the one before only JSON.
    const older = button(ui.list, '上一期')
    const newer = button(ui.list, '下一期')
    await openPage(page, '周报')
    await expect(ui.title).toHaveText('12月20日至26日')
    await ui.row(NOTED.title).click()
    await choose('JSON')
    await expect(ui.list.getByRole('heading', { name: '没有找到 JSON 格式的周报' })).toBeVisible()
    await reset.click()
    await expect(ui.title).toHaveText('12月20日至26日')
    await expect(ui.rows).toHaveCount(3)
    await expect(reset).toHaveCount(0)

    // From an edition without a file the other one is still in reach, and it uses the setting.
    await ui.row(NOTED.title).click()
    await choose('JSON')
    await expect(reset).toBeVisible()
    await expect(newer).toBeDisabled()
    await older.click()
    await expect(ui.title).toHaveText('11月10日至12月20日')
    await expect(ui.rows).toHaveCount(1)
    await expect(older).toBeDisabled()
    await expect(reset).toHaveCount(0)
    await newer.click()
    await expect(ui.title).toHaveText('12月20日至26日')
    await expect(ui.rows).toHaveCount(3)
    await expectNothingBlocked(open)
  })
})

test('旧检索不改写收藏：用真实按钮分析、预览和取消，保存的整行不变', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const ui = unified(page)
    const pane = resultsOf(page)
    const paperOf = (text: string) => ({
      ...REPOSITORY,
      id: 'arxiv:2601.00501v1',
      source: 'arxiv',
      kind: 'paper',
      externalId: '2601.00501v1',
      title: `${text} text of a paper`,
      summary: `${text} abstract about edge intelligence.`,
      url: 'https://arxiv.org/abs/2601.00501v1',
      topics: [],
      language: null,
      stars: null
    })
    const repositoryOf = (text: string) => ({
      ...REPOSITORY,
      title: `${text} text of a repository`,
      summary: `${text} description about edge intelligence.`
    })
    const items = [paperOf, repositoryOf]
    const find = async (text: string) => {
      await control('answer', 'source:arxiv', { value: [paperOf(text)] })
      await control('answer', 'source:github', { value: [repositoryOf(text)] })
      await questionOf(page).fill(`${text} question`)
      await questionOf(page).press('Enter')
      for (const item of items)
        await expect(button(pane, item(text).title)).toBeVisible({ timeout: 20_000 })
      await expect(button(pane, '检索')).toBeEnabled()
    }
    await openPage(page, '发现')
    await expect(pane.getByRole('button', { name: '全部 22 个来源' })).toBeEnabled()
    await find('First')
    for (const item of items) {
      const { id, title } = item('First')
      await button(pane, title).click()
      await button(ui.reader, '收藏').click()
      await expect(button(ui.reader, '取消收藏')).toBeEnabled()
      await expect.poll(() => triageOf(open, id)).toBe('saved')
    }
    const ids = items.map((item) => item('First').id)
    const before = ids.map((id) => savedRow(open, id))
    await find('Second')
    // The search itself does not change what is saved.
    expect(ids.map((id) => savedRow(open, id))).toEqual(before)

    const analyze = async (count: number) => {
      await tabOf(page, '分析').click()
      await button(ui.reader, '开始分析').click()
      await expect.poll(async () => (await control('calls')).analysis).toBe(count)
      await expect(analysisRows(page)).toHaveCount(1)
    }
    const dialog = dialogOf(page)
    const openWriteOf = async (entry: string) => {
      await button(ui.reader, '更多').click()
      await page.getByRole('menu').getByRole('menuitem', { name: entry }).click()
    }
    await button(pane, paperOf('Second').title).click()
    await expect(button(ui.reader, '取消收藏')).toBeEnabled()
    await analyze(1)
    expect(ids.map((id) => savedRow(open, id))).toEqual(before)
    await openWriteOf('提升到知识库…')
    await button(dialog, '准备预览').click()
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    await button(dialog, '取消').click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(() => receipts(open, 'promotion').map(({ status }) => status))
      .toEqual(['skipped'])
    expect(ids.map((id) => savedRow(open, id))).toEqual(before)

    await button(pane, repositoryOf('Second').title).click()
    await expect(button(ui.reader, '取消收藏')).toBeEnabled()
    await analyze(2)
    await openWriteOf('采集到知识库 Inbox…')
    await expect(heading(page, '将写入知识库的内容')).toBeVisible()
    await button(dialog, '写入知识库…').click()
    await expect(heading(page, '已取消，没有写入知识库。')).toBeVisible()
    await button(dialog, '关闭').last().click()
    expect(ids.map((id) => savedRow(open, id))).toEqual(before)
    await expectNothingBlocked(open)
  })
})
