/**
 * Measures how long the unified interface needs to start, to open the library and to search, with
 * synthetic data in new temporary folders. No window is seen (see `quiet-tests.mjs`).
 *
 *   npm run build && npx playwright test -c playwright.measure.config.ts
 *
 * The start ends when the papers of the newest report are on the screen. The other times are taken
 * in the page, from the click or the typing to the first frame with the result.
 */
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { stdout } from 'node:process'
import Database from 'better-sqlite3'
import { expect, test, type Page } from '@playwright/test'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import {
  prepareTrial,
  startTrial,
  type OpenTrial,
  type PreparedTrial
} from './support/unifiedTrial'

const RUNS = 5
const SAVED = TRIAL_LIBRARY.saved
const LARGE = { items: 5_000, days: 200, papersPerDay: 30 }
const WORDS = ['Sparse', 'Quantized', 'Budget', '摘记', '2602.0']

type Times = Record<string, number[]>
const add = (times: Times, name: string, value: number) => (times[name] ??= []).push(value)

/** Does a step in the page and waits until every selector shows something. */
const inPage = (page: Page, step: { click?: string; type?: string; until: string; text: string }) =>
  page.evaluate(async ({ click, type, until, text }) => {
    const seen = () =>
      [...document.querySelectorAll<HTMLElement>(until)].some(
        (element) => element.offsetParent !== null && element.textContent.includes(text)
      )
    if (seen()) throw new Error(`Already there: ${until} ${text}`)
    const control = document.querySelector<HTMLElement>(click ?? 'input[role=combobox]')!
    const start = performance.now()
    if (type === undefined) control.click()
    else {
      control.focus()
      document.execCommand('selectAll')
      document.execCommand('insertText', false, type)
    }
    while (!seen()) {
      if (performance.now() - start > 30_000) throw new Error(`Not shown: ${until} ${text}`)
      await new Promise((done) => requestAnimationFrame(done))
    }
    return performance.now() - start
  }, step)

async function measureStart(trial: PreparedTrial): Promise<{ open: OpenTrial; time: number }> {
  const start = performance.now()
  const open = await startTrial(trial)
  await open.page.locator('.tr-row').first().waitFor()
  return { open, time: performance.now() - start }
}

async function measureSession(times: Times, trial: PreparedTrial, saved: number): Promise<void> {
  const { open, time } = await measureStart(trial)
  const { page, application } = open
  try {
    add(times, 'start until the papers of today', time)
    const list = '[aria-label="资料库列表"]'
    // The names are read once, so that the measured step needs no search for its control.
    await page
      .getByRole('navigation')
      .getByRole('button', { name: '资料库' })
      .evaluate((it) => {
        it.id = 'measure-library'
      })
    add(
      times,
      'open the library page',
      await inPage(page, { click: '#measure-library', until: `${list} [role=tab]`, text: '收藏' })
    )
    await page.getByRole('tab', { name: '收藏', exact: true }).evaluate((it) => {
      it.id = 'measure-saved'
    })
    add(
      times,
      'open the saved works',
      await inPage(page, { click: '#measure-saved', until: `${list} .tr-row`, text: '' })
    )
    await expect(page.locator(`${list} .tr-list-end`)).toContainText(`50 / ${saved}`)
    // Only a complete index gives the time of a search and not of the index.
    await page.waitForFunction(
      async () => {
        const reply = await window.therss.library!.search('Sparse', 'all')
        return !JSON.stringify(reply).includes('"running"')
      },
      undefined,
      { polling: 200, timeout: 60_000 }
    )
    for (const word of WORDS) {
      const results = '[role=group] [role=option]'
      add(
        times,
        'search, from the typing to the results',
        await inPage(page, { type: word, until: results, text: '' })
      )
      await page.getByRole('combobox', { name: '搜索' }).fill('')
      await page.locator(results).first().waitFor({ state: 'detached' })
    }
  } finally {
    await application.close()
  }
}

/** As another program would: into the old table and into the folder of the reports. */
async function enlarge({ profile, vault }: PreparedTrial): Promise<void> {
  const database = new Database(join(profile, 'therss.sqlite'))
  const add = database.prepare(
    `INSERT INTO discovery_item(
       id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
       authors_json, categories_json, topics_json, language, stars, score, excluded, reasons_json,
       in_daily_inbox, triage_state, triage_updated_at, first_seen_at, last_seen_at
     ) VALUES ('arxiv:' || @id, 'arxiv', 'paper', @id, @title, @summary, @url, @at, @at,
       '["Ada Example"]', '[]', '[]', NULL, NULL, 5, 0, '[]', 0, 'saved', @at, @at, @at)`
  )
  database.transaction(() => {
    for (let index = 1; index <= LARGE.items; index++) {
      const id = `2603.${String(index).padStart(5, '0')}v1`
      const at = new Date(Date.UTC(2026, 9, 1, 0, index % 1440)).toISOString()
      const summary = `Synthetic abstract ${index} about a budget for the edge.`.padEnd(
        900,
        ' text'
      )
      add.run({ id, at, summary, title: `Large Set ${index}`, url: `https://arxiv.org/abs/${id}` })
    }
  })()
  database.close()
  for (let day = 0; day < LARGE.days; day++) {
    const date = new Date(Date.UTC(2026, 3, 1 + day)).toISOString().slice(0, 10)
    const papers = Array.from({ length: LARGE.papersPerDay }, (_, index) => ({
      arxivId: `2604.${String(day * LARGE.papersPerDay + index + 1).padStart(5, '0')}`,
      title: `Large Report ${day + 1}, Paper ${index + 1}`,
      priority: 'adjacent',
      score: 7,
      reason: 'Synthetic.',
      notePath: null
    }))
    const report = { schemaVersion: 1, source: 'arxiv', date, runStatus: 'completed', scanned: 90 }
    await writeFile(
      join(vault, `Literatures/Digests/ArXiv_Daily/ArXiv_Daily_${date}.json`),
      JSON.stringify({ ...report, selected: papers.length, papers }),
      { flag: 'wx' }
    )
  }
}

function report(title: string, times: Times): void {
  stdout.write(`\n${title}\n`)
  for (const [name, values] of Object.entries(times)) {
    const sorted = [...values].sort((a, b) => a - b)
    const [low, middle, high] = [0, Math.floor(sorted.length / 2), sorted.length - 1].map((at) =>
      Math.round(sorted[at]!)
    )
    stdout.write(`  ${name}: median ${middle} ms, ${low} to ${high} ms, n = ${sorted.length}\n`)
  }
}

test('measure', async () => {
  const trial = await prepareTrial()
  try {
    // The first start of a trial asks for its folder, so it is no start as the user has it.
    const first = await startTrial(trial)
    await first.page.getByRole('button', { name: '使用这个文件夹', exact: true }).click()
    await first.page.locator('.tr-row').first().waitFor()
    await first.application.close()

    const small: Times = {}
    for (let run = 0; run < RUNS; run++) await measureSession(small, trial, SAVED)
    report('The library of a trial: 150 saved works', small)

    await enlarge(trial)
    const taken: Times = {}
    await measureSession(taken, trial, SAVED + LARGE.items)
    report(`First start after ${LARGE.items} works and ${LARGE.days} reports came in`, taken)
    const large: Times = {}
    for (let run = 0; run < RUNS; run++) await measureSession(large, trial, SAVED + LARGE.items)
    report(`${LARGE.items} more works and ${LARGE.days} more reports`, large)
  } finally {
    await rm(trial.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
