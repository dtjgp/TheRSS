import { cp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createSyntheticReaderSources } from '../scripts/synthetic-reader-reports.mjs'
import { launchDesktop } from './support/unifiedApp'
import { placesInPage } from './support/unifiedKeys'
import { readDatabase } from './support/unifiedLibrary'
import { unified, withReading } from './support/unifiedReading'
import { gateOf } from './support/unifiedWiki'

const EXPLANATION = 'TheRSS 只读取你选择的文件夹，不修改其中的文件。选择之前不会读取任何报告。'

test('A7: 没有路径时只显示选择说明，取消后不变，选择后显示日报', async () => {
  const { baseDir, rootA } = await createSyntheticReaderSources()
  try {
    const application = await launchDesktop(join(baseDir, 'profile'), 'unified', {
      THERSS_E2E_NATIVE_DIALOGS: '1'
    })
    try {
      const page = await application.firstWindow()
      const ui = unified(page)
      const choose = page.getByRole('button', { name: '选择文件夹' })
      const answer = (paths: readonly string[]) =>
        application.evaluate(({ dialog }, filePaths) => {
          dialog.showOpenDialog = (async () => ({
            canceled: filePaths.length === 0,
            filePaths: [...filePaths]
          })) as typeof dialog.showOpenDialog
        }, paths)
      await expect(page.getByRole('heading', { name: '选择报告文件夹' })).toBeVisible()
      await expect(page.getByText(EXPLANATION)).toBeVisible()
      await expect(ui.rows).toHaveCount(0)
      await answer([])
      await choose.click()
      await expect(choose).toBeEnabled()
      await expect(page.getByText(EXPLANATION)).toBeVisible()
      await expect(ui.rows).toHaveCount(0)
      await answer([rootA])
      await choose.click()
      await expect(ui.title).toHaveText('12月20日')
      await expect(ui.rows).toHaveCount(2)
    } finally {
      await application.close()
    }
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
})

test('A7: 环境指定路径时先说明，再由用户确认', async () => {
  await withReading(
    async ({ page, rootA }) => {
      const ui = unified(page)
      await expect(page.getByRole('heading', { name: '选择报告文件夹' })).toBeVisible()
      await expect(page.getByText(EXPLANATION)).toBeVisible()
      await expect(page.getByText(rootA)).toBeVisible()
      await expect(page.getByRole('button', { name: '选择文件夹' })).toHaveCount(0)
      await expect(ui.rows).toHaveCount(0)
      await expect(page.getByText('Sparse Memory Routing')).toHaveCount(0)
      await page.getByRole('button', { name: '使用这个文件夹' }).click()
      await expect(ui.rows).toHaveCount(2)
    },
    { confirm: false }
  )
})

/** Every row of every table, to compare the whole database and to look for a text in it. */
const everything = (profile: string): string =>
  readDatabase(profile, (database) => {
    const tables = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[]
    return JSON.stringify(
      tables.map((name) => [name, database.prepare(`SELECT * FROM "${name}"`).all()])
    )
  })
const savedWorks = (profile: string) =>
  readDatabase(profile, (database) =>
    database
      .prepare(
        'SELECT work_key AS key, fallback_title AS title FROM library_work WHERE saved_at IS NOT NULL'
      )
      .all()
  )
const REPLACED = '报告文件夹已被替换'
const NEW_TITLE = 'Sparse Memory Routing (Source B)'

async function replaceFolder(rootA: string, rootB: string): Promise<void> {
  await rename(rootA, `${rootA}-moved`)
  await cp(rootB, rootA, { recursive: true })
}

test('文件夹在运行中被替换后，收藏归页面显示的论文；下次读取时提示，确认前不显示新内容', async () => {
  await withReading(async ({ page, profile, rootA, rootB }) => {
    const ui = unified(page)
    await expect(ui.rows).toHaveCount(2)
    const star = ui.rows.nth(0).locator('.tr-icon-button--star')
    await expect(star).toBeEnabled()
    await replaceFolder(rootA, rootB)
    await star.click()
    await expect(star).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(() => savedWorks(profile))
      .toEqual([{ key: 'arxiv:2601.00001', title: 'Sparse Memory Routing' }])
    expect(everything(profile)).not.toContain('(Source B)')

    // The next read finds the other folder.
    await ui.day('2026年12月18日').click()
    await expect(page.getByRole('heading', { name: REPLACED })).toBeVisible()
    await expect(ui.rows).toHaveCount(0)
    await expect(page.getByText('Sparse Memory Routing')).toHaveCount(0)
    expect(everything(profile)).not.toContain('(Source B)')
    await page.getByRole('button', { name: '使用当前文件夹' }).click()
    await expect(ui.rows).toHaveCount(1)
    await expect(ui.rows).toContainText(NEW_TITLE)
    // It is the same paper, so it is saved here too.
    await expect(ui.rows.getByRole('button', { name: '取消收藏' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(savedWorks(profile)).toEqual([
      { key: 'arxiv:2601.00001', title: 'Sparse Memory Routing' }
    ])
  })
})

test('确认当前文件夹：凭据不在页面中；确认前再次替换时不接受，要重新确认；双击只确认一次', async () => {
  await withReading(async ({ application, page, rootA, rootB }) => {
    const ui = unified(page)
    await expect(ui.rows).toHaveCount(2)
    const replaced = page.getByRole('heading', { name: REPLACED })
    const confirm = page.getByRole('button', { name: '使用当前文件夹' })
    const gate = await gateOf({ application }, 'confirmReaderRoot')
    // The new folder has another paper than every folder before it.
    const replaceWith = async (title: string, round: number) => {
      await rename(rootA, `${rootA}-moved-${round}`)
      await cp(rootB, rootA, { recursive: true })
      const file = join(rootA, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json')
      const text = await readFile(file, 'utf8')
      expect(text).toContain(NEW_TITLE)
      await writeFile(file, text.replaceAll(NEW_TITLE, title))
    }
    const sentTokens = async () => (await gate.calls()).map(([token]) => token as string)
    const expectNoneInPage = async (tokens: readonly string[]) => {
      for (const token of tokens) {
        expect(token.length).toBeGreaterThan(20)
        expect(await placesInPage(page, token)).toEqual([])
      }
    }

    await replaceWith('First replacement', 1)
    await ui.day('2026年12月18日').click()
    await expect(replaced).toBeVisible()
    await expect(ui.rows).toHaveCount(0)

    await test.step('确认前再次替换', async () => {
      await replaceWith('Second replacement', 2)
      await confirm.click()
      await expect.poll(gate.calls).toHaveLength(1)
      await expect(confirm).toBeEnabled()
      await expect(replaced).toBeVisible()
      await expect(ui.rows).toHaveCount(0)
      for (const title of ['First replacement', 'Second replacement'])
        await expect(page.getByText(title)).toHaveCount(0)
      await expect(page.getByText('没有保存。请重试。')).toBeVisible()
      // The application does not ask again by itself.
      expect(await gate.calls()).toHaveLength(1)
      await expectNoneInPage(await sentTokens())
    })

    await test.step('双击', async () => {
      await gate.set('hold')
      await confirm.dblclick()
      await expect.poll(gate.calls).toHaveLength(2)
      const tokens = await sentTokens()
      expect(new Set(tokens).size).toBe(2)
      await expectNoneInPage(tokens)
      await gate.set('open')
      await expect(ui.rows).toHaveCount(1)
      await expect(ui.rows).toContainText('Second replacement')
      await expect(replaced).toHaveCount(0)
      expect(await gate.calls()).toHaveLength(2)
      await expectNoneInPage(tokens)
    })
  })
})

test('凭据已不在缓存中时，文件夹被替换后不保存，并立即提示', async () => {
  await withReading(async ({ page, profile, rootA, rootB }) => {
    const ui = unified(page)
    const star = ui.rows.nth(0).locator('.tr-icon-button--star')
    await expect(star).toBeEnabled()
    // The index in the background knows the ticket of each edition too. Here it reads another text of
    // this one, so that it does not know the ticket of the page any more.
    const file = join(rootA, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json')
    const shown = await readFile(file, 'utf8')
    await writeFile(file, shown.replace('Direct fit', 'A direct fit'))
    expect(await readFile(file, 'utf8')).not.toBe(shown)
    await page.evaluate(() =>
      window.therss!.readReaderReport!({ kind: 'daily', date: '2026-12-20' })
    )
    // The main process remembers the last 50 editions, so these push out the one on the page.
    const dates = Array.from({ length: 50 }, (_, index) =>
      new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10)
    )
    for (const date of dates)
      await writeFile(
        join(rootA, `Literatures/Digests/ArXiv_Daily/ArXiv_Daily_${date}.md`),
        `---\ntype: feed\nsource: arxiv\ndate: '${date}'\nrun_status: completed\nscanned: 1\nselected: 1\n---\n` +
          `# Synthetic daily ${date}\n\n## Selected papers\n\n### 1. Paper of ${date} — 8/10 direct\n\n` +
          '| Field | Value |\n|---|---|\n' +
          '| arXiv / categories | [2610.00001](https://arxiv.org/abs/2610.00001) · cs.LG |\n'
      )
    const tickets = await page.evaluate(async (wanted) => {
      const found = new Set<string | undefined>()
      for (const date of wanted)
        found.add((await window.therss!.readReaderReport!({ kind: 'daily', date })).ticket)
      return [...found]
    }, dates)
    expect(tickets).toHaveLength(50)
    expect(tickets).not.toContain(undefined)

    await replaceFolder(rootA, rootB)
    const before = everything(profile)
    await star.click()
    await expect(page.getByRole('heading', { name: REPLACED })).toBeVisible()
    await expect(
      page.getByRole('status').getByText('这期报告已改变或读不到，没有保存。')
    ).toBeVisible()
    await expect(ui.rows).toHaveCount(0)
    await expect(page.getByText('Sparse Memory Routing')).toHaveCount(0)
    expect(everything(profile)).toBe(before)
  })
})
