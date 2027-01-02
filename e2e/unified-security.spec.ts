import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { unified } from './support/unifiedReading'
import { prepareTrial, startTrial, withTrial, type OpenTrial } from './support/unifiedTrial'
import { button, dialogOf, expectNothingBlocked, factOf, openPage } from './support/unifiedWiki'

/**
 * Texts from outside are only shown, and secrets never reach the page. Everything runs in a trial
 * with invented data.
 */

const IMAGE = 'hostile-image'
const ICON = expect.stringMatching(/^(?:data:image\/svg\+xml|\.\/assets\/[\w-]+\.svg$)/u)
/** Text that would run a script as HTML or as a link. Every place has its own mark. */
const hostile = (mark: string) =>
  `${mark} <script>window.hostileRan='${mark}'</script> <img src="${IMAGE}" onerror="window.hostileRan='${mark}'"> [link ${mark}](javascript:window.hostileRan='${mark}')`

/** Counts what a text could have added to the page, and lists what the page asked for. */
async function watchPage(page: Page) {
  await expect(unified(page).navigation).toBeVisible()
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  const elements = () =>
    page.evaluate(() => ({
      scripts: document.querySelectorAll('script').length,
      images: [...document.querySelectorAll('img, picture, video, audio, source')].map((element) =>
        element.getAttribute('src')
      ),
      frames: document.querySelectorAll('iframe, object, embed, base, form').length,
      links: document.querySelectorAll('[href^="javascript" i], [src^="javascript" i]').length,
      handlers: [...document.querySelectorAll('*')].filter((element) =>
        element.getAttributeNames().some((name) => name.startsWith('on'))
      ).length
    }))
  const before = await elements()
  // The only image is the icon of the application.
  expect(before).toMatchObject({ images: [ICON], frames: 0, links: 0, handlers: 0 })
  return {
    /** Checked while a hostile text is visible. */
    async expectUnchanged() {
      expect(await elements()).toEqual(before)
      expect(await page.evaluate(() => 'hostileRan' in window)).toBe(false)
      expect(requests.filter((url) => !/^(?:file|data):/u.test(url))).toEqual([])
      expect(requests.filter((url) => url.includes(IMAGE))).toEqual([])
    }
  }
}

/** The mark and the script are visible as text, not only somewhere in the page. */
async function expectShown(place: Locator, mark: string): Promise<void> {
  const text = place.getByText(`<script>window.hostileRan='${mark}'</script>`).first()
  await text.scrollIntoViewIfNeeded()
  await expect(text).toBeVisible()
  await expect(text).toContainText(mark)
}

async function openReports(page: Page): Promise<void> {
  await button(page, '使用这个文件夹').click()
  await expect(unified(page).rows.first()).toBeVisible()
}

const WEEK = '2026-12-27'
const NOTE = 'Literatures/Notes/2601.00901_Hostile.md'

async function writeHostileReports(vault: string): Promise<void> {
  const paper = {
    arxivId: '2601.00901',
    title: hostile('daily-title'),
    priority: 'direct',
    score: 9,
    reason: hostile('daily-reason'),
    notePath: NOTE
  }
  await writeFile(
    join(vault, `Literatures/Digests/ArXiv_Daily/ArXiv_Daily_${WEEK}.json`),
    JSON.stringify({
      schemaVersion: 1,
      source: 'arxiv',
      date: WEEK,
      runStatus: 'completed',
      scanned: 1,
      selected: 1,
      papers: [paper]
    })
  )
  await writeFile(
    join(vault, NOTE),
    [
      '---',
      'title: "Hostile"',
      "arxiv_id: '2601.00901'",
      'level: L1',
      '---',
      '# Hostile',
      '',
      hostile('note-text'),
      '',
      `## ${hostile('note-heading')}`,
      '',
      '| One | Two |',
      '|---|---|',
      `| ${hostile('note-cell')} | 2 |`,
      ''
    ].join('\n')
  )
  await writeFile(
    join(vault, `Literatures/Digests/ArXiv_Weekly/ArXiv_Weekly_${WEEK}.md`),
    [
      '---',
      'type: research-log',
      'digest_kind: weekly',
      'source: arxiv',
      `digest_date: '${WEEK}'`,
      `date: '${WEEK}'`,
      'review_window: 2026-12-21--2026-12-27',
      'run_status: completed',
      'scanned: 1',
      'selected: 1',
      '---',
      '# Weekly',
      '',
      hostile('weekly-text'),
      '',
      '| arXiv | 笔记 | 补录理由 |',
      '|---|---|---|',
      `| [2601.00901](https://arxiv.org/abs/2601.00901) | — | ${hostile('weekly-reason')} |`,
      ''
    ].join('\n')
  )
}

test('日报、周报和笔记中的脚本、图片和链接只显示为文字', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    await writeHostileReports(trial.vault)
    const watch = await watchPage(page)
    const { list, reader, report, rows } = unified(page)
    await openReports(page)

    await expectShown(list, 'daily-title')
    await expectShown(list, 'daily-reason')
    await rows.first().getByRole('button', { name: 'daily-title' }).first().click()
    for (const mark of ['daily-title', 'daily-reason', 'note-text', 'note-heading', 'note-cell'])
      await expectShown(reader, mark)
    await watch.expectUnchanged()

    await openPage(page, '周报')
    await expect(rows).toHaveCount(1)
    await expectShown(list, 'weekly-reason')
    await button(list, '查看完整报告').click()
    await expectShown(report, 'weekly-text')
    await expectShown(report, 'weekly-reason')
    await watch.expectUnchanged()
    await expectNothingBlocked(open)
    expect(await open.control('opened')).toEqual([])
  })
})

const ITEM = {
  id: 'arxiv:2601.00902v1',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2601.00902v1',
  title: hostile('item-title'),
  summary: `edge intelligence ${hostile('item-summary')}`,
  url: 'https://arxiv.org/abs/2601.00902v1',
  publishedAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  authors: ['Ada Example'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
}
const RUN = '6f1c1b5e-7a35-4e0e-9f1d-000000000061'

const searchOnce = (page: Page, intent: string, run: string, sources: readonly string[]) =>
  page.evaluate(
    async ([question, id, names]) => {
      try {
        const request = { intent: question, sources: names, runner: 'model-provider' }
        return (await window.therss!.searchDiscover(request as never, id)).id
      } catch (error) {
        return String(error)
      }
    },
    [intent, run, sources] as const
  )

test('检索条目、检索问题和知识库原因中的脚本、图片和链接只显示为文字', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await control('answer', 'source:arxiv', { value: [ITEM] })
    await searchOnce(page, `edge intelligence ${hostile('question')}`, RUN, ['arxiv'])
    const watch = await watchPage(page)

    await page.keyboard.press('Meta+k')
    await page.keyboard.type('item-title')
    const results = page.getByRole('listbox', { name: '搜索结果' })
    await expectShown(results, 'item-title')
    await watch.expectUnchanged()
    await results.getByRole('option').first().click()

    const { reader } = unified(page)
    await expectShown(reader, 'item-title')
    await expectShown(reader, 'item-summary')
    await expectShown(page.locator('.tr-record-origin'), 'question')
    await watch.expectUnchanged()

    // First a refusal with its reason, then a preview with the reason of the level.
    await control('answer', 'pdf', { error: hostile('wiki-blocker') })
    await button(reader, '更多').click()
    await page.getByRole('menu').getByRole('menuitem', { name: '提升到知识库…' }).click()
    const dialog = dialogOf(page)
    await expectShown(dialog, 'item-title')
    await button(dialog, '准备预览').click()
    await expect(dialog.getByRole('heading', { name: '现在不能写入' })).toBeVisible()
    expect(await factOf(dialog, '原因')).toEqual([hostile('wiki-blocker')])
    await expectShown(dialog, 'wiki-blocker')
    await watch.expectUnchanged()
    await expectNothingBlocked(open)
    expect(await control('opened')).toEqual([])
  })
})

test('分析正文中的脚本、图片和链接只显示为文字，在论文和分析记录中都相同', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await control('answer', 'source:arxiv', { value: [ITEM] })
    await searchOnce(page, 'edge intelligence', RUN, ['arxiv'])
    const content = [
      `## ${hostile('analysis-heading')}`,
      hostile('analysis-text'),
      `- ${hostile('analysis-list')}`,
      `| One | Two |\n|---|---|\n| ${hostile('analysis-cell')} | 2 |`,
      'The formula $x^2$ is real.'
    ].join('\n\n')
    await control('answer', 'analysis', {
      value: { content, requestId: null, inputTokens: null, outputTokens: null }
    })
    const watch = await watchPage(page)
    const marks = ['analysis-heading', 'analysis-text', 'analysis-list', 'analysis-cell']
    const { reader } = unified(page)

    await openPage(page, '发现')
    const pane = page.getByRole('region', { name: '发现', exact: true })
    await pane.getByRole('button', { name: 'item-title' }).first().click()
    await reader.getByRole('tab', { name: '分析' }).click()
    await button(reader, '开始分析').click()
    const row = reader.getByRole('list', { name: '分析记录' }).getByRole('listitem')
    await expect(row).toHaveCount(1)
    await row.getByRole('button').first().click()
    for (const mark of marks) await expectShown(row, mark)
    // The text was really formatted, so the marks went through the same path as other analyses.
    await expect(row.locator('math')).toHaveCount(1)
    await expect(row.locator('table')).toHaveCount(1)
    await watch.expectUnchanged()

    await button(page, '查看').click()
    await expect(page.getByText('来自分析记录')).toBeVisible()
    for (const mark of marks) await expectShown(reader, mark)
    await watch.expectUnchanged()
    await expectNothingBlocked(open)
    expect(await control('opened')).toEqual([])
  })
})

const PLAN = {
  version: 'discover-plan-v1',
  intentSummary: hostile('plan-summary'),
  arxiv: { categories: ['cs.LG'], keywords: ['edge intelligence'], excludeKeywords: [] },
  github: { keywords: ['edge intelligence'], topics: [], languages: [] },
  rationale: hostile('plan-rationale')
}

test('发现页的结果、计划和来源错误中的脚本、图片和链接只显示为文字', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    await control('answer', 'plan', {
      value: { content: JSON.stringify(PLAN), inputTokens: null, outputTokens: null }
    })
    await control('answer', 'source:arxiv', { value: [ITEM] })
    await control('answer', 'source:github', { error: hostile('source-error') })
    const question = `edge intelligence ${hostile('question')}`
    expect(await searchOnce(page, question, RUN, ['arxiv', 'github'])).not.toContain('Error')
    const watch = await watchPage(page)

    await openPage(page, '发现')
    const pane = page.getByRole('region', { name: '发现', exact: true })
    await expectShown(pane, 'item-title')
    const details = pane.locator('.tr-search-details')
    await details.getByText('检索详情', { exact: true }).click()
    for (const mark of ['question', 'plan-summary', 'plan-rationale', 'source-error'])
      await expectShown(details, mark)
    await watch.expectUnchanged()
    await expectNothingBlocked(open)
    expect(await control('opened')).toEqual([])
  })
})

/** Joined here, so that no search for real credentials finds these invented ones. */
const invented = (prefix: string, name: string) => `${prefix}${name}${'0Test'.repeat(5)}`
const SECRETS = {
  storedKey: invented('sk-', 'stored'),
  storedError: invented('ghp_', 'olderror'),
  sourceError: invented('hf_', 'source'),
  OPENAI_API_KEY: invented('sk-', 'openai'),
  ANTHROPIC_API_KEY: invented('sk-', 'anthropic'),
  GITHUB_TOKEN: invented('ghp_', 'github'),
  HF_TOKEN: invented('hf_', 'face')
}
const { storedKey, storedError, sourceError, ...ENVIRONMENT } = SECRETS

interface Recorded {
  therssReplies?: string[]
}
/** Records everything the main process hands to the page: replies, refusals and events. */
const recordReplies = (application: ElectronApplication) =>
  application.evaluate(({ BrowserWindow, ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown
    const replies: string[] = []
    ;(globalThis as Recorded).therssReplies = replies
    const text = (value: unknown) => JSON.stringify(value) ?? 'undefined'
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
    }
    for (const [channel, real] of handlers)
      handlers.set(channel, async (...args) => {
        try {
          const reply = await real(...args)
          replies.push(`${channel} ${text(reply)}`)
          return reply
        } catch (error) {
          replies.push(`${channel} refused ${String(error)}`)
          throw error
        }
      })
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    const send = webContents.send.bind(webContents)
    webContents.send = (channel: string, ...args: unknown[]) => {
      replies.push(`event ${channel} ${text(args)}`)
      send(channel, ...args)
    }
  })

/** Asks for everything the page may read. */
const readEverything = (page: Page, session: string, itemId: string) =>
  page.evaluate(
    async ([sessionId, id]) => {
      const api = window.therss!
      await Promise.all([
        api.getSourceHealth(),
        api.getSourceContent('arxiv'),
        api.getModelProvider(),
        api.getLocalAgentStatuses(),
        api.getDiscoverPersonalizationSettings(),
        api.getDiscoverSourcePreference(),
        api.getLatestDiscover(),
        api.getRecentDiscover!(),
        api.getLocalResearch({ kind: 'discover', sessionId, itemId: id }),
        api.getLatestAnalysis(id),
        api.getReaderConfig!(),
        api.getLatestLlmWikiPromotion(id)
      ])
    },
    [session, itemId] as const
  )

const withDatabase = <T>(profile: string, work: (database: Database.Database) => T): T => {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    return work(database)
  } finally {
    database.close()
  }
}

test('来源、计划和分析失败时，页面取得的结果、事件和文字中都没有测试密钥', async () => {
  const prepared = await prepareTrial()
  const trial = { ...prepared, env: { ...prepared.env, ...ENVIRONMENT } }
  const run = async (steps: (open: OpenTrial) => Promise<void>) => {
    const open = await startTrial(trial)
    try {
      await steps(open)
    } finally {
      await open.application.close()
    }
  }
  let first = ''
  try {
    await run(async ({ page, control }) => {
      await control('answer', 'source:github', { error: 'The old search failed.' })
      first = await searchOnce(page, 'edge first', RUN, ['arxiv', 'github'])
      expect(first).not.toContain('Error')
    })
    // An earlier version could store a source error with its credential, and a saved key.
    withDatabase(trial.profile, (database) => {
      const changed = database
        .prepare(`UPDATE discover_source_run SET error_message = ? WHERE source = 'github'`)
        .run(`GitHub refused: token=${storedError}`)
      expect(changed.changes).toBe(1)
      database
        .prepare(
          `INSERT OR REPLACE INTO model_provider
           (id, name, protocol, base_url, model, secret_ciphertext, updated_at)
           VALUES ('default', 'Stored', 'openai-compatible', 'https://trial.invalid', 'm', ?, '')`
        )
        .run(Buffer.from(storedKey))
    })
    await run(async (open) => {
      const { application, page, control } = open
      expect(
        await application.evaluate(
          (_electron, names) => names.map((name) => process.env[name]),
          Object.keys(ENVIRONMENT)
        )
      ).toEqual(Object.values(ENVIRONMENT))
      await recordReplies(application)
      await page.reload()
      await openReports(page)

      await control('answer', 'plan', { error: 'The simulated plan failed.' })
      const refused = '6f1c1b5e-7a35-4e0e-9f1d-000000000062'
      expect(await searchOnce(page, 'edge second', refused, ['arxiv'])).toContain('plan failed')
      await control('answer', 'source:github', {
        error: `Request to https://api.example/?key=1 failed with Bearer ${sourceError}`
      })
      const third = '6f1c1b5e-7a35-4e0e-9f1d-000000000063'
      const session = await searchOnce(page, 'edge third', third, ['arxiv', 'github'])
      const paper = 'arxiv:2601.00001v2'
      await control('answer', 'analysis', { error: 'The simulated analysis failed.' })
      const analysis = await page.evaluate(
        ([sessionId, id]) =>
          window
            .therss!.analyzeDiscoverResult(sessionId, id, 'model-provider')
            .then(() => 'done', String),
        [session, paper] as const
      )
      expect(analysis).toContain('analysis failed')
      for (const id of [first, session]) await readEverything(page, id, paper)

      const texts: string[] = []
      for (const name of ['今日', '周报', '发现', '资料库', '统计']) {
        await openPage(page, name)
        texts.push(await page.locator('body').innerText())
      }
      const replies = await application.evaluate(() => (globalThis as Recorded).therssReplies!)
      const all = [...replies, ...texts].join('\n')
      // The three failures and the events were really recorded, and the old error was read.
      for (const part of [
        'plan failed',
        'analysis failed',
        'GitHub refused',
        'failed with Bearer',
        'event discover:',
        '[redacted credential]'
      ])
        expect(all).toContain(part)
      const names = Object.entries(SECRETS).filter(([, secret]) => all.includes(secret))
      expect(names.map(([name]) => name)).toEqual([])
      await expectNothingBlocked(open)
    })
    // The test itself was valid: the old secrets are still where they were.
    withDatabase(trial.profile, (database) => {
      const stored = database
        .prepare(`SELECT error_message FROM discover_source_run WHERE error_message LIKE ?`)
        .all(`%${storedError}%`)
      expect(stored).toHaveLength(1)
      const fresh = database
        .prepare(`SELECT error_message FROM discover_source_run WHERE error_message LIKE ?`)
        .all(`%${sourceError}%`)
      expect(fresh).toEqual([])
    })
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

test('内容安全策略与里程碑 1 相同，页面不能运行加入的脚本', async () => {
  const policy =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"
  expect(await readFile('src/renderer/unified.html', 'utf8')).toContain(`content="${policy}"`)
  await withTrial(async ({ page }) => {
    const shown = page.locator('meta[http-equiv="Content-Security-Policy"]')
    await expect(shown).toHaveCount(1)
    await expect(shown).toHaveAttribute('content', policy)
    const violated = await page.evaluate(
      () =>
        new Promise<string>((done) => {
          document.addEventListener('securitypolicyviolation', (event) =>
            done(event.effectiveDirective)
          )
          const script = document.createElement('script')
          script.textContent = 'window.hostileRan = true'
          document.body.append(script)
        })
    )
    expect(violated).toMatch(/^script-src/u)
    expect(await page.evaluate(() => 'hostileRan' in window)).toBe(false)
  })
})
