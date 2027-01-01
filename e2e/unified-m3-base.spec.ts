import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type Page } from '@playwright/test'
import {
  arxivKey as fakeKey,
  FakeLibrary,
  itemKey,
  uuid
} from '../src/renderer/src/unified/app/fakeLibrary.testSupport'
import type { SharedReaderSource } from '../src/renderer/src/unified/app/readerSource'
import type { LibraryChange, LibrarySearch, WorkKey, WorkOrigin } from '../src/shared/library'
import { launchDesktop, loadedWindow } from './support/unifiedApp'
import {
  addNotes,
  arxivKey,
  changeLibrary,
  libraryMarks,
  libraryNotes,
  oldNotes,
  readDatabase,
  reportOrigin
} from './support/unifiedLibrary'
import {
  callLibrary,
  change,
  runOnFake,
  runOnPage,
  valueOf,
  type Step
} from './support/unifiedParity'
import { withParts } from './support/unifiedParts'
import { unified, withReading } from './support/unifiedReading'
import { startTrial, withPrepared, withTrial } from './support/unifiedTrial'
import { addVersionsToFake, addVersionsToProfile } from './support/unifiedVersions'
import {
  button,
  entryOf,
  openItem,
  openMore,
  openPage,
  PAPER,
  REPOSITORY,
  search
} from './support/unifiedWiki'

/**
 * The pages of milestone 3 on the real library: the buttons of the page, the preload interface, the
 * main process and the database file together. Everything is invented and disposable.
 */

const FIRST = { id: '2601.00001', title: 'Sparse Memory Routing' }
const SECOND = { id: '2601.00002', title: 'Quantized Attention' }
const NONE = { saved: false, queued: false, read: false, dismissed: false }
const NOT_SAVED = '没有保存。请重试。'

const message = (page: Page, text: string) => page.getByText(text, { exact: true })
const undoButton = (page: Page) => button(page, '撤销')
const marksOf = (profile: string, { id }: { readonly id: string }) =>
  libraryMarks(profile, arxivKey(id))
const workRow = (page: Page, key: WorkKey) => page.locator(`[data-work="${key}"]`)
/** What the application does when the user comes back to its window. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

/** Writes to the database file as another process does. */
function writeOutside(profile: string, sql: string, ...values: readonly unknown[]): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    database.prepare(sql).run(...values)
  } finally {
    database.close()
  }
}
/** The marks at the old place of a paper, one row for each report folder. */
const oldMarks = (profile: string, { id }: { readonly id: string }) =>
  readDatabase(profile, (database) =>
    database
      .prepare(
        `SELECT scope, bookmarked AS saved, is_read AS read FROM reader_paper_state
         WHERE arxiv_id = ? ORDER BY scope`
      )
      .all(id)
  ) as { scope: string; saved: number; read: number }[]
const oldTriage = (profile: string, itemId: string) =>
  readDatabase(profile, (database) =>
    database.prepare('SELECT triage_state FROM discovery_item WHERE id = ?').pluck().get(itemId)
  )

/** Opens a paper of today and chooses an entry of its menu “更多”. */
async function openPaper(page: Page, title: string): Promise<void> {
  await unified(page).row(title).click()
  await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(title)
}
async function choose(page: Page, entry: string, says: string): Promise<void> {
  await entryOf(await openMore(page), entry).click()
  await expect(message(page, says)).toBeVisible()
}

test('收藏、待读、不感兴趣、已读和撤销在重新启动后仍正确，新表和旧位置一致', async () => {
  await withReading(async ({ application, page, profile, rootA }) => {
    const ui = unified(page)
    await openPaper(page, FIRST.title)
    await button(ui.reader, '收藏').click()
    await expect(message(page, '已收藏')).toBeVisible()
    await choose(page, '加入待读', '已加入待读')

    await openPaper(page, SECOND.title)
    await button(ui.reader, '收藏').click()
    await expect(message(page, '已收藏')).toBeVisible()
    await undoButton(page).click()
    await expect.poll(() => marksOf(profile, SECOND)).toEqual({ ...NONE, read: true })
    await choose(page, '标为未读', '已标为未读')
    await undoButton(page).click()
    await expect.poll(() => marksOf(profile, SECOND)).toEqual({ ...NONE, read: true })
    await choose(page, '不感兴趣', '已忽略，可在资料库恢复')

    const first = { ...NONE, saved: true, queued: true, read: true }
    const second = { ...NONE, read: true, dismissed: true }
    const scope = oldMarks(profile, FIRST)[0]?.scope
    const expectStored = () => {
      expect(marksOf(profile, FIRST)).toEqual(first)
      expect(marksOf(profile, SECOND)).toEqual(second)
      // The old place knows no list “待读” and no dismissed paper.
      expect(oldMarks(profile, FIRST)).toEqual([{ scope, saved: 1, read: 1 }])
      expect(oldMarks(profile, SECOND)).toEqual([{ scope, saved: 0, read: 1 }])
    }
    await expect.poll(() => marksOf(profile, SECOND)).toEqual(second)
    expectStored()
    await application.close()

    const again = await launchDesktop(profile, 'unified', { THERSS_E2E_READER_ENV_PATH: rootA })
    try {
      const next = await again.firstWindow()
      const { rows, row } = unified(next)
      // A dismissed paper is in no row of the edition, which still counts it.
      await expect(rows).toHaveCount(1)
      await expect(next.getByText('扫描 18 篇，入选 2 篇，已忽略 1 篇')).toBeVisible()
      await expect(row(FIRST.title)).toHaveAccessibleName(/已读/u)
      await expect(button(rows.nth(0), '取消收藏')).toHaveAttribute('aria-pressed', 'true')
      // The undo of the run before is gone, and opening a page writes nothing.
      await expect(undoButton(next)).toHaveCount(0)
      expectStored()
      await openPage(next, '资料库')
      await next.getByRole('tab', { name: '已忽略', exact: true }).click()
      await expect(next.locator('[data-work]')).toHaveCount(1)
      const dismissed = next.locator('.tr-row').filter({ has: workRow(next, arxivKey(SECOND.id)) })
      await button(dismissed, '恢复').click()
      await expect(workRow(next, arxivKey(SECOND.id))).toHaveCount(0)
      await expect.poll(() => marksOf(profile, SECOND)).toEqual({ ...NONE, read: true })
      await next.getByRole('tab', { name: '收藏', exact: true }).click()
      await expect(next.locator('[data-work]')).toHaveCount(1)
      await expect(workRow(next, arxivKey(FIRST.id))).toBeVisible()
    } finally {
      await again.close()
    }
  })
})

test('检索结果的收藏、不感兴趣和撤销写入旧的收藏状态，重新启动后相同', async () => {
  test.setTimeout(90_000)
  await withPrepared(async (trial) => {
    const { profile } = trial
    const open = await startTrial(trial)
    try {
      const { page } = open
      await search(open)
      await openItem(page, PAPER.title)
      const { reader } = unified(page)
      await button(reader, '收藏').click()
      await expect.poll(() => oldTriage(profile, PAPER.id)).toBe('saved')
      await choose(page, '不感兴趣', '已忽略，可在资料库恢复')
      expect(oldTriage(profile, PAPER.id)).toBe('dismissed')
      await undoButton(page).click()
      await expect.poll(() => oldTriage(profile, PAPER.id)).toBe('saved')
    } finally {
      await open.application.close()
    }
    const again = await startTrial(trial)
    try {
      expect(marksOf(profile, FIRST)).toMatchObject({ saved: true, dismissed: false })
      const [state] = valueOf(await callLibrary(again.page, 'states', [arxivKey(FIRST.id)]))
      expect(state?.marks).toMatchObject({ saved: true, dismissed: false })
      expect(oldTriage(profile, PAPER.id)).toBe('saved')
    } finally {
      await again.application.close()
    }
  })
})

test('摘记新增、改写、删除和撤销；数据库占用或回执丢失后不重复，也不误报删除', async () => {
  await withReading(async ({ page, profile }) => {
    test.setTimeout(90_000)
    await withParts(page)
    const { reader } = unified(page)
    const key = arxivKey(FIRST.id)
    const rows = reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
    const draft = reader.getByRole('textbox', { name: '摘记', exact: true })
    const edit = reader.getByRole('textbox', { name: '编辑摘记' })
    const expectStored = async (...texts: readonly string[]) => {
      await expect
        .poll(() => libraryNotes(profile, key).map(({ text }) => text))
        .toEqual([...texts])
      expect(oldNotes(profile, FIRST.id)).toEqual([...texts])
      await expect(rows).toHaveCount(texts.length)
    }
    const next = (what: 'lose' | 'refuse', name: string, times = 1) =>
      page.evaluate(
        ([method, call, count]) => {
          if (method === 'lose') window.heldApi!.lose(call)
          else window.heldApi!.refuse(call, count)
        },
        [what, name, times] as const
      )
    await openPaper(page, FIRST.title)
    await reader.getByRole('tab', { name: /^摘记/u }).click()

    // Another process writes for longer than the application waits.
    const other = new Database(join(profile, 'therss.sqlite'))
    try {
      other.exec('BEGIN IMMEDIATE')
      await draft.fill('第一条')
      await button(reader, '保存').click()
      await expect(message(page, NOT_SAVED).first()).toBeVisible({ timeout: 10_000 })
      await expect(draft).toHaveValue('第一条')
      other.exec('ROLLBACK')
    } finally {
      other.close()
    }
    await expectStored()
    await button(reader, '保存').click()
    await expect(draft).toHaveValue('')
    await expectStored('第一条')

    // Stored, but neither the receipt nor the read after it arrives. The same request goes again.
    await draft.fill('第二条')
    await next('lose', 'library.change')
    await next('refuse', 'library.work', 10)
    await button(reader, '保存').click()
    await expect(message(page, '无法确认是否已保存。请重新读取。')).toBeVisible()
    await expect(draft).toHaveValue('第二条')
    await expect(message(page, '已保存，但之后又被删除。')).toHaveCount(0)
    await next('refuse', 'library.work', 0)
    await button(reader, '保存').click()
    await expect(draft).toHaveValue('')
    await expectStored('第一条', '第二条')

    // The receipt of a rewrite and of a removal is lost: the page finds what is stored.
    await button(rows.filter({ hasText: '第一条' }), '编辑').click()
    await edit.fill('改写的第一条')
    await next('lose', 'library.change')
    await button(reader, '保存修改').click()
    await expect(edit).toHaveCount(0)
    await expectStored('改写的第一条', '第二条')
    await next('lose', 'library.change')
    await button(rows.filter({ hasText: '第二条' }), '删除').click()
    await expectStored('改写的第一条')

    // A removal that never arrived is not shown as one.
    await next('refuse', 'library.change')
    await button(rows, '删除').click()
    await expect(message(page, NOT_SAVED).first()).toBeVisible()
    await expectStored('改写的第一条')
    await button(rows, '删除').click()
    await expect(message(page, '已删除摘记')).toBeVisible()
    await expectStored()
    await undoButton(page).click()
    await expectStored('改写的第一条')
  })
})

test('只在日报中出现的论文，从资料库打开时显示那一期报告的文字，重新启动后也是', async () => {
  await withReading(async ({ application, page, profile, rootA }) => {
    await openPaper(page, SECOND.title)
    await choose(page, '加入待读', '已加入待读')
    const expectReport = async (window: Page) => {
      const { reader } = unified(window)
      await openPage(window, '资料库')
      await expect(workRow(window, arxivKey(SECOND.id))).toContainText(SECOND.title)
      await workRow(window, arxivKey(SECOND.id)).click()
      await expect(reader.getByRole('heading', { level: 1 })).toHaveText(SECOND.title)
      await expect(reader.getByText('12月20日').first()).toBeVisible()
      await expect(reader.getByText('Adjacent quantization baseline.')).toBeVisible()
    }
    await expectReport(page)
    const record = valueOf(await callLibrary(page, 'work', arxivKey(SECOND.id)))
    expect(record).toMatchObject({
      versions: [],
      editions: ['2026-12-20'],
      entry: { title: { text: SECOND.title, from: { report: 'daily', date: '2026-12-20' } } }
    })
    await application.close()
    const again = await launchDesktop(profile, 'unified', { THERSS_E2E_READER_ENV_PATH: rootA })
    try {
      await expectReport(await again.firstWindow())
    } finally {
      await again.close()
    }
  })
})

const SAVE = { kind: 'mark', mark: 'saved', value: true, by: 'user' } as const
/** Reads the reports of this folder from now on. The result names the folder in the old tables. */
const saveRoot = (page: Page, root: string) =>
  page.evaluate(async (folder) => {
    const { settings } = await window.therss!.getReaderConfig!()
    const saved = await window.therss!.saveReaderSettings!({
      ...settings,
      root: folder,
      enabled: true
    })
    return saved.sourceScope!
  }, root)
const savedTitles = (profile: string) =>
  readDatabase(profile, (database) =>
    database
      .prepare('SELECT fallback_title FROM library_work WHERE saved_at IS NOT NULL')
      .pluck()
      .all()
  )

test('切换报告来源的同时写入：写入属于页面显示的来源，或没有保存，不会混入另一个来源', async () => {
  await withReading(
    async ({ application, profile, rootA, rootB }) => {
      await application.close()
      // Without the folder of the environment, which nothing can replace while the program runs.
      const again = await launchDesktop(profile, 'unified')
      try {
        const page = await again.firstWindow()
        const scopes = { a: await saveRoot(page, rootA), b: await saveRoot(page, rootB) }
        expect(scopes.a).not.toBe(scopes.b)
        const key = arxivKey(FIRST.id)
        const seen = new Set<string>()
        for (let round = 0; round < 12; round++) {
          await saveRoot(page, rootA)
          const origin = await reportOrigin(page, FIRST.id)
          const sent: LibraryChange = { ...SAVE, key, origin }
          const reply = await page.evaluate(
            async ([root, order, request]) => {
              const { settings } = await window.therss!.getReaderConfig!()
              const write = () => window.therss!.library!.change(request)
              const move = () => window.therss!.saveReaderSettings!({ ...settings, root })
              // The two requests cross each other, and in every third round the switch is over.
              if (order === 0) return (await Promise.all([write(), move()]))[0]
              if (order === 1) return (await Promise.all([move(), write()]))[1]
              await move()
              return write()
            },
            [rootB, round % 3, sent] as const
          )
          const result = valueOf(reply)
          const old = oldMarks(profile, FIRST).filter(({ saved }) => saved === 1)
          expect(old.map(({ scope }) => scope)).not.toContain(scopes.b)
          if (result.result === 'done') {
            seen.add('done')
            expect(savedTitles(profile)).toEqual([FIRST.title])
            expect(old.map(({ scope }) => scope)).toEqual([scopes.a])
            await changeLibrary(page, { ...SAVE, key, origin: { kind: 'work' }, value: false })
          } else {
            expect(result).toMatchObject({ result: 'refused', reason: 'missing' })
            seen.add('refused')
            expect(savedTitles(profile)).toEqual([])
            expect(old).toEqual([])
          }
        }
        // After the switch nothing of the old folder can be written.
        expect(seen).toContain('refused')
        test.info().annotations.push({ type: 'results', description: [...seen].join(', ') })
      } finally {
        await again.close()
      }
    },
    { confirm: false }
  )
})

test('页面在写入途中切换来源：写入不丢失，新的来源显示同一篇的状态，不提供原来的撤销', async () => {
  await withReading(
    async ({ application, profile, rootA, rootB }) => {
      await application.close()
      const again = await launchDesktop(profile, 'unified')
      try {
        const page = await loadedWindow(again)
        const scope = await saveRoot(page, rootA)
        await withParts(page)
        const ui = unified(page)
        await expect(ui.rows).toHaveCount(2)
        await expect(button(ui.rows.nth(0), '收藏')).toBeEnabled()
        await page.evaluate(() => window.heldApi!.hold('library.change'))
        await button(ui.rows.nth(0), '收藏').click()
        await expect
          .poll(() => page.evaluate(() => window.heldApi!.arrived('library.change')))
          .toBe(true)
        await page.evaluate(
          (root) => (window.unifiedServices!.source as SharedReaderSource).save({ root }),
          rootB
        )
        const title = `${FIRST.title} (Source B)`
        // No page shows another source before the user asks for it.
        await expect(page.getByRole('heading', { name: '日报来源已改变' })).toBeVisible()
        await expect(ui.rows).toHaveCount(0)
        await button(page, '重新读取').click()
        await expect(ui.rows.filter({ hasText: title })).toHaveCount(1)
        await page.evaluate(() => window.heldApi!.release('library.change'))
        await expect(button(ui.rows.filter({ hasText: title }), '取消收藏')).toBeVisible()
        await expect(undoButton(page)).toHaveCount(0)
        expect(savedTitles(profile)).toEqual([FIRST.title])
        expect(oldMarks(profile, FIRST)).toEqual([{ scope, saved: 1, read: 0 }])
      } finally {
        await again.close()
      }
    },
    { confirm: false }
  )
})

test('别的进程修改旧表后，页面显示新的内容，不再提供过期的撤销', async () => {
  await withReading(async ({ page, profile }) => {
    const ui = unified(page)
    await withParts(page)
    const star = (row: number) => ui.rows.nth(row).locator('.tr-icon-button--star')
    // Both papers have an old row; the second one also has a change that can be undone.
    await addNotes(page, FIRST.id, ['这里写的'])
    await star(1).click()
    await expect(message(page, '已收藏')).toBeVisible()
    await expect(undoButton(page)).toBeVisible()
    writeOutside(
      profile,
      `UPDATE reader_paper_state SET bookmarked = 1, is_read = 1, updated_at = ?,
         notes_json = json_insert(notes_json, '$[#]', '别处写的') WHERE arxiv_id = ?`,
      '2026-12-21T00:00:00.000Z',
      FIRST.id
    )
    await comeBack(page)
    await expect(star(0)).toHaveAccessibleName('取消收藏')
    await expect(ui.row(FIRST.title)).toHaveAccessibleName(/已读/u)
    await expect(undoButton(page)).toHaveCount(0)
    // The menu command finds nothing either.
    await page.evaluate(() => window.unifiedServices!.undo.run())
    expect(marksOf(profile, SECOND)).toEqual({ ...NONE, saved: true })
    await openPaper(page, FIRST.title)
    await ui.reader.getByRole('tab', { name: /^摘记/u }).click()
    const notes = ui.reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
    await expect(notes).toHaveCount(2)
    await expect(notes.filter({ hasText: '别处写的' })).toHaveCount(1)

    // The page has not heard of a second change when the user presses “撤销”.
    await button(ui.reader, '取消收藏').click()
    await expect(message(page, '已取消收藏')).toBeVisible()
    writeOutside(
      profile,
      'UPDATE reader_paper_state SET is_read = 1, updated_at = ? WHERE arxiv_id = ?',
      '2026-12-22T00:00:00.000Z',
      SECOND.id
    )
    await undoButton(page).click()
    await expect(message(page, '没有撤销：之后又有新的改动。')).toBeVisible()
    await expect(undoButton(page)).toHaveCount(0)
    await expect(button(ui.reader, '收藏')).toBeVisible()
    expect(marksOf(profile, FIRST)).toEqual({ ...NONE, read: true })
    await button(ui.reader, '关闭').click()
    await expect(ui.row(SECOND.title)).toHaveAccessibleName(/已读/u)
  })
})

test('坏行和错配的行：页面写明有旧记录读不出，不显示错配的内容，写入被拒绝，旧行不变', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const { profile } = open.trial
    const ui = unified(page)
    await search(open)
    for (const title of [PAPER.title, REPOSITORY.title]) {
      await openItem(page, title)
      await button(ui.reader, '收藏').click()
      await expect(button(ui.reader, '取消收藏')).toBeVisible()
      await choose(page, '加入待读', '已加入待读')
    }
    const damaged = `item:${REPOSITORY.id}` as WorkKey
    const paper = arxivKey(FIRST.id)

    // One time is no time any more, and the ID of the paper now stands for another paper.
    writeOutside(
      profile,
      "UPDATE discovery_item SET triage_updated_at = 'never' WHERE id = ?",
      REPOSITORY.id
    )
    writeOutside(
      profile,
      `UPDATE discovery_item SET external_id = '2601.00777v1', title = 'Not This One',
         summary = 'Text of another paper' WHERE id = ?`,
      PAPER.id
    )
    const rowOf = (id: string) =>
      readDatabase(profile, (database) =>
        database.prepare('SELECT * FROM discovery_item WHERE id = ?').get(id)
      )
    const before = [rowOf(PAPER.id), rowOf(REPOSITORY.id)]
    await comeBack(page)
    expect((await callLibrary(page, 'open', false)).status).toMatchObject({ skipped: 2 })

    // A write that starts from the damaged row, or from the one of another paper, is refused.
    const marked = { ...NONE, saved: true, queued: true }
    for (const [key, itemId, marks] of [
      [damaged, REPOSITORY.id, marked],
      // Opening the paper has marked it as read.
      [paper, PAPER.id, { ...marked, read: true }]
    ] as const) {
      const sent = { ...SAVE, key, origin: { kind: 'item', itemId }, value: false } as const
      expect(valueOf(await callLibrary(page, 'change', sent))).toMatchObject({
        result: 'refused',
        reason: 'missing',
        works: [{ key, marks }]
      })
    }
    for (const title of [PAPER.title, REPOSITORY.title]) {
      await openItem(page, title)
      await button(ui.reader, '取消收藏').click()
      await expect(message(page, '这条记录已经不存在或无法读取，没有保存。')).toBeVisible()
      await expect(button(ui.reader, '取消收藏')).toBeVisible()
      await button(page.getByRole('status'), '关闭').click()
    }

    await openPage(page, '资料库')
    await expect(page.getByText('有 2 条旧记录读不出，没有带入。')).toBeVisible()
    // Nothing of the other paper is shown for this one, and nothing invented either.
    await expect(workRow(page, paper)).toContainText('标题未知')
    await expect(page.getByText('Not This One')).toHaveCount(0)
    await workRow(page, paper).click()
    await expect(ui.reader.getByText('本机没有保存这篇的摘要。')).toBeVisible()
    await expect(page.getByText('Text of another paper')).toHaveCount(0)
    // The damaged row still has its text. The user has not chosen that version, so the button in
    // the reader belongs to the work, like the one of the row: the library stores it.
    await expect(workRow(page, damaged)).toContainText(REPOSITORY.title)
    await workRow(page, damaged).click()
    await button(ui.reader, '取消收藏').click()
    await expect.poll(() => libraryMarks(profile, damaged)).toEqual({ ...marked, saved: false })
    expect([rowOf(PAPER.id), rowOf(REPOSITORY.id)]).toEqual(before)
    await button(ui.reader, '收藏').click()
    await expect.poll(() => libraryMarks(profile, damaged)).toEqual(marked)
    await button(ui.reader, '关闭').click()
    await page
      .locator('.tr-row')
      .filter({ has: workRow(page, damaged) })
      .getByRole('button', { name: '取消收藏' })
      .click()
    await expect.poll(() => libraryMarks(profile, damaged)).toEqual({ ...marked, saved: false })
    expect([rowOf(PAPER.id), rowOf(REPOSITORY.id)]).toEqual(before)
  })
})

test('第一次搜索返回 running，之后才有只在日报中的论文；状态和凭据足够页面更新和写入', async () => {
  await withPrepared(async (trial) => {
    const open = await startTrial(trial)
    try {
      const { page } = open
      const find = async (query: string): Promise<LibrarySearch> =>
        valueOf(await callLibrary(page, 'search', query, 'all'))
      const started = await page.evaluate(async () => {
        const { settings } = await window.therss!.getReaderConfig!()
        await window.therss!.saveReaderSettings!({ ...settings, enabled: true })
        const { library } = window.therss!
        return library!.search('Quantized Attention', 'all')
      })
      const first = valueOf(started)
      expect(first.index.state).toBe('running')
      expect(first.groups).toEqual([])
      expect(first.index.done).toBeLessThan(first.index.total || 1)

      // Nothing tells the page: it asks again while the state is `running`, and only then.
      const states = new Set<string>()
      await expect
        .poll(async () => {
          const { index, groups } = await find('Quantized Attention')
          states.add(index.state)
          expect(index.done).toBeLessThanOrEqual(index.total)
          return index.state === 'running' ? null : groups.length
        })
        .toBe(1)
      expect([...states].at(-1)).toBe('failed')
      const { groups, index } = await find('Quantized Attention')
      expect(index).toEqual({ state: 'failed', done: 7, total: 8 })
      const hit = groups[0]?.hits[0]
      if (hit?.kind !== 'work') throw new Error('Expected a work')
      const { state, title } = hit.entry
      // The key, the text of the row and the place of a write are all in the reply.
      expect(state).toMatchObject({ key: arxivKey(SECOND.id), marks: NONE })
      expect(title).toEqual({
        text: SECOND.title,
        from: { report: 'daily', date: '2026-12-20' }
      })
      expect(hit.origin).toMatchObject({ kind: 'report', arxivId: SECOND.id })
      await changeLibrary(page, { ...SAVE, key: state.key, origin: hit.origin })
      const after = (await find('Quantized Attention')).groups[0]?.hits[0]
      expect(after).toMatchObject({
        entry: { state: { key: state.key, marks: { ...NONE, saved: true } } },
        origin: { kind: 'work' }
      })
    } finally {
      await open.application.close()
    }
  })
})

for (const [name, folder] of [
  ['日报目录', 'Literatures/Digests/ArXiv_Daily'],
  ['整个报告文件夹', '.']
] as const)
  test(`${name}移走后，只在日报中的论文搜不到，也不留下备用标题；移回后重新出现`, async () => {
    await withReading(async ({ page, profile, rootA }) => {
      const key = arxivKey(SECOND.id)
      const path = join(rootA, folder)
      const find = async () =>
        valueOf(await callLibrary(page, 'search', SECOND.title, 'all')).groups.flatMap(
          ({ hits }) => hits
        )
      const record = async () => (await callLibrary(page, 'work', key)).value
      const readDaily = () =>
        page.evaluate(() => window.therss!.readReaderReport!({ kind: 'daily' }))
      const storedTitle = () =>
        readDatabase(profile, (database) =>
          database
            .prepare('SELECT fallback_title FROM library_work WHERE work_key = ?')
            .pluck()
            .get(key)
        )
      const daily = { report: 'daily', date: '2026-12-20' } as const
      await expect.poll(find).toMatchObject([{ kind: 'work', origin: { kind: 'report' } }])

      await rename(path, `${rootA}-away`)
      await readDaily()
      expect(await find()).toEqual([])
      expect(await record()).toBeNull()
      // Another process adds the paper meanwhile. No title is taken from rows that are not shown.
      writeOutside(
        profile,
        `INSERT INTO reader_paper_state(
           scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, updated_at
         ) VALUES ('scope-b', ?, 1, 0, '[]', '[]', '2026-12-21T00:00:00.000Z')`,
        SECOND.id
      )
      expect(await record()).toMatchObject({
        entry: { title: null, reason: null, state: { marks: { saved: true } } },
        editions: []
      })
      expect(await find()).toEqual([])
      expect(storedTitle()).toBeNull()

      await rename(`${rootA}-away`, path)
      await readDaily()
      await expect.poll(find).toMatchObject([{ kind: 'work', origin: { kind: 'work' } }])
      expect(await record()).toMatchObject({
        entry: { title: { text: SECOND.title, from: daily } },
        editions: [daily.date]
      })
      expect(storedTitle()).toBe(SECOND.title)
    })
  })

const code = (number: number) => `github:synthetic/code-${String(number).padStart(2, '0')}`
const CODES = 52

/** The two papers of the daily report as the main process shows them, before anything is stored. */
function fakeOfReading(): FakeLibrary {
  const fake = new FakeLibrary()
  const ofReport = (title: string, reason: string, priority: 'direct' | 'adjacent') => ({
    title: { text: title, from: { report: 'daily', date: '2026-12-20' } } as const,
    reason,
    priority,
    date: '2026-12-20'
  })
  fake.put(fakeKey(FIRST.id), {
    entry: ofReport(FIRST.title, 'Direct fit for synthetic memory compression.', 'direct'),
    editions: ['2026-12-20', '2026-11-10']
  })
  fake.put(fakeKey(SECOND.id), {
    entry: ofReport(SECOND.title, 'Adjacent quantization baseline.', 'adjacent'),
    editions: ['2026-12-20']
  })
  return fake
}

function addCodesToFake(fake: FakeLibrary): void {
  for (let number = CODES; number >= 1; number--)
    fake.put(itemKey(code(number)), {
      marks: { saved: true },
      entry: {
        itemKind: 'repository',
        title: { text: `Code ${number}`, from: 'item' },
        source: 'github',
        date: '2026-12-01'
      },
      versions: [
        {
          itemId: code(number),
          source: 'github',
          externalId: code(number).slice(7),
          title: `Code ${number}`,
          authors: [],
          summary: 'Synthetic.',
          url: `https://github.com/${code(number).slice(7)}`,
          publishedAt: '2026-12-01T00:00:00.000Z',
          obtainedAt: '2026-12-01T00:00:00.000Z',
          about: true,
          saved: true
        }
      ]
    })
}
function addCodesToProfile(profile: string): void {
  const database = new Database(join(profile, 'therss.sqlite'))
  try {
    const add = database.prepare(
      `INSERT INTO discovery_item(
         id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
         authors_json, categories_json, topics_json, score, excluded, reasons_json, in_daily_inbox,
         triage_state, triage_updated_at, first_seen_at, last_seen_at
       ) VALUES (@id, 'github', 'repository', @name, @title, 'Synthetic.', @url, @first, @first,
                 '[]', '[]', '[]', 1, 0, '[]', 0, 'saved', @at, @first, @first)`
    )
    database.transaction(() => {
      for (let number = 1; number <= CODES; number++) {
        const name = code(number).slice(7)
        add.run({
          id: code(number),
          name,
          title: `Code ${number}`,
          url: `https://github.com/${name}`,
          first: '2026-12-01T00:00:00.000Z',
          at: new Date(Date.UTC(2026, 11, 2, 0, number)).toISOString()
        })
      }
    })()
  } finally {
    database.close()
  }
}

/** Every request of the pages, with its refusals. */
function stepsWith(
  origin: WorkOrigin,
  { addCodes, damageCode }: { readonly addCodes: () => void; readonly damageCode: () => void }
): readonly Step[] {
  const [one, two] = [arxivKey(FIRST.id), arxivKey(SECOND.id)]
  const repository = `item:${code(1)}` as WorkKey
  const mark = (
    key: WorkKey,
    name: 'saved' | 'queued' | 'read' | 'dismissed',
    value: boolean,
    by: 'user' | 'opening' = 'user'
  ): Step => change({ kind: 'mark', key, origin: placeOf(key), mark: name, value, by })
  const placeOf = (key: WorkKey): WorkOrigin =>
    key === two
      ? ({ ...origin, arxivId: SECOND.id } as WorkOrigin)
      : key === one
        ? origin
        : { kind: 'item', itemId: code(1) }
  const list = (
    view: 'saved' | 'queued' | 'dismissed' | 'analyzed' | { projectId: string },
    more: { type?: 'paper' | 'code' | 'article'; wiki?: 'recorded' | 'other' } = {}
  ): Step => ['list', { view, type: 'all', wiki: 'all', cursor: null, ...more }]
  const project = (number: number, name: string, first: WorkKey | null = null): Step =>
    change({
      kind: 'create-project',
      projectId: uuid(number),
      name,
      first: first && { key: first, origin: placeOf(first) }
    })
  const rename = (number: number, name: string): Step =>
    change({ kind: 'rename-project', projectId: uuid(number), name })
  const member = (key: WorkKey, number: number, value: boolean): Step =>
    change({ kind: 'member', key, origin: placeOf(key), projectId: uuid(number), value })
  const note = (number: number, text: string, key = one): Step =>
    change({ kind: 'add-note', key, origin: placeOf(key), noteId: uuid(number), text })
  const edit = (number: number, expected: string, text: string): Step =>
    change({ kind: 'edit-note', key: one, noteId: uuid(number), expected, text })
  const remove = (number: number, expected: string): Step =>
    change({ kind: 'delete-note', key: one, noteId: uuid(number), expected })
  const undo: Step = ({ undo: id }) => ['undo', id]
  const find = (
    text: string,
    scope: 'all' | 'daily' | 'saved' | 'notes' | 'projects' = 'all'
  ): Step => ['search', text, scope]

  return [
    ['open', false],
    ['states', [one, two, repository]],
    ['projects'],
    ['work', one],
    ['work', arxivKey('2601.09999')],
    find('Quantized'),
    // Marks, their refusals and the one undo.
    mark(one, 'saved', true),
    mark(one, 'saved', true),
    mark(one, 'queued', true),
    list('saved'),
    list('queued'),
    mark(one, 'dismissed', true),
    mark(one, 'saved', false),
    member(one, 7, true),
    list('saved'),
    list('dismissed'),
    undo,
    undo,
    ({ undos }) => ['undo', undos[0]!],
    ({ undos }) => ['undo', undos[0]!],
    ['undo', uuid(1)],
    mark(two, 'read', true, 'opening'),
    mark(two, 'read', true, 'opening'),
    mark(two, 'read', false),
    undo,
    mark(two, 'dismissed', true),
    mark(two, 'dismissed', false),
    // Projects.
    project(10, 'Beta', one),
    project(10, 'Beta', one),
    project(10, 'Other', one),
    project(10, 'Beta'),
    project(11, '  alpha '),
    project(12, 'ALPHA'),
    project(12, 'x'.repeat(5_000)),
    project(12, ' '),
    ['projects'],
    rename(11, 'alpha'),
    rename(11, 'beta'),
    rename(11, 'Gamma'),
    rename(99, 'Nothing'),
    rename(11, 'x'.repeat(5_000)),
    member(one, 11, true),
    member(one, 11, true),
    member(two, 11, true),
    member(two, 99, true),
    list({ projectId: uuid(11) }),
    ['states', [one, two]],
    mark(two, 'dismissed', true),
    ['projects'],
    undo,
    member(two, 11, false),
    undo,
    change({ kind: 'delete-project', projectId: uuid(10) }),
    project(10, 'Beta', one),
    change({ kind: 'delete-project', projectId: uuid(10) }),
    undo,
    ['projects'],
    ['states', [one, two]],
    // Notes.
    note(20, 'First\r\nline'),
    note(20, 'First\nline'),
    note(20, 'Another'),
    note(20, 'First\nline', two),
    note(21, 'Second'),
    note(22, '   '),
    note(22, 'x'.repeat(60_000)),
    edit(20, 'Not this', 'New'),
    edit(20, 'First\nline', 'Changed'),
    edit(20, 'First\nline', 'Changed'),
    edit(20, 'Changed', 'x'.repeat(60_000)),
    edit(29, 'Nothing', 'New'),
    undo,
    remove(21, 'Not this'),
    remove(21, 'Second'),
    note(21, 'Second'),
    undo,
    remove(21, 'Second'),
    remove(21, 'Second'),
    ['work', one],
    // Another process ends the undo and every open list.
    mark(one, 'read', true),
    { outside: addCodes },
    undo,
    ['states', [one, repository]],
    mark(repository, 'read', true),
    mark(repository, 'read', false),
    list('saved', { type: 'code' }),
    ({ cursor }) => ['list', { view: 'saved', type: 'code', wiki: 'all', cursor }],
    ({ cursor }) => ['list', { view: 'saved', type: 'all', wiki: 'all', cursor }],
    list('saved', { type: 'paper' }),
    list('saved', { type: 'article' }),
    list('saved', { type: 'paper', wiki: 'recorded' }),
    list('saved', { type: 'paper', wiki: 'other' }),
    list('analyzed'),
    mark(two, 'saved', true),
    undo,
    ({ cursor }) => ['list', { view: 'saved', type: 'code', wiki: 'all', cursor }],
    ['work', repository],
    // Saving from the work itself chooses a version that can be written.
    mark(repository, 'saved', false),
    ['work', repository],
    change({ ...SAVE, key: repository, origin: { kind: 'work' } }),
    ['work', repository],
    undo,
    ['work', repository],
    // A damaged row: refused as an origin, left out of a write from the work and of a search.
    { outside: damageCode },
    ['open', false],
    change({ ...SAVE, key: repository, origin: { kind: 'item', itemId: code(1) } }),
    change({ ...SAVE, key: repository, origin: { kind: 'work' } }),
    ['work', repository],
    find('Code 1'),
    // Search: what a page sends back with a write.
    find('Quantized'),
    find('Sparse Memory'),
    find('Sparse Memory', 'saved'),
    find('Code 1'),
    find('Code', 'saved'),
    find('First'),
    find('First', 'notes'),
    find('gamma', 'projects'),
    find('x')
  ]
}

test('页面测试的替身和真实主进程对同样的请求给出同样的回复', async () => {
  await withReading(async ({ page, profile }) => {
    const origin = await reportOrigin(page, FIRST.id)
    const states = async () => valueOf(await callLibrary(page, 'search', 'Quantized', 'all')).index
    await expect.poll(async () => (await states()).state).not.toBe('running')
    const fake = fakeOfReading()
    fake.index = await states()
    const real = await runOnPage(
      page,
      stepsWith(origin, {
        addCodes: () => addCodesToProfile(profile),
        // It is viewed by now, and only the time of a mark is checked.
        damageCode: () =>
          writeOutside(
            profile,
            `UPDATE discovery_item SET triage_state = 'saved', triage_updated_at = 'never'
             WHERE id = ?`,
            code(1)
          )
      })
    )
    const stand = await runOnFake(
      fake,
      stepsWith(origin, {
        addCodes: () => fake.changeOutside(() => addCodesToFake(fake)),
        damageCode: () =>
          fake.changeOutside(() => {
            fake.unusable.add(code(1))
            const { versions } = fake.works.get(itemKey(code(1)))!
            fake.put(itemKey(code(1)), { versions: [{ ...versions[0]!, saved: true }] })
            if (fake.status.phase === 'ready') fake.status = { ...fake.status, skipped: 1 }
          })
      })
    )
    expect(stand).toHaveLength(real.length)
    // Only the two blank texts are no requests at all.
    expect(real.filter((reply) => Object.hasOwn(reply as object, 'rejected'))).toHaveLength(2)
    for (const [index, reply] of stand.entries()) expect.soft(reply).toEqual(real[index])
  })
})

/** What the list and the search show of papers with several texts, and what a write from it uses. */
function stepsOfTexts(
  origins: { readonly newest: WorkOrigin; readonly older: WorkOrigin },
  { addCodes, addVersions }: { readonly addCodes: () => void; readonly addVersions: () => void }
): readonly Step[] {
  const [one, two] = [arxivKey(FIRST.id), arxivKey(SECOND.id)]
  const save = (key: WorkKey, origin: WorkOrigin, value = true): Step =>
    change({ ...SAVE, key, origin, value })
  const saveCode = (number: number, value: boolean): Step =>
    save(itemKey(code(number)), { kind: 'item', itemId: code(number) }, value)
  const second = { ...origins.newest, arxivId: SECOND.id } as WorkOrigin
  const find = (
    text: string,
    scope: 'all' | 'daily' | 'saved' | 'results' | 'analyses' = 'all'
  ): Step => ['search', text, scope]
  const list = (type: 'all' | 'paper' | 'code', cursor: string | null = null): Step => [
    'list',
    { view: 'saved', type, wiki: 'all', cursor }
  ]
  const next =
    (type: 'all' | 'paper' | 'code'): Step =>
    ({ cursor }) => ['list', { view: 'saved', type, wiki: 'all', cursor }]

  return [
    ['open', false],
    // Each edition is found by its own title and reason, and only these editions are listed.
    find(OLDER.title),
    find(OLDER.title, 'daily'),
    find(FIRST.title, 'daily'),
    find('beyond the latest', 'daily'),
    find(FIRST.id, 'daily'),
    // The first write keeps the title of its edition, and the work stays when its last mark goes.
    save(one, origins.older),
    find(OLDER.title),
    find(OLDER.title, 'saved'),
    find(FIRST.title),
    find(FIRST.title, 'saved'),
    save(one, { kind: 'work' }, false),
    find(OLDER.title),
    find(FIRST.title),
    save(two, second),
    ({ undo }) => ['undo', undo],
    find(SECOND.title),
    // A list goes on after its last row, also when a row before it left.
    { outside: addCodes },
    list('code'),
    saveCode(CODES, false),
    next('code'),
    // A cursor is good only for its own tab, filter and browsing.
    list('paper'),
    next('paper'),
    next('all'),
    next('code'),
    list('all'),
    next('code'),
    save(two, second),
    next('all'),
    list('all'),
    save(two, { kind: 'work' }, false),
    // Several versions: a hit has the title and the item of the version that was found.
    { outside: addVersions },
    find('Alpha'),
    find('Alpha', 'saved'),
    find('Beta'),
    find('Method', 'saved'),
    find('Gamma'),
    find('Gamma', 'results'),
    find('Delta'),
    find('2612.00001', 'saved'),
    // Not the analysis of a damaged row.
    find('invented finding'),
    find('invented finding', 'analyses'),
    find('Broken'),
    // The same limits of a request.
    find('a'.repeat(500)),
    find('a'.repeat(501)),
    list('all', ''),
    list('all', 'unknown'),
    ['states', ['nothing' as WorkKey]],
    ['work', 'nothing' as WorkKey],
    ['undo', 'nothing']
  ]
}
const OLDER = { title: 'An Earlier Routing Title', date: '2026-11-10' }

test('替身与真实主进程一致：多个版本、各期标题不同、列表的续读和请求的限制', async () => {
  await withReading(async ({ page, profile, rootA }) => {
    const file = join(rootA, `Literatures/Digests/ArXiv_Daily/ArXiv_Daily_${OLDER.date}.json`)
    const text = await readFile(file, 'utf8')
    await writeFile(file, text.replace(FIRST.title, OLDER.title))
    const { ticket } = await page.evaluate(
      (date) => window.therss!.readReaderReport!({ kind: 'daily', date }),
      OLDER.date
    )
    const newest = await reportOrigin(page, FIRST.id)
    const older = { ...newest, ticket, date: OLDER.date } as WorkOrigin
    const index = async () => valueOf(await callLibrary(page, 'search', 'Quantized', 'all')).index
    await expect.poll(async () => (await index()).state).not.toBe('running')
    const fake = fakeOfReading()
    fake.index = await index()
    fake.put(fakeKey(FIRST.id), {
      editionTexts: {
        [OLDER.date]: {
          title: OLDER.title,
          reason: 'Referenced from weekly edition beyond the latest 10-day window.',
          priority: 'direct'
        }
      }
    })
    const origins = { newest, older }
    const real = await runOnPage(
      page,
      stepsOfTexts(origins, {
        addCodes: () => addCodesToProfile(profile),
        addVersions: () => addVersionsToProfile(profile)
      })
    )
    const stand = await runOnFake(
      fake,
      stepsOfTexts(origins, {
        addCodes: () => fake.changeOutside(() => addCodesToFake(fake)),
        addVersions: () => fake.changeOutside(() => addVersionsToFake(fake))
      })
    )
    expect(stand).toHaveLength(real.length)
    expect(real.filter((reply) => Object.hasOwn(reply as object, 'rejected'))).toHaveLength(5)
    for (const [index, reply] of stand.entries()) expect.soft(reply).toEqual(real[index])
  })
})
