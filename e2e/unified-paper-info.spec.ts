import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type {
  LibraryApi,
  LibraryEntry,
  LibraryListRequest,
  LibraryPage,
  LibrarySearch,
  Reply,
  WorkKey,
  WorkRecord
} from '../src/shared/library'
import { TRIAL_LIBRARY } from '../src/main/trial/libraryFacts'
import {
  startTrial,
  withPrepared,
  type OpenTrial,
  type PreparedTrial
} from './support/unifiedTrial'

/**
 * The search, the lookup and the first library of a trial, through the real preload API and the
 * real main process. The pages for them come with later steps.
 */
const KEY = `arxiv:${TRIAL_LIBRARY.untitled}` as WorkKey

function call<Name extends keyof LibraryApi>(
  page: Page,
  name: Name,
  ...args: Parameters<LibraryApi[Name]>
): ReturnType<LibraryApi[Name]> {
  return page.evaluate(
    async (request) => {
      const { library } = window.therss as unknown as {
        library: Record<string, (...values: unknown[]) => unknown>
      }
      return library[request.name]!(...request.args)
    },
    { name, args: args as unknown[] }
  ) as ReturnType<LibraryApi[Name]>
}
const valueOf = <T>({ status, value }: Reply<T>): T => {
  if (status.phase !== 'ready' || value === null)
    throw new Error(`Not ready: ${JSON.stringify(status)}`)
  return value
}
const workOf = async (page: Page, key: WorkKey): Promise<WorkRecord> =>
  valueOf(await call(page, 'work', key))
const listOf = async (
  page: Page,
  view: 'saved' | 'queued' | 'dismissed'
): Promise<{ entries: LibraryEntry[]; total: number }> => {
  const entries: LibraryEntry[] = []
  let cursor: string | null = null
  for (;;) {
    const request: LibraryListRequest = { view, type: 'all', wiki: 'all', cursor }
    const list: LibraryPage | 'expired' = valueOf(await call(page, 'list', request))
    if (list === 'expired') throw new Error('The list is out of date')
    entries.push(...list.entries)
    cursor = list.next
    if (!cursor) return { entries, total: list.total }
  }
}
const searchFor = async (page: Page, query: string): Promise<LibrarySearch> =>
  valueOf(await call(page, 'search', query, 'all'))

const backupsOf = async (trial: PreparedTrial): Promise<string[]> =>
  (await readdir(join(trial.profile, 'backups'))).filter((name) => name.endsWith('.sqlite'))

async function run(trial: PreparedTrial, check: (open: OpenTrial) => Promise<void>): Promise<void> {
  const open = await startTrial(trial)
  try {
    await check(open)
    // Nothing tried to reach the network or another program.
    expect(Object.values(await open.control('blocked')).filter((count) => count > 0)).toEqual([])
  } finally {
    await open.application.close()
  }
}

test('L3：没有标题的论文只在请求后查询，失败一次，重试后有标题和取得时间，重启后相同', async () => {
  await withPrepared(async (trial) => {
    let stored: WorkRecord | undefined
    await run(trial, async ({ page, control }) => {
      const before = await workOf(page, KEY)
      expect(before).toMatchObject({ entry: { title: null, state: { marks: { saved: true } } } })
      expect(before.versions).toEqual([])
      expect(await control('calls')).not.toHaveProperty('paper-info')

      expect(valueOf(await call(page, 'fetchPaperInfo', KEY))).toBe('failed')
      expect(await workOf(page, KEY)).toEqual(before)
      const started = Date.now()
      // Two presses are one request.
      await control('pause', 'paper-info')
      const presses = Promise.all([
        call(page, 'fetchPaperInfo', KEY),
        call(page, 'fetchPaperInfo', KEY)
      ])
      await expect.poll(() => control('waiting', 'paper-info')).toBe(1)
      await control('release', 'paper-info')
      expect((await presses).map(valueOf)).toEqual(['done', 'done'])
      expect(await control('calls')).toMatchObject({ 'paper-info': 2 })

      stored = await workOf(page, KEY)
      expect(stored).toMatchObject({
        entry: {
          title: { text: `【模拟】Looked-Up Paper ${TRIAL_LIBRARY.untitled}`, from: 'item' },
          state: {
            marks: { saved: true, queued: false, read: false, dismissed: false },
            analysisCount: 0
          }
        },
        versions: [{ about: false, saved: false }]
      })
      expect(Date.parse(stored.versions[0]!.obtainedAt)).toBeGreaterThanOrEqual(started)
      // It is here now, so another request asks nothing.
      expect(valueOf(await call(page, 'fetchPaperInfo', KEY))).toBe('done')
      expect(await control('calls')).toMatchObject({ 'paper-info': 2 })
    })
    await run(trial, async ({ page, control }) => {
      expect(await workOf(page, KEY)).toEqual(stored)
      const other = 'arxiv:2602.09099' as WorkKey
      for (const status of ['missing', 'limited'] as const) {
        await control('answer', 'paper-info', { value: { status } })
        expect(valueOf(await call(page, 'fetchPaperInfo', other))).toBe(status)
      }
      expect(await workOf(page, KEY)).toEqual(stored)
    })
  })
})

test('试用的资料库经过真实的备份和迁移：150 件收藏、旧项目、已忽略和空的待读', async () => {
  await withPrepared(async (trial) => {
    await run(trial, async ({ page }) => {
      const saved = await listOf(page, 'saved')
      expect(saved.total).toBe(TRIAL_LIBRARY.saved)
      expect(new Set(saved.entries.map(({ state }) => state.key)).size).toBe(TRIAL_LIBRARY.saved)
      expect((await listOf(page, 'queued')).total).toBe(0)
      expect((await listOf(page, 'dismissed')).total).toBe(2)
      expect(valueOf(await call(page, 'projects'))).toMatchObject([
        { name: TRIAL_LIBRARY.project, count: 4 }
      ])
      const both = await workOf(page, `arxiv:${TRIAL_LIBRARY.versions}` as WorkKey)
      expect(both.versions).toHaveLength(2)
      expect(both.analyses).toHaveLength(1)
      const key = `arxiv:${TRIAL_LIBRARY.notes}` as WorkKey
      expect((await workOf(page, key)).notes).toHaveLength(23)
      const queue = {
        kind: 'mark',
        key,
        origin: { kind: 'work' },
        mark: 'queued',
        value: true,
        by: 'user'
      } as const
      expect(valueOf(await call(page, 'change', queue)).result).toBe('done')
    })
    expect(await backupsOf(trial)).toHaveLength(1)
    // The second start writes no data again.
    await run(trial, async ({ page }) => {
      expect((await listOf(page, 'saved')).total).toBe(TRIAL_LIBRARY.saved)
      expect((await listOf(page, 'queued')).entries.map(({ arxivId }) => arxivId)).toEqual([
        TRIAL_LIBRARY.notes
      ])
    })
    expect(await backupsOf(trial)).toHaveLength(1)
  })
})

test('搜索找到日报、收藏、摘记、项目和分析；损坏的一期使索引显示失败，关闭报告后清除', async () => {
  await withPrepared(async (trial) => {
    await run(trial, async ({ page }) => {
      const stateOf = async () => (await searchFor(page, 'Quantized')).index.state
      await expect.poll(stateOf).toBe('none')
      const setReader = (enabled: boolean) =>
        page.evaluate(async (value) => {
          const { settings } = await window.therss!.getReaderConfig!()
          await window.therss!.saveReaderSettings!({ ...settings, enabled: value })
        }, enabled)
      await setReader(true)
      // The synthetic edition of 2026-12-19 is damaged on purpose.
      await expect
        .poll(async () => (await searchFor(page, 'Quantized Attention')).index)
        .toEqual({ state: 'failed', done: 7, total: 8 })
      const { groups } = await searchFor(page, 'Quantized Attention')
      expect(groups).toMatchObject([
        {
          group: 'daily',
          hits: [{ kind: 'work', origin: { kind: 'report', date: '2026-12-20' } }]
        }
      ])
      const hit = groups[0]?.hits[0]
      if (hit?.kind !== 'work') throw new Error('Expected a work')
      const save = {
        kind: 'mark',
        key: hit.entry.state.key,
        origin: hit.origin,
        mark: 'saved',
        value: true,
        by: 'user'
      } as const
      expect(valueOf(await call(page, 'change', save)).result).toBe('done')
      const names = async (query: string) =>
        (await searchFor(page, query)).groups.map(({ group }) => group)
      expect(await names('摘记')).toEqual(['notes'])
      expect(await names('边缘推理')).toEqual(['projects'])
      expect(await names('模拟分析')).toEqual(['analyses'])
      expect((await searchFor(page, 'for Small Devices')).groups).toMatchObject([
        { group: 'saved', more: true }
      ])
      expect((await call(page, 'retryIndex')).status.phase).toBe('ready')
      await expect.poll(stateOf).toBe('failed')

      await setReader(false)
      await expect.poll(stateOf).toBe('none')
      // Its title was kept when the reports were deleted.
      expect((await searchFor(page, 'Quantized Attention')).groups).toMatchObject([
        {
          group: 'saved',
          hits: [{ entry: { title: { from: { report: 'daily', date: '2026-12-20' } } } }]
        }
      ])
    })
  })
})
