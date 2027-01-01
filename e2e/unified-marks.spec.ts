import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import {
  addNotes,
  arxivKey,
  changeLibrary,
  libraryMarks,
  readDatabase,
  reportOrigin
} from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { resizeTo, unified } from './support/unifiedReading'
import { withTrial, type OpenTrial } from './support/unifiedTrial'
import {
  button,
  changeDatabase,
  entryOf,
  openMore,
  openPage,
  PAPER,
  search
} from './support/unifiedWiki'

/**
 * The marks on the pages “今日”, “周报” and “发现”, with the buttons of the page, the main process
 * and the database file together. The library starts empty; everything is invented and disposable.
 */

const DISMISS = '不感兴趣'
const RESTORE = '恢复'
const DISMISSED = '已忽略，可在资料库恢复'
const WHERE = '可在资料库的“已忽略”中恢复。'
const DATE = '2026-12-20'
/** The newest weekly edition of a trial. */
const WEEK = '2026-12-26'
const ONE = { id: '2601.00001', title: 'Sparse Memory Routing' }
const TWO = { id: '2601.00002', title: 'Quantized Attention' }
const THREE = { id: '2601.00051', title: 'Third Invented Paper' }
/** The page shows its whole title as text. */
const FOUR = { id: '2601.00052', title: 'Fourth Invented Paper' }
const HOSTILE = '<img src="https://evil.example/x.png"><b>\u202e\u0007'
const PAPERS = [ONE, TWO, THREE, FOUR]
const NONE = { saved: false, queued: false, read: false, dismissed: false }

const reportPaper = ({ id, title }: (typeof PAPERS)[number]) => ({
  arxivId: id,
  title: id === FOUR.id ? `${HOSTILE}${title}` : title,
  priority: 'direct',
  score: 8,
  reason: `示例理由：${id}。`,
  notePath: null
})
const editionPath = ({ trial }: OpenTrial, kind: 'Daily' | 'Weekly', date: string) =>
  join(trial.vault, `Literatures/Digests/ArXiv_${kind}/ArXiv_${kind}_${date}.json`)

interface Setup {
  readonly papers?: readonly (typeof PAPERS)[number][]
}
/** Opens today with these papers; the newest weekly edition lists the same ones. */
async function withMarks(
  run: (open: OpenTrial) => Promise<void>,
  { papers = PAPERS }: Setup = {}
): Promise<void> {
  await withTrial(async (open) => {
    const { page } = open
    const listed = papers.map(reportPaper)
    const facts = { schemaVersion: 1, source: 'arxiv', runStatus: 'completed' }
    const numbers = { scanned: 18, selected: listed.length }
    await writeFile(
      editionPath(open, 'Daily', DATE),
      JSON.stringify({ ...facts, ...numbers, date: DATE, papers: listed })
    )
    await writeFile(
      editionPath(open, 'Weekly', WEEK),
      JSON.stringify({
        ...facts,
        ...numbers,
        date: WEEK,
        kind: 'weekly',
        coverageStart: DATE,
        coverageEnd: WEEK,
        executedAt: null,
        papers: listed.map((paper) => ({ ...paper, sourceDate: DATE }))
      })
    )
    await button(page, '使用这个文件夹').click()
    await expect(unified(page).title).toHaveText('12月20日')
    await expect(unified(page).rows).toHaveCount(papers.length)
    await run(open)
  })
}

const rowOf = (page: Page, { title }: { readonly title: string }) =>
  unified(page).rows.filter({ hasText: title })
/** The title button of a row, which gets the focus. */
const titleOf = (page: Page, paper: { readonly title: string }) =>
  rowOf(page, paper).locator('.tr-row-title')
const resultOf = (page: Page, title: string) =>
  page.locator('li').filter({ has: page.locator('[data-result]', { hasText: title }) })
const undoButton = (page: Page) => button(page, '撤销')
const message = (page: Page, text: string) => page.getByText(text, { exact: true })
const marksOf = ({ trial }: OpenTrial, { id }: { readonly id: string }) =>
  libraryMarks(trial.profile, arxivKey(id))
const isStored = (open: OpenTrial, paper: { readonly id: string }, marks: Partial<typeof NONE>) =>
  expect.poll(() => marksOf(open, paper)).toMatchObject(marks)
const names = (page: Page) =>
  unified(page)
    .rows.locator('.tr-row-title')
    .evaluateAll((titles) => titles.map((title) => (title as HTMLElement).dataset.paper))
const idsOf = (papers: readonly { readonly id: string }[]) => papers.map(({ id }) => id)

/** The mouse shows the last button of a row, as for the user. */
async function dismissRow(row: Locator): Promise<void> {
  await row.hover()
  await button(row, DISMISS).click()
}
async function openRow(page: Page, paper: { readonly title: string }): Promise<Locator> {
  const { reader } = unified(page)
  await titleOf(page, paper).click()
  await expect(reader.getByRole('heading', { level: 1 })).toContainText(paper.title)
  return reader
}
/** Opens one search result, the only place that reaches a dismissed work without the library page. */
async function openRecord(page: Page, words: string): Promise<Locator> {
  await page.keyboard.press('Meta+k')
  await page.keyboard.type(words)
  await page
    .getByRole('group', { name: '搜索范围' })
    .getByRole('button', { name: '检索结果' })
    .click()
  const selected = page.locator('[role="option"][aria-selected="true"]')
  await expect(selected).toContainText(words)
  await page.keyboard.press('Enter')
  return unified(page).reader
}

/** Everything that the database keeps of the works, at the new and at the old places. */
const kept = ({ trial }: OpenTrial) =>
  readDatabase(trial.profile, (database) => {
    const all = (sql: string) => database.prepare(sql).all()
    return {
      works: all('SELECT * FROM library_work ORDER BY work_key'),
      items: all('SELECT * FROM library_item ORDER BY item_id'),
      notes: all('SELECT * FROM library_note ORDER BY id'),
      projects: all('SELECT * FROM library_project ORDER BY id'),
      members: all('SELECT * FROM library_project_work ORDER BY project_id, work_key'),
      readers: all('SELECT * FROM reader_paper_state ORDER BY scope, arxiv_id'),
      analyses: all('SELECT * FROM analysis_artifact ORDER BY id'),
      old: all('SELECT * FROM discovery_item ORDER BY id') as {
        id: string
        triage_state: string
        triage_updated_at: string
      }[]
    }
  })

/** The requests of one name that reached the main process, and one of them can be held back. */
async function watchLibrary(application: ElectronApplication, channel: string) {
  await application.evaluate(({ ipcMain }, name) => {
    type Handler = (...args: unknown[]) => unknown
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
    }
    const real = handlers.get(name)!
    const state = {
      calls: 0,
      mode: 'pass' as 'pass' | 'hold' | 'lose' | 'refuse',
      isKept: false,
      release: () => {}
    }
    ;(globalThis as { watched?: typeof state }).watched = state
    handlers.set(name, async (...args) => {
      state.calls++
      const { mode } = state
      if (!state.isKept) state.mode = 'pass'
      if (mode === 'refuse') throw new Error('The request is refused')
      const reply = await real(...args)
      if (mode === 'lose') throw new Error('The reply is lost')
      if (mode === 'hold') await new Promise<void>((resolve) => (state.release = resolve))
      return reply
    })
  }, channel)
  interface Watched {
    watched?: { calls: number; mode: string; isKept: boolean; release: () => void }
  }
  const set = (mode: 'pass' | 'hold' | 'lose' | 'refuse', isKept: boolean) =>
    application.evaluate(
      (_electron, change) => {
        Object.assign((globalThis as Watched).watched!, change)
      },
      { mode, isKept }
    )
  return {
    calls: () => application.evaluate(() => (globalThis as Watched).watched!.calls),
    next: (mode: 'hold' | 'lose' | 'refuse') => set(mode, false),
    /** No request has an answer until `answerAgain`. */
    refuseAll: () => set('refuse', true),
    answerAgain: () => set('pass', false),
    release: () => application.evaluate(() => (globalThis as Watched).watched!.release())
  }
}

test('L4 在今日忽略后撤销，再忽略后恢复：标记、各版本、项目、摘记、分析和位置都不变', async () => {
  await withMarks(async (open) => {
    const { page, trial } = open
    // Two versions at their old places: the older one is saved and analyzed.
    const database = new Database(join(trial.profile, 'therss.sqlite'))
    try {
      const item = database.prepare(
        `INSERT INTO discovery_item(
           id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
           authors_json, categories_json, topics_json, score, excluded, reasons_json,
           in_daily_inbox, triage_state, triage_updated_at, first_seen_at, last_seen_at
         ) VALUES ('arxiv:' || @id, 'arxiv', 'paper', @id, @title, @summary,
                   'https://arxiv.org/abs/' || @id, @at, @at, '[]', '[]', '[]', 1, 0, '[]', 0,
                   @triage, @at, @at, @at)`
      )
      const at = '2026-12-01T00:00:00.000Z'
      item.run({ id: `${ONE.id}v1`, title: 'Version 1', summary: 'One.', triage: 'saved', at })
      // The one that the search below finds again; the library keeps the title that it has.
      item.run({ id: `${ONE.id}v2`, title: PAPER.title, summary: 'Two.', triage: 'viewed', at })
      database
        .prepare(
          `INSERT INTO analysis_artifact(
             id, item_id, provider_id, provider_name, model, prompt_version, source_hash, content,
             created_at
           ) VALUES ('analysis-1', ?, 'local', 'Local', 'fixture', 'v1', ?, 'Invented.', ?)`
        )
        .run(`arxiv:${ONE.id}v1`, 'a'.repeat(64), at)
    } finally {
      database.close()
    }
    await addNotes(page, ONE.id, ['第一条摘记', '第二条摘记'])
    await changeLibrary(page, {
      kind: 'create-project',
      projectId: '6f1c1b5e-7a35-4e0e-9f1d-000000000901',
      name: '虚构的项目',
      first: { key: arxivKey(ONE.id), origin: await reportOrigin(page, ONE.id) }
    })
    await search(open)
    await openPage(page, '今日')
    await openRow(page, ONE)
    await isStored(open, ONE, { read: true })
    await page.keyboard.press('Escape')
    await button(rowOf(page, ONE), '加入待读').click()
    await isStored(open, ONE, { saved: true, queued: true, read: true, dismissed: false })

    const before = kept(open)
    const triage = () =>
      kept(open)
        .old.filter(({ id }) => id.startsWith(`arxiv:${ONE.id}`))
        .map((item) => item.triage_state)
    expect(triage()).toEqual(['saved', 'viewed'])
    /** An undo also puts back when the old state was chosen; to restore is a new choice. */
    const expectAsBefore = async (by: 'undo' | 'restore') => {
      await isStored(open, ONE, { dismissed: false })
      const now = kept(open)
      const chosen = (id: string) => before.old.find((item) => item.id === id)!.triage_updated_at
      // Only the rows of this paper; the time of every other row must not change.
      const old = now.old.map((item) =>
        item.id.startsWith(`arxiv:${ONE.id}`)
          ? { ...item, triage_updated_at: chosen(item.id) }
          : item
      )
      expect(by === 'undo' ? now : { ...now, old }).toEqual(before)
      expect(await names(page)).toEqual(idsOf(PAPERS))
      const row = rowOf(page, ONE)
      await expect(button(row, '取消收藏')).toHaveAttribute('aria-pressed', 'true')
      await expect(button(row, '移出待读')).toHaveAttribute('aria-pressed', 'true')
      await expect(titleOf(page, ONE)).toHaveAccessibleName(/，已读$/u)
      await expect(unified(page).reader).toHaveCount(0)
    }
    const dismiss = async () => {
      await dismissRow(rowOf(page, ONE))
      await expect(message(page, DISMISSED)).toBeVisible()
      expect(await names(page)).toEqual(idsOf([TWO, THREE, FOUR]))
      // Dismissing changes no other mark.
      await isStored(open, ONE, { saved: true, queued: true, read: true, dismissed: true })
      expect(triage()).toEqual(['dismissed', 'dismissed'])
    }

    await dismiss()
    await undoButton(page).click()
    await expect(titleOf(page, ONE)).toBeVisible()
    await expectAsBefore('undo')

    await dismiss()
    const record = await openRecord(page, PAPER.title)
    await button(record, RESTORE).click()
    await expect(message(page, '已恢复')).toBeVisible()
    await openPage(page, '今日')
    await expectAsBefore('restore')

    // The same from the library page.
    await dismiss()
    await openPage(page, '资料库')
    const library = page.getByRole('region', { name: '资料库列表' })
    await library.getByRole('tab', { name: '已忽略', exact: true }).click()
    const row = library
      .locator('.tr-row')
      .filter({ has: page.locator(`[data-work="${arxivKey(ONE.id)}"]`) })
    await button(row, RESTORE).click()
    await expect(row).toHaveCount(0)
    await openPage(page, '今日')
    await expectAsBefore('restore')
  })
})

/** The three lists. Each one shows at least three rows. */
const PAGES = {
  今日: async () => {},
  周报: async ({ page }: OpenTrial) => {
    await openPage(page, '周报')
    await expect(unified(page).title).toHaveText('12月20日至26日')
  },
  发现: async (open: OpenTrial) => search(open)
}
const listOf = (page: Page) => page.locator('.tr-surface:not([hidden])')
const titlesOf = (page: Page) => listOf(page).locator('li .tr-row-title')
const rowAt = (page: Page, index: number) =>
  listOf(page)
    .locator('li')
    .filter({ has: page.locator('.tr-row-title') })
    .nth(index)

for (const [name, show] of Object.entries(PAGES)) {
  test(`F2 ${name}：忽略后焦点到下一行、上一行和标题；撤销和迟到的回执不移动焦点`, async () => {
    await withMarks(async (open) => {
      const { application, page } = open
      await show(open)
      const titles = titlesOf(page)
      await expect(titles.nth(2)).toBeVisible()
      const all = await titles.allTextContents()
      const change = await watchLibrary(application, 'library:change')
      const dismiss = async (index: number) => {
        await button(rowAt(page, index), DISMISS).focus()
        await page.keyboard.press('Enter')
      }

      // The next row has the focus at once; the reply arrives later and leaves it alone.
      await change.next('hold')
      await dismiss(1)
      await expect(titles).toHaveCount(all.length - 1)
      await expect(titles.nth(1)).toBeFocused()
      await expect(titles.nth(1)).toHaveText(all[2]!)
      await titles.nth(0).focus()
      await change.release()
      await expect(message(page, DISMISSED)).toBeVisible()
      await expect(titles.nth(0)).toBeFocused()

      await menuCommand(application, '撤销收藏或不感兴趣')
      await expect(titles).toHaveText(all)
      await expect(titles.nth(0)).toBeFocused()

      // The last row has none after it.
      for (let left = all.length; left > 1; left--) {
        await dismiss(left - 1)
        await expect(titles).toHaveCount(left - 1)
        await expect(titles.nth(left - 2)).toBeFocused()
      }
      await dismiss(0)
      await expect(titles).toHaveCount(0)
      await expect(listOf(page).getByRole('heading', { level: 1 })).toBeFocused()
      const heading = name === '发现' ? '这次检索的结果都已忽略' : '这一期的论文都已忽略'
      await expect(listOf(page).getByText(heading, { exact: true })).toBeVisible()
      await expect(listOf(page).getByText(WHERE, { exact: true })).toBeVisible()
      await expect(message(page, DISMISSED)).toBeVisible()
      await menuCommand(application, '撤销收藏或不感兴趣')
      await expect(titles).toHaveText([all[0]!])
      await expect(listOf(page).getByRole('heading', { level: 1 })).toBeFocused()
    })
  })

  test(`F13 ${name}：按住按键或双击“不感兴趣”只忽略一条，也不打开下一条`, async () => {
    await withMarks(async (open) => {
      const { application, page } = open
      await show(open)
      const titles = titlesOf(page)
      await expect(titles.nth(2)).toBeVisible()
      const all = await titles.allTextContents()
      const change = await watchLibrary(application, 'library:change')
      for (const key of ['Enter', 'Space']) {
        const calls = await change.calls()
        await button(rowAt(page, 0), DISMISS).focus()
        for (let press = 0; press < 4; press++) await page.keyboard.down(key)
        await page.waitForTimeout(400)
        await page.keyboard.up(key)
        await page.waitForTimeout(200)
        await expect(titles).toHaveText(all.slice(1))
        expect(await change.calls()).toBe(calls + 1)
        await menuCommand(application, '撤销收藏或不感兴趣')
        await expect(titles).toHaveText(all)
      }
      const calls = await change.calls()
      await rowAt(page, 0).hover()
      await button(rowAt(page, 0), DISMISS).dblclick()
      await page.waitForTimeout(400)
      await expect(titles).toHaveText(all.slice(1))
      expect(await change.calls()).toBe(calls + 1)
      await expect(unified(page).reader).toHaveCount(0)
    })
  })
}

const NINE = Array.from({ length: 9 }, (_, index) => ({
  id: `2601.0${1200 + index}`,
  title: `Title ${index}`
}))
/** Papers as the source “arXiv” finds them. */
const found = (papers: readonly { readonly id: string; readonly title: string }[]) =>
  papers.map(({ id, title }) => ({
    id: `arxiv:${id}v1`,
    source: 'arxiv',
    kind: 'paper',
    externalId: `${id}v1`,
    title: `${title} on edge intelligence`,
    summary: 'Synthetic text about edge intelligence.',
    url: `https://arxiv.org/abs/${id}v1`,
    publishedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    authors: [],
    categories: [],
    topics: [],
    language: null,
    stars: null,
    metrics: {}
  }))
const centerOf = async (place: Locator) => {
  const { x, y, width, height } = (await place.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}

/**
 * Opens the context menu of the first row, with “不感兴趣” exactly over the place where a star will
 * be when that row is gone. Returns this point.
 */
async function menuOverStar(page: Page): Promise<{ readonly x: number; readonly y: number }> {
  const first = (await rowAt(page, 0).boundingBox())!
  const stars: { readonly x: number; readonly y: number }[] = []
  for (let index = 1; index < 5; index++) {
    const { x, y } = await centerOf(button(rowAt(page, index), '收藏'))
    const next = (await rowAt(page, 1).boundingBox())!
    stars.push({ x, y: y - (next.y - first.y) })
  }
  const { x } = stars[0]!
  const menu = page.getByRole('menu')
  const entry = entryOf(menu, DISMISS)
  const openAt = async (top: number) => {
    await page.mouse.click(x - 100, first.y + top, { button: 'right' })
    await entry.scrollIntoViewIfNeeded()
    return (await centerOf(entry)).y
  }
  const from = await openAt(28)
  const byDistance = stars.toSorted((a, b) => Math.abs(a.y - from) - Math.abs(b.y - from))
  let nearest = byDistance[0]!
  await menu.evaluate((list, by) => (list.scrollTop += by), from - nearest.y)
  if (Math.abs((await centerOf(entry)).y - nearest.y) > 10) {
    // A short menu does not scroll, but it opens where the pointer is.
    const topOf = (star: { readonly y: number }) => 28 + star.y - from
    nearest = byDistance.find((star) => topOf(star) > 4 && topOf(star) < first.height - 4)!
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await openAt(topOf(nearest))
  }
  const point = { x, y: nearest.y }
  const isHit = () =>
    entry.evaluate((element, at) => element.contains(document.elementFromPoint(at.x, at.y)), point)
  await expect.poll(isHit).toBe(true)
  return point
}

for (const name of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
  test(`F13 ${name}：双击右键菜单的“不感兴趣”，第二击落在另一行的收藏上也不改变它`, async () => {
    await withMarks(
      async (open) => {
        const { application, page } = open
        await resizeTo(application, page, 1360, 800)
        if (name === '发现') await search(open, found(NINE))
        else await PAGES[name](open)
        const titles = titlesOf(page)
        await expect(button(rowAt(page, 4), '收藏')).toBeEnabled()
        const all = await titles.allTextContents()
        const point = await menuOverStar(page)
        const clicks = await page.evaluateHandle(() => {
          const seen: [number, string | null][] = []
          const add = ({ detail, target }: MouseEvent) =>
            seen.push([
              detail,
              (target as Element).closest('button')?.getAttribute('aria-label') ?? null
            ])
          window.addEventListener('click', add, true)
          return seen
        })
        const marked = () =>
          kept(open).works.filter((work) => {
            const { saved_at, to_read_at, read_at, dismissed_at } = work as Record<string, unknown>
            return saved_at ?? to_read_at ?? read_at ?? dismissed_at
          })
        await page.mouse.dblclick(point.x, point.y, { delay: 50 })
        await expect.poll(() => marked().length).toBeGreaterThan(0)
        await page.waitForTimeout(400)
        // The second click really reached the star of another row.
        expect((await clicks.jsonValue())[1]).toEqual([2, '收藏'])
        await expect(titles).toHaveText(all.slice(1))
        expect(marked()).toHaveLength(1)
        expect(marked()[0]).toMatchObject({
          saved_at: null,
          to_read_at: null,
          read_at: null,
          dismissed_at: expect.anything()
        })

        // A click after a pause is a new one, and a fast double click there switches twice.
        await page.waitForTimeout(600)
        await page.mouse.click(point.x, point.y)
        await expect(button(listOf(page), '取消收藏')).toHaveCount(1)
        await expect.poll(() => marked().length).toBe(2)
        await page.waitForTimeout(600)
        await page.mouse.dblclick(point.x, point.y, { delay: 50 })
        await page.waitForTimeout(400)
        await expect(button(listOf(page), '取消收藏')).toHaveCount(1)
        expect(marked()).toHaveLength(2)
      },
      { papers: NINE }
    )
  })
}

test('F5 同一论文的标记在今日、周报、发现、资料库、检索记录和阅读区中同时改变', async () => {
  await withMarks(async (open) => {
    const { page } = open
    const today = unified(page).navigation.getByRole('button', { name: /^今日/u })
    const result = resultOf(page, PAPER.title)
    const pressed = (place: Locator, name: string, on: boolean) =>
      expect(button(place, name)).toHaveAttribute('aria-pressed', String(on))
    await search(open)
    await openPage(page, '今日')
    await expect(today).toHaveAccessibleName(/4 篇未读/u)

    // Beside a reader the rows show no buttons, but their context menu changes the open paper.
    await button(rowOf(page, ONE), '收藏').click()
    const reader = await openRow(page, ONE)
    await expect(today).toHaveAccessibleName(/3 篇未读/u)
    await pressed(reader, '取消收藏', true)
    await rowOf(page, ONE).click({ button: 'right' })
    await entryOf(page.getByRole('menu'), '加入待读').click()
    await pressed(reader, '移出待读', true)
    await page.keyboard.press('Escape')
    await expect(reader).toHaveCount(0)
    await pressed(rowOf(page, ONE), '移出待读', true)
    await openPage(page, '周报')
    await pressed(rowOf(page, ONE), '取消收藏', true)
    await pressed(rowOf(page, ONE), '移出待读', true)
    await expect(titleOf(page, ONE)).toHaveAccessibleName(/，已读$/u)
    await openPage(page, '发现')
    await pressed(result, '取消收藏', true)
    await pressed(result, '移出待读', true)
    await openPage(page, '资料库')
    const work = page.locator('li').filter({ has: page.locator('[data-work]') })
    await expect(work).toHaveCount(1)
    await pressed(work, '取消收藏', true)

    // The other way round: from the library, from discover and from a record.
    await button(work, '取消收藏').click()
    await isStored(open, ONE, { saved: false, queued: true })
    await openPage(page, '发现')
    await pressed(result, '收藏', false)
    await button(result, '移出待读').click()
    await openPage(page, '今日')
    await pressed(rowOf(page, ONE), '收藏', false)
    await pressed(rowOf(page, ONE), '加入待读', false)
    await openRow(page, ONE)
    await pressed(reader, '加入待读', false)
    await openPage(page, '发现')
    await dismissRow(result)
    await expect(result).toHaveCount(0)
    for (const name of ['今日', '周报']) {
      await openPage(page, name)
      expect(await names(page)).toEqual(idsOf([TWO, THREE, FOUR]))
    }
    const record = await openRecord(page, PAPER.title)
    await expect(record.getByText('已忽略')).toBeVisible()
    await button(record, RESTORE).click()
    await button(record, '收藏').click()
    await isStored(open, ONE, { ...NONE, saved: true, read: true })
    for (const name of ['今日', '周报']) {
      await openPage(page, name)
      await expect(titleOf(page, ONE)).toBeVisible()
      expect(await names(page)).toEqual(idsOf(PAPERS))
      await pressed(rowOf(page, ONE), '取消收藏', true)
    }
    await openPage(page, '发现')
    await pressed(result, '取消收藏', true)
  })
})

test('F14 别处忽略正在读的论文：行消失，阅读区保留；来源日期打开它时日报不变，恢复后回到原位', async () => {
  await withMarks(async (open) => {
    const { application, page, trial } = open
    const ui = unified(page)
    await openPage(page, '周报')
    const reader = await openRow(page, TWO)
    await isStored(open, TWO, { read: true })
    const other = new Database(join(trial.profile, 'therss.sqlite'))
    try {
      other
        .prepare('UPDATE library_work SET dismissed_at = ? WHERE work_key = ?')
        .run('2026-12-28T00:00:00.000Z', arxivKey(TWO.id))
    } finally {
      other.close()
    }
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(titleOf(page, TWO)).toHaveCount(0)
    const expectDismissed = async () => {
      await expect(reader.getByRole('heading', { level: 1 })).toHaveText(TWO.title)
      await expect(reader.getByText('已忽略')).toBeVisible()
      for (const name of ['收藏', '加入待读', '加入项目']) {
        await expect(button(reader, name)).toBeDisabled()
        await expect(button(reader, name)).toHaveAttribute('title', /先恢复，再更改/u)
      }
    }
    await expectDismissed()
    const menu = await openMore(page)
    await expect(entryOf(menu, DISMISS)).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: RESTORE, exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await menuCommand(application, '收藏或取消收藏')
    await expect(message(page, '这篇已忽略。先恢复，再更改。')).toBeVisible()
    await isStored(open, TWO, { saved: false, dismissed: true })

    // The source date leads to the edition, which still counts the paper.
    await reader.getByRole('button', { name: /12月20日/u }).click()
    await expect(ui.title).toHaveText('12月20日')
    await expect(ui.list.getByText('扫描 18 篇，入选 4 篇，已忽略 1 篇')).toBeVisible()
    expect(await names(page)).toEqual(idsOf([ONE, THREE, FOUR]))
    await expectDismissed()
    const notice = ui.list.locator('.tr-notice').filter({ hasText: '这篇论文已忽略。' })
    await button(notice, RESTORE).click()
    await expect(notice).toHaveCount(0)
    await expect(titleOf(page, TWO)).toBeVisible()
    expect(await names(page)).toEqual(idsOf(PAPERS))
    await expect(ui.title).toBeFocused()
    await expect(reader.getByRole('heading', { level: 1 })).toHaveText(TWO.title)
    await expect(button(reader, '收藏')).toBeEnabled()
    await isStored(open, TWO, { dismissed: false })

    // Dismissed by the user, the reader closes.
    await entryOf(await openMore(page), DISMISS).click()
    await expect(reader).toHaveCount(0)
    await expect(titleOf(page, THREE)).toBeFocused()

    // A report with its own text keeps it whole, also when nothing is left in the list.
    await ui.day('2026年12月18日').click()
    await expect(ui.title).toHaveText('12月18日')
    await dismissRow(ui.rows)
    await expect(ui.list.getByText('这一期的论文都已忽略', { exact: true })).toBeVisible()
    await button(ui.list, '查看完整报告').click()
    await expect(ui.report).toContainText('Auto Markdown Fallback Paper')
  })
})

test('发现页：打开论文即为已读，结果行不区分；忽略不计入数量，代码项目也能忽略和撤销', async () => {
  await withMarks(async (open) => {
    const { page } = open
    await search(open)
    const pane = page.getByRole('region', { name: '发现', exact: true })
    const titles = titlesOf(page)
    const count = (text: string) => pane.getByRole('heading', { name: text, exact: true })
    await expect(count('4 条结果')).toBeVisible()
    const all = await titles.allTextContents()
    const result = resultOf(page, PAPER.title)
    await result.locator('.tr-row-title').click()
    await isStored(open, ONE, { ...NONE, read: true })
    await expect(result.locator('.tr-row-title')).toHaveAccessibleName(PAPER.title)
    await expect(result).not.toHaveClass(/unread/u)

    // The user marks it as unread; the open paper does not become read again.
    await entryOf(await openMore(page), '标为未读').click()
    await isStored(open, ONE, NONE)
    await page.waitForTimeout(300)
    expect(marksOf(open, ONE)).toEqual(NONE)

    // Dismissing it closes the reader.
    await result.click({ button: 'right' })
    await entryOf(page.getByRole('menu'), DISMISS).click()
    await expect(unified(page).reader).toHaveCount(0)
    await expect(count('3 条结果')).toBeVisible()
    const repository = resultOf(page, 'trial-example/edge-routing')
    await dismissRow(repository)
    await expect(count('2 条结果')).toBeVisible()
    await undoButton(page).click()
    await expect(repository).toBeVisible()
    await expect(count('3 条结果')).toBeVisible()
    await isStored(open, ONE, { dismissed: true })
    expect((await titles.allTextContents()).length).toBe(all.length - 1)
  })
})

test('回执丢失、请求未送达和换页后才到的回执：行、消息和焦点都正确', async () => {
  await withMarks(async (open) => {
    const { application, page } = open
    const change = await watchLibrary(application, 'library:change')
    // Stored, but the reply is lost: the row stays away.
    await change.next('lose')
    await dismissRow(rowOf(page, ONE))
    await isStored(open, ONE, { dismissed: true })
    await expect(titleOf(page, TWO)).toBeFocused()
    await page.waitForTimeout(500)
    expect(await names(page)).toEqual(idsOf([TWO, THREE, FOUR]))

    // Never stored: the row comes back to its place, and the page says so.
    await change.next('refuse')
    await dismissRow(rowOf(page, THREE))
    await expect(message(page, '没有保存。请重试。').first()).toBeVisible()
    await expect(titleOf(page, THREE)).toBeVisible()
    expect(await names(page)).toEqual(idsOf([TWO, THREE, FOUR]))
    expect(marksOf(open, THREE).dismissed).toBe(false)

    // The reply arrives on another page, which keeps its focus and hides the row too.
    await change.next('hold')
    await dismissRow(rowOf(page, FOUR))
    await openPage(page, '周报')
    await expect(unified(page).rows).toHaveCount(2)
    await titleOf(page, THREE).focus()
    await change.release()
    await expect(message(page, DISMISSED)).toBeVisible()
    await expect(titleOf(page, THREE)).toBeFocused()
    await undoButton(page).click()
    expect(await names(page)).toEqual(idsOf([TWO, THREE, FOUR]))
    await isStored(open, FOUR, { dismissed: false })
  })
})

test('F12 四种宽度下行操作完整可见，不与标题重叠，也没有横向滚动', async () => {
  await withMarks(async (open) => {
    const { application, page } = open
    await search(open)
    for (const [width, points, zoom] of [
      [1360, 1360, 1],
      [1040, 1040, 1],
      [860, 860, 1],
      // The window is at least 820 points wide, so the page is this narrow only when zoomed.
      [560, 840, 1.5]
    ] as const) {
      await resizeTo(application, page, points, 800, zoom)
      for (const name of ['今日', '周报', '发现']) {
        await openPage(page, name)
        const row = rowAt(page, 0)
        await row.hover()
        const boxes = await row.evaluate((element) => {
          const box = (one: Element) => {
            const { left, right, top, bottom } = one.getBoundingClientRect()
            return { left, right, top, bottom }
          }
          const text = document.createRange()
          text.selectNodeContents(element.querySelector('.tr-row-title')!)
          return {
            row: box(element),
            title: [...text.getClientRects()].map(({ right }) => right),
            buttons: [...element.querySelectorAll('.tr-row-actions button')]
              .map((one) => ({
                ...box(one),
                opacity: getComputedStyle(one.parentElement!).opacity
              }))
              .filter(({ left, right }) => right > left)
          }
        })
        const where = `${name} ${width}`
        // A narrow row has only the star; the reader and the context menu have the others.
        expect(boxes.buttons, where).toHaveLength(width > 560 ? 3 : 1)
        for (const [index, one] of boxes.buttons.entries()) {
          expect(one.right, where).toBeLessThanOrEqual(boxes.row.right)
          expect(one.right, where).toBeLessThanOrEqual(width)
          expect(one.bottom - one.top, where).toBeGreaterThanOrEqual(24)
          expect(Number(one.opacity), where).toBe(1)
          if (index > 0)
            expect(one.left, where).toBeGreaterThanOrEqual(boxes.buttons[index - 1]!.right)
        }
        expect(Math.max(...boxes.title), where).toBeLessThanOrEqual(boxes.buttons[0]!.left)
        expect(
          await page.evaluate(() =>
            [document.documentElement, ...document.querySelectorAll('.tr-scroll')].every(
              (element) => element.scrollWidth <= element.clientWidth
            )
          ),
          where
        ).toBe(true)
      }
    }
  })
})

test('F13 行内键盘顺序正确，右键菜单的 Esc 只关闭菜单；F15 标题按纯文本显示', async () => {
  await withMarks(async (open) => {
    const { page } = open
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await titleOf(page, THREE).focus()
    for (const name of ['收藏', '加入待读', DISMISS]) {
      await page.keyboard.press('Tab')
      await expect(button(rowOf(page, THREE), name)).toBeFocused()
      await expect(button(rowOf(page, THREE), name)).toBeVisible()
    }
    await page.keyboard.press('Tab')
    await expect(titleOf(page, FOUR)).toBeFocused()

    const reader = await openRow(page, FOUR)
    await rowOf(page, FOUR).click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(reader).toBeVisible()
    await rowOf(page, FOUR).click({ button: 'right' })
    await entryOf(page.getByRole('menu'), DISMISS).click()
    await expect(reader).toHaveCount(0)
    // It was the last row.
    await expect(titleOf(page, THREE)).toBeFocused()
    await undoButton(page).click()
    await expect(titleOf(page, FOUR)).toContainText('<img src="https://evil.example/x.png"><b>')
    await expect(titleOf(page, FOUR).locator('img, b')).toHaveCount(0)
    const shown = await titleOf(page, FOUR).textContent()
    for (const sign of ['\u202e', '\u0007']) expect(shown).not.toContain(sign)
    expect(requests.filter((url) => url.includes('evil.example'))).toEqual([])
  })
})

for (const way of ['撤销', '写入失败'] as const) {
  test(`F2 发现：忽略第 24 条后${way}，焦点所在的行仍在，焦点不丢失`, async () => {
    await withMarks(async (open) => {
      const { application, page } = open
      const thirty = Array.from({ length: 30 }, (_, index) => ({
        id: `2601.4${String(index).padStart(4, '0')}`,
        title: `Paper ${index}`
      }))
      await search(open, found(thirty))
      const titles = titlesOf(page)
      await expect(titles).toHaveCount(24)
      const all = await titles.allTextContents()
      const change = await watchLibrary(application, 'library:change')
      if (way === '写入失败') await change.next('refuse')
      await button(rowAt(page, 23), DISMISS).focus()
      await page.keyboard.press('Enter')
      if (way === '撤销') {
        await expect(titles.nth(23)).toBeFocused()
        await expect(titles.nth(23)).not.toHaveText(all[23]!)
        await expect(message(page, DISMISSED)).toBeVisible()
        await menuCommand(application, '撤销收藏或不感兴趣')
      } else await expect(message(page, '没有保存。请重试。').first()).toBeVisible()
      await expect(titles.nth(23)).toHaveText(all[23]!)
      await page.waitForTimeout(300)
      await expect(titles).toHaveCount(25)
      await expect(titles.nth(24)).toBeFocused()
      expect(all).not.toContain(await titles.nth(24).textContent())
    })
  })
}

test('发现页：标为未读后直接点代码项目，再打开这篇论文，它又成为已读', async () => {
  await withMarks(async (open) => {
    const { page } = open
    await search(open)
    const { reader } = unified(page)
    const paper = resultOf(page, PAPER.title).locator('.tr-row-title')
    await paper.click()
    await isStored(open, ONE, { read: true })
    await entryOf(await openMore(page), '标为未读').click()
    await isStored(open, ONE, { read: false })
    await resultOf(page, 'trial-example/edge-routing').locator('.tr-row-title').click()
    await expect(reader.getByRole('heading', { level: 1 })).toContainText(
      'trial-example/edge-routing'
    )
    await paper.click()
    await expect(reader.getByRole('heading', { level: 1 })).toContainText(PAPER.title)
    await isStored(open, ONE, { read: true })
  })
})

/** The same edition in the other format, with only the second paper. */
async function writeMarkdown(open: OpenTrial, kind: 'Daily' | 'Weekly' = 'Daily'): Promise<void> {
  const date = kind === 'Daily' ? DATE : WEEK
  await writeFile(
    editionPath(open, kind, date).replace(/json$/u, 'md'),
    [
      '---',
      `type: ${kind === 'Daily' ? 'feed' : 'weekly'}`,
      'source: arxiv',
      `date: '${date}'`,
      'run_status: completed',
      'scanned: 18',
      'selected: 1',
      '---',
      `# Synthetic edition ${date}`,
      '',
      '## Selected papers',
      '',
      `### 1. ${TWO.title} — 8/10 direct`,
      '',
      '| Field | Value |',
      '|---|---|',
      `| arXiv / categories | [${TWO.id}](https://arxiv.org/abs/${TWO.id}) · cs.LG |`,
      ''
    ].join('\n')
  )
}

test('所选格式只有已忽略的论文时，可以从列表恢复自动格式', async () => {
  await withMarks(async (open) => {
    const { page } = open
    await writeMarkdown(open)
    const { list, reader, rows } = unified(page)
    await dismissRow(rowOf(page, TWO))
    await isStored(open, TWO, { dismissed: true })
    await openRow(page, ONE)
    const menu = await openMore(page)
    await menu.getByRole('menuitemradio', { name: '报告格式：Markdown', exact: true }).click()
    await expect(reader).toHaveCount(0)
    await expect(rows).toHaveCount(0)
    await expect(list.getByText('这一期的论文都已忽略', { exact: true })).toBeVisible()
    await button(list, '恢复自动').click()
    await expect(rows).toHaveCount(3)
    expect(await names(page)).toEqual(idsOf([ONE, THREE, FOUR]))
    expect(marksOf(open, TWO).dismissed).toBe(true)
  })
})

test('周报有没识别出的论文时，只说已识别的都已忽略，并保留数量和原因', async () => {
  await withMarks(async (open) => {
    const { page } = open
    const papers = [ONE, TWO].map((paper) => ({ ...reportPaper(paper), sourceDate: DATE }))
    await writeFile(
      editionPath(open, 'Weekly', WEEK),
      JSON.stringify({
        schemaVersion: 1,
        source: 'arxiv',
        runStatus: 'partial',
        scanned: 18,
        selected: 3,
        date: WEEK,
        kind: 'weekly',
        coverageStart: DATE,
        coverageEnd: WEEK,
        executedAt: null,
        papers
      })
    )
    await openPage(page, '周报')
    const { list, rows } = unified(page)
    await expect(rows).toHaveCount(2)
    await dismissRow(rowOf(page, ONE))
    await dismissRow(rowOf(page, TWO))
    await expect(rows).toHaveCount(0)
    await expect(list.getByText('已识别的论文都已忽略', { exact: true })).toBeVisible()
    await expect(list.getByText('这一期的论文都已忽略')).toHaveCount(0)
    await expect(list.getByText(WHERE, { exact: true })).toBeVisible()
    await expect(
      list.getByText(/^报告记录推荐精读 3 篇，识别出 2 篇.*，已忽略 2 篇$/u)
    ).toBeVisible()
    await expect(list.getByText('这一期周报的部分内容没有完整读取或对应。')).toBeVisible()
  })
})

test('标记第一次还没有读到时，行可以显示，但没有会改变的数量', async () => {
  await withMarks(async (open) => {
    const { application, page } = open
    const { list, rows } = unified(page)
    const chips = list
      .getByRole('group')
      .getByRole('button', { name: /^(全部|直接相关|相邻|未读)/u })
    await dismissRow(rowOf(page, ONE))
    await isStored(open, ONE, { dismissed: true })
    await expect(chips).toHaveText(['全部 3', '直接相关 3', '相邻 0', '未读 3'])
    const states = await watchLibrary(application, 'library:states')
    await states.next('hold')
    await page.reload()
    await expect(rows).toHaveCount(4)
    await expect(chips).toHaveText(['全部', '直接相关', '相邻', '未读'])
    await expect(list.getByText('扫描 18 篇，入选 4 篇', { exact: true })).toBeVisible()
    await states.release()
    await expect(rows).toHaveCount(3)
    await expect(chips).toHaveText(['全部 3', '直接相关 3', '相邻 0', '未读 3'])

    // A later read keeps what was known until it has an answer.
    changeDatabase(open, 'UPDATE library_work SET dismissed_at = NULL')
    await states.next('hold')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(states.calls).toBeGreaterThan(1)
    await page.waitForTimeout(200)
    await expect(chips).toHaveText(['全部 3', '直接相关 3', '相邻 0', '未读 3'])
    await states.release()
    await expect(rows).toHaveCount(4)
    await expect(chips).toHaveText(['全部 4', '直接相关 4', '相邻 0', '未读 4'])
  })
})

/** The number of each click of a series and the button that it met. */
const watchClicks = (page: Page) =>
  page.evaluateHandle(() => {
    const seen: [number, string | null][] = []
    const add = ({ detail, target }: MouseEvent) =>
      seen.push([detail, (target as Element).closest('button')?.getAttribute('aria-label') ?? null])
    window.addEventListener('click', add, true)
    return seen
  })
/** The works with a mark, and what each of them has. */
const markedWorks = (open: OpenTrial) =>
  (kept(open).works as Record<string, unknown>[]).flatMap((work) => {
    const marks = ['saved_at', 'to_read_at', 'read_at', 'dismissed_at'].filter((name) => work[name])
    return marks.length > 0 ? [`${String(work.work_key)} ${marks.join(' ')}`] : []
  })
/** One press of the mouse, which stays where it is; `clickCount` is its number in a series. */
async function pressHere(page: Page, clickCount: number): Promise<void> {
  await page.mouse.down({ clickCount })
  await page.mouse.up({ clickCount })
}
async function showNine(open: OpenTrial, name: keyof typeof PAGES): Promise<void> {
  await resizeTo(open.application, open.page, 1360, 800)
  if (name === '发现') await search(open, found(NINE))
  else await PAGES[name](open)
  await expect(button(rowAt(open.page, 4), '收藏')).toBeEnabled()
}
/** The page looks for changes of another process, as when the window comes to the front. */
const focusWindow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const pageTitle = (page: Page) => listOf(page).getByRole('heading', { level: 1 }).first()

for (const name of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
  for (const clicks of [2, 3])
    test(`F2 F13 ${name}：连点 ${clicks} 次行上的“不感兴趣”后，焦点在补位的标题上，回车只打开这一篇`, async () => {
      await withMarks(
        async (open) => {
          const { page } = open
          await showNine(open, name)
          const titles = titlesOf(page)
          const all = await titles.allTextContents()
          const seen = await watchClicks(page)
          await rowAt(page, 0).hover()
          const { x, y } = await centerOf(button(rowAt(page, 0), DISMISS))
          await page.mouse.move(x, y)
          for (let click = 1; click <= clicks; click++) {
            await pressHere(page, click)
            await expect(titles.first()).toBeFocused()
            await page.waitForTimeout(70)
          }
          expect((await seen.jsonValue()).map(([detail]) => detail)).toEqual(
            Array.from({ length: clicks }, (_, index) => index + 1)
          )
          // The rest really met the same button of the next row.
          expect((await seen.jsonValue()).at(-1)![1]).toBe(DISMISS)
          await expect(titles).toHaveText(all.slice(1))
          await expect(titles.first()).toBeFocused()
          await expect.poll(() => markedWorks(open)).toHaveLength(1)
          const [dismissed] = markedWorks(open)
          expect(dismissed).toMatch(/ dismissed_at$/u)

          await page.keyboard.press('Enter')
          const { reader } = unified(page)
          await expect(reader.getByRole('heading', { level: 1 })).toContainText(
            name === '发现' ? 'Title 0' : 'Title 1'
          )
          await expect.poll(() => markedWorks(open)).toHaveLength(2)
          await page.keyboard.press('Escape')
          await expect(reader).toHaveCount(0)
          await expect(titles.first()).toBeFocused()
          await page.waitForTimeout(300)
          await expect(titles).toHaveCount(all.length - 1)
          const read = `${arxivKey(NINE[name === '发现' ? 0 : 1]!.id)} read_at`
          expect(markedWorks(open).toSorted()).toEqual([dismissed, read].toSorted())
        },
        { papers: NINE }
      )
    })

  test(`F2 F13 ${name}：双击右键菜单的“不感兴趣”后，收藏命令只收藏焦点所在的那一篇`, async () => {
    await withMarks(
      async (open) => {
        const { application, page } = open
        await showNine(open, name)
        const { x, y } = await menuOverStar(page)
        const seen = await watchClicks(page)
        await page.mouse.move(x, y)
        await pressHere(page, 1)
        await expect(titlesOf(page).first()).toBeFocused()
        await page.waitForTimeout(70)
        await pressHere(page, 2)
        await page.waitForTimeout(300)
        expect((await seen.jsonValue()).map(([detail]) => detail)).toEqual([1, 2])
        expect((await seen.jsonValue())[1]![1]).toBe('收藏')
        await expect(titlesOf(page).first()).toBeFocused()
        const [dismissed, ...others] = markedWorks(open)
        expect(dismissed).toMatch(/ dismissed_at$/u)
        expect(others).toEqual([])

        await menuCommand(application, '收藏或取消收藏')
        await expect(button(rowAt(page, 0), '取消收藏')).toBeVisible()
        const saved = `${arxivKey(NINE[name === '发现' ? 0 : 1]!.id)} saved_at`
        await expect.poll(() => markedWorks(open).toSorted()).toEqual([dismissed, saved].toSorted())
        await expect(titlesOf(page).first()).toBeFocused()
      },
      { papers: NINE }
    )
  })

  for (const isLasting of [false, true])
    test(`${name}：别处改动后${isLasting ? '一直' : '有一次'}读不到标记，列表和数量不变，但不能更改`, async () => {
      await withMarks(async (open) => {
        const { application, page } = open
        const { navigation } = unified(page)
        await button(rowOf(page, TWO), '收藏').click()
        await isStored(open, TWO, { saved: true })
        await dismissRow(rowOf(page, ONE))
        await isStored(open, ONE, { dismissed: true })
        await PAGES[name](open)
        const titles = titlesOf(page)
        await expect(button(rowAt(page, 0), DISMISS)).toBeEnabled()
        const before = await titles.evaluateAll((all) =>
          all.map((one) => (one as HTMLElement).dataset.paper ?? one.textContent)
        )
        expect(before).toHaveLength(3)
        const chips = listOf(page).locator('.tr-chips button')
        const expectNumbers = async (unread: string) => {
          if (name === '发现')
            await expect(
              listOf(page).getByRole('heading', { name: '3 条结果', exact: true })
            ).toBeVisible()
          else await expect(listOf(page).getByText(/，已忽略 1 篇$/u)).toBeVisible()
          if (name === '今日')
            await expect(chips).toHaveText(['全部 3', '直接相关 3', '相邻 0', unread])
        }
        const failed = listOf(page).getByText('读不到收藏和阅读记录')
        const today = navigation.getByRole('button', { name: /^今日/u })
        await expectNumbers('未读 3')
        await expect(today).toHaveAccessibleName(/3 篇未读/u)

        const states = await watchLibrary(application, 'library:states')
        if (isLasting) await states.refuseAll()
        else await states.next('refuse')
        changeDatabase(
          open,
          `UPDATE library_work SET saved_at = NULL WHERE work_key = '${arxivKey(TWO.id)}'`
        )
        const expectAsBefore = async () => {
          await expect(failed).toBeVisible()
          await page.waitForTimeout(400)
          await expect(titles).toHaveCount(3)
          expect(
            await titles.evaluateAll((all) =>
              all.map((one) => (one as HTMLElement).dataset.paper ?? one.textContent)
            )
          ).toEqual(before)
          await expectNumbers('未读')
          await expect(today).not.toHaveAccessibleName(/未读/u)
          if (name === '今日') await expect(chips.last()).toBeDisabled()
        }
        await focusWindow(page)
        await expect.poll(states.calls).toBeGreaterThan(0)
        await expectAsBefore()
        if (isLasting) {
          for (const row of [rowAt(page, 0), rowAt(page, 1), rowAt(page, 2)])
            for (const mark of ['收藏状态未知', '待读状态未知'])
              await expect(button(row, mark)).toBeDisabled()
          await button(listOf(page), '重试').click()
          await expectAsBefore()
        }
        await states.answerAgain()
        await button(listOf(page), '重试').click()
        await expect(failed).toHaveCount(0)
        await expect(pageTitle(page)).toBeFocused()
        await expectNumbers('未读 3')
        await expect(titles).toHaveCount(3)
        await expect(button(listOf(page), '取消收藏')).toHaveCount(0)
        await expect(today).toHaveAccessibleName(/3 篇未读/u)
        expect(marksOf(open, ONE)).toMatchObject({ dismissed: true })
      })
    })
}

for (const name of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
  for (const isDelivered of [true, false])
    test(`${name}：忽略${isDelivered ? '已写入但丢了回执' : '没有送达'}，又读不到标记：重新列出这一篇，不显示会变的数量，重试后与数据库一致`, async () => {
      await withMarks(async (open) => {
        const { application, page } = open
        await dismissRow(rowOf(page, ONE))
        await isStored(open, ONE, { dismissed: true })
        await PAGES[name](open)
        const titles = titlesOf(page)
        const first = rowAt(page, 0)
        await expect(titles).toHaveCount(3)
        await expect(button(first, DISMISS)).toBeEnabled()
        const dismissed = () => markedWorks(open).filter((work) => work.endsWith('dismissed_at'))
        const chips = listOf(page).locator('.tr-chips button')
        const summary = listOf(page).getByText(/，已忽略 \d 篇$/u)
        const results = listOf(page).getByRole('heading', { name: /条结果$|^显示/u })
        // The numbers of the report itself do not depend on the marks.
        const facts = name === '发现' ? '' : (await summary.innerText()).split('，已忽略')[0]!
        const expectNumbers = async (left: number) => {
          if (name === '发现') await expect(results).toHaveText(`${left} 条结果`)
          else await expect(summary).toHaveText(`${facts}，已忽略 ${4 - left} 篇`)
          if (name === '今日')
            await expect(chips).toHaveText([
              `全部 ${left}`,
              `直接相关 ${left}`,
              '相邻 0',
              `未读 ${left}`
            ])
        }
        await expectNumbers(3)

        const change = await watchLibrary(application, 'library:change')
        await change.next(isDelivered ? 'lose' : 'refuse')
        const states = await watchLibrary(application, 'library:states')
        await states.refuseAll()
        await dismissRow(first)
        const failed = listOf(page).getByText('读不到收藏和阅读记录')
        const expectUnknown = async () => {
          await expect(failed).toBeVisible()
          await page.waitForTimeout(400)
          await expect(titles).toHaveCount(3)
          await expect(titleOf(page, ONE)).toHaveCount(0)
          await expect(summary).toHaveCount(0)
          if (name === '发现') await expect(results).toHaveCount(0)
          else await expect(listOf(page).getByText(facts, { exact: true })).toBeVisible()
          if (name === '今日') await expect(chips).toHaveText(['全部', '直接相关', '相邻', '未读'])
          for (const mark of ['收藏状态未知', '待读状态未知', '忽略状态未知'])
            await expect(button(first, mark)).toBeDisabled()
        }
        await expectUnknown()
        expect(dismissed()).toHaveLength(isDelivered ? 2 : 1)

        // The commands of the menu write nothing either.
        const before = kept(open)
        await titles.first().focus()
        await menuCommand(application, '收藏或取消收藏')
        await menuCommand(application, '不感兴趣')
        await button(listOf(page), '重试').click()
        await expectUnknown()
        expect(kept(open)).toEqual(before)

        await states.answerAgain()
        await button(listOf(page), '重试').click()
        await expect(failed).toHaveCount(0)
        const left = 4 - dismissed().length
        await expect(titles).toHaveCount(left)
        await expectNumbers(left)
        expect(kept(open)).toEqual(before)
      })
    })
}

test('F2 发现：别处忽略一条后“再显示 1 条”消失，焦点到标题', async () => {
  await withMarks(async (open) => {
    const { page } = open
    const many = Array.from({ length: 23 }, (_, index) => ({
      id: `2601.4${String(index).padStart(4, '0')}`,
      title: `Paper ${index}`
    }))
    await button(rowOf(page, ONE), '收藏').click()
    await isStored(open, ONE, { saved: true })
    await search(open, found([ONE, ...many]))
    const more = button(listOf(page), '再显示 1 条')
    await more.focus()
    await expect(more).toBeFocused()
    changeDatabase(
      open,
      `UPDATE library_work SET dismissed_at = '2026-12-28T00:00:00.000Z'
       WHERE work_key = '${arxivKey(ONE.id)}'`
    )
    await focusWindow(page)
    await expect(more).toHaveCount(0)
    await expect(titlesOf(page)).toHaveCount(24)
    await expect(pageTitle(page)).toBeFocused()
  })
})

test('F2 发现：撤销后“清除筛选”消失，焦点到标题；焦点在别处时不移动', async () => {
  await withMarks(async (open) => {
    const { application, page } = open
    await search(open)
    const kind = listOf(page).getByRole('combobox', { name: '类型' })
    await kind.selectOption('代码仓库')
    await expect(titlesOf(page)).toHaveCount(1)
    const clear = button(listOf(page), '清除筛选')
    for (const [used, next] of [
      [clear, pageTitle(page)],
      [kind, kind]
    ] as const) {
      await dismissRow(rowAt(page, 0))
      await expect(message(page, DISMISSED)).toBeVisible()
      await used.focus()
      await expect(used).toBeFocused()
      await menuCommand(application, '撤销收藏或不感兴趣')
      await expect(titlesOf(page)).toHaveCount(1)
      await expect(clear).toHaveCount(0)
      await expect(next).toBeFocused()
    }
  })
})

for (const name of ['今日', '周报'] as const) {
  test(`F2 ${name}：撤销后“恢复自动”消失，焦点到标题`, async () => {
    await withMarks(async (open) => {
      const { application, page } = open
      await writeMarkdown(open, name === '今日' ? 'Daily' : 'Weekly')
      await PAGES[name](open)
      const { list, reader, rows } = unified(page)
      await openRow(page, ONE)
      const menu = await openMore(page)
      await menu.getByRole('menuitemradio', { name: '报告格式：Markdown', exact: true }).click()
      await expect(reader).toHaveCount(0)
      await expect(rows).toHaveCount(1)
      await dismissRow(rowOf(page, TWO))
      await expect(message(page, DISMISSED)).toBeVisible()
      const reset = button(list, '恢复自动')
      await reset.focus()
      await expect(reset).toBeFocused()
      await menuCommand(application, '撤销收藏或不感兴趣')
      await expect(titleOf(page, TWO)).toBeVisible()
      await expect(reset).toHaveCount(0)
      await expect(pageTitle(page)).toBeFocused()
    })
  })
}

test('F2 今日：读不到标记时“未读”停用并回到全部，焦点到标题', async () => {
  await withMarks(async (open) => {
    const { application, page } = open
    const { rows } = unified(page)
    const unread = listOf(page).getByRole('button', { name: /^未读/u })
    await openRow(page, ONE)
    await isStored(open, ONE, { read: true })
    await page.keyboard.press('Escape')
    await unread.click()
    await expect(rows).toHaveCount(3)
    await expect(unread).toBeFocused()
    const states = await watchLibrary(application, 'library:states')
    await states.refuseAll()
    changeDatabase(open, "UPDATE library_work SET saved_at = '2026-12-28T00:00:00.000Z'")
    await focusWindow(page)
    await expect(unread).toBeDisabled()
    await expect(rows).toHaveCount(4)
    await expect(pageTitle(page)).toBeFocused()
  })
})

test('F2 今日：点过空白处以后，“未读”因读不到标记而停用，焦点不移动', async () => {
  await withMarks(async (open) => {
    const { application, page } = open
    const unread = listOf(page).getByRole('button', { name: /^未读/u })
    await button(rowOf(page, ONE), '收藏').click()
    await isStored(open, ONE, { saved: true })
    await unread.click()
    await expect(unread).toBeFocused()
    await listOf(page).getByText('扫描 18 篇，入选 4 篇', { exact: true }).click()
    const focused = () => page.evaluate(() => document.activeElement?.tagName)
    expect(await focused()).toBe('BODY')
    const states = await watchLibrary(application, 'library:states')
    await states.refuseAll()
    changeDatabase(open, 'UPDATE library_work SET saved_at = NULL')
    await focusWindow(page)
    await expect(unread).toBeDisabled()
    await page.waitForTimeout(300)
    expect(await focused()).toBe('BODY')
  })
})
