import { expect, test, type Page } from '@playwright/test'
import { LIBRARY_WORK_NOTES_MAX } from '../src/shared/library'
import {
  beginIn,
  FOLDER_PATH,
  LANGUAGES,
  NAMES,
  openPage,
  other,
  scanOf,
  spokenIn,
  switchLanguage,
  type Language
} from './support/unifiedLanguage'
import { CONTENT, resultOf, TRIAL_OWN, writeReports } from './support/unifiedLanguageContent'
import { addNotes, arxivKey, libraryMarks, rewriteNote } from './support/unifiedLibrary'
import { menuCommand } from './support/unifiedMenu'
import { withReading } from './support/unifiedReading'
import { withTrial } from './support/unifiedTrial'
import { gateOf } from './support/unifiedWiki'

/**
 * LA6 to LA8: every page and its states have texts of one language only. This part has today, the
 * weekly reports, the details, the discover page and the search. The other pages are in
 * `unified-language-pages.spec.ts`, and `unified-language-walk.spec.ts` changes the language.
 */

const FIRST = '2601.00001'
/** What the reader of the reports records. It is shown as it is. */
const WEEKLY_REASON = 'Read the weekly edition for 2026-12-20 from its versioned JSON export.'

function partsOf(page: Page, language: Language) {
  // A wrong name fails soon. The option of the configuration does not reach a page of Electron.
  page.setDefaultTimeout(8_000)
  const names = NAMES[language]
  const list = page.getByRole('region', { name: names.list, exact: true })
  const reader = page.getByRole('region', { name: names.reader, exact: true })
  const main = page.getByRole('main')
  return {
    names,
    list,
    reader,
    main,
    row: (title: string) => list.getByRole('button', { name: new RegExp(`^${title}`, 'u') }),
    tab: (name: keyof typeof names.tabs) =>
      reader.getByRole('tab', { name: new RegExp(`^${names.tabs[name]}`, 'u') }),
    button: (name: string | RegExp, place = page.locator('body')) =>
      place.getByRole('button', { name, exact: true })
  }
}
/** Opens a menu, looks at it, and closes it again. */
async function lookAtMenu(
  page: Page,
  open: () => Promise<unknown>,
  look: () => Promise<void>
): Promise<void> {
  await open()
  await expect(page.getByRole('menu')).toBeVisible()
  await look()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

for (const language of LANGUAGES) {
  const words = CONTENT[language]

  test(`${language === 'en' ? 'LA6' : 'LA7'} 今日、周报和详情的各种状态只有一种语言的文字（${language}）`, async () => {
    test.setTimeout(120_000)
    await withReading(
      async ({ application, page, profile, rootA }) => {
        await writeReports(rootA, language)
        await beginIn(page, language)
        const { names, list, reader, row, tab, button } = partsOf(page, language)
        const { look, finish } = scanOf(page, language, [
          { at: '.tr-path', is: [FOLDER_PATH] },
          { at: '.tr-weekly-reason', is: [WEEKLY_REASON] }
        ])
        const reports = await gateOf({ application }, 'readReaderReport')

        // The first question, the wait and the first edition.
        await expect(page.getByRole('heading', { name: names.chooseFolder })).toBeVisible()
        await look('setup')
        await reports.set('hold')
        await button(names.useFolder).click()
        await expect(page.getByText(names.loadingDaily)).toBeVisible()
        await look('today: waiting')
        await reports.set('open')
        await expect(row(words.first)).toBeVisible()
        await expect(list.getByRole('heading', { level: 1 })).toHaveText(names.dailyTitle)
        await look('today: papers')

        // The other states of an edition.
        const day = (date: string) =>
          list
            .getByRole('group', { name: names.chooseDate })
            .getByRole('button', { name: date, exact: true })
        for (const [state, [date, text]] of Object.entries(names.days)) {
          await day(date!).click()
          await expect(list.getByText(text!, { exact: true })).toBeVisible()
          await look(`today: ${state}`)
        }
        await list
          .getByRole('button', { name: new RegExp(`^${names.filters.adjacent}`, 'u') })
          .click()
        await expect(page.getByText(names.noMatch, { exact: true })).toBeVisible()
        await look('today: no match')
        await button(names.showAll).click()
        await reports.set('refuse')
        await day(names.days.nothing[0]!).click()
        await expect(page.getByText(names.dailyFailed, { exact: true })).toBeVisible()
        await look('today: failed')
        await reports.set('open')

        // An open paper with its four tabs and its menus.
        await addNotes(page, FIRST, [words.note])
        await page.reload()
        await expect(row(words.first)).toBeVisible()
        await row(words.first).click()
        await expect(reader.getByText(words.text)).toBeVisible()
        await look('reading')
        await lookAtMenu(
          page,
          () => button(names.more, reader).click(),
          () => look('reading: menu')
        )
        await lookAtMenu(
          page,
          () => button(names.joinProject, reader).click(),
          () => look('reading: projects')
        )
        await lookAtMenu(
          page,
          () => row(words.second).click({ button: 'right' }),
          () => look('reading: menu of a row')
        )
        await button(names.more, reader).click()
        await page.getByRole('menuitem', { name: names.plainText }).click()
        await expect(page.getByRole('dialog').locator('pre')).toContainText(words.first)
        await look('reading: plain text')
        await page.keyboard.press('Escape')
        await tab('relations').click()
        await expect(reader.getByText(words.project).first()).toBeAttached()
        await look('relations')

        // Notes, with one that another writer changed during the edit.
        await tab('notes').click()
        await look('notes')
        const saved = reader.getByRole('listitem').filter({ hasText: words.note })
        await saved.getByRole('button', { name: names.notes.edit, exact: true }).click()
        const field = reader.getByRole('textbox', { name: names.notes.editField })
        await field.fill(words.edited)
        await look('notes: edit')
        await rewriteNote(page, profile, FIRST, words.note, words.changed)
        await button(names.notes.saveEdit, reader).click()
        await expect(reader.getByText(names.notes.conflict)).toBeVisible()
        await look('notes: conflict')
        // Only a paper without room for another note offers to put the change aside.
        const full = Array.from({ length: LIBRARY_WORK_NOTES_MAX - 1 }, () => words.note)
        await addNotes(page, FIRST, full)
        await button(names.notes.saveAsNew, reader).click()
        await expect(button(names.notes.setAside, reader)).toBeVisible()
        await look('notes: conflict without room')
        await button(names.notes.setAside, reader).click()
        await expect(reader.getByRole('list', { name: names.notes.lost })).toBeVisible()
        await look('notes: to restore')

        // A paper without a note, without related items and without an abstract.
        await row(words.second).click()
        await expect(reader.getByRole('heading', { level: 1 })).toHaveText(words.second)
        await tab('analysis').click()
        await look('analysis: no abstract')
        await tab('relations').click()
        await look('relations: few')
        await tab('reading').click()
        await look('reading: no note')
        await button(names.save, reader).click()
        await expect(button(names.undo)).toBeVisible()
        await look('a message with undo')

        // The weekly reports.
        await reports.set('hold')
        await openPage(page, language, 'weekly')
        await expect(page.getByText(names.loadingWeekly)).toBeVisible()
        await look('weekly: waiting')
        await reports.set('open')
        await expect(row(words.week)).toBeVisible()
        await look('weekly: papers')
        await button(names.weekly.previous).click()
        await expect(page.getByText(names.weekly.partial)).toBeVisible()
        // The reason is a text of the reader and not of the interface. It is shown as it is.
        await button(names.weekly.showReason).click()
        await look('weekly: partial')
        for (const state of ['nothing', 'noSource'] as const) {
          await button(names.weekly.previous).click()
          await expect(page.getByText(names.weeklyDays[state], { exact: true })).toBeVisible()
          await look(`weekly: ${state}`)
        }
        await button(names.weekly.previous).click()
        await expect(page.getByText(names.days.broken[1]!, { exact: true }).first()).toBeVisible()
        await look('weekly: broken')
        finish()
      },
      { confirm: false }
    )
  })

  test(`${language === 'en' ? 'LA6' : 'LA7'} 发现、检索结果、分析和搜索的各种状态只有一种语言的文字（${language}）`, async () => {
    test.setTimeout(120_000)
    await withTrial(async (open) => {
      const { page, control } = open
      await beginIn(page, language)
      const { names, reader, main, tab, button } = partsOf(page, language)
      const { discover, analysis, search } = names
      const { look, finish } = scanOf(page, language, [
        ...TRIAL_OWN[language],
        // The recorded error of a source stands in the details as it is.
        { at: '.tr-search-details dd small', is: ['Synthetic failure of the source'] }
      ])
      const question = main.getByRole('textbox', { name: discover.question })
      const run = async (text = words.question) => {
        await question.fill(text)
        await question.press('Enter')
      }
      const text = (value: string | RegExp) => main.getByText(value).first()
      const found = resultOf(language, '2601.00301v1', words.first)
      const answer = (value: readonly object[]) => control('answer', 'source:arxiv', { value })

      await openPage(page, language, 'discover')
      await expect(text(discover.notSearched)).toBeVisible()
      await look('discover: not searched')
      await lookAtMenu(
        page,
        () => button(discover.runner, main).click(),
        () => look('discover: ways to plan')
      )
      const sources = button(discover.sources, main)
      /** The sources have the same names in both languages. Few of them answer soon. */
      const choose = async (wanted: readonly string[]) =>
        lookAtMenu(
          page,
          () => sources.click(),
          async () => {
            await look('discover: sources')
            for (const item of await page.getByRole('menuitemcheckbox').all()) {
              const isChosen = (await item.getAttribute('aria-checked')) === 'true'
              if (wanted.includes(await item.innerText()) !== isChosen) await item.click()
            }
          }
        )
      await choose(['arXiv', 'GitHub'])

      // Waiting, canceled, and a plan that fails.
      await control('pause', 'plan')
      await run()
      await expect(text(discover.planning)).toBeVisible()
      await look('discover: planning')
      await button(discover.cancel, main).click()
      await expect(page.getByRole('status').getByText(discover.canceled)).toBeVisible()
      await look('discover: canceled plan')
      await control('release', 'plan')
      await control('answer', 'plan', { error: 'Synthetic failure of the plan' })
      await run()
      await expect(text(discover.planFailed)).toBeVisible()
      await look('discover: failed plan')

      // Some sources fail: a partial result.
      await answer([found, resultOf(language, '2601.00302v1', words.second)])
      await control('pause', 'source:arxiv')
      await run()
      await expect.poll(() => control('waiting', 'source:arxiv')).toBe(1)
      await look('discover: searching')
      await control('release', 'source:arxiv')
      await expect(button(words.first, main)).toBeVisible()
      await expect(text(discover.unfinished)).toBeVisible()
      await look('discover: partial')
      await main.locator('summary').filter({ hasText: discover.details }).click()
      await look('discover: details')
      await main.getByRole('combobox', { name: discover.type }).selectOption('repository')
      await look('discover: filter')
      await main.getByRole('combobox', { name: discover.type }).selectOption('all')

      // The analysis of a result: ready, running, failed and done.
      await button(words.first, main).click()
      await expect(reader.getByRole('heading', { level: 1 })).toHaveText(words.first)
      await look('result')
      await tab('analysis').click()
      const start = button(analysis.start, reader)
      await expect(start).toBeEnabled()
      await look('analysis: ready')
      await control('pause', 'analysis')
      await control('answer', 'analysis', { error: 'Synthetic failure of the analysis' })
      await start.click()
      await expect(reader.getByText(analysis.running)).toBeVisible()
      await look('analysis: running')
      await control('release', 'analysis')
      await expect(page.getByText(analysis.failed).first()).toBeVisible()
      await look('analysis: failed')
      await control('answer', 'analysis', {
        value: { content: words.analysis, inputTokens: null, outputTokens: null }
      })
      await start.click()
      await expect(button(analysis.view)).toBeVisible()
      await look('analysis: done')

      // Nothing found, and every source failed.
      await choose(['arXiv'])
      await answer([])
      await run()
      await expect(text(discover.noMatch)).toBeVisible()
      await look('discover: nothing found')
      await control('answer', 'source:arxiv', { error: 'Synthetic failure of the source' })
      await run()
      await expect(text(discover.allFailed)).toBeVisible()
      await look('discover: every source failed')

      // The search on this computer.
      const field = page.getByRole('combobox', { name: search.field, exact: true })
      await field.click()
      await field.fill(words.first.slice(0, 1))
      await expect(page.getByText(search.tooShort)).toBeVisible()
      await look('search: too short')
      const local = await gateOf(open, 'library.search')
      await local.set('hold')
      await field.fill(words.first)
      await expect(page.getByText(search.pending)).toBeVisible()
      await look('search: waiting')
      await local.set('open')
      await expect(page.getByRole('option').first()).toBeVisible()
      await look('search: results')
      await field.fill('zzzz')
      await expect(page.getByText(search.none)).toBeVisible()
      await field.fill(language === 'en' ? 'nothing like this' : '没有这样的文字')
      await expect(page.getByText(search.none)).toBeVisible()
      await look('search: nothing')
      await local.set('refuse')
      await field.fill(words.second)
      await expect(page.getByText(search.failed)).toBeVisible()
      await look('search: failed')
      finish()
    })
  })

  test(`LA8 从 ${language} 换语言时，打开过的菜单、提示、撤销和未返回的请求都换成新语言`, async () => {
    test.setTimeout(120_000)
    const next = other(language)
    await withReading(
      async ({ application, page, profile, rootA }) => {
        // The content has the language of after the change.
        await writeReports(rootA, next)
        const words = CONTENT[next]
        await beginIn(page, language)
        const before = partsOf(page, language)
        const after = partsOf(page, next)
        await before.button(before.names.useFolder).click()
        for (const name of [before.names.filters.unread, before.names.filters.direct])
          await before.list.getByRole('button', { name: new RegExp(`^${name}`, 'u') }).click()
        await before.row(words.first).click()
        for (const name of [before.names.more, before.names.joinProject])
          await lookAtMenu(
            page,
            () => before.button(name, before.reader).click(),
            async () => {}
          )
        await openPage(page, language, 'discover')
        await lookAtMenu(
          page,
          () => before.button(before.names.discover.sources, before.main).click(),
          async () => {}
        )
        await openPage(page, language, 'today')

        // A search that has no answer yet, and a message with an undo.
        const plan = await gateOf({ application }, 'searchDiscover')
        await plan.set('hold')
        await openPage(page, language, 'discover')
        const question = before.main.getByRole('textbox', {
          name: before.names.discover.question
        })
        await question.fill(words.question)
        await question.press('Enter')
        await expect(before.main.getByText(before.names.discover.planning)).toBeVisible()
        await openPage(page, language, 'today')
        await before.row(words.first).click()
        await before.button(before.names.save, before.reader).click()
        await expect(before.button(before.names.undo)).toBeVisible()
        const undone = await gateOf({ application }, 'library.undo')
        const voices = page.locator('.tr-messages [aria-live="polite"]')
        const spoken = await voices.allTextContents()
        await voices.last().evaluate((region) => {
          const state = window as unknown as { therssSpoken: number }
          state.therssSpoken = 0
          new MutationObserver(() => (state.therssSpoken += 1)).observe(region, {
            ...{ childList: true, characterData: true, subtree: true }
          })
        })

        await switchLanguage(page, next)
        const { look, finish } = scanOf(page, next, [await spokenIn(page)])
        // The old message has new words, and nobody hears it once more.
        await expect(after.button(after.names.undo)).toBeVisible()
        expect(await voices.allTextContents()).toEqual(spoken)
        expect(
          await page.evaluate(() => (window as unknown as { therssSpoken: number }).therssSpoken)
        ).toBe(0)
        await openPage(page, next, 'today')
        await look('today')
        expect(libraryMarks(profile, arxivKey(FIRST)).saved).toBe(true)
        await after.button(after.names.undo).click()
        await expect.poll(() => libraryMarks(profile, arxivKey(FIRST)).saved).toBe(false)
        expect(await undone.calls()).toHaveLength(1)
        await after.row(words.first).click()
        for (const name of [after.names.more, after.names.joinProject])
          await lookAtMenu(
            page,
            () => after.button(name, after.reader).click(),
            () => look(name)
          )

        // The late failure has the words of now.
        await openPage(page, next, 'discover')
        await look('discover: waiting')
        await plan.set('refuse')
        await expect(after.main.getByText(after.names.discover.planFailed).first()).toBeVisible()
        await look('discover: late failure')
        await openPage(page, next, 'weekly')
        await look('weekly')
        finish()
      },
      { confirm: false }
    )
  })

  test(`LA8 从 ${language} 换语言前已关闭提示，再按 ⌘Z 时用新语言回答，只撤销一次`, async () => {
    const next = other(language)
    await withReading(
      async ({ application, page, profile, rootA }) => {
        await writeReports(rootA, next)
        await beginIn(page, language)
        const before = partsOf(page, language)
        const after = partsOf(page, next)
        await before.button(before.names.useFolder).click()
        await before.row(CONTENT[next].first).click()
        // The page sends this change, and the application names it in its answer.
        await application.evaluate(({ ipcMain }) => {
          type Handler = (...args: unknown[]) => Promise<{ value?: { changeId?: string } }>
          const { _invokeHandlers: handlers } = ipcMain as unknown as {
            _invokeHandlers: Map<string, Handler>
          }
          const change = handlers.get('library:change')!
          handlers.set('library:change', async (...args) => {
            const answer = await change(...args)
            Object.assign(globalThis, { therssChange: answer.value?.changeId })
            return answer
          })
        })
        const undone = await gateOf({ application }, 'library.undo')
        await before.button(before.names.save, before.reader).click()
        await expect(before.button(before.names.undo)).toBeVisible()
        // A message with an undo has no button to close it. It goes away by itself.
        await page.mouse.move(0, 0)
        await expect(before.button(before.names.undo)).toHaveCount(0, { timeout: 8_000 })
        await switchLanguage(page, next)
        await openPage(page, next, 'today')
        await menuCommand(application, 'CommandOrControl+Z')
        await expect(page.getByText(after.names.undone, { exact: true }).first()).toBeVisible()
        expect(libraryMarks(profile, arxivKey(FIRST)).saved).toBe(false)
        const calls = await undone.calls()
        expect(calls).toHaveLength(1)
        const id = await application.evaluate(
          () => (globalThis as { therssChange?: string }).therssChange
        )
        expect(id).toMatch(/\S/u)
        expect(JSON.stringify(calls[0])).toContain(id)
        await menuCommand(application, 'CommandOrControl+Z')
        expect(await undone.calls()).toHaveLength(1)
      },
      { confirm: false }
    )
  })
}
