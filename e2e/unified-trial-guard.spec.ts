import { existsSync, readFileSync } from 'node:fs'
import { copyFile, link, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { electronExecutable } from '../scripts/trial-unified-ui.mjs'
import type { TheRSSApi } from '../src/shared/api'
import type { UnifiedCall } from '../src/shared/unifiedSettings'
import { REPOSITORY } from './support/trialHarness'
import { expectOnlyUnified } from './support/unifiedApp'
import {
  expectRefused,
  listing,
  startAndWait,
  startTrial,
  withPrepared,
  withTrial,
  type OpenTrial
} from './support/unifiedTrial'

const ATTACK = 'https://example.org/path?key=value'

/**
 * Writes a database of the application that holds a promotion without an end. Every accepted start
 * marks such a promotion as interrupted, so an unchanged row proves that the database stayed closed.
 */
async function writeRunningPromotion(path: string): Promise<void> {
  await withPrepared(async (trial) => {
    const source = join(trial.profile, 'therss.sqlite')
    const start = async (run: (open: OpenTrial) => Promise<void>) => {
      const open = await startTrial(trial)
      try {
        await run(open)
      } finally {
        await open.application.close()
      }
    }
    await start(async (open) => {
      const { id, items } = await search(open.page, '6f1c1b5e-7a35-4e0e-9f1d-000000000005')
      const paper = items.find((item) => item.source === 'arxiv')!
      const preview = (await call(open.page, 'previewLlmWikiPromotion', paper.id, id)) as {
        value: { previewId: string }
      }
      await open.answerDialogs(1)
      expect(
        await call(open.page, 'confirmLlmWikiPromotion', preview.value.previewId)
      ).toMatchObject({ value: { status: 'completed' } })
    })
    const database = new Database(source)
    database.exec("DELETE FROM llm_wiki_promotion_receipt WHERE status <> 'running'")
    // One file only, so that the test can also write the other files of the database.
    database.pragma('journal_mode = DELETE')
    database.close()
    expect(promotionStates(source)).toEqual(['running'])
    await copyFile(source, path)
    await start(async () => undefined)
    const after = new Database(source)
    after.pragma('journal_mode = DELETE')
    after.close()
    expect(promotionStates(source)).toEqual(['running', 'partial'])
  })
}

/** Reads a copy, because opening the database itself could change the files next to it. */
function promotionStates(path: string): unknown[] {
  const database = new Database(readFileSync(path))
  try {
    return database
      .prepare('SELECT status FROM llm_wiki_promotion_receipt ORDER BY sequence')
      .pluck()
      .all()
  } finally {
    database.close()
  }
}

test('条件不完整时拒绝启动，不写入文件，也不使用真实服务', async () => {
  await withPrepared(async (trial) => {
    const [profile, repository, id] = trial.args as [string, string, string]
    const before = await listing(trial.base)
    const cases: readonly [string, Parameters<typeof startAndWait>[1]][] = [
      ['只有变量', { args: [profile, repository] }],
      ['只有编号', { env: { THERSS_TRIAL_FIXTURES: undefined } }],
      ['变量不是 1', { env: { THERSS_TRIAL_FIXTURES: 'true' } }],
      ['两个编号', { args: [profile, repository, id, id] }],
      ['两个模拟变量', { env: { THERSS_E2E_FIXTURES: '1' } }],
      ['开发服务器', { env: { ELECTRON_RENDERER_URL: 'http://127.0.0.1:9/' } }],
      ['另一个知识库', { env: { THERSS_LLM_WIKI_PATH: trial.stage } }],
      ['另一个用户数据目录', { args: [`--user-data-dir=${trial.stage}`, repository, id] }],
      ['另一个系统临时目录', { env: { TMPDIR: trial.base } }]
    ]
    for (const [name, change] of cases)
      await test.step(name, async () => {
        expectRefused(await startAndWait(trial, change))
        expect(await listing(trial.base)).toEqual(before)
      })

    const change = async (name: string, path: string, content?: string) =>
      test.step(name, async () => {
        const original = await readFile(path)
        await rm(path)
        if (content !== undefined) await writeFile(path, content)
        const changed = await listing(trial.base)
        expectRefused(await startAndWait(trial))
        expect(await listing(trial.base)).toEqual(changed)
        await writeFile(path, original)
      })
    await change('没有记录文件', join(trial.directory, 'trial.json'))
    await change('记录文件损坏', join(trial.directory, 'trial.json'), '{}')
    await change('没有标记文件', join(trial.vault, '.therss-trial'))
    await change('标记属于另一次试用', join(trial.vault, '.therss-trial'), 'other')
    expect(await listing(trial.base)).toEqual(before)
  })
})

test('指向其他目录的链接被拒绝，那个目录不变', async () => {
  await withPrepared(async (trial) => {
    const sentinel = join(trial.base, 'sentinel')
    await mkdir(sentinel)
    const path = join(sentinel, 'therss.sqlite')
    await writeRunningPromotion(path)
    for (const suffix of ['-wal', '-shm', '-journal']) await writeFile(`${path}${suffix}`, 'other')
    const before = await listing(sentinel)
    const refuse = async () => {
      expectRefused(await startAndWait(trial))
      expect(await listing(sentinel)).toEqual(before)
      expect(promotionStates(path)).toEqual(['running'])
    }

    for (const name of ['profile', 'stage'] as const)
      await test.step(name, async () => {
        const moved = join(trial.base, 'moved')
        await rename(trial[name], moved)
        await symlink(sentinel, trial[name])
        await refuse()
        await rm(trial[name])
        await rename(moved, trial[name])
      })
    for (const suffix of ['', '-wal', '-shm', '-journal'])
      await test.step(`therss.sqlite${suffix}`, async () => {
        const target = join(trial.profile, `therss.sqlite${suffix}`)
        await symlink(`${path}${suffix}`, target)
        await refuse()
        await rm(target)
      })
    await test.step('硬链接', async () => {
      await link(path, join(trial.profile, 'therss.sqlite'))
      await refuse()
      await rm(join(trial.profile, 'therss.sqlite'))
    })
  })
})

test('脚本创建的文件夹在启动前被真实文件夹替换或移走时，拒绝启动', async () => {
  await withPrepared(async (trial) => {
    const moved = join(trial.base, 'moved')
    for (const name of ['profile', 'vault', 'stage'] as const) {
      await rename(trial[name], moved)
      await test.step(`${name} 被替换`, async () => {
        await mkdir(trial[name], { mode: 0o700 })
        const database = join(trial[name], 'therss.sqlite')
        if (name === 'profile') await writeRunningPromotion(database)
        if (name === 'vault') await writeFile(join(trial.vault, '.therss-trial'), trial.id)
        const before = await listing(trial[name])
        expectRefused(await startAndWait(trial))
        expect(await listing(trial[name])).toEqual(before)
        if (name === 'profile') expect(promotionStates(database)).toEqual(['running'])
        await rm(trial[name], { recursive: true })
      })
      await test.step(`${name} 被移走`, async () => {
        expectRefused(await startAndWait(trial))
        // Electron itself makes a missing profile again, but no database is opened in it.
        expect(existsSync(join(trial[name], 'therss.sqlite'))).toBe(false)
        await rm(trial[name], { recursive: true, force: true })
      })
      await rename(moved, trial[name])
    }
    await test.step('旧记录没有文件夹身份', async () => {
      const path = join(trial.directory, 'trial.json')
      const { folderIdentities, ...record } = JSON.parse(await readFile(path, 'utf8')) as Record<
        string,
        unknown
      >
      expect(folderIdentities).toBeTruthy()
      await writeFile(path, JSON.stringify(record))
      const before = await listing(trial.base)
      expectRefused(await startAndWait(trial))
      expect(await listing(trial.base)).toEqual(before)
    })
  })
})

test('合法试用关闭后可以重新启动，数据仍在', async () => {
  await withPrepared(async (trial) => {
    const settings = (page: Page) => page.evaluate(() => window.therss!.getReaderConfig!())
    const first = await startTrial(trial)
    try {
      await expect
        .poll(() =>
          first.application.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((window) => window.getTitle())
          )
        )
        .toEqual(['TheRSS 试用'])
      expect(new URL(first.page.url()).search).toBe('?trial=1&lang=zh')
      const config = await settings(first.page)
      expect(config.settings.obsidian).toBe(true)
      await first.page.evaluate(
        (value) => window.therss!.saveReaderSettings!({ ...value, obsidian: false }),
        config.settings
      )
    } finally {
      await first.application.close()
    }
    const second = await startTrial(trial)
    try {
      expect((await settings(second.page)).settings.obsidian).toBe(false)
    } finally {
      await second.application.close()
    }
  })
})

test('RM3: THERSS_UI 不影响试用，只有新界面', async () => {
  for (const value of ['web', 'appkit', ''])
    await test.step(`THERSS_UI 为“${value}”`, async () => {
      await withPrepared(async (trial) => {
        const open = await startTrial({ ...trial, env: { ...trial.env, THERSS_UI: value } })
        try {
          expect(await open.application.evaluate(() => process.env.THERSS_UI)).toBe(value)
          expect(new URL(open.page.url()).search).toBe('?trial=1&lang=zh')
          await expectOnlyUnified(open.application)
        } finally {
          await open.application.close()
        }
      })
    })
})

test('SW3: 从源码启动没有标记时，THERSS_UI 为任何值都只显示说明页', async () => {
  await withPrepared(async (trial) => {
    const env = { ...trial.env }
    delete env.THERSS_TRIAL_FIXTURES
    delete env.THERSS_LLM_WIKI_PATH
    // `unified-library-migration.spec.ts` checks all of the notice.
    for (const ui of ['unified', 'web', 'appkit'])
      await test.step(ui, async () => {
        const profile = join(trial.base, ui)
        const application = await electron.launch({
          executablePath: electronExecutable(),
          args: [`--user-data-dir=${profile}`, REPOSITORY],
          env: { ...env, THERSS_UI: ui }
        })
        try {
          const page = await application.firstWindow()
          expect(
            await application.evaluate(({ shell }) => ({
              control: 'therssTrial' in globalThis,
              blocked: [globalThis.fetch, shell.openExternal].some((value) =>
                String(value).includes('countBlocked')
              )
            }))
          ).toEqual({ control: false, blocked: false })
          expect(new URL(page.url()).protocol).toBe('data:')
          expect(existsSync(join(profile, 'therss.sqlite'))).toBe(false)
          expect(existsSync(join(profile, 'Local Storage'))).toBe(false)
        } finally {
          await application.close()
        }
      })
  })
})

type Method = Exclude<keyof TheRSSApi, 'library' | 'unified'> | `unified.${UnifiedCall}`

/**
 * Calls one function of the preload interface; the page itself is not used. The names are checked,
 * so a method that is removed from the interface is an error here too.
 */
function call(page: Page, name: Method, ...args: readonly unknown[]): Promise<unknown> {
  return page.evaluate(
    async (request) => {
      type Calls = Record<string, (...values: unknown[]) => unknown>
      const api = window.therss as unknown as Calls & { readonly unified: Calls }
      const [first, second] = request.name.split('.')
      try {
        const method = second === undefined ? api[first!] : api.unified[second]
        return { value: await method!(...request.args) }
      } catch (error) {
        return { error: String(error) }
      }
    },
    { name, args }
  )
}
const NOT_IN_TRIAL = { error: expect.stringContaining('试用中不提供') }
async function search(page: Page, runId: string) {
  return page.evaluate(
    (id) =>
      window.therss!.searchDiscover(
        { intent: 'edge intelligence', sources: ['arxiv', 'github'], runner: 'model-provider' },
        id
      ),
    runId
  )
}

async function expectNothingBlocked(open: OpenTrial): Promise<void> {
  const blocked = await open.control('blocked')
  expect(Object.keys(blocked).length).toBeGreaterThan(0)
  expect(Object.values(blocked).every((count) => count === 0)).toBe(true)
}

test('每个替换的服务都不经过界面直接调用，系统调用全部为 0', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open

    await test.step('刷新来源、模型服务的设置和测试', async () => {
      expect(await call(page, 'refreshSourceContent', 'arxiv')).toEqual(NOT_IN_TRIAL)
      const input = {
        name: 'Other',
        protocol: 'openai-compatible',
        baseUrl: 'https://example.org',
        model: 'other',
        apiKey: 'fake-value'
      }
      expect(await call(page, 'unified.saveProvider', input)).toEqual({
        value: { status: 'refused', reason: 'trial', fields: [] }
      })
      expect(await call(page, 'unified.testProvider')).toEqual({
        value: { status: 'refused', reason: 'trial' }
      })
      expect(await call(page, 'unified.clearProviderKey')).toEqual({
        value: { status: 'not-saved' }
      })
      expect(await call(page, 'getModelProvider')).toMatchObject({
        value: { name: '模拟模型服务', hasCredential: false }
      })
    })

    await test.step('本机工具', async () => {
      expect(await call(page, 'getLocalAgentStatuses')).toMatchObject({
        value: [
          { runner: 'codex', available: true, label: expect.stringMatching(/^模拟/u) },
          { runner: 'claude', available: true, label: expect.stringMatching(/^模拟/u) }
        ]
      })
    })

    await test.step('选择和保存文件夹', async () => {
      for (const name of ['chooseLlmWikiVaultFolder', 'chooseReaderFolder'] as const)
        expect(await call(page, name)).toEqual({ value: { canceled: true, path: null } })
      expect(await call(page, 'unified.saveWikiPath', trial.base)).toEqual({
        value: { status: 'not-saved' }
      })
      const { settings } = await page.evaluate(() => window.therss!.getReaderConfig!())
      expect(
        await call(page, 'saveReaderSettings', { ...settings, root: trial.base })
      ).toMatchObject({ error: expect.stringContaining('试用') })
      expect(await call(page, 'unified.getWiki')).toMatchObject({
        value: {
          status: 'checked',
          diagnostics: { resolvedPath: trial.vault, status: 'ready' }
        }
      })
    })

    const first = await test.step('检索：GitHub 第一次失败，重试成功', async () => {
      const snapshot = await search(page, '6f1c1b5e-7a35-4e0e-9f1d-000000000001')
      expect(snapshot.items[0]).toMatchObject({
        externalId: '2601.00001v2',
        title: '【模拟】Sparse Memory Routing'
      })
      expect(snapshot.sourceOutcomes.github.status).toBe('failed')
      const retried = await page.evaluate(
        (id) =>
          window.therss!.retryDiscover(id, ['github'], '6f1c1b5e-7a35-4e0e-9f1d-000000000002'),
        snapshot.id
      )
      expect(retried.items.some(({ source }) => source === 'github')).toBe(true)
      expect(await open.control('calls')).toMatchObject({
        plan: 1,
        'source:arxiv': 1,
        'source:github': 2
      })
      return retried
    })
    const session = first.id
    const paper = first.items.find(({ source }) => source === 'arxiv')!
    const repository = first.items.find(({ source }) => source === 'github')!

    await test.step('分析：模型服务和本机工具', async () => {
      for (const runner of ['model-provider', 'codex', 'claude'])
        expect(await call(page, 'analyzeDiscoverResult', session, paper.id, runner)).toMatchObject({
          value: {
            providerName: expect.stringMatching(/^模拟/u),
            content: expect.stringMatching(/^【模拟分析】不是对论文的真实评价。/u)
          }
        })
    })

    await test.step('提升和采集：取消不写入，同意后写入试用知识库', async () => {
      const before = await listing(trial.vault)
      for (const [preview, confirm, item] of [
        ['previewLlmWikiPromotion', 'confirmLlmWikiPromotion', paper.id],
        ['previewLlmWikiInboxCapture', 'confirmLlmWikiInboxCapture', repository.id]
      ] as const) {
        const prepare = async () => {
          const result = (await call(page, preview, item, session)) as {
            value: { ready: boolean; previewId: string }
          }
          expect(result).toMatchObject({ value: { ready: true } })
          return result.value.previewId
        }
        const unchanged = await listing(trial.vault)
        await open.answerDialogs(0)
        expect(await call(page, confirm, await prepare())).toMatchObject({
          value: { status: 'skipped' }
        })
        expect(await listing(trial.vault)).toEqual(unchanged)
        await open.answerDialogs(1)
        expect(await call(page, confirm, await prepare())).toMatchObject({
          value: { status: 'completed' }
        })
      }
      await open.answerDialogs(0)
      expect(await listing(trial.vault)).not.toEqual(before)
      const dialogs = await open.dialogs()
      expect(dialogs).toHaveLength(4)
      for (const options of dialogs)
        expect(options).toMatchObject({ defaultId: 0, cancelId: 0, noLink: true })
      expect(dialogs.map(({ title, buttons }) => ({ title, buttons }))).toEqual(
        ['确认写入知识库', '确认写入知识库的 Inbox']
          .flatMap((title) => [title, title])
          .map((title) => ({ title, buttons: ['取消', '写入知识库'] }))
      )
      const calls = await open.control('calls')
      expect(calls).toMatchObject({ pdf: 2, 'inspect-pdf': 2, codex: 2 })
      expect(calls['codex-available']).toBeGreaterThan(0)
      expect(calls.lease).toBeGreaterThan(0)
    })

    await test.step('收录状态、打开笔记', async () => {
      expect(
        await call(page, 'getLlmWikiStatuses', { arxivIds: ['2601.00001'], refresh: true })
      ).toMatchObject({ value: { statuses: { '2601.00001': { status: 'recorded' } } } })
      expect(await call(page, 'openLlmWikiNote', '2601.00001')).toEqual({ value: { opened: true } })
    })

    await test.step('外部地址和分享', async () => {
      const opened = (await open.control('opened')).length
      await page.evaluate((url) => void window.open(url), ATTACK)
      await expect
        .poll(async () => (await open.control('opened')).slice(opened))
        .toEqual([{ type: 'https', host: 'example.org' }])
      const link = { title: 'Sparse Memory Routing', url: 'https://arxiv.org/abs/2601.00001' }
      expect(await call(page, 'shareLink', link)).toEqual({ value: { shown: true } })
      expect(await open.control('shared')).toEqual([link])
      const messages = (await open.dialogs()).filter(({ message }) =>
        message.includes('试用中不打开外部内容')
      )
      expect(messages.map(({ detail }) => detail)).toEqual(
        expect.arrayContaining([ATTACK, expect.stringContaining(link.url)])
      )
    })

    await expectNothingBlocked(open)
  })
})

test('每一类系统调用都被拦住并计数', async () => {
  await withTrial(async (open) => {
    const { application, page } = open
    for (const kind of ['fetch', 'child_process', 'shell', 'share-menu', 'safe-storage'])
      await test.step(kind, async () => {
        expect(await open.realCall(kind)).not.toBe('not blocked')
        expect((await open.control('blocked'))[kind]).toBe(1)
      })
    await test.step('没有现成调用者的类别', async () => {
      const messages = await application.evaluate(async ({ net }) => {
        const load = process.getBuiltinModule
        const attempts = [
          () => load('node:http').request('http://127.0.0.1:9/'),
          () => load('node:https').get('https://127.0.0.1:9/'),
          () => net.request('http://127.0.0.1:9/'),
          () => net.fetch('http://127.0.0.1:9/')
        ]
        const results: string[] = []
        for (const attempt of attempts)
          try {
            await attempt()
            results.push('not blocked')
          } catch (error) {
            results.push(String(error))
          }
        return results
      })
      expect(messages).toHaveLength(4)
      for (const message of messages) expect(message).toContain('试用中不允许系统调用')
      expect(await open.control('blocked')).toMatchObject({ http: 2, net: 2 })
    })
    await test.step('页面', async () => {
      // The policy of the page also refuses this, so a page without a policy asks here.
      await application.evaluate(async ({ BrowserWindow }) => {
        const window = new BrowserWindow({ show: false })
        await window.loadURL('http://127.0.0.1:9/').catch(() => undefined)
        window.destroy()
      })
      expect((await open.control('blocked')).page).toBe(1)
    })
    expect(page.isClosed()).toBe(false)
  })
})

test('预览之后替换知识库，写入被拒绝，文件不变', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    const snapshot = await search(page, '6f1c1b5e-7a35-4e0e-9f1d-000000000003')
    const paper = snapshot.items.find(({ source }) => source === 'arxiv')!
    const preview = (await call(page, 'previewLlmWikiPromotion', paper.id, snapshot.id)) as {
      value: { previewId: string }
    }
    const moved = join(trial.base, 'moved')
    const before = await listing(trial.vault)
    await rename(trial.vault, moved)
    await mkdir(trial.vault)
    await writeFile(join(trial.vault, 'keep.md'), 'other')
    const replacement = await listing(trial.vault)
    await open.answerDialogs(1)
    expect(await call(page, 'confirmLlmWikiPromotion', preview.value.previewId)).toMatchObject({
      value: { status: 'blocked' }
    })
    expect(await listing(moved)).toEqual(before)
    expect(await listing(trial.vault)).toEqual(replacement)
    // The other readers report the folder as unavailable; none falls back to another path.
    expect(await call(page, 'unified.getWiki')).toMatchObject({
      value: { status: 'checked', diagnostics: { status: 'unavailable' } }
    })
    await expectNothingBlocked(open)
  })
})

test('Reader 打开笔记时只记录，不离开应用', async () => {
  await withTrial(async (open) => {
    const { page } = open
    const daily = { date: '2026-12-20', arxivId: '2601.00001' }
    const opened = await page.evaluate(async (paper) => {
      const api = window.therss!
      const { settings } = await api.getReaderConfig!()
      await api.saveReaderSettings!({ ...settings, enabled: true, daily: true })
      const report = await api.readReaderReport!({ kind: 'daily', ...paper })
      return api.openReaderInObsidian!({
        kind: 'daily',
        ...paper,
        format: 'json',
        expectedScope: report.sourceScope!,
        expectedTarget: report.result!.noteToken!
      })
    }, daily)
    expect(opened).toEqual({ opened: true })
    expect((await open.control('opened')).map(({ type }) => type)).toEqual(['obsidian'])
    await expectNothingBlocked(open)
  })
})

test('试用不读取环境中的来源凭证', async () => {
  await withPrepared(async (trial) => {
    // The real reader of the credentials refuses a value of this length, so a search would fail.
    const value = 'x'.repeat(513)
    const open = await startTrial({
      ...trial,
      env: { ...trial.env, THERSS_GITHUB_TOKEN: value, THERSS_HUGGINGFACE_TOKEN: value }
    })
    try {
      const snapshot = await search(open.page, '6f1c1b5e-7a35-4e0e-9f1d-000000000004')
      expect(snapshot.sourceOutcomes.arxiv.status).toBe('healthy')
      expect(await call(open.page, 'refreshSourceContent', 'github')).toEqual(NOT_IN_TRIAL)
      await expectNothingBlocked(open)
    } finally {
      await open.application.close()
    }
  })
})
