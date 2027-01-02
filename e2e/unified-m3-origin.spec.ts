import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  addNotes,
  arxivKey,
  changeLibrary,
  libraryMarks,
  libraryNotes,
  readDatabase,
  reportOrigin
} from './support/unifiedLibrary'
import type { SharedReaderSource } from '../src/renderer/src/unified/app/readerSource'
import { launchDesktop, loadedWindow, readyForKeys } from './support/unifiedApp'
import { menuCommand } from './support/unifiedMenu'
import { withServices } from './support/unifiedParts'
import { unified, withReading } from './support/unifiedReading'
import { addVersions } from './support/unifiedRows'
import { startTrial, withPrepared, withTrial, type OpenTrial } from './support/unifiedTrial'
import { addVersionsToProfile } from './support/unifiedVersions'
import {
  button,
  changeDatabase,
  entryOf,
  gateOf,
  openMore,
  openPage,
  PAPER,
  search
} from './support/unifiedWiki'

/**
 * What is shown and where a write goes are two things. Each test presses the button of the user and
 * reads the database file: the marks of the work, the stored versions and the rows of the reader.
 * Contract: M3_CONTRACT.md, sections 4.5, 8 and 9.5.
 */

const ONE = { id: '2601.00001', title: 'Sparse Memory Routing' }
const TWO = { id: '2601.00002', title: 'Quantized Attention' }
const NOTE = 'An invented note for the search'
const PROJECT = 'Origins'
const WORK = { kind: 'work' } as const

const readerOf = (page: Page) => unified(page).reader
const heading = (page: Page) => readerOf(page).getByRole('heading', { level: 1 })
const workRow = (page: Page, id: string) =>
  page.locator('.tr-surface:not([hidden])').locator(`[data-work="${arxivKey(id)}"]`)

/** Where the paper is saved: the numbers of its saved versions, and “Reader” for its old row. */
const places = ({ trial: { profile } }: { trial: { profile: string } }, id: string) =>
  readDatabase(profile, (database) => {
    const versions = database
      .prepare(
        `SELECT external_id FROM discovery_item
         WHERE external_id LIKE ? AND triage_state = 'saved' ORDER BY external_id`
      )
      .pluck()
      .all(`${id}%`) as string[]
    const rows = database
      .prepare('SELECT count(*) FROM reader_paper_state WHERE arxiv_id = ? AND bookmarked = 1')
      .pluck()
      .get(id) as number
    return [...versions.map((name) => name.slice(id.length)), ...Array<string>(rows).fill('Reader')]
  })
const isSaved = ({ trial: { profile } }: OpenTrial, id: string) =>
  libraryMarks(profile, arxivKey(id)).saved

async function chooseReports(page: Page): Promise<void> {
  await button(page, '使用这个文件夹').click()
  await expect(unified(page).title).toHaveText('12月20日')
}

/** Opens the first hit of one scope with the keyboard. */
async function openHit(page: Page, words: string, scope: string, says = words): Promise<void> {
  await readyForKeys(page)
  await page.keyboard.press('Meta+k')
  await page.keyboard.type(words)
  await page.getByRole('group', { name: '搜索范围' }).getByRole('button', { name: scope }).click()
  await expect(page.locator('[role="option"][aria-selected="true"]')).toContainText(says)
  await page.keyboard.press('Enter')
}
const openTab = (reader: Locator, name: string) =>
  reader.getByRole('tab', { name: new RegExp(`^${name}`, 'u') }).click()

/** Presses “收藏”, reads the places, and takes it back, which must restore both of them. */
async function savedPlaces(open: OpenTrial, id: string): Promise<readonly string[]> {
  const { page } = open
  const reader = readerOf(page)
  expect(places(open, id)).toEqual([])
  await button(reader, '收藏').click()
  await expect.poll(() => isSaved(open, id)).toBe(true)
  const found = places(open, id)
  await button(page.getByRole('status'), '撤销').click()
  await expect.poll(() => isSaved(open, id)).toBe(false)
  expect(places(open, id)).toEqual([])
  await expect(button(reader, '收藏')).toBeEnabled()
  return found
}

/**
 * The same paper from every page. It has the versions v1 and v3; the search on “发现” found v2. It is
 * in the daily and in the weekly report. v3 is the version that stands for the work.
 */
const ENTRANCES: readonly {
  readonly from: string
  readonly to: readonly string[]
  readonly open: (page: Page) => Promise<void>
}[] = [
  {
    from: '今日',
    to: ['Reader'],
    open: async (page) => {
      await openPage(page, '今日')
      await unified(page).row(ONE.title).click()
    }
  },
  {
    from: '周报',
    to: ['Reader'],
    open: async (page) => {
      await openPage(page, '周报')
      await unified(page).row(ONE.title).click()
    }
  },
  {
    from: '发现',
    to: ['v2'],
    open: async (page) => {
      await openPage(page, '发现')
      await page.locator('[data-result]').filter({ hasText: PAPER.title }).click()
    }
  },
  { from: '资料库', to: ['v3'], open: (page) => openFromLibrary(page) },
  {
    from: '资料库，再选 v1',
    to: ['v1'],
    open: async (page) => {
      await openFromLibrary(page)
      await button(readerOf(page), 'v1').click()
      await expect(heading(page)).toHaveText(`${ONE.title} v1`)
    }
  },
  { from: '项目', to: ['v3'], open: (page) => openFromProject(page, ONE.id) },
  {
    from: '关联',
    to: ['v3'],
    open: async (page) => {
      await openFromProject(page, TWO.id)
      await expect(heading(page)).toHaveText(TWO.title)
      await openTab(readerOf(page), '关联')
      await readerOf(page)
        .getByRole('list', { name: '关联' })
        .getByRole('button', { name: new RegExp(`^打开.*${ONE.title}`, 'u') })
        .first()
        .click()
      await openTab(readerOf(page), '阅读')
    }
  },
  {
    from: '搜索，日报论文',
    to: ['v3'],
    open: (page) => openHit(page, ONE.title, '日报论文')
  },
  {
    from: '搜索，检索结果',
    to: ['v2'],
    open: (page) => openHit(page, PAPER.title, '检索结果')
  },
  {
    from: '搜索，摘记',
    to: ['v3'],
    open: async (page) => {
      await openHit(page, NOTE, '摘记')
      await openTab(readerOf(page), '阅读')
    }
  }
]
async function openFromLibrary(page: Page): Promise<void> {
  await openPage(page, '资料库')
  await page.getByRole('tab', { name: '待读', exact: true }).click()
  await workRow(page, ONE.id).click()
}
async function openFromProject(page: Page, id: string): Promise<void> {
  await button(unified(page).navigation, PROJECT).click()
  await workRow(page, id).click()
}

test('同一篇论文从每个入口收藏，各写到哪一个位置；撤销恢复新旧两处', async () => {
  test.setTimeout(120_000)
  await withTrial(async (open) => {
    const { page } = open
    await chooseReports(page)
    addVersions(open, ONE.id, ONE.title, ['v1', 'v3'])
    await search(open)
    const key = arxivKey(ONE.id)
    const projectId = randomUUID()
    const first = { key, origin: WORK }
    await changeLibrary(page, { kind: 'create-project', projectId, name: PROJECT, first })
    await openPage(page, '今日')
    await unified(page).row(TWO.title).click()
    await button(readerOf(page), '加入待读').click()
    await expect.poll(() => libraryMarks(open.trial.profile, arxivKey(TWO.id)).queued).toBe(true)
    const second = { kind: 'member', key: arxivKey(TWO.id), origin: WORK } as const
    await changeLibrary(page, { ...second, projectId, value: true })
    await changeLibrary(page, {
      ...{ kind: 'mark', key, origin: WORK },
      ...{ mark: 'queued', value: true, by: 'user' }
    })
    await addNotes(page, ONE.id, [NOTE], WORK)
    // The page did not see these writes.
    await page.reload()
    await expect(unified(page).title).toHaveText('12月20日')

    const found: Record<string, readonly string[]> = {}
    for (const { from, open: enter } of ENTRANCES) {
      await test.step(from, async () => {
        await enter(page)
        await expect(heading(page)).toContainText(ONE.title)
        await expect(button(readerOf(page), '收藏')).toBeEnabled()
        found[from] = await savedPlaces(open, ONE.id)
        // Behind a paper of “关联” the first one is still open.
        await expect(async () => {
          await page.keyboard.press('Escape')
          await expect(readerOf(page)).toHaveCount(0, { timeout: 500 })
        }).toPass()
      })
    }
    expect(found).toEqual(Object.fromEntries(ENTRANCES.map(({ from, to }) => [from, to])))
  })
})

test('R1：日报命中写到主进程返回的来源：日报、作品、条目；撤销恢复新旧两处', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    await chooseReports(page)
    const key = arxivKey(TWO.id)
    const originOf = () =>
      page.evaluate(async (query) => {
        const { value } = await window.therss!.library!.search(query, 'daily')
        const hit = value?.groups[0]?.hits[0]
        return hit?.kind === 'work' ? hit.origin.kind : null
      }, TWO.title)
    const change = await gateOf(open, 'library.change')
    const saved = async () => {
      const calls = (await change.calls()) as { mark?: string; origin: { kind: string } }[][]
      return calls.flatMap(([sent]) => (sent!.mark === 'saved' ? [sent!.origin.kind] : []))
    }
    const viaSearch = async () => {
      await openHit(page, TWO.title, '日报论文')
      await expect(heading(page)).toHaveText(TWO.title)
      const result = await savedPlaces(open, TWO.id)
      await page.keyboard.press('Escape')
      return result
    }
    // Only the daily report has the paper.
    await expect.poll(originOf).toBe('report')
    expect(await viaSearch()).toEqual(['Reader'])
    // Now it is a work without any version.
    expect(await originOf()).toBe('work')
    expect(await viaSearch()).toEqual(['Reader'])
    // Meanwhile a refresh has stored a version. The reader still shows the daily report.
    addVersions(open, TWO.id, TWO.title, ['v3'])
    expect(await originOf()).toBe('item')
    expect(await viaSearch()).toEqual(['v3'])
    expect(await saved()).toEqual(['report', 'work', 'item'])
    expect(libraryMarks(trial.profile, key).read).toBe(true)
  })
})

test('从同一期日报的关联打开只在日报中的论文：第一次写入用这一期，收藏留在新旧两处', async () => {
  await withReading(async ({ application, page, profile }) => {
    const open = { application, page, trial: { profile } } as unknown as OpenTrial
    const key = arxivKey(ONE.id)
    await openHit(page, ONE.title, '日报论文')
    await expect.poll(() => libraryMarks(profile, key).read).toBe(true)
    await openTab(readerOf(page), '关联')
    await readerOf(page)
      .getByRole('list', { name: '关联' })
      .getByRole('button', { name: new RegExp(`^打开.*${TWO.title}`, 'u') })
      .first()
      .click()
    await expect(heading(page)).toHaveText(TWO.title)
    await expect.poll(() => libraryMarks(profile, arxivKey(TWO.id)).read).toBe(true)
    expect(await savedPlaces(open, TWO.id)).toEqual(['Reader'])
  })
})

/** The scopes of the old rows of a paper, each with its bookmark. */
const readerRows = (profile: string, id: string) =>
  readDatabase(
    profile,
    (database) =>
      database
        .prepare('SELECT scope, bookmarked FROM reader_paper_state WHERE arxiv_id = ?')
        .all(id) as { readonly scope: string; readonly bookmarked: number }[]
  )

const saveFolder = (page: Page, folder: string) =>
  page.evaluate(async (root) => {
    const { settings } = await window.therss!.getReaderConfig!()
    await window.therss!.saveReaderSettings!({ ...settings, root, enabled: true })
  }, folder)

/** Two report folders, and no folder from the environment, which nothing can replace. */
const withFolders = (
  run: (folders: {
    readonly open: OpenTrial
    readonly profile: string
    /** Saves the folder with the service of the page and returns its scope. */
    readonly use: (folder: 'A' | 'B') => Promise<string>
    /** Saves the second folder, and the page does not hear of it. */
    readonly moveUnseen: () => Promise<void>
  }) => Promise<void>
) =>
  withReading(
    async ({ application: first, profile, rootA, rootB }) => {
      await first.close()
      const application = await launchDesktop(profile, 'unified')
      try {
        const page = await loadedWindow(application)
        await saveFolder(page, rootA)
        await withServices(page)
        const use = (folder: 'A' | 'B') =>
          page.evaluate(
            async (root) => {
              const source = window.unifiedServices!.source as SharedReaderSource
              await source.save({ root })
              return (await window.therss!.getReaderConfig!()).sourceScope!
            },
            folder === 'A' ? rootA : rootB
          )
        const open = { application, page, trial: { profile } } as unknown as OpenTrial
        const moveUnseen = () => saveFolder(page, rootB)
        await run({ open, profile, use, moveUnseen })
      } finally {
        await application.close()
      }
    },
    { confirm: false }
  )
const scopeOf = (page: Page) =>
  page.evaluate(async () => (await window.therss!.getReaderConfig!()).sourceScope!)
const findsDaily = (page: Page, title: string) =>
  expect
    .poll(() =>
      page.evaluate(async (query) => {
        const { value } = await window.therss!.library!.search(query, 'daily')
        return value?.groups.length
      }, title)
    )
    .toBe(1)
/** Only the second folder has a paper of this number with this title. */
const IN_B = `${ONE.title} (Source B)`

const MOVES: readonly {
  readonly name: string
  readonly id: string
  readonly title: string
  readonly moves: readonly ('A' | 'B')[]
  readonly shows: string | null
  readonly origin: 'work' | 'report'
}[] = [
  {
    ...{ name: 'A→B，B 也有这篇', ...ONE, moves: ['B'], shows: IN_B },
    origin: 'work'
  },
  {
    ...{ name: 'A→B，B 没有这篇', ...TWO, moves: ['B'], shows: null },
    origin: 'work'
  },
  {
    ...{ name: 'A→B→A', ...ONE, moves: ['B', 'A'], shows: ONE.title },
    origin: 'report'
  }
]
for (const { name, id, title, moves, shows, origin } of MOVES)
  test(`N1：日报命中打开后切换来源，${name}：收藏只写到 ${origin}`, async () => {
    await withFolders(async ({ open, profile, use }) => {
      const { page } = open
      const reader = readerOf(page)
      const home = await scopeOf(page)
      await findsDaily(page, title)
      await openHit(page, title, '日报论文')
      await expect(heading(page)).toHaveText(title)
      await expect.poll(() => libraryMarks(profile, arxivKey(id)).read).toBe(true)
      const before = [{ scope: home, bookmarked: 0 }]
      expect(readerRows(profile, id)).toEqual(before)

      let now = home
      for (const folder of moves) {
        const next = await use(folder)
        expect(next).not.toBe(now)
        now = next
        // The index of the reports begins again for each folder, and the reader does not wait.
        await findsDaily(page, folder === 'A' ? ONE.title : IN_B)
        await page.evaluate((key) => window.unifiedServices!.records.read(key), arxivKey(id))
        const again = button(reader, '重试')
        if (shows === null) await expect(again).toHaveCount(0)
        else if (await again.isVisible()) await again.click()
        await expect(reader).toContainText(folder === 'A' ? ONE.title : (shows ?? title))
      }
      expect(await scopeOf(page)).toBe(now)
      expect(now === home).toBe(origin === 'report')
      if (shows === null) await expect(reader).toContainText('本机没有保存这篇的摘要。')
      else await expect(heading(page)).toHaveText(shows)

      const change = await gateOf(open, 'library.change')
      await button(reader, '收藏').click()
      await expect.poll(() => libraryMarks(profile, arxivKey(id)).saved).toBe(true)
      expect(await change.calls()).toMatchObject([[{ mark: 'saved', origin: { kind: origin } }]])
      // Nothing appears for the other folder.
      const saved = origin === 'report' ? 1 : 0
      expect(readerRows(profile, id)).toEqual([{ scope: home, bookmarked: saved }])
      await button(page.getByRole('status'), '撤销').click()
      await expect.poll(() => libraryMarks(profile, arxivKey(id)).saved).toBe(false)
      expect(readerRows(profile, id)).toEqual(before)
    })
  })

test('R1：页面还不知道来源已经切换时，日报命中的旧凭据不能写入，两处都没有记录', async () => {
  await withFolders(async ({ open, profile, use, moveUnseen }) => {
    const { page } = open
    const [home, other] = [await scopeOf(page), await use('B')]
    expect(await use('A')).toBe(home)
    await findsDaily(page, TWO.title)
    await openHit(page, TWO.title, '日报论文')
    await expect(button(readerOf(page), '收藏')).toBeEnabled()
    await expect.poll(() => libraryMarks(profile, arxivKey(TWO.id)).read).toBe(true)
    const before = readerRows(profile, TWO.id)
    // The main process alone changes, like just before its message arrives.
    const change = await gateOf(open, 'library.change')
    await moveUnseen()
    expect(await scopeOf(page)).toBe(other)
    await button(readerOf(page), '收藏').click()
    await expect(page.getByRole('status').getByText(/没有保存/u)).toBeVisible()
    expect(await change.calls()).toMatchObject([[{ origin: { kind: 'report' } }]])
    expect(libraryMarks(profile, arxivKey(TWO.id)).saved).toBe(false)
    expect(readerRows(profile, TWO.id)).toEqual(before)
  })
})

test('N2：加入待读又移出的纯日报论文，再从日报搜索打开：写到作品，不新增旧记录', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    const { profile } = trial
    await chooseReports(page)
    const key = arxivKey(TWO.id)
    const origin = await reportOrigin(page, TWO.id)
    for (const value of [true, false])
      await changeLibrary(page, { kind: 'mark', key, origin, mark: 'queued', value, by: 'user' })
    const originOf = () =>
      page.evaluate(async (query) => {
        const { value } = await window.therss!.library!.search(query, 'daily')
        const hit = value?.groups[0]?.hits[0]
        return hit?.kind === 'work' ? [hit.origin, hit.entry.state.isStored] : null
      }, TWO.title)
    await expect.poll(originOf).toEqual([WORK, true])
    expect(readerRows(profile, TWO.id)).toEqual([])
    const change = await gateOf(open, 'library.change')
    await openHit(page, TWO.title, '日报论文')
    await expect(heading(page)).toHaveText(TWO.title)
    await expect.poll(() => libraryMarks(profile, key).read).toBe(true)
    await button(readerOf(page), '收藏').click()
    await expect.poll(() => libraryMarks(profile, key).saved).toBe(true)
    await button(page.getByRole('status'), '撤销').click()
    await expect.poll(() => libraryMarks(profile, key).saved).toBe(false)
    expect(await change.calls()).toMatchObject([
      [{ mark: 'read', by: 'opening', origin: WORK }],
      [{ mark: 'saved', origin: WORK }]
    ])
    expect(readerRows(profile, TWO.id)).toEqual([])
  })
})

for (const from of ['资料库', '项目'] as const)
  test(`N3：${from}的行直接执行“分析”不算已读，转到“阅读”后只写一次`, async () => {
    await withTrial(async (open) => {
      const { page, trial, application } = open
      await chooseReports(page)
      addVersions(open, ONE.id, ONE.title, ['v1'])
      const key = arxivKey(ONE.id)
      const [projectId, first] = [randomUUID(), { key, origin: WORK }]
      await changeLibrary(page, { kind: 'create-project', projectId, name: PROJECT, first })
      const queued = { mark: 'queued', value: true, by: 'user' } as const
      await changeLibrary(page, { kind: 'mark', ...first, ...queued })
      await page.reload()
      if (from === '资料库') {
        await openPage(page, '资料库')
        await page.getByRole('tab', { name: '待读', exact: true }).click()
      } else await button(unified(page).navigation, PROJECT).click()
      await workRow(page, ONE.id).focus()
      const change = await gateOf(open, 'library.change')
      const read = () => libraryMarks(trial.profile, key).read
      const reader = readerOf(page)
      await menuCommand(application, '分析')
      await expect(reader.getByRole('tab', { name: '分析' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(heading(page)).toContainText(ONE.title)
      await expect(button(reader, '收藏')).toBeEnabled()
      await page.waitForTimeout(500)
      expect(read()).toBe(false)
      expect(await change.calls()).toEqual([])

      await openTab(reader, '阅读')
      await expect.poll(read).toBe(true)
      await entryOf(await openMore(page), '标为未读').click()
      await expect.poll(read).toBe(false)
      await openTab(reader, '分析')
      await openTab(reader, '阅读')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForTimeout(500)
      expect(read()).toBe(false)
      expect(await change.calls()).toMatchObject([
        [{ mark: 'read', value: true, by: 'opening' }],
        [{ mark: 'read', value: false, by: 'user' }]
      ])
    })
  })

/** The library of a trial with two versions of one paper, v2 saved. */
const withVersions = (run: (open: OpenTrial) => Promise<void>) =>
  withPrepared(async (trial) => {
    const first = await startTrial(trial)
    await first.page.evaluate(() => window.therss!.library!.projects())
    await first.application.close()
    addVersionsToProfile(trial.profile)
    const open = await startTrial(trial)
    try {
      await run(open)
    } finally {
      await open.application.close()
    }
  })
const VERSIONS = '2612.00001'

for (const place of ['阅读区', '列表的行'])
  test(`R2：阅读区打开时加入 v3，再从${place}收藏：保存 v3，不是看到的 v2`, async () => {
    await withVersions(async (open) => {
      const { page } = open
      const key = arxivKey(VERSIONS)
      const mark = { kind: 'mark', key, origin: WORK, by: 'user' } as const
      await changeLibrary(page, { ...mark, mark: 'queued', value: true })
      await openPage(page, '资料库')
      await page.getByRole('tab', { name: '待读', exact: true }).click()
      await workRow(page, VERSIONS).click()
      await expect(heading(page)).toHaveText('Beta Method')
      await button(readerOf(page), '取消收藏').click()
      await expect.poll(() => places(open, VERSIONS)).toEqual([])
      if (place !== '阅读区') await page.keyboard.press('Escape')
      addVersions(open, VERSIONS, 'Gamma Method', ['v3'])
      const row = page
        .locator('.tr-surface:not([hidden]) li')
        .filter({ has: page.locator(`[data-work="${key}"]`) })
      await button(place === '阅读区' ? readerOf(page) : row, '收藏').click()
      await expect.poll(() => places(open, VERSIONS)).toEqual(['v3'])
      expect(isSaved(open, VERSIONS)).toBe(true)
      if (place === '阅读区') await expect(heading(page)).toHaveText('Gamma Method v3')
    })
  })

test('R3：从搜索打开检索到的论文即为已读，只有一次；代码项目没有已读', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    await search(open)
    const marks = () => libraryMarks(trial.profile, arxivKey(ONE.id))
    const change = await gateOf(open, 'library.change')
    await openHit(page, PAPER.title, '检索结果')
    await expect(heading(page)).toHaveText(PAPER.title)
    await expect.poll(marks).toMatchObject({ read: true, saved: false })
    expect(await change.calls()).toMatchObject([
      [{ mark: 'read', by: 'opening', origin: { kind: 'session', itemId: PAPER.id } }]
    ])
    await entryOf(await openMore(page), '标为未读').click()
    await expect.poll(() => marks().read).toBe(false)
    // Neither another tab nor another reading of the marks makes it read again.
    await openTab(readerOf(page), '摘记')
    await openTab(readerOf(page), '阅读')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(500)
    expect(marks().read).toBe(false)
    expect(await change.calls()).toHaveLength(2)
    await page.keyboard.press('Escape')

    await openHit(page, 'edge-routing', '检索结果')
    await expect(heading(page)).toContainText('trial-example/edge-routing')
    await expect(button(readerOf(page), '收藏')).toBeEnabled()
    await page.waitForTimeout(500)
    expect(await change.calls()).toHaveLength(2)
  })
})

test('R3：只看分析不算已读，转到“阅读”后才算', async () => {
  await withVersions(async (open) => {
    const { page, trial } = open
    const read = () => libraryMarks(trial.profile, arxivKey(VERSIONS)).read
    await openHit(page, 'invented finding', '分析', 'Alpha Method')
    await expect(heading(page)).toHaveText('Alpha Method')
    await expect(button(readerOf(page), '取消收藏')).toBeEnabled()
    await page.waitForTimeout(500)
    expect(read()).toBe(false)
    await openTab(readerOf(page), '阅读')
    await expect(readerOf(page)).toContainText('Synthetic.')
    await expect.poll(read).toBe(true)
  })
})

test('R4：第一次读取失败时摘记标签仍可用：说明、草稿和重试都在，成功后保存一次', async () => {
  await withVersions(async (open) => {
    const { page, trial } = open
    const key = arxivKey(VERSIONS)
    await addNotes(page, VERSIONS, ['Stored before'], WORK)
    const work = await gateOf(open, 'library.work')
    await work.set('refuse')
    await openHit(page, 'alpha method', '收藏', 'Alpha Method')
    const reader = readerOf(page)
    await expect(button(reader, '重试')).toBeVisible()
    await openTab(reader, '摘记')
    const field = reader.getByRole('textbox', { name: '摘记', exact: true })
    await field.fill('Written while nothing could be read')
    const panel = reader.getByRole('tabpanel')
    await expect(button(panel, '重试')).toBeVisible()
    await expect(button(panel, '保存')).toBeDisabled()
    // Nothing of the version can be changed before it was read.
    await expect(reader.getByRole('button', { name: /收藏|加入/u })).toHaveCount(0)
    expect(libraryMarks(trial.profile, key).read).toBe(false)

    const change = await gateOf(open, 'library.change')
    await work.set('open')
    await button(panel, '重试').click()
    await expect(panel).toContainText('Stored before')
    await expect(field).toHaveValue('Written while nothing could be read')
    await button(panel, '保存').click()
    const texts = () => libraryNotes(trial.profile, key).map(({ text }) => text)
    await expect.poll(texts).toEqual(['Stored before', 'Written while nothing could be read'])
    const calls = (await change.calls()) as { kind: string }[][]
    // The good answer has confirmed the version that the page was opened for.
    expect(calls.flat().filter(({ kind }) => kind === 'add-note')).toMatchObject([
      { key, origin: { kind: 'item', itemId: `arxiv:${VERSIONS}v1` } }
    ])
  })
})

test('N4：指定版本重读失败后写摘记：写到作品，草稿只存一次，旧版本不变', async () => {
  await withVersions(async (open) => {
    const { page, trial } = open
    const { profile } = trial
    const key = arxivKey(VERSIONS)
    await addNotes(page, VERSIONS, ['Stored before'], WORK)
    await openHit(page, 'alpha method', '收藏', 'Alpha Method')
    await expect(heading(page)).toHaveText('Alpha Method')
    await expect.poll(() => libraryMarks(profile, key).read).toBe(true)
    const reader = readerOf(page)
    const [change, work] = [
      await gateOf(open, 'library.change'),
      await gateOf(open, 'library.work')
    ]
    await work.set('refuse')
    changeDatabase(
      open,
      `UPDATE discovery_item SET external_id = '2612.00999v1' WHERE external_id = '${VERSIONS}v1'`
    )
    const rows = () =>
      readDatabase(profile, (database) =>
        database.prepare('SELECT * FROM discovery_item ORDER BY id').all()
      )
    const before = rows()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(reader).toContainText('内容可能已改变')
    await expect(
      reader.getByRole('button', { name: /^(取消收藏|加入待读|加入项目)$/u })
    ).toHaveCount(3)
    for (const name of ['取消收藏', '加入待读', '加入项目'])
      await expect(button(reader, name)).toBeDisabled()
    await openTab(reader, '摘记')
    const panel = reader.getByRole('tabpanel')
    await panel.getByRole('textbox').fill('After the failed check')
    await button(panel, '保存').click()
    const texts = () => libraryNotes(profile, key).map(({ text }) => text)
    await expect.poll(texts).toEqual(['Stored before', 'After the failed check'])
    await expect(panel.getByRole('textbox')).toHaveValue('')
    expect(await change.calls()).toMatchObject([[{ kind: 'add-note', key, origin: WORK }]])
    expect(rows()).toEqual(before)
    // The next good answer has the note once, and says that the version has gone.
    await work.set('open')
    await openTab(reader, '阅读')
    await button(reader, '重试').click()
    await expect(reader).toContainText('这条记录已经不存在或无法读取。')
    await openTab(reader, '摘记')
    await expect(panel.getByRole('listitem')).toHaveCount(2)
  })
})

test('N5：资料库的作品第一次读取失败：读到之前不写任何标记，成功后恢复', async () => {
  await withTrial(async (open) => {
    const { page, trial } = open
    await chooseReports(page)
    addVersions(open, ONE.id, ONE.title, ['v1', 'v3'])
    const key = arxivKey(ONE.id)
    const mark = { kind: 'mark', key, origin: WORK, mark: 'queued', by: 'user' } as const
    await changeLibrary(page, { ...mark, value: true })
    await page.reload()
    await openPage(page, '资料库')
    await page.getByRole('tab', { name: '待读', exact: true }).click()
    const work = await gateOf(open, 'library.work')
    const change = await gateOf(open, 'library.change')
    const marks = () => libraryMarks(trial.profile, key)
    const before = marks()
    await work.set('refuse')
    await workRow(page, ONE.id).click()
    const reader = readerOf(page)
    const isOff = async () => {
      for (const name of ['收藏', '移出待读', '加入项目'])
        await expect(button(reader, name)).toBeDisabled()
      await menuCommand(open.application, '收藏或取消收藏')
    }
    await expect(reader).toContainText('记录读取失败')
    await isOff()
    await work.set('hold')
    await button(reader, '重试').click()
    await expect(reader).toContainText('正在')
    await isOff()
    await page.waitForTimeout(300)
    expect(await change.calls()).toEqual([])
    expect(marks()).toEqual(before)
    await work.set('open')
    await expect(heading(page)).toHaveText(ONE.title)
    await expect.poll(() => marks().read).toBe(true)
    expect(await savedPlaces(open, ONE.id)).toEqual(['v3'])
  })
})
