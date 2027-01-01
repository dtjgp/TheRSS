import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, type Page } from '@playwright/test'
import { IPC_CHANNELS } from '../src/shared/ipc'
import { LIBRARY_WORK_NOTES_MAX } from '../src/shared/library'
import { parseReaderNote, READER_NOTE_CATEGORIES } from '../src/shared/readerDisplay'
import { READER_NOTES_MAX } from '../src/shared/readerState'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import {
  addNotes,
  arxivKey,
  changeLibrary,
  reportOrigin,
  libraryMarks,
  libraryNotes,
  oldNotes,
  rewriteNote
} from './support/unifiedLibrary'
import {
  analysesOf,
  answersOf,
  answerUpdate,
  callsOf,
  FOUND,
  ITEM,
  notesOf,
  openUpdate,
  saveFound,
  search,
  storedVersions,
  UPDATE
} from './support/unifiedDetail'
import { callLibrary, valueOf } from './support/unifiedParity'
import { withParts } from './support/unifiedParts'
import { resizeTo, unified, withReading, type ReadingFixture } from './support/unifiedReading'
import {
  startTrial,
  prepareTrial,
  withPrepared,
  withTrial,
  type OpenTrial
} from './support/unifiedTrial'
import {
  changeDatabase,
  entryOf,
  expectNothingBlocked,
  gateOf,
  openMore
} from './support/unifiedWiki'

const FIRST = { id: '2601.00001', title: 'Sparse Memory Routing' }
const SECOND = { id: '2601.00002', title: 'Quantized Attention' }

type Paper = typeof FIRST

/** The notes of the library. While they fit there, the old place must have the same ones. */
function storedNotes(profile: string, { id }: Paper): readonly string[] {
  const texts = libraryNotes(profile, arxivKey(id)).map(({ text }) => text)
  if (texts.length <= READER_NOTES_MAX) expect(oldNotes(profile, id)).toEqual(texts)
  return texts
}

/** Another write that can be undone, so that the one before it cannot be undone any more. */
const forgetUndo = async (page: Page, { id }: Paper) =>
  changeLibrary(page, {
    ...{ kind: 'mark', mark: 'read', by: 'user', value: true },
    ...{ key: arxivKey(id), origin: await reportOrigin(page, id) }
  })

const openTab = (page: Page, name: string) =>
  unified(page)
    .reader.getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
    .click()

async function openPaper(page: Page, { title }: Paper, tab: string): Promise<void> {
  const ui = unified(page)
  await ui.row(title).click()
  await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(title)
  await openTab(page, tab)
}

const goTo = (page: Page, name: string) =>
  unified(page)
    .navigation.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click()

test('B4 编辑摘记时切换论文、页面，草稿和编辑都不丢失，也不写到别处', async () => {
  await withReading(async ({ page, profile }) => {
    const twins = ['相同的摘记', '相同的摘记']
    await addNotes(page, FIRST.id, twins)
    await withParts(page)
    const notes = notesOf(page)

    // ① A draft and an edit of the second note here, another draft there.
    await openPaper(page, FIRST, '摘记')
    await notes.draft.fill('甲的新草稿')
    await notes.button('编辑', notes.rows.nth(0)).click()
    await expect(notes.edit).toBeFocused()
    await notes.edit.fill('改过的摘记')
    await notes.button('实验', notes.rows.nth(0)).click()
    await openPaper(page, SECOND, '摘记')
    await expect(notes.draft).toHaveValue('')
    await notes.draft.fill('乙的草稿')
    for (const name of ['周报', '发现', '今日']) await goTo(page, name)
    await expect(unified(page).reader).toHaveCount(0)
    await openPaper(page, FIRST, '摘记')
    await expect(notes.edit).toHaveValue('改过的摘记')
    await expect(notes.button('实验', notes.rows.nth(0))).toHaveAttribute('aria-pressed', 'true')
    await expect(notes.draft).toHaveValue('甲的新草稿')
    await expect(notes.draft).toBeDisabled()
    expect(storedNotes(profile, FIRST)).toEqual(twins)

    // ② Only the second entry changes; then only the draft of this paper is cleared.
    await notes.button('保存修改').click()
    await expect(notes.edit).toHaveCount(0)
    const edited = ['相同的摘记', '[实验] 改过的摘记']
    expect(storedNotes(profile, FIRST)).toEqual(edited)
    await expect(notes.draft).toHaveValue('甲的新草稿')
    await notes.button('保存').click()
    await expect(notes.draft).toHaveValue('')
    const saved = [...edited, '甲的新草稿']
    expect(storedNotes(profile, FIRST)).toEqual(saved)
    await expect(unified(page).reader.getByRole('tab', { name: '摘记 3' })).toBeVisible()
    await openPaper(page, SECOND, '摘记')
    await expect(notes.draft).toHaveValue('乙的草稿')
    expect(storedNotes(profile, SECOND)).toEqual([])

    // ③ A note that is added elsewhere does not touch the edit; both are stored.
    await openPaper(page, FIRST, '摘记')
    await notes.button('编辑', notes.rows.nth(1)).click()
    await notes.edit.fill('再改一次')
    await addNotes(page, FIRST.id, ['插入的摘记'])
    await notes.button('保存修改').click()
    await expect(notes.edit).toHaveCount(0)
    await expect(notes.rows).toHaveCount(4)
    const both = [saved[0]!, '[实验] 再改一次', saved[2]!, '插入的摘记']
    expect(storedNotes(profile, FIRST)).toEqual(both)

    // The same note gets another text elsewhere before the edit is saved.
    await notes.button('编辑', notes.rows.nth(2)).click()
    await notes.edit.fill('没有保存的修改')
    await rewriteNote(page, profile, FIRST.id, both[1]!, '别处的修改')
    const inserted = [both[0]!, '别处的修改', ...both.slice(2)]
    await notes.button('保存修改').click()
    await expect(notes.conflict).toBeVisible()
    await expect(notes.rows).toHaveCount(4)
    expect(storedNotes(profile, FIRST)).toEqual(inserted)
    await notes.button('另存为新摘记').click()
    await expect(notes.conflict).toHaveCount(0)
    const added = [...inserted, '[实验] 没有保存的修改']
    expect(storedNotes(profile, FIRST)).toEqual(added)

    // ④ A changed category keeps the edit open, and so does a receipt that comes late.
    await notes.button('编辑', notes.rows.nth(4)).click()
    await notes.button('对比', notes.rows.nth(4)).click()
    await page.keyboard.press('Escape')
    await expect(notes.edit).toHaveValue('相同的摘记')
    await expect(notes.button('对比', notes.rows.nth(4))).toHaveAttribute('aria-pressed', 'true')
    expect(storedNotes(profile, FIRST)).toEqual(added)
    await page.evaluate(() => window.heldApi!.hold('library.change'))
    await notes.button('保存修改').click()
    await expect
      .poll(() => page.evaluate(() => window.heldApi!.arrived('library.change')))
      .toBe(true)
    const first = ['[对比] 相同的摘记', ...added.slice(1)]
    expect(storedNotes(profile, FIRST)).toEqual(first)
    await notes.edit.fill('下一次编辑')
    await page.evaluate(() => window.heldApi!.release('library.change'))
    await expect(notes.button('保存修改')).toBeEnabled()
    await expect(notes.edit).toHaveValue('下一次编辑')
    expect(storedNotes(profile, FIRST)).toEqual(first)
    await notes.button('保存修改').click()
    await expect(notes.edit).toHaveCount(0)
    expect(storedNotes(profile, FIRST)).toEqual(['[对比] 下一次编辑', ...added.slice(1)])
    expect(storedNotes(profile, SECOND)).toEqual([])
  })
})

test('只改分类时逐字保留原文；正文开头像分类时先确认', async () => {
  await withReading(async ({ page, profile }) => {
    const body = '    alpha\n\t$x$\t\n'
    const old = [' 前后空白 ', `[方法] ${body}`, '[实验] [方法] A']
    await addNotes(page, FIRST.id, old)
    await withParts(page)
    const notes = notesOf(page)
    await openPaper(page, FIRST, '摘记')
    await notes.button('编辑', notes.rows.nth(1)).click()
    await notes.button('实验', notes.rows.nth(1)).click()
    await notes.button('保存修改').click()
    await expect(notes.edit).toHaveCount(0)
    const kept = [old[0]!, `[实验] ${body}`, old[2]!]
    expect(storedNotes(profile, FIRST)).toEqual(kept)

    // The text itself starts like a category, so the user decides first.
    await notes.button('编辑', notes.rows.nth(0)).click()
    await notes.button('实验', notes.rows.nth(0)).click()
    await expect(notes.button('保存修改')).toBeDisabled()
    expect(storedNotes(profile, FIRST)).toEqual(kept)
    await notes.button('按分类“方法”保存').click()
    await expect(notes.edit).toHaveCount(0)
    const accepted = [...kept.slice(0, 2), '[方法] A']
    expect(storedNotes(profile, FIRST)).toEqual(accepted)
  })
})

test('已满 200 条时冲突的修改原样等待；恢复时在原处改正和确认，再存为新摘记', async () => {
  await withReading(async ({ page, profile }) => {
    await addNotes(page, FIRST.id, ['原摘记'])
    await withParts(page)
    const notes = notesOf(page)
    const waiting = unified(page).reader.getByRole('list', { name: '待恢复的摘记' })
    const waitingText = () => waiting.locator('.tr-formula-text').allTextContents()
    await openPaper(page, FIRST, '摘记')
    await notes.draft.fill('新草稿')

    // ① Another window fills the paper; the edit waits with every character.
    await notes.button('编辑', notes.rows.nth(0)).click()
    await notes.edit.fill('没有保存的修改')
    const full = Array.from({ length: LIBRARY_WORK_NOTES_MAX }, (_, index) => `第 ${index + 1} 条`)
    await rewriteNote(page, profile, FIRST.id, '原摘记', full[0]!)
    await addNotes(page, FIRST.id, full.slice(1))
    await notes.button('保存修改').click()
    const code = '    if x:\n        run()\t\n'
    await notes.edit.fill(code)
    await expect(notes.button('另存为新摘记')).toBeDisabled()
    await notes.button('移到待恢复').click()
    expect(await waitingText()).toEqual([code])

    // ② Open again while the paper is full: no write, and cancel changes nothing.
    await notes.button('恢复', waiting).click()
    await expect(notes.edit).toBeFocused()
    await expect(notes.edit).toHaveValue(code)
    await expect(notes.button('另存为新摘记')).toBeDisabled()
    await notes.edit.fill('放弃的文字')
    await notes.button('取消').click()
    expect(await waitingText()).toEqual([code])
    expect(storedNotes(profile, FIRST)).toEqual(full)

    // ③ After one note has gone it is stored exactly as it was typed.
    await notes.button('删除', notes.rows.nth(199)).click()
    await expect(notes.rows).toHaveCount(199)
    await notes.button('恢复', waiting).click()
    expect(storedNotes(profile, FIRST)).toEqual(full.slice(1))
    await notes.button('另存为新摘记').click()
    await expect(waiting).toHaveCount(0)
    const second = [...full.slice(1), code]
    expect(storedNotes(profile, FIRST)).toEqual(second)

    // ④ A form feed and a start like a category: corrected and accepted in the same field.
    await notes.button('编辑', notes.rows.nth(0)).click()
    await notes.edit.fill('再次修改')
    const other = [...second.slice(0, -1), '别处的摘记']
    await rewriteNote(page, profile, FIRST.id, code, '别处的摘记')
    await notes.button('保存修改').click()
    await notes.edit.fill('[方法] 第一段\n\f第二段')
    await notes.button('移到待恢复').click()
    await expect(waiting).toContainText('没有保存的修改')
    await expect(waiting).not.toContainText('· 方法')
    expect(await waitingText()).toEqual(['[方法] 第一段\n\f第二段'])
    await notes.button('删除', notes.rows.nth(199)).click()
    await expect(notes.rows).toHaveCount(199)
    await notes.button('恢复', waiting).click()
    await expect(unified(page).reader.getByText('第 2 行有不能保存的字符')).toBeVisible()
    await expect(notes.button('另存为新摘记')).toBeDisabled()
    await notes.edit.fill('[方法] 第一段\n第二段')
    await expect(notes.button('另存为新摘记')).toBeDisabled()
    expect(storedNotes(profile, FIRST)).toEqual(other.slice(1))

    // ⑤ The open edit belongs to this paper only and is still there afterwards.
    await openPaper(page, SECOND, '摘记')
    await expect(notes.edit).toHaveCount(0)
    await expect(waiting).toHaveCount(0)
    await openPaper(page, FIRST, '摘记')
    await expect(notes.edit).toHaveValue('[方法] 第一段\n第二段')
    await notes.button('按分类“方法”保存').click()
    await expect(waiting).toHaveCount(0)
    expect(storedNotes(profile, FIRST)).toEqual([...other.slice(1), '[方法] 第一段\n第二段'])
    expect(storedNotes(profile, SECOND)).toEqual([])
    await expect(notes.draft).toHaveValue('新草稿')
  })
})

test('摘记删除后撤销回到原位；公式显示时排版，编辑时为原文', async () => {
  await withReading(async ({ page, profile }) => {
    const three = ['第一条', '[方法] 能耗 $E = P \\cdot t$\n第二行 **不是强调**', '第三条']
    await addNotes(page, FIRST.id, three)
    await withParts(page)
    const notes = notesOf(page)
    await openPaper(page, FIRST, '摘记')
    const middle = notes.rows.nth(1)
    await expect(middle.locator('math')).toHaveCount(1)
    await expect(middle).toContainText('**不是强调**')
    await notes.button('编辑', middle).click()
    await expect(notes.edit).toHaveValue('能耗 $E = P \\cdot t$\n第二行 **不是强调**')
    await page.keyboard.press('Escape')
    await expect(notes.edit).toHaveCount(0)
    await expect(unified(page).reader).toBeVisible()

    await notes.button('删除', middle).click()
    await expect(notes.rows).toHaveCount(2)
    expect(storedNotes(profile, FIRST)).toEqual(['第一条', '第三条'])
    await page.getByRole('button', { name: '撤销' }).click()
    await expect(notes.rows).toHaveCount(3)
    expect(storedNotes(profile, FIRST)).toEqual(three)

    // The undo fails, also when it is asked again at once: only the same removal can be taken back, so that no second note appears.
    const lost = unified(page).reader.getByRole('list', { name: '待恢复的摘记' })
    await notes.button('删除', middle).click()
    await expect(notes.rows).toHaveCount(2)
    await page.evaluate(() => window.heldApi!.refuse('library.undo', 2))
    await page.getByRole('button', { name: '撤销' }).click()
    await expect(lost).toContainText('没有恢复的摘记 · 方法')
    await expect(notes.button('恢复', lost)).toHaveCount(0)
    await notes.button('重试', lost).click()
    await expect(lost).toHaveCount(0)
    await expect(notes.rows).toHaveCount(3)
    expect(storedNotes(profile, FIRST)).toEqual(three)

    // It is no longer possible: the text stays on the page until the user decides.
    await notes.button('删除', middle).click()
    await expect(notes.rows).toHaveCount(2)
    await forgetUndo(page, SECOND)
    await page.getByRole('button', { name: '撤销' }).click()
    await expect(lost).toContainText('没有恢复的摘记 · 方法')
    await expect(lost).toContainText('**不是强调**')
    await expect(notes.button('恢复', lost)).toBeEnabled()
    await notes.button('恢复', lost).click()
    expect(storedNotes(profile, FIRST)).toEqual(['第一条', '第三条'])
    await expect(notes.edit).toHaveValue('能耗 $E = P \\cdot t$\n第二行 **不是强调**')
    await notes.button('另存为新摘记').click()
    await expect(lost).toHaveCount(0)
    expect(storedNotes(profile, FIRST)).toEqual(['第一条', '第三条', three[1]])
  })
})

test('C2 纯文本与复制内容相同；换格式后列表和详情都改变，换期后回到设置值', async () => {
  await withReading(async ({ page, rootA }) => {
    await writeFile(
      join(rootA, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.md'),
      [
        '---',
        'type: feed',
        'source: arxiv',
        "date: '2026-12-20'",
        'run_status: completed',
        'scanned: 18',
        'selected: 1',
        '---',
        '# Synthetic daily 2026-12-20',
        '',
        '## Selected papers',
        '',
        '### 1. Sparse Memory Routing in Markdown — 8/10 direct',
        '',
        '| Field | Value |',
        '|---|---|',
        '| arXiv / categories | [2601.00001](https://arxiv.org/abs/2601.00001) · cs.LG |',
        ''
      ].join('\n')
    )
    await addNotes(page, FIRST.id, ['自己的 $x^2$'])
    const ui = unified(page)
    await openPaper(page, FIRST, '阅读')
    await expect(ui.reader.getByText('Extended Section 28', { exact: true }).first()).toBeAttached()
    const more = async () => {
      await ui.reader.getByRole('button', { name: '更多' }).click()
      return page.getByRole('menu')
    }
    await (await more()).getByRole('menuitem', { name: '查看纯文本' }).click()
    const dialog = page.getByRole('dialog', { name: '纯文本' })
    const text = (await dialog.locator('pre').textContent())!
    for (const part of [
      FIRST.title,
      `arXiv ${FIRST.id}`,
      '日报 2026年12月20日',
      '入选理由\n\nDirect fit for synthetic memory compression.',
      'Inline formula $M = N \\cdot b / 8$',
      'Synthetic long-form note paragraph 28 for scroll-position verification',
      '项目\n\nPILOT',
      '摘记\n\n自己的 $x^2$'
    ])
      expect(text).toContain(part)
    await page.evaluate(() => {
      const copied: string[] = []
      Object.assign(window, { copied })
      navigator.clipboard.writeText = (value) => {
        copied.push(value)
        return Promise.resolve()
      }
    })
    await dialog.getByRole('button', { name: '复制', exact: true }).click()
    await expect(dialog.getByText('已复制')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
      text
    ])
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(ui.reader).toBeVisible()

    const format = async (name: string) =>
      (await more()).getByRole('menuitemradio', { name: `报告格式：${name}`, exact: true })
    await expect(await format('自动')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await (await format('Markdown')).click()
    await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText(
      'Sparse Memory Routing in Markdown'
    )
    await expect(ui.rows).toHaveCount(1)
    // Only the JSON file gives a reason for this paper.
    await expect(ui.reader.getByText('Direct fit for synthetic memory compression.')).toHaveCount(0)
    await expect(await format('Markdown')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')

    // Another edition and the way back use the setting again.
    await ui.day('2026年12月18日').click()
    await ui.row('Auto Markdown Fallback Paper').click()
    await expect(await format('自动')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await ui.list.getByRole('button', { name: '更多日期' }).click()
    await page.getByRole('menuitemradio', { name: '2026年12月20日' }).click()
    await expect(ui.rows).toHaveCount(2)

    // An entry of a paper that is not open says what it needs.
    await ui.row(SECOND.title).click({ button: 'right' })
    const waiting = page.getByRole('menuitem', { name: /^查看纯文本/u })
    await expect(waiting).toBeDisabled()
    await expect(waiting).toContainText('请先打开这篇论文')
  })
})

test('C7 四种分类保存后，旧表中是相同分类；可以只改分类', async () => {
  await withReading(async ({ page, profile }) => {
    const notes = notesOf(page)
    await openPaper(page, FIRST, '摘记')
    for (const [index, name] of READER_NOTE_CATEGORIES.entries()) {
      await notes.draft.fill(`正文 ${index}`)
      await notes.button(name).click()
      await notes.button('保存').click()
      await expect(notes.rows).toHaveCount(index + 1)
      await expect(notes.rows.nth(0)).toContainText(name)
    }
    const parsed = () => oldNotes(profile, FIRST.id).map((note) => parseReaderNote(note))
    expect(parsed()).toEqual(
      READER_NOTE_CATEGORIES.map((category, index) => ({ category, text: `正文 ${index}` }))
    )
    // The newest note is the first one here and the last one in the database.
    await notes.button('编辑', notes.rows.nth(0)).click()
    await expect(notes.button('待核查', notes.rows.nth(0))).toHaveAttribute('aria-pressed', 'true')
    await notes.button('方法', notes.rows.nth(0)).click()
    await notes.button('保存修改').click()
    await expect(notes.edit).toHaveCount(0)
    expect(parsed().at(-1)).toEqual({ category: '方法', text: '正文 3' })
    expect(
      parsed()
        .slice(0, 3)
        .map(({ category }) => category)
    ).toEqual(READER_NOTE_CATEGORIES.slice(0, 3))
  })
})

const EARLIER = {
  ...ITEM,
  ...{ id: 'arxiv:2601.00001v1', externalId: '2601.00001v1' },
  ...{ title: 'The first version', url: 'https://arxiv.org/abs/2601.00001v1' }
}

/** The same search on the page itself, which keeps its results until it searches again. */
async function searchOnPage({ page, control }: OpenTrial, summary: string): Promise<void> {
  await control('answer', 'source:arxiv', { value: [{ ...ITEM, summary }] })
  await goTo(page, '今日')
  await goTo(page, '发现')
  const discover = page.getByRole('region', { name: '发现', exact: true })
  const question = discover.getByRole('textbox', { name: '研究问题' })
  await question.fill('edge intelligence')
  await question.press('Enter')
  await expect(discover.getByRole('button', { name: '取消', exact: true })).toBeVisible()
  await expect(discover.getByRole('button', { name: '检索', exact: true })).toBeEnabled({
    timeout: 20_000
  })
}

/** Opens the found paper from the list of the latest search. */
async function openFound(page: Page): Promise<void> {
  await goTo(page, '今日')
  await goTo(page, '发现')
  await page.getByRole('button', { name: ITEM.title }).click()
  await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(ITEM.title)
  await openTab(page, '分析')
}

const startButton = (page: Page) => unified(page).reader.getByRole('button', { name: '开始分析' })
const STALE = '来源内容在分析之后有变化。可以重新分析。'
const NO_SUMMARY = '这篇论文没有保存摘要，不能分析。可以向 arXiv 查询这一个编号。'

test('C10 来源改变后显示“已过期”；旧数据库中的分析显示“旧格式”', async () => {
  test.setTimeout(90_000)
  const trial = await prepareTrial()
  const { rm } = await import('node:fs/promises')
  try {
    let open = await startTrial(trial)
    try {
      const { page, control } = open
      const { reader } = unified(page)
      await search(open, 1, ITEM.summary)
      await openFound(page)
      await control('answer', 'analysis', {
        value: {
          content: '第一次分析：$a^2$\n\n$$\n\\frac{b}{c}\n$$\n\n最后一行',
          requestId: null,
          inputTokens: null,
          outputTokens: null
        }
      })
      await startButton(page).click()
      await expect(page.getByRole('status').getByText(`分析已完成：${ITEM.title}`)).toBeVisible()
      await expect(analysesOf(page)).toHaveCount(1)
      await expect(reader.getByText('已过期')).toHaveCount(0)

      await searchOnPage(open, 'Second text about edge intelligence.')
      // The save keeps the stored text. Only the update of the user replaces it.
      await saveFound(page)
      expect(storedVersions(trial.profile, FIRST.id).items[0]!.summary).toBe(ITEM.summary)
      await openFound(page)
      await answerUpdate(await openUpdate(page), '更新')
      await openTab(page, '分析')
      await expect(reader.getByText(STALE)).toBeVisible()
      const row = analysesOf(page).first()
      await expect(row).toContainText('已过期')
      await row.getByRole('button').first().click()
      await expect(row).toContainText('第一次分析')
      await expect(row).toContainText('最后一行')
      await expect(row.locator('math')).toHaveCount(2)

      // A second analysis is current; the first one keeps its mark and its text.
      await startButton(page).click()
      await expect(analysesOf(page)).toHaveCount(2)
      await expect(reader.getByText(STALE)).toHaveCount(0)
      await expect(analysesOf(page).nth(0)).not.toContainText('已过期')
      await expect(analysesOf(page).nth(1)).toContainText('已过期')
      await expect(analysesOf(page).nth(1)).toContainText('第一次分析')
    } finally {
      await open.application.close()
    }

    const database = new Database(join(trial.profile, 'therss.sqlite'))
    try {
      database.prepare("UPDATE analysis_artifact SET source_hash = 'legacy-unavailable'").run()
    } finally {
      database.close()
    }
    open = await startTrial(trial)
    try {
      const { page } = open
      await openFound(page)
      await expect(
        unified(page).reader.getByText('这次分析使用旧格式，无法判断来源是否改变。')
      ).toBeVisible()
      await expect(analysesOf(page)).toHaveCount(2)
      for (const index of [0, 1]) await expect(analysesOf(page).nth(index)).toContainText('旧格式')
      await analysesOf(page).nth(0).getByRole('button').first().click()
      await expect(analysesOf(page).nth(0)).toContainText('模拟分析')
      await expect(analysesOf(page).nth(0)).not.toContainText('第一次分析')
    } finally {
      await open.application.close()
    }
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

test('分析属于自己的论文：离开后完成，“查看”打开这一次；失败后由用户重试', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const { reader } = unified(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await openPaper(page, FIRST, '分析')
    // Nothing is known of this paper but the report, so nothing is sent and nothing is asked.
    await expect(reader.getByText(NO_SUMMARY)).toHaveCount(0)
    await startButton(page).click()
    await expect(reader.getByText(NO_SUMMARY)).toBeVisible()
    await expect(reader.getByRole('button', { name: '取得论文信息' })).toBeVisible()
    expect(await control('calls')).not.toHaveProperty('analysis')
    expect(await control('calls')).not.toHaveProperty('paper-info')

    await search(open, 1, ITEM.summary)
    await page.reload()
    await openPaper(page, FIRST, '分析')
    await expect(reader.getByText(`使用本机记录 arXiv 2601.00001v2：${ITEM.title}`)).toBeVisible()
    await expect(reader.getByText('分析内容：论文初步评估（只依据摘要）')).toBeVisible()
    const before = (await control('calls')).analysis ?? 0
    await control('pause', 'analysis')
    await startButton(page).click()
    await expect(reader.getByText(/^正在分析。可以离开这一页/u)).toBeVisible()
    await expect(startButton(page)).toBeDisabled()
    await openPaper(page, SECOND, '分析')
    await expect(reader.getByText(/^正在分析/u)).toHaveCount(0)
    await goTo(page, '发现')
    await expect.poll(async () => (await control('calls')).analysis).toBe(before + 1)
    await control('release', 'analysis')
    await expect(page.getByRole('status').getByText(`分析已完成：${ITEM.title}`)).toBeVisible()
    await page.getByRole('button', { name: '查看', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: ITEM.title })).toBeVisible()
    // Title, analysis and what is shared are of the same paper, not of the one that was open last.
    await expect(analysesOf(page)).toHaveCount(1)
    await entryOf(await openMore(page), '分享…').click()
    await expect.poll(() => control('shared')).toHaveLength(1)
    const [shared] = await control('shared')
    expect(JSON.stringify(shared)).toContain(ITEM.title)
    expect(JSON.stringify(shared)).toContain('2601.00001')
    expect(JSON.stringify(shared)).not.toContain(SECOND.id)
    await page.getByRole('button', { name: '返回', exact: true }).click()

    await goTo(page, '今日')
    await openPaper(page, FIRST, '分析')
    await expect(analysesOf(page)).toHaveCount(1)
    await control('answer', 'analysis', { error: 'Synthetic failure in /private/path' })
    await startButton(page).click()
    await expect(reader.getByText('分析没有完成。请重试。')).toBeVisible()
    await expect(page.getByText(/private/u)).toHaveCount(0)
    expect((await control('calls')).analysis).toBe(before + 2)
    await startButton(page).click()
    await expect(analysesOf(page)).toHaveCount(2)
    expect((await control('calls')).analysis).toBe(before + 3)
  })
})

/** One click of a double click, where the pointer is. */
async function clickNo(page: Page, clickCount: number): Promise<void> {
  await page.mouse.down({ clickCount })
  await page.mouse.up({ clickCount })
}
/** Longer than a late click or key would need to arrive. */
const waitForLate = (page: Page) => page.waitForTimeout(300)

test('一次按下只启动一次分析：按住到上一次结束才松开，或双击时中间已失败，都不再启动', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const { reader } = unified(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await search(open, 1, ITEM.summary)
    await page.reload()
    await openPaper(page, FIRST, '分析')
    const start = startButton(page)
    const running = reader.getByText(/^正在分析/u)
    const failed = reader.getByText('分析没有完成。请重试。')
    const calls = async () => (await control('calls')).analysis ?? 0
    const failNext = () => control('answer', 'analysis', { error: 'Synthetic failure' })
    await expect(start).toBeEnabled()
    let count = await calls()

    for (const hold of ['mouse', 'space'] as const) {
      const down = () => (hold === 'mouse' ? page.mouse.down() : page.keyboard.down('Space'))
      const up = () => (hold === 'mouse' ? page.mouse.up() : page.keyboard.up('Space'))
      await failNext()
      await control('pause', 'analysis')
      await start.click()
      await expect(running).toBeVisible()
      await start.focus()
      await start.hover()
      await down()
      if (hold === 'space') await down()
      await control('release', 'analysis')
      await expect(failed).toBeVisible()
      await expect(start).toBeEnabled()
      if (hold === 'space') await down()
      await up()
      await waitForLate(page)
      count += 1
      expect(await calls()).toBe(count)
      await expect(start).toBeFocused()
    }

    // The second click of a double click comes after the failure.
    await failNext()
    await control('pause', 'analysis')
    await start.hover()
    await clickNo(page, 1)
    await expect(running).toBeVisible()
    await control('release', 'analysis')
    await expect(failed).toBeVisible()
    await expect(start).toBeEnabled()
    await clickNo(page, 2)
    await waitForLate(page)
    count += 1
    expect(await calls()).toBe(count)

    // A press of its own works.
    await start.press('Space')
    await expect(analysesOf(page)).toHaveCount(1)
    expect(await calls()).toBe(count + 1)
  })
})

test('一次按下只删除或保存一条摘记：双击、按住回车和按住时列表改变都不影响别的摘记', async () => {
  await withReading(async ({ page, profile }) => {
    const four = ['第一条', '第二条', '第三条', '第四条']
    await addNotes(page, FIRST.id, four)
    await withParts(page)
    const notes = notesOf(page)
    await openPaper(page, FIRST, '摘记')
    const remove = notes.button('删除', notes.rows.nth(0))

    // ① The next note is under the pointer when the second click comes.
    await remove.hover()
    await clickNo(page, 1)
    await expect(notes.rows).toHaveCount(3)
    await expect(remove).toBeEnabled()
    await clickNo(page, 2)
    await waitForLate(page)
    expect(storedNotes(profile, FIRST)).toEqual(four.slice(0, 3))

    // ② The focus goes to “edit” of the next note while Enter stays down.
    await remove.focus()
    await page.keyboard.down('Enter')
    await expect(notes.rows).toHaveCount(2)
    await expect(notes.button('编辑', notes.rows.nth(0))).toBeFocused()
    for (let count = 0; count < 3; count++) await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await waitForLate(page)
    await expect(notes.edit).toHaveCount(0)
    expect(storedNotes(profile, FIRST)).toEqual(four.slice(0, 2))

    // ③ An undo puts another note into the line while the button is held.
    await remove.hover()
    await page.mouse.down()
    await page.getByRole('button', { name: '撤销' }).dispatchEvent('click')
    await expect(notes.rows.nth(0)).toContainText('第三条')
    await expect(remove).toBeEnabled()
    await page.mouse.up()
    await waitForLate(page)
    const three = four.slice(0, 3)
    expect(storedNotes(profile, FIRST)).toEqual(three)
    // The focus stays on the pressed button, whose note is one line lower now.
    await expect(notes.button('删除', notes.rows.nth(1))).toBeFocused()

    // ④ “Save the change” becomes “save as a new note” between the clicks.
    await notes.button('编辑', notes.rows.nth(0)).click()
    await notes.edit.fill('我的修改')
    const other = [...three.slice(0, 2), '别处的修改']
    await rewriteNote(page, profile, FIRST.id, three[2]!, other[2]!)
    await notes.button('保存修改').click()
    await expect(notes.conflict).toBeVisible()
    await notes.button('另存为新摘记').hover()
    await clickNo(page, 2)
    await waitForLate(page)
    expect(storedNotes(profile, FIRST)).toEqual(other)
    await clickNo(page, 1)
    await expect(notes.edit).toHaveCount(0)
    expect(storedNotes(profile, FIRST)).toEqual([...other, '我的修改'])
  })
})

test('撤销后按住回车或空格，不删除恢复的摘记，也不删除相邻的摘记', async () => {
  await withReading(async ({ page, profile }) => {
    const three = ['第一条', '第二条', '第三条']
    await addNotes(page, FIRST.id, three)
    await withParts(page)
    const notes = notesOf(page)
    await openPaper(page, FIRST, '摘记')
    const undo = page.getByRole('button', { name: '撤销', exact: true })
    for (const key of ['Enter', 'Space']) {
      // The key that undoes stays down while the message goes away and the focus moves.
      await notes.button('删除', notes.rows.nth(1)).click()
      await expect(notes.rows).toHaveCount(2)
      await undo.focus()
      await page.keyboard.down(key)
      // Space acts when it is released, Enter when it goes down.
      if (key === 'Space') await page.keyboard.up(key)
      await expect(notes.rows).toHaveCount(3)
      for (let count = 0; count < 4; count++) await page.keyboard.down(key)
      await page.keyboard.up(key)
      await waitForLate(page)
      expect(storedNotes(profile, FIRST)).toEqual(three)

      // The key that deletes stays down while the note comes back beside the pressed button.
      await notes.button('删除', notes.rows.nth(1)).focus()
      await page.keyboard.down('Enter')
      await expect(notes.rows).toHaveCount(2)
      await undo.dispatchEvent('click')
      await expect(notes.rows).toHaveCount(3)
      for (let count = 0; count < 4; count++) await page.keyboard.down('Enter')
      await page.keyboard.up('Enter')
      await waitForLate(page)
      expect(storedNotes(profile, FIRST)).toEqual(three)
      await expect(notes.edit).toHaveCount(0)
    }
  })
})

test('保存回执到达时，继续输入的位置和焦点不变', async () => {
  await withReading(async ({ page, profile }) => {
    await addNotes(page, FIRST.id, ['第一条', '[实验] abcd'])
    await withParts(page)
    const notes = notesOf(page)
    await openPaper(page, FIRST, '摘记')
    const hold = () => page.evaluate(() => window.heldApi!.hold('library.change'))
    const release = async () => {
      await expect
        .poll(() => page.evaluate(() => window.heldApi!.arrived('library.change')))
        .toBe(true)
      await page.evaluate(() => window.heldApi!.release('library.change'))
    }
    /** Types after the first letter, as the user does while the answer is on its way. */
    const typeInside = async (text: string) => {
      await notes.edit.press('Meta+ArrowUp')
      await notes.edit.press('ArrowRight')
      await page.keyboard.type(text)
    }

    // ① A lost note is stored; its field moves to the stored notes.
    await notes.button('删除', notes.rows.nth(0)).click()
    await expect(notes.rows).toHaveCount(1)
    await forgetUndo(page, SECOND)
    await page.getByRole('button', { name: '撤销' }).click()
    await notes.button('恢复').click()
    await hold()
    await notes.button('另存为新摘记').click()
    await typeInside('X')
    await release()
    await expect(notes.button('保存修改')).toBeEnabled()
    await expect(notes.edit).toBeFocused()
    await page.keyboard.type('Y')
    await expect(notes.edit).toHaveValue('aXYbcd')
    expect(storedNotes(profile, FIRST)).toEqual(['第一条', '[实验] abcd'])

    // ② The same edit is in conflict; its field moves above the list.
    const other = ['第一条', '别处的摘记']
    await rewriteNote(page, profile, FIRST.id, '[实验] abcd', other[1]!)
    await hold()
    await notes.button('保存修改').click()
    await typeInside('Z')
    await release()
    await expect(notes.conflict).toBeVisible()
    await expect(notes.edit).toBeFocused()
    await page.keyboard.type('W')
    await expect(notes.edit).toHaveValue('aZWXYbcd')

    // ③ It is stored as a new note and moves back; what is selected is replaced.
    await hold()
    await notes.button('另存为新摘记').click()
    await typeInside('')
    for (let count = 0; count < 2; count++) await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.type('U')
    for (let count = 0; count < 2; count++) await page.keyboard.press('Shift+ArrowRight')
    await release()
    await expect(notes.button('保存修改')).toBeEnabled()
    await page.keyboard.type('V')
    await expect(notes.edit).toHaveValue('aUVbcd')
    expect(storedNotes(profile, FIRST)).toEqual([...other, '[实验] aZWXYbcd'])
    await notes.button('保存修改').click()
    await expect(notes.edit).toHaveCount(0)
    expect(storedNotes(profile, FIRST)).toEqual([...other, '[实验] aUVbcd'])
  })
})

/** Puts the paper into new projects with these names. */
async function addProjects(page: Page, { id }: Paper, names: readonly string[]): Promise<void> {
  const first = { key: arxivKey(id), origin: await reportOrigin(page, id) }
  for (const name of names)
    await changeLibrary(page, { kind: 'create-project', projectId: randomUUID(), name, first })
}

/** Scrolls the graph to both ends; every text must be in its card and in the visible area. */
const cutTexts = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector('.tr-graph-scroll')!
    const isIn = (inner: DOMRect, outer: DOMRect) =>
      inner.left >= outer.left - 0.5 &&
      inner.right <= outer.right + 0.5 &&
      inner.top >= outer.top - 0.5 &&
      inner.bottom <= outer.bottom + 0.5
    const texts = [...area.querySelectorAll('text')]
    const seen = new Set<Element>()
    const outside = texts.filter((text) => {
      const card = text.parentElement!.querySelector('rect')!
      return !isIn(text.getBoundingClientRect(), card.getBoundingClientRect())
    })
    for (const left of [0, area.scrollWidth])
      for (const top of [0, area.scrollHeight]) {
        area.scrollTo(left, top)
        for (const text of texts)
          if (isIn(text.getBoundingClientRect(), area.getBoundingClientRect())) seen.add(text)
      }
    const inner = area.getBoundingClientRect()
    return {
      count: texts.length,
      outside: outside.map((text) => text.textContent),
      hidden: texts.filter((text) => !seen.has(text)).map((text) => text.textContent),
      overflows: area.scrollWidth > inner.width + 1
    }
  })

/** Nothing in the window is wider than its place, except what scrolls by itself. */
const isTooWide = (page: Page) =>
  page.evaluate(() => {
    const scroll = document.querySelector('.tr-reader .tr-scroll')!
    return (
      document.documentElement.scrollWidth > innerWidth || scroll.scrollWidth > scroll.clientWidth
    )
  })

async function checkSizes(
  { application, page }: Pick<ReadingFixture, 'application' | 'page'>,
  check: () => Promise<void>
): Promise<void> {
  for (const [width, height, zoom] of [
    [1360, 860, 1],
    [820, 600, 1],
    [820, 600, 1.5]
  ] as const) {
    await resizeTo(application, page, width, height, zoom)
    await check()
    expect(await isTooWide(page), `${width}×${height} at ${zoom}`).toBe(false)
  }
}

test('关联可以用键盘选择和打开；小窗口、放大和减少动态效果时没有横向滚动', async () => {
  await withReading(async ({ application, page }) => {
    const { reader } = unified(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openPaper(page, FIRST, '关联')
    const rows = reader.getByRole('list', { name: '关联' }).getByRole('listitem')
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(0)).toContainText('项目 · 笔记中写有这个项目')
    // Nobody added the paper to it, so there is no page of this project.
    await expect(rows.nth(0).getByRole('button', { name: /^打开/u })).toHaveCount(0)
    await expect(rows.nth(1)).toContainText('论文 · 记录中写有这篇论文的编号')
    await expect(rows.nth(2)).toContainText('日报 · 在这一期入选')
    await expect(reader.locator('.tr-graph-node--selected')).toContainText('PILOT')
    await rows.nth(2).getByRole('button').focus()
    await page.keyboard.press('Space')
    await expect(reader.locator('.tr-graph-node--selected')).toContainText('12月20日')
    await reader.locator('.tr-graph-node', { hasText: '标签' }).first().click()
    await expect(rows.nth(3).getByRole('button')).toHaveAttribute('aria-pressed', 'true')
    await rows
      .nth(1)
      .getByRole('button', { name: `打开 ${SECOND.title}` })
      .focus()
    const edge = reader.locator('.tr-graph-box')
    await checkSizes({ application, page }, async () => {
      for (const name of ['缩小', '缩小', '放大', '放大', '放大', '放大', '放大'])
        await reader.getByRole('button', { name }).click()
      const [box, frame] = [(await edge.boundingBox())!, (await reader.boundingBox())!]
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width)
      await expect(reader.getByRole('button', { name: '放大' })).toBeDisabled()
      const texts = await cutTexts(page)
      expect(texts).toMatchObject({ outside: [], hidden: [], overflows: true })
      expect(texts.count).toBeGreaterThanOrEqual(11)
      for (const name of ['缩小', '缩小', '缩小'])
        await reader.getByRole('button', { name }).click()
    })
    await resizeTo(application, page, 1360, 860)
    await rows
      .nth(1)
      .getByRole('button', { name: `打开 ${SECOND.title}` })
      .focus()
    await page.keyboard.press('Enter')
    await expect(reader.getByRole('heading', { level: 1 })).toHaveText(SECOND.title)

    // The widest names of both kinds of letters are cut inside of their cards.
    await addProjects(page, SECOND, ['W'.repeat(60), '宽'.repeat(60)])
    await page.reload()
    await openPaper(page, SECOND, '关联')
    await expect(reader.locator('.tr-graph-node', { hasText: 'WWW' })).toHaveCount(1)
    for (let press = 0; press < 3; press++)
      await reader.getByRole('button', { name: '放大' }).click()
    expect(await cutTexts(page)).toMatchObject({ outside: [], hidden: [], overflows: true })
  })
})

test('摘记和分析在小窗口和放大时可以完整使用；组字时按键不结束编辑', async () => {
  await withReading(async ({ application, page, profile }) => {
    const notes = notesOf(page)
    const { reader } = unified(page)
    await addNotes(page, FIRST.id, [`${'很长的摘记没有空格'.repeat(60)}${'W'.repeat(300)}`])
    await withParts(page)
    await openPaper(page, FIRST, '摘记')
    await notes.draft.fill('长'.repeat(4001))
    await expect(reader.getByText('共 4,001 字，最多 4,000 字')).toBeVisible()
    await expect(notes.button('保存')).toBeDisabled()
    await notes.button('编辑', notes.rows.nth(0)).click()
    await checkSizes({ application, page }, async () => {
      for (const control of [notes.edit, notes.button('取消'), notes.button('保存修改')]) {
        await control.scrollIntoViewIfNeeded()
        await expect(control).toBeInViewport()
      }
    })

    // The input method uses these keys itself.
    await notes.edit.focus()
    await page.keyboard.press('Meta+ArrowDown')
    const client = await page.context().newCDPSession(page)
    await client.send('Input.imeSetComposition', {
      text: 'zhai',
      selectionStart: 4,
      selectionEnd: 4
    })
    await notes.edit.dispatchEvent('keydown', { key: 'Escape', isComposing: true, keyCode: 229 })
    await expect(notes.edit).toBeVisible()
    await client.send('Input.insertText', { text: '摘' })
    await expect(notes.edit).toHaveValue(/摘$/u)
    await notes.button('取消').click()
    await expect(notes.button('编辑', notes.rows.nth(0))).toBeFocused()

    await openTab(page, '分析')
    await checkSizes({ application, page }, async () => {
      await startButton(page).scrollIntoViewIfNeeded()
      await expect(startButton(page)).toBeInViewport()
    })
    expect(storedNotes(profile, FIRST)).toHaveLength(1)
  })
})

/** Opens a work of the library. It is put on the reading list first, which the page shows. */
async function openWork(page: Page, arxivId: string, tab?: string): Promise<void> {
  const key = arxivKey(arxivId)
  const [state] = valueOf(await callLibrary(page, 'states', [key]))
  if (!state?.marks.queued) {
    await changeLibrary(page, {
      ...{ kind: 'mark', mark: 'queued', by: 'user', value: true },
      ...{ key, origin: { kind: 'work' } }
    })
    // The page did not write this itself.
    await page.reload()
  }
  await goTo(page, '今日')
  await goTo(page, '资料库')
  await page.locator(`[data-work="${key}"]`).click()
  await expect(unified(page).reader).toBeVisible()
  if (tab) await openTab(page, tab)
}

/** The trial of the user with its library, which must be the known one. */
async function expectLibrary(page: Page): Promise<void> {
  const list = valueOf(
    await callLibrary(page, 'list', { view: 'saved', type: 'all', wiki: 'all', cursor: null })
  )
  expect(list).toMatchObject({ total: TRIAL_LIBRARY.saved })
}

const heading1 = (page: Page) => unified(page).reader.getByRole('heading', { level: 1 })
const inReader = (page: Page, name: string) =>
  unified(page).reader.getByRole('button', { name, exact: true })
const FAILED_INFO = '没有从 arXiv 取得这篇论文的信息。可以稍后重试。'
const LOOKED_UP = `【模拟】Looked-Up Paper ${TRIAL_LIBRARY.untitled}`
const LOOKED_UP_TEXT = 'Synthetic abstract from the simulated lookup.'

test('L3 W13 F9 没有标题的收藏：点击后才查询一次；失败后由用户重试；重新启动后相同', async () => {
  test.setTimeout(90_000)
  await withPrepared(async (trial) => {
    const id = TRIAL_LIBRARY.untitled
    let obtained: string
    let open = await startTrial(trial)
    try {
      const { page, control } = open
      const { reader } = unified(page)
      await expectLibrary(page)
      await openWork(page, id)
      await expect(heading1(page)).toHaveText('标题未知')
      await expect(reader.getByText(`arXiv ${id}`).first()).toBeVisible()
      await expect(inReader(page, '取得论文信息')).toBeVisible()
      await openTab(page, '分析')
      await startButton(page).click()
      await expect(reader.getByText(NO_SUMMARY)).toBeVisible()
      expect(await callsOf(open, 'paper-info')).toBe(0)

      // The first lookup of a trial fails. Nothing is asked again without a click.
      await inReader(page, '取得论文信息').click()
      await expect(reader.getByText(FAILED_INFO)).toBeVisible()
      await waitForLate(page)
      expect(await callsOf(open, 'paper-info')).toBe(1)
      await expect(heading1(page)).toHaveText('标题未知')

      // A double click is one request.
      await control('pause', 'paper-info')
      const retry = inReader(page, '重试')
      await retry.hover()
      await clickNo(page, 1)
      await clickNo(page, 2)
      await expect(reader.getByText('正在向 arXiv 查询')).toBeVisible()
      await expect(reader.locator('.tr-paper-info button')).toHaveAttribute('aria-disabled', 'true')
      const before = Date.now()
      await control('release', 'paper-info')
      await expect(heading1(page)).toHaveText(LOOKED_UP)
      expect(await callsOf(open, 'paper-info')).toBe(2)
      await expect(reader.getByText(LOOKED_UP_TEXT)).toBeVisible()
      await expect(reader.getByText('Ada Example，Bo Example')).toBeVisible()
      const source = reader.getByText(/^来自 arXiv，取得于 (\d{4}年)?\d+月\d+日 \d\d:\d\d$/u)
      await expect(source).toBeVisible()
      obtained = (await source.textContent())!.replace('来自 arXiv，', '')
      const record = valueOf(await callLibrary(page, 'work', arxivKey(id)))
      expect(Date.parse(record.versions[0]!.obtainedAt)).toBeGreaterThanOrEqual(before - 1000)
      await expect(page.locator(`[data-work="${arxivKey(id)}"]`)).toContainText(LOOKED_UP)

      // It is only information: no mark is changed, and an analysis waits for the user.
      expect(libraryMarks(trial.profile, arxivKey(id))).toMatchObject({ saved: true })
      await expect(startButton(page)).toBeEnabled()
      await waitForLate(page)
      expect(await callsOf(open, 'analysis')).toBe(0)

      // Another paper of the same source does not change when this one was obtained.
      await search(open, 1, ITEM.summary)
      await openWork(page, id, '阅读')
      await expect(reader.getByText(obtained)).toBeVisible()
      await expectNothingBlocked(open)
    } finally {
      await open.application.close()
    }
    open = await startTrial(trial)
    try {
      const { page } = open
      const { reader } = unified(page)
      await openWork(page, id)
      await expect(heading1(page)).toHaveText(LOOKED_UP)
      await expect(reader.getByText(LOOKED_UP_TEXT)).toBeVisible()
      await expect(reader.getByText(obtained)).toBeVisible()
      await openTab(page, '分析')
      await startButton(page).click()
      await expect(analysesOf(page)).toHaveCount(1)
      await expect(analysesOf(page)).toContainText('v1')
      expect(await callsOf(open, 'paper-info')).toBe(0)
      expect(await callsOf(open, 'analysis')).toBe(1)
    } finally {
      await open.application.close()
    }
  })
})

test('F9 没有找到、限流和已有记录各写明原因；别的版本有摘要时不联网', async () => {
  await withPrepared(async (trial) => {
    const [other] = TRIAL_LIBRARY.otherFolder
    const open = await startTrial(trial)
    try {
      const { page, control } = open
      const { reader } = unified(page)
      await expectLibrary(page)
      changeDatabase(
        open,
        `UPDATE discovery_item SET summary = ''
         WHERE id IN ('arxiv:${other}v1', 'arxiv:${TRIAL_LIBRARY.versions}v2')`
      )

      await openWork(page, TRIAL_LIBRARY.untitled)
      for (const [answer, text] of [
        [{ value: { status: 'missing' } }, 'arXiv 没有返回这个编号的论文。'],
        [{ value: { status: 'limited' } }, 'arXiv 暂时拒绝了请求。请稍后再试。'],
        [{ error: 'Synthetic failure in /private/path' }, FAILED_INFO]
      ] as const) {
        await control('answer', 'paper-info', answer)
        const count = await callsOf(open, 'paper-info')
        await reader.locator('.tr-paper-info button').click()
        await expect(reader.getByText(text)).toBeVisible()
        await expect(inReader(page, '重试')).toBeFocused()
        await waitForLate(page)
        expect(await callsOf(open, 'paper-info')).toBe(count + 1)
      }
      await expect(reader.getByText(/private/u)).toHaveCount(0)

      // The answer is the version that is here already without an abstract.
      const stored = storedVersions(trial.profile, other)
      await control('answer', 'paper-info', {
        value: {
          status: 'found',
          item: {
            ...ITEM,
            id: `arxiv:${other}v1`,
            externalId: `${other}v1`,
            url: `https://arxiv.org/abs/${other}v1`
          }
        }
      })
      await openWork(page, other, '分析')
      await startButton(page).click()
      await inReader(page, '取得论文信息').click()
      const kept = reader.getByText('本机已有这篇论文的记录，但没有保存摘要。原记录没有改变。')
      await expect(kept).toBeVisible()
      await expect(kept.getByRole('link', { name: '打开原文' })).toHaveAttribute(
        'href',
        `https://arxiv.org/abs/${other}`
      )
      expect(storedVersions(trial.profile, other)).toEqual(stored)

      // Version 2 has no abstract now, but version 1 has one.
      const count = await callsOf(open, 'paper-info')
      await openWork(page, TRIAL_LIBRARY.versions)
      const v2 = inReader(page, 'v2')
      if (await v2.count()) await v2.click()
      await openTab(page, '分析')
      await expect(reader.getByText('这个版本没有保存摘要')).toBeVisible()
      await expect(startButton(page)).toBeDisabled()
      await expect(inReader(page, '取得论文信息')).toHaveCount(0)
      await inReader(page, '查看 v1').click()
      await expect(startButton(page)).toBeEnabled()
      await openTab(page, '阅读')
      await expect(reader.getByText('a fixed budget for each layer')).toBeVisible()
      expect(await callsOf(open, 'paper-info')).toBe(count)
      await expectNothingBlocked(open)
    } finally {
      await open.application.close()
    }
  })
})

test('L2 两个版本和 Reader 的记录是一条；分析写明版本，各版本的摘要和校验值不变', async () => {
  await withTrial(
    async (open) => {
      const { page, trial } = open
      const { reader } = unified(page)
      const id = TRIAL_LIBRARY.versions
      await expectLibrary(page)
      const before = storedVersions(trial.profile, id)
      expect(before.items).toHaveLength(2)
      expect(before.analyses).toHaveLength(1)

      await openWork(page, id, '分析')
      await expect(page.locator(`[data-work="${arxivKey(id)}"]`)).toHaveCount(1)
      await expect(analysesOf(page)).toHaveCount(1)
      await expect(analysesOf(page)).toContainText(/初步评估 · v1 · /u)
      await openTab(page, '摘记 1')
      await expect(reader.getByText('在 Reader 中写的摘记。')).toBeVisible()

      // Each version keeps its own text, and each analysis says which one it read.
      await openTab(page, '阅读')
      const texts = { v1: 'a fixed budget for each layer', v2: 'a learned budget for each layer' }
      for (const name of ['v1', 'v2', 'v1', 'v2'] as const) {
        const button = inReader(page, name)
        if (await button.count()) await button.click()
        await expect(reader.getByText(texts[name])).toBeVisible()
      }
      await openTab(page, '分析')
      await expect(analysesOf(page)).toHaveCount(1)
      await expect(analysesOf(page)).toContainText('v1')
      await startButton(page).click()
      await expect(analysesOf(page)).toHaveCount(2)
      await expect(analysesOf(page).nth(0)).toContainText('v2')
      await expect(analysesOf(page).nth(1)).toContainText('v1')
      await expect(reader.getByText('已过期')).toHaveCount(0)
      const after = storedVersions(trial.profile, id)
      expect(after.items).toEqual(before.items)
      expect(after.analyses[0]).toEqual(before.analyses[0])
      expect(after.analyses[1]).toMatchObject({ itemId: `arxiv:${id}v2` })
      expect(after.analyses[1]!.hash).not.toBe(before.analyses[0]!.hash)

      // The projects and the other works of the same project, but no invented likeness.
      await openTab(page, '关联')
      const rows = reader.getByRole('list', { name: '关联' }).getByRole('listitem')
      await expect(rows.nth(0)).toContainText(TRIAL_LIBRARY.project)
      await expect(rows.filter({ hasText: `同属项目 ${TRIAL_LIBRARY.project}` })).toHaveCount(3)
      await inReader(page, `打开 项目 ${TRIAL_LIBRARY.project}`).click()
      await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toHaveText(
        TRIAL_LIBRARY.project
      )
    },
    { library: true }
  )
})

test('F11 W14 更新收藏：确认后替换，旧分析显示“已过期”；只有作者改变时分析不过期', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page, trial } = open
    const { reader } = unified(page)
    const now = () => storedVersions(trial.profile, FIRST.id).items[0]!
    await search(open, 1, ITEM.summary)
    await saveFound(page)
    await openWork(page, FIRST.id, '分析')
    await startButton(page).click()
    await expect(analysesOf(page)).toHaveCount(1)
    await expect(reader.getByText(FOUND)).toHaveCount(0)

    // A newer result does not replace the saved text by itself, and “cancel” leaves it, too.
    await search(open, 2, 'Second text about edge intelligence.')
    await openWork(page, FIRST.id, '阅读')
    await expect(reader.getByText(FOUND)).toBeVisible()
    await expect(reader.getByText(ITEM.summary)).toBeVisible()
    let dialog = await openUpdate(page)
    await expect(dialog).toContainText(
      '会替换收藏中保存的标题和摘要。已有的分析会保留，并可能显示“已过期”。'
    )
    await answerUpdate(dialog, '取消')
    await expect(dialog).toHaveCount(0)
    expect(now().summary).toBe(ITEM.summary)

    const gate = await gateOf(open, 'applySavedSourceUpdate')
    dialog = await openUpdate(page)
    await dialog.getByRole('button', { name: '更新', exact: true }).dblclick()
    await expect(page.getByText(/^已更新为 \d+月\d+日的检索结果$/u)).toBeVisible()
    await expect(reader.getByText('Second text about edge intelligence.')).toBeVisible()
    await expect(reader.getByText(FOUND)).toHaveCount(0)
    expect(await gate.calls()).toHaveLength(1)
    expect(now().summary).toBe('Second text about edge intelligence.')
    await openTab(page, '分析')
    await expect(reader.getByText(STALE)).toBeVisible()
    await expect(analysesOf(page)).toContainText('已过期')

    // The authors are no part of what an analysis reads. The reply of this write is lost.
    await startButton(page).click()
    await expect(analysesOf(page)).toHaveCount(2)
    await open.control('answer', 'source:arxiv', {
      value: [{ ...ITEM, summary: 'Second text about edge intelligence.', authors: ['New Author'] }]
    })
    await page.evaluate(
      (id) =>
        window.therss!.searchDiscover(
          { intent: 'edge intelligence', sources: ['arxiv'], runner: 'model-provider' },
          id
        ),
      '6f1c1b5e-7a35-4e0e-9f1d-000000000033'
    )
    await openWork(page, FIRST.id, '分析')
    await expect(reader.getByText(FOUND)).toBeVisible()
    await gate.set('lose')
    await answerUpdate(await openUpdate(page), '更新')
    await expect(page.getByText(/^已更新为 \d+月\d+日的检索结果$/u)).toBeVisible()
    expect(now().authors).toBe('["New Author"]')
    await expect(reader.getByText(FOUND)).toHaveCount(0)
    await expect(analysesOf(page).nth(0)).not.toContainText('已过期')
    await expect(analysesOf(page).nth(1)).toContainText('已过期')
    await expect(reader.getByText(STALE)).toHaveCount(0)
    expect(await gate.calls()).toHaveLength(2)
  })
})

test('F11 W14 更新前内容已改变、已相同或已不可用时，不覆盖收藏，并写明结果', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page, trial } = open
    const { reader } = unified(page)
    const now = () => storedVersions(trial.profile, FIRST.id).items[0]!
    const set = (values: string) =>
      changeDatabase(open, `UPDATE discovery_item SET ${values} WHERE id = '${ITEM.id}'`)
    await search(open, 1, ITEM.summary)
    await saveFound(page)
    await search(open, 2, 'Second text about edge intelligence.')
    await openWork(page, FIRST.id)
    await expect(reader.getByText(FOUND)).toBeVisible()

    let dialog = await openUpdate(page)
    set("summary = 'Written by another program.'")
    await answerUpdate(dialog, '更新')
    await expect(page.getByText('内容已经改变，没有更新。', { exact: true })).toBeVisible()
    expect(now().summary).toBe('Written by another program.')

    // It is not saved any more.
    await openWork(page, FIRST.id)
    set(`summary = '${ITEM.summary}'`)
    await openWork(page, FIRST.id)
    await expect(reader.getByText(FOUND)).toBeVisible()
    dialog = await openUpdate(page)
    set("triage_state = 'viewed'")
    await answerUpdate(dialog, '更新')
    await expect(page.getByText('这条收藏已不可用，没有更新。', { exact: true })).toBeVisible()
    expect(now().summary).toBe(ITEM.summary)

    // Another program wrote the same content in the meantime. Only the line goes away.
    set(
      `triage_state = 'saved', summary = 'Second text about edge intelligence.',
       authors_json = '["Old Author"]', last_seen_at = '2026-12-01T00:00:00.000Z'`
    )
    await page.reload()
    await openWork(page, FIRST.id)
    await expect(reader.getByText(FOUND)).toBeVisible()
    dialog = await openUpdate(page)
    set(`authors_json = '["Ada Example"]'`)
    const gate = await gateOf(open, 'applySavedSourceUpdate')
    await answerUpdate(dialog, '更新')
    await expect(reader.getByText(FOUND)).toHaveCount(0)
    expect(await gate.calls()).toHaveLength(1)
    await expect(page.getByText(/没有更新|已更新/u)).toHaveCount(0)
    expect(now().authors).toBe('["Ada Example"]')
  })
})

test('打开着的收藏被别的程序改成另一篇时，仍显示打开时的内容，停用分析；改正后恢复', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const { reader } = unified(page)
    const lost = reader.getByText('这条记录已经不存在或无法读取，因此不能分析或更新收藏。')
    const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const set = (number: string, title: string, summary: string) =>
      changeDatabase(
        open,
        `UPDATE discovery_item SET external_id = '${number}', title = '${title}',
         summary = '${summary}' WHERE id = '${ITEM.id}'`
      )
    await search(open, 1, ITEM.summary)
    await openFound(page)
    await openTab(page, '阅读')
    await inReader(page, '收藏').click()
    await expect(inReader(page, '取消收藏')).toBeEnabled()

    set('2601.00777v1', 'Not This One', 'Text of another paper')
    await comeBack()
    await expect(lost).toBeVisible()
    await expect(heading1(page)).toHaveText(ITEM.title)
    await expect(reader.getByText(ITEM.summary)).toBeVisible()
    await expect(page.getByText('Not This One')).toHaveCount(0)
    await openTab(page, '分析')
    await expect(startButton(page)).toBeDisabled()
    // The mark is of the work. The main process refuses it, and the page says so.
    await inReader(page, '取消收藏').click()
    await expect(
      page.getByText('这条记录已经不存在或无法读取，没有保存。', { exact: true })
    ).toBeVisible()
    await expect(inReader(page, '取消收藏')).toBeEnabled()

    set(ITEM.externalId, ITEM.title, 'Corrected text about edge intelligence.')
    await comeBack()
    await expect(startButton(page)).toBeEnabled()
    await openTab(page, '阅读')
    await expect(lost).toHaveCount(0)
    await expect(reader.getByText('Corrected text about edge intelligence.')).toBeVisible()
  })
})

test('R1 未收藏的论文分析完成后，原行被改成另一篇：“查看”不显示、不分享另一篇的内容', async () => {
  await withTrial(async (open) => {
    const { page, control } = open
    const { reader } = unified(page)
    await search(open, 1, ITEM.summary)
    await openFound(page)
    await startButton(page).click()
    await expect(page.getByRole('status').getByText(`分析已完成：${ITEM.title}`)).toBeVisible()
    changeDatabase(
      open,
      `UPDATE discovery_item SET external_id = '2601.00777v1', title = 'Other Paper',
       summary = 'Other summary', url = 'https://arxiv.org/abs/2601.00777v1'
       WHERE id = '${ITEM.id}'`
    )
    await page.getByRole('button', { name: '查看', exact: true }).click()
    await expect(heading1(page)).toHaveText('标题未知')
    // The analysis was made here for this paper, so it can still be read.
    await expect(analysesOf(page)).toHaveCount(1)
    await expect(reader.getByText('依据：只有论文摘要。')).toBeVisible()
    await openTab(page, '阅读')
    await expect(
      reader.getByText('这条记录已经不存在或无法读取，因此不能分析或更新收藏。')
    ).toBeVisible()
    await expect(reader.getByText(/Other Paper|Other summary/u)).toHaveCount(0)
    await expect(reader.locator('a[href*="2601.00777"]')).toHaveCount(0)
    const menu = await openMore(page)
    await expect(entryOf(menu, '提升到知识库…')).toBeDisabled()
    await expect(entryOf(menu, '分享…')).toBeDisabled()
    await page.keyboard.press('Escape')
    expect(await control('shared')).toHaveLength(0)

    // The row is right again, and the page finds it out by itself.
    changeDatabase(
      open,
      `UPDATE discovery_item SET external_id = '${ITEM.externalId}', title = '${ITEM.title}',
       summary = '${ITEM.summary}', url = 'https://arxiv.org/abs/${ITEM.externalId}'
       WHERE id = '${ITEM.id}'`
    )
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(heading1(page)).toHaveText(ITEM.title)
    await expect(reader.getByText(ITEM.summary)).toBeVisible()
    await openTab(page, '分析')
    await expect(startButton(page)).toBeEnabled()
  })
})

test('B2 打开的 v2 行被改成另一篇：不提供更新收藏，已收藏的 v1 不改变', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    const { reader } = unified(page)
    const first = () =>
      storedVersions(trial.profile, FIRST.id).items.find(({ id }) => id === EARLIER.id)
    await search(open, 1, 'Text of the first version.', EARLIER)
    await saveFound(page, EARLIER.id)
    await search(open, 2, 'Newer text of the first version.', EARLIER)
    await search(open, 3, ITEM.summary)
    await openFound(page)
    await startButton(page).click()
    await expect(page.getByRole('status').getByText(`分析已完成：${ITEM.title}`)).toBeVisible()
    const before = first()
    expect(before).toMatchObject({ summary: 'Text of the first version.' })
    // The saved first version does have a newer result, which this page must not offer.
    const candidate = await page.evaluate(
      async (id) => (await window.therss!.getSavedSourceUpdate(id))?.itemId,
      EARLIER.id
    )
    expect(candidate).toBe(EARLIER.id)

    const asked = await gateOf(open, 'getSavedSourceUpdate')
    changeDatabase(
      open,
      `UPDATE discovery_item SET external_id = '2601.00777v1', title = 'Other Paper',
       summary = 'Other summary', url = 'https://arxiv.org/abs/2601.00777v1'
       WHERE id = '${ITEM.id}'`
    )
    await page.getByRole('button', { name: '查看', exact: true }).click()
    // Another version of this paper can be analyzed, but only after the user opens it.
    await expect(startButton(page)).toBeDisabled()
    await expect(inReader(page, '查看 v1')).toBeVisible()
    await expect(reader.getByText(FOUND)).toHaveCount(0)
    const menu = await openMore(page)
    for (const name of ['分享…', '提升到知识库…']) await expect(entryOf(menu, name)).toBeDisabled()
    await expect(entryOf(menu, UPDATE)).toHaveCount(0)
    await page.keyboard.press('Escape')
    expect(JSON.stringify(await asked.calls())).not.toContain(EARLIER.id)
    expect(first()).toEqual(before)

    // The version itself can be updated after it was opened.
    await inReader(page, '查看 v1').click()
    await expect(reader.getByText(FOUND)).toBeVisible()
    await expect(startButton(page)).toBeEnabled()
    expect(first()).toEqual(before)
  })
})

test('B1 按下“开始分析”时保存的摘要已是空白：不调用模型，并提供取得论文信息', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    const { reader } = unified(page)
    await search(open, 1, ITEM.summary)
    await saveFound(page)
    for (const blank of ['', '   ']) {
      changeDatabase(
        open,
        `UPDATE discovery_item SET summary = '${ITEM.summary}' WHERE id = '${ITEM.id}'`
      )
      await page.reload()
      await openWork(page, FIRST.id, '分析')
      await expect(startButton(page)).toBeEnabled()
      await expect(reader.getByText(NO_SUMMARY)).toHaveCount(0)
      changeDatabase(open, `UPDATE discovery_item SET summary = '${blank}' WHERE id = '${ITEM.id}'`)
      await startButton(page).click()
      await expect(
        page.getByText('这个版本没有保存摘要，没有开始分析。', { exact: true })
      ).toBeVisible()
      await expect(reader.getByText(NO_SUMMARY)).toBeVisible()
      await expect(inReader(page, '取得论文信息')).toBeVisible()
    }
    await waitForLate(page)
    expect(await callsOf(open, 'analysis')).toBe(0)
    expect(storedVersions(trial.profile, FIRST.id).analyses).toEqual([])
  })
})

test('B5 核实打开的记录时标题不变；完成后菜单、草稿、展开的行、焦点和滚动位置都保留', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { page, application } = open
    const { reader } = unified(page)
    await search(open, 1, ITEM.summary)
    const reads = await answersOf(open, IPC_CHANNELS.getLocalResearch, '"saved"')
    await resizeTo(application, page, 820, 580)
    /** Every title that the page has shown since its opening. */
    const watch = () =>
      page.evaluate(() => {
        const titles: string[] = []
        ;(window as unknown as { titles: string[] }).titles = titles
        new MutationObserver(() => {
          const title = document.querySelector('main.tr-record h1')?.textContent
          if (title && titles.at(-1) !== title) titles.push(title)
        }).observe(document.body, { childList: true, characterData: true, subtree: true })
      })
    const titles = () => page.evaluate(() => (window as unknown as { titles: string[] }).titles)
    const view = async (isHeld: boolean) => {
      await openFound(page)
      await startButton(page).click()
      const show = page.getByRole('button', { name: '查看', exact: true })
      await expect(show).toBeVisible()
      await goTo(page, '周报')
      if (isHeld) await reads.hold()
      await watch()
      await show.click()
      await expect(heading1(page)).toHaveText(ITEM.title)
    }
    const proven = async () => {
      await expect(startButton(page)).toBeEnabled()
      expect(await titles()).toEqual([ITEM.title])
    }

    // At its normal speed.
    await view(false)
    await proven()

    // The menu and its focus.
    await view(true)
    await expect(reader.getByText('正在核实本机记录')).toBeVisible()
    await expect(startButton(page)).toBeDisabled()
    await expect(reader.getByText(/不能分析/u)).toHaveCount(0)
    await expect(reader.getByRole('button', { name: /^查看 v/u })).toHaveCount(0)
    const menu = await openMore(page)
    await expect(entryOf(menu, '分享…')).toBeDisabled()
    const copy = entryOf(menu, '复制论文编号')
    await copy.focus()
    await reads.release()
    await expect(entryOf(menu, '分享…')).toBeEnabled()
    await expect(copy).toBeFocused()
    await page.keyboard.press('Escape')
    await proven()

    // The draft and its focus.
    await view(true)
    await openTab(page, '摘记')
    const { draft } = notesOf(page)
    await draft.fill('still here')
    await reads.release()
    await expect(reader.getByRole('link', { name: '打开原文' })).toBeVisible()
    await waitForLate(page)
    await expect(draft).toHaveValue('still here')
    await expect(draft).toBeFocused()
    await draft.fill('')

    // The open line of the history, its focus and the place of the page.
    await view(true)
    const line = analysesOf(page).first().getByRole('button').first()
    await expect(line).toHaveAttribute('aria-expanded', 'true')
    await line.focus()
    const place = () =>
      page.evaluate(() => document.querySelector('main.tr-record .tr-scroll')!.scrollTop)
    await page.evaluate(() => {
      const box = document.querySelector('main.tr-record .tr-scroll')!
      box.scrollTop = box.scrollHeight
    })
    const before = await place()
    await reads.release()
    await proven()
    await expect(line).toBeFocused()
    await expect(line).toHaveAttribute('aria-expanded', 'true')
    expect(before).toBeGreaterThan(0)
    // The line “正在核实” goes away above the history, so only its height can differ.
    expect(Math.abs((await place()) - before)).toBeLessThan(40)
  })
})

test('R2 检索结果没有摘要时，从日报开始分析不调用模型，只提供取得论文信息', async () => {
  await withTrial(async (open) => {
    const { page } = open
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    for (const [run, summary] of [
      [1, ''],
      [2, '   ']
    ] as const) {
      await search(open, run, summary)
      await page.reload()
      await openPaper(page, FIRST, '分析')
      await expect(startButton(page)).toBeEnabled()
      await startButton(page).click()
      await expect(unified(page).reader.getByText(NO_SUMMARY)).toBeVisible()
      await expect(inReader(page, '取得论文信息')).toBeVisible()
    }
    await waitForLate(page)
    expect(await callsOf(open, 'analysis')).toBe(0)
  })
})

test('R3 W14-lost 只有作者不同、校验值相等的更新被拒绝后，不写成已更新，也不重发', async () => {
  await withTrial(async (open) => {
    const { page, trial, control } = open
    const { reader } = unified(page)
    await search(open, 1, ITEM.summary)
    await saveFound(page)
    await control('answer', 'source:arxiv', { value: [{ ...ITEM, authors: ['Bo Example'] }] })
    await page.evaluate(() =>
      window.therss!.searchDiscover(
        { intent: 'edge intelligence', sources: ['arxiv'], runner: 'model-provider' },
        '6f1c1b5e-7a35-4e0e-9f1d-000000000033'
      )
    )
    // The score is part of the old check value, so it must be the same here too.
    changeDatabase(
      open,
      `UPDATE discover_result SET
         score = (SELECT score FROM discovery_item WHERE id = '${ITEM.id}'),
         reasons_json = (SELECT reasons_json FROM discovery_item WHERE id = '${ITEM.id}')
       WHERE item_id = '${ITEM.id}'`
    )
    await openWork(page, FIRST.id, '阅读')
    await expect(reader.getByText(FOUND)).toBeVisible()
    const isSame = await page.evaluate(async (id) => {
      const found = await window.therss!.getSavedSourceUpdate(id)
      return found !== null && found.currentSourceHash === found.sourceHash
    }, ITEM.id)
    expect(isSame).toBe(true)

    const authors = () => storedVersions(trial.profile, FIRST.id).items[0]!.authors
    const gate = await gateOf(open, 'applySavedSourceUpdate')
    await gate.set('refuse')
    await answerUpdate(await openUpdate(page), '更新')
    await expect(page.getByText('没有更新。请重试。', { exact: true })).toBeVisible()
    await expect(page.getByText(/已更新为/u)).toHaveCount(0)
    await expect(reader.getByText(FOUND)).toBeVisible()
    expect(authors()).toBe('["Ada Example"]')
    expect(await gate.calls()).toHaveLength(1)

    // The write came through, and only its answer is lost.
    await gate.set('lose')
    await answerUpdate(await openUpdate(page), '更新')
    await expect(page.getByRole('status').getByText(/^已更新为 /u)).toBeVisible()
    expect(authors()).toBe('["Bo Example"]')
    expect(await gate.calls()).toHaveLength(2)
  })
})

test('Obsidian 迟到的失败写在打开的论文旁，不覆盖较新操作的消息', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const { reader } = unified(page)
    await page.getByRole('button', { name: '使用这个文件夹' }).click()
    await openPaper(page, FIRST, '阅读')
    const gate = await gateOf(open, 'openReaderInObsidian')
    await gate.set('hold')
    await entryOf(await openMore(page), '在 Obsidian 中打开').click()
    await expect.poll(async () => (await gate.calls()).length).toBe(1)
    await inReader(page, '收藏').click()
    await expect(page.getByText('已收藏', { exact: true })).toBeVisible()
    // The held request goes on now, and its answer is an error.
    await gate.set('lose')
    const line = reader.getByText('Obsidian 没有打开。请重试。')
    await expect(line).toBeVisible()
    await expect(page.getByText('已收藏', { exact: true })).toBeVisible()
    // The next action of this paper ends the line.
    await openPaper(page, SECOND, '阅读')
    await expect(line).toHaveCount(0)
  })
})

test('F8 检索到的论文加入项目并写摘记，重新启动后仍在，可以从关联打开项目', async () => {
  test.setTimeout(90_000)
  await withPrepared(async (trial) => {
    const projectId = randomUUID()
    const name = '只在本机的项目'
    let open = await startTrial(trial)
    try {
      const { page } = open
      await search(open, 1, ITEM.summary)
      await openFound(page)
      await openTab(page, '摘记')
      await notesOf(page).draft.fill('检索时写的摘记')
      await notesOf(page).button('保存').click()
      await expect(notesOf(page).rows).toHaveCount(1)
      await changeLibrary(page, {
        ...{ kind: 'create-project', projectId, name },
        first: { key: arxivKey(FIRST.id), origin: { kind: 'work' } }
      })
      await page.reload()
      await openFound(page)
      await openTab(page, '关联')
      await expect(inReader(page, `打开 项目 ${name}`)).toBeVisible()
    } finally {
      await open.application.close()
    }
    open = await startTrial(trial)
    try {
      const { page } = open
      await openWork(page, FIRST.id, '摘记 1')
      await expect(notesOf(page).rows).toContainText('检索时写的摘记')
      await openTab(page, '关联')
      await inReader(page, `打开 项目 ${name}`).click()
      await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toHaveText(
        name
      )
      // The hidden library still has its own row of this work.
      const row = page.getByRole('main').locator(`[data-work="${arxivKey(FIRST.id)}"]`)
      await expect(row).toHaveCount(1)
      await expect(row).toBeVisible()
    } finally {
      await open.application.close()
    }
  })
})

test('F12 F13 F15 标签文字、控制字符和超长内容按纯文本显示；四种宽度下可以用键盘完成', async () => {
  test.setTimeout(90_000)
  await withTrial(async (open) => {
    const { application, page, control } = open
    const { reader } = unified(page)
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    const tag = '<img src="https://trial.example/x.png" onerror="document.title=1"><b>粗</b>'
    const long = `${'W'.repeat(400)}${'宽'.repeat(200)}`
    const hostile = {
      ...ITEM,
      title: `${tag} \u0007${long}`,
      summary: `${tag} \u0000 ${long}`,
      authors: [tag, long]
    }
    await control('answer', 'source:arxiv', { value: [hostile] })
    await page.evaluate(
      (id) =>
        window.therss!.searchDiscover(
          { intent: 'edge intelligence', sources: ['arxiv'], runner: 'model-provider' },
          id
        ),
      '6f1c1b5e-7a35-4e0e-9f1d-000000000031'
    )
    await saveFound(page)
    const projectId = randomUUID()
    const origin = { kind: 'work' } as const
    const key = arxivKey(FIRST.id)
    await changeLibrary(page, {
      ...{ kind: 'create-project', projectId, name: `${tag}${'长'.repeat(120 - tag.length)}` },
      first: { key, origin }
    })
    await addNotes(page, FIRST.id, [`${tag} ${long}`], origin)
    await openWork(page, FIRST.id)
    await expect(heading1(page)).toContainText('<img src=')
    // The window is at least 820 wide, so the page gets its 560 by a larger scale.
    for (const [width, zoom] of [
      [1360, 1],
      [1040, 1],
      [860, 1],
      [840, 1.5]
    ] as const) {
      await resizeTo(application, page, width, 700, zoom)
      for (const tab of ['阅读', '关联', '摘记', '分析']) {
        await openTab(page, tab)
        await expect(reader.getByRole('tabpanel')).toBeVisible()
        expect(await isTooWide(page), `${tab} at ${width / zoom}`).toBe(false)
      }
      await expect(startButton(page)).toBeVisible()
    }
    // The only picture of the page is the icon of the application.
    await expect(page.getByRole('main').locator('img')).toHaveCount(0)
    await expect(page.locator('img[onerror]')).toHaveCount(0)
    expect(requests.filter((url) => url.includes('trial.example'))).toEqual([])

    // Every control of the tabs has a name, and the keyboard alone starts one analysis.
    for (const tab of ['关联', '摘记', '分析']) {
      await openTab(page, tab)
      const names = await reader
        .getByRole('button')
        .evaluateAll((buttons) =>
          buttons.map((one) => (one.getAttribute('aria-label') ?? one.textContent).trim())
        )
      expect(names.every((name) => name !== '')).toBe(true)
    }
    const count = await callsOf(open, 'analysis')
    await startButton(page).focus()
    for (let press = 0; press < 4; press++) await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await expect(analysesOf(page)).toHaveCount(1)
    await waitForLate(page)
    expect(await callsOf(open, 'analysis')).toBe(count + 1)
    // Escape closes the menu and not the paper.
    await openMore(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(reader).toBeVisible()
    await expectNothingBlocked(open)
  })
})
