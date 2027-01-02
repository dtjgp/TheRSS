import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { _electron as electron, expect, test } from '@playwright/test'
import { createSyntheticReaderSources } from '../scripts/synthetic-reader-reports.mjs'
import { readReaderSettings, saveReaderSettings } from '../src/core/storage/readerStateStore'
import {
  expectOnlyUnified,
  isolatedEnvironment,
  launchDesktop,
  withTemporaryDirectory
} from './support/unifiedApp'
import { createOldDatabase } from './support/unifiedOldData'
import { unified } from './support/unifiedReading'

const NOTICE = [
  '从源码启动的 TheRSS 不打开你的数据。',
  'TheRSS does not open your data when it starts'
]

/** Every file of a folder with its content. */
async function contents(folder: string): Promise<Record<string, string>> {
  const files = await readdir(folder, { recursive: true, withFileTypes: true })
  const entries = await Promise.all(
    files.map(async (file) => {
      const path = join(file.parentPath, file.name)
      const content = file.isFile()
        ? createHash('sha256')
            .update(await readFile(path))
            .digest('hex')
        : ''
      return [path.slice(folder.length), content] as const
    })
  )
  return Object.fromEntries(entries.sort(([one], [other]) => (one < other ? -1 : 1)))
}

/** An old database that a normal start changes: an open receipt and a missing column. */
async function writeUnfinishedDatabase(profile: string): Promise<void> {
  const source = await mkdtemp(join(profile, '..', 'source-'))
  await createOldDatabase(source)
  await mkdir(profile, { recursive: true })
  await rename(join(source, 'therss.sqlite'), join(profile, 'therss.sqlite'))
  await rm(source, { recursive: true })
  const database = new Database(join(profile, 'therss.sqlite'))
  database.exec(`
    INSERT INTO discovery_item(
      id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
      authors_json, categories_json, topics_json, score, excluded, reasons_json, in_daily_inbox,
      triage_state, triage_updated_at, first_seen_at, last_seen_at
    ) VALUES ('arxiv:2612.24109v1', 'arxiv', 'paper', '2612.24109v1', 'Synthetic', 'Text',
      'https://arxiv.org/abs/2612.24109v1', '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z',
      '[]', '[]', '[]', 1, 0, '[]', 0, 'saved', '2026-12-20T00:00:00.000Z',
      '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z');
    INSERT INTO llm_wiki_promotion_receipt(
      id, item_id, arxiv_id, status, runner, version, prompt_version, source_hash, contract_hash,
      evidence_tier, summary, created_paths_json, updated_paths_json, blockers_json, started_at
    ) VALUES ('open', 'arxiv:2612.24109v1', '2612.24109', 'running', 'codex',
      'llm-wiki-promotion-v1', 'llm-wiki-promotion-v2', '${'a'.repeat(64)}', '${'b'.repeat(64)}',
      'pending', 'Running', '[]', '[]', '[]', '2026-12-20T00:00:00.000Z');
    ALTER TABLE source_run DROP COLUMN result_count;
    PRAGMA user_version = 1;
  `)
  database.close()
}

/** Counts what the main process creates. The script is loaded before the application. */
const WATCH = `const { ipcMain, protocol, net, app } = require('electron')
const Module = require('node:module')
const seen = (globalThis.seen = [])
const load = Module._load
Module._load = function (name, ...rest) {
  if (name === 'bindings' || String(name).endsWith('.node')) seen.push('native ' + name)
  return load.call(this, name, ...rest)
}
for (const [object, method] of [[ipcMain, 'handle'], [ipcMain, 'on'], [net, 'request'], [globalThis, 'fetch']]) {
  const original = object[method]
  object[method] = function (...args) {
    seen.push(method + ' ' + String(args[0]))
    return original.apply(this, args)
  }
}
`

for (const [start, ui] of [
  ['普通启动', 'unified'],
  ['开发启动', 'unified'],
  ['普通启动', undefined],
  ['普通启动', 'appkit'],
  ['开发启动', 'web']
] as const)
  test(`D9、SW3: ${start}（THERSS_UI=${ui ?? '未设置'}）只显示说明页，不改变数据库和目录，不创建服务和接口`, async () => {
    await withTemporaryDirectory(async (directory) => {
      const profile = join(directory, 'profile')
      await writeUnfinishedDatabase(profile)
      const before = await contents(profile)
      const watch = join(directory, 'watch.cjs')
      await writeFile(watch, WATCH)
      const environment = isolatedEnvironment(ui)
      delete environment.THERSS_E2E_FIXTURES
      const application = await electron.launch({
        args: ['-r', watch, `--user-data-dir=${profile}`, '.'],
        env: {
          ...environment,
          ...(start === '开发启动' ? { ELECTRON_RENDERER_URL: 'http://127.0.0.1:9/' } : {})
        }
      })
      try {
        const page = await application.firstWindow()
        for (const text of NOTICE) await expect(page.getByText(text)).toBeVisible()
        const state = await application.evaluate(({ BrowserWindow }) => {
          const windows = BrowserWindow.getAllWindows()
          const { session } = windows[0]!.webContents
          return {
            windows: windows.length,
            address: windows[0]!.webContents.getURL().slice(0, 15),
            persistent: session.isPersistent(),
            preloads: session.getPreloadScripts().length,
            seen: (globalThis as unknown as { seen: string[] }).seen
          }
        })
        expect(state).toEqual({
          windows: 1,
          address: 'data:text/html;',
          persistent: false,
          preloads: 0,
          seen: []
        })
      } finally {
        await application.close()
      }
      expect(await contents(profile)).toEqual(before)
    })
  })

test('D17: 不完整的测试启动写明原因，以非零代码退出，不改变目录', async () => {
  await withTemporaryDirectory(async (directory) => {
    // The profile is directly in the temporary folder of the system.
    await writeFile(join(directory, 'therss.sqlite'), 'left as it is')
    const before = await contents(directory)
    const executable = createRequire(import.meta.url)('electron') as unknown as string
    const child = spawn(executable, [`--user-data-dir=${directory}`, '.'], {
      env: isolatedEnvironment('unified'),
      stdio: ['ignore', 'ignore', 'pipe']
    })
    let errors = ''
    child.stderr.setEncoding('utf8').on('data', (text: string) => (errors += text))
    const code = await new Promise((done) => child.once('close', done))
    expect(code).toBe(1)
    expect(errors).toContain('新界面没有启动：测试目录不在系统临时目录中')
    expect(await contents(directory)).toEqual(before)
  })
})

/** Says each load of the module that alone opens the reports. */
const WATCH_REPORTS = `const Module = require('node:module')
const load = Module._load
Module._load = function (name, ...rest) {
  if (String(name).endsWith('therss-fsat.node')) process.stdout.write('opens the reports\\n')
  return load.call(this, name, ...rest)
}`

/** A start with reports that the database names. `expected` is the text that the start must say. */
async function startWithStoredReports(directory: string, root: string, expected: RegExp) {
  const profile = join(directory, 'profile')
  const watch = join(directory, 'watch.cjs')
  await writeFile(watch, WATCH_REPORTS)
  await createOldDatabase(profile, (database) => {
    const settings = readReaderSettings(database)
    saveReaderSettings(database, { ...settings, enabled: true, root })
  })
  const executable = createRequire(import.meta.url)('electron') as unknown as string
  const child = spawn(executable, ['-r', watch, `--user-data-dir=${profile}`, '.'], {
    env: isolatedEnvironment('unified'),
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let said = ''
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding('utf8').on('data', (text: string) => (said += text))
  const ended = new Promise((done) => child.once('close', done))
  try {
    await expect.poll(() => said, { timeout: 15_000 }).toMatch(expected)
  } finally {
    // The refused start ends itself. Only the other one is stopped.
    if (!expected.source.includes('没有启动')) child.kill('SIGKILL')
  }
  return { code: await ended, said, profile }
}

test('D17: 已保存的报告目录在测试目录之外时退出，不建表，不读取报告', async () => {
  // Both folders have the same reports. Only their place is different.
  const [own, outside] = [
    await createSyntheticReaderSources(),
    await createSyntheticReaderSources()
  ]
  try {
    const before = await contents(outside.baseDir)
    const { code, said, profile } = await startWithStoredReports(
      own.baseDir,
      outside.rootA,
      /新界面没有启动：报告目录不在测试目录中/u
    )
    expect(code).toBe(1)
    expect(said).not.toContain('opens the reports')
    const after = new Database(join(profile, 'therss.sqlite'), { readonly: true })
    const tables = "SELECT name FROM sqlite_master WHERE name LIKE '%library%'"
    expect(after.prepare(tables).all()).toEqual([])
    after.close()
    expect(await readdir(profile)).not.toContain('backups')
    expect(await contents(outside.baseDir)).toEqual(before)

    // The same watch sees a start that may read its reports.
    await rm(profile, { recursive: true })
    await startWithStoredReports(own.baseDir, own.rootA, /opens the reports/u)
  } finally {
    for (const { baseDir } of [own, outside]) await rm(baseDir, { recursive: true, force: true })
  }
})

test('L6: 迁移失败时说明原因并拒绝写入，原来的数据不变，重试后可用', async () => {
  await withTemporaryDirectory(async (directory) => {
    const profile = join(directory, 'profile')
    await createOldDatabase(profile)
    const file = join(profile, 'therss.sqlite')
    const edit = (sql: string) => {
      const database = new Database(file)
      database.exec(sql)
      database.close()
    }
    const read = (sql: string) => {
      const database = new Database(file, { readonly: true })
      try {
        return database.prepare(sql).all()
      } finally {
        database.close()
      }
    }
    edit(`INSERT INTO reader_paper_state VALUES
      ('scope-a', '2612.24109', 1, 0, '["Edge"]', '["Kept"]', '2026-12-20T00:00:00.000Z'),
      ('scope-a', '2612.24110', 1, 0, '[]', '["Damaged', '2026-12-20T00:00:00.000Z')`)
    const rows = 'SELECT * FROM reader_paper_state ORDER BY arxiv_id'
    const tables = "SELECT name FROM sqlite_master WHERE name LIKE '%library%'"
    const before = read(rows)

    const application = await launchDesktop(profile, 'unified')
    try {
      const page = await application.firstWindow()
      await expect.poll(() => page.evaluate(() => 'therss' in window)).toBe(true)
      const open = (retry: boolean) =>
        page.evaluate((again) => window.therss!.library!.open(again), retry)
      const failed = {
        status: {
          phase: 'failed',
          problem: 'old-data',
          fault: { category: 'reader-json', count: 1 }
        },
        value: null
      }
      expect(await open(false)).toMatchObject(failed)
      expect(await open(true)).toMatchObject(failed)
      // A failed migration opens no other interface.
      await expectOnlyUnified(application)
      const extra = page.evaluate(() =>
        Reflect.apply(window.therss!.library!.open, undefined, [false, 'EXTRA'])
      )
      await expect(extra).rejects.toThrow('Invalid library request')
      const queue = () =>
        page.evaluate(() =>
          window.therss!.library!.change({
            ...{ kind: 'mark', mark: 'queued', by: 'user', value: true },
            key: 'arxiv:2612.24109' as never,
            origin: { kind: 'work' }
          })
        )
      expect(await queue()).toMatchObject({ status: { phase: 'failed' }, value: null })
      expect(read(rows)).toEqual(before)
      expect(read(tables)).toEqual([])
      expect(await readdir(profile)).not.toContain('backups')

      edit(`UPDATE reader_paper_state SET notes_json = '["Repaired"]'
            WHERE arxiv_id = '2612.24110'`)
      // The result stays until the user asks for another attempt.
      expect(await open(false)).toMatchObject(failed)
      expect((await open(true)).status).toMatchObject({ phase: 'ready', skipped: 0 })
      const record = await page.evaluate(() =>
        window.therss!.library!.work('arxiv:2612.24109' as never)
      )
      expect(record.value).toMatchObject({ notes: [{ text: 'Kept' }] })
      // The write that was refused before now succeeds, and the page reads it back.
      expect(await queue()).toMatchObject({ status: { phase: 'ready' }, value: { result: 'done' } })
      const queued = await page.evaluate(() =>
        window.therss!.library!.work('arxiv:2612.24109' as never)
      )
      expect(queued.value).toMatchObject({
        entry: { state: { marks: { saved: true, queued: true } } }
      })
      // One backup and nothing else: there is no list of the backups (R4-1).
      expect(await readdir(join(profile, 'backups'))).toEqual([expect.stringMatching(/\.sqlite$/u)])
    } finally {
      await application.close()
    }
  })
})

test('L6: 资料库没有准备好时，页面写明原因，报告照常可读；修好后按“重试”可用', async () => {
  const { baseDir, rootA } = await createSyntheticReaderSources()
  try {
    const profile = join(baseDir, 'profile')
    await createOldDatabase(profile)
    const edit = (sql: string) => {
      const database = new Database(join(profile, 'therss.sqlite'))
      database.exec(sql)
      database.close()
    }
    edit(`INSERT INTO reader_paper_state VALUES
      ('scope-a', '2601.00001', 1, 0, '["Edge"]', '["Kept"]', '2026-12-20T00:00:00.000Z'),
      ('scope-a', '2601.00002', 1, 0, '[]', '["Damaged', '2026-12-20T00:00:00.000Z')`)
    const application = await launchDesktop(profile, 'unified', {
      THERSS_E2E_READER_ENV_PATH: rootA
    })
    try {
      const page = await application.firstWindow()
      const ui = unified(page)
      const star = (row: number) => ui.rows.nth(row).locator('.tr-row-actions').getByRole('button')
      const openPage = (name: string) =>
        ui.navigation.getByRole('button', { name: new RegExp(`^${name}`, 'u') }).click()
      await page.getByRole('button', { name: '使用这个文件夹' }).click()
      await expect(ui.rows).toHaveCount(2)
      await expect(ui.list.getByText('暂时不能收藏、标记和写摘记。')).toBeVisible()
      for (const row of [0, 1]) await expect(star(row).first()).toBeDisabled()
      await ui.row('Sparse Memory Routing').click()
      await expect(ui.reader.getByRole('heading', { level: 1 })).toHaveText('Sparse Memory Routing')
      await expect(ui.reader.getByRole('button', { name: '收藏状态未知' })).toBeDisabled()

      await openPage('资料库')
      const main = page.getByRole('main')
      const retry = main.getByRole('button', { name: '重试' })
      await expect(main.getByRole('heading', { name: '资料库没有准备好' })).toBeVisible()
      await expect(main.getByText('旧记录中有 1 处无法读取：阅读记录的格式。')).toBeVisible()
      await expect(main.getByText('原来的数据没有改变。')).toBeVisible()
      await expectOnlyUnified(application)
      // Nothing is repaired yet, so the same reason stays.
      await retry.click()
      await expect(main.getByText('旧记录中有 1 处无法读取：阅读记录的格式。')).toBeVisible()
      await expect(retry).toBeEnabled()

      edit(`UPDATE reader_paper_state SET notes_json = '["Repaired"]'
            WHERE arxiv_id = '2601.00002'`)
      await retry.click()
      await expect(main.getByText('这里还没有内容')).toBeVisible()
      await openPage('今日')
      await expect(ui.list.getByText('暂时不能收藏、标记和写摘记。')).toHaveCount(0)
      for (const row of [0, 1])
        await expect(star(row).first()).toHaveAttribute('aria-pressed', 'true')
      await ui.row('Quantized Attention').click()
      await ui.reader.getByRole('tab', { name: /^摘记/u }).click()
      await expect(ui.reader.getByRole('list', { name: '已保存的摘记' })).toContainText('Repaired')
    } finally {
      await application.close()
    }
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
})
