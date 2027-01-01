import { expect, test } from '@playwright/test'
import {
  arxivKey,
  changeLibrary,
  libraryMarks,
  readDatabase,
  saveResult
} from './support/unifiedLibrary'
import { withHeldLibrary, withTrial } from './support/unifiedTrial'
import { OLD_METHODS } from '../scripts/old-interfaces.mjs'
import { IPC_CHANNELS, LIBRARY_CHANNELS, UNIFIED_CHANNELS } from '../src/shared/ipc'

const PAPER = '2601.00001'

test('三个接口经过预加载接口返回约定的字段', async () => {
  await withTrial(async ({ page, control }) => {
    const recent = () => page.evaluate(() => window.therss!.getRecentDiscover!())
    const find = (id: string) => page.evaluate((value) => window.therss!.findLocalPaper!(value), id)
    const search = (intent: string, runId: string) =>
      page.evaluate(
        ([question, id]) =>
          window.therss!.searchDiscover(
            { intent: question!, sources: ['arxiv'], runner: 'model-provider' },
            id!
          ),
        [intent, runId]
      )

    expect(await recent()).toEqual([])
    expect(await find(PAPER)).toEqual({ status: 'none' })

    const first = await search('edge intelligence', '6f1c1b5e-7a35-4e0e-9f1d-000000000011')
    const second = await search('edge energy', '6f1c1b5e-7a35-4e0e-9f1d-000000000012')
    const sessions = await recent()
    expect(sessions).toEqual(
      [second, first].map(({ id, intent, createdAt, items }) => ({
        id,
        intent,
        createdAt,
        resultCount: items.length,
        firstItemId: items[0]!.id
      }))
    )
    const found = {
      status: 'found',
      itemId: `arxiv:${PAPER}v2`,
      externalId: `${PAPER}v2`,
      title: '【模拟】Sparse Memory Routing',
      sessionId: second.id
    }
    expect(await find(PAPER)).toEqual(found)
    expect(await find(`${PAPER}v2`)).toEqual(found)
    expect(await find(`${PAPER}v1`)).toEqual({ status: 'none' })
    await saveResult(page, second.id, found.itemId)
    expect(await find(PAPER)).toEqual({ ...found, sessionId: null })
    await expect(find('2601.1')).rejects.toThrow()

    const share = (request: unknown) =>
      page.evaluate((value) => window.therss!.shareLink!(value as never), request)
    const link = { title: 'Paper', url: `https://arxiv.org/abs/${PAPER}` }
    expect(await share(link)).toEqual({ shown: true })
    for (const request of [
      { ...link, extra: true },
      { ...link, url: 'https://user@example.org/' },
      { ...link, url: 'file:///etc/hosts' }
    ])
      await expect(share(request)).rejects.toThrow()
    expect(await control('shared')).toEqual([link])
  })
})

test('旧接口不存在：页面没有这些方法，主进程只有约定的处理器', async () => {
  await withTrial(async ({ application, page }) => {
    const members = await page.evaluate(() => Object.keys(window.therss!))
    expect(members).toContain('getSourceHealth')
    expect(members.filter((name) => OLD_METHODS.includes(name))).toEqual([])

    const registered = await application.evaluate(({ ipcMain }) => {
      const { _invokeHandlers: handlers } = ipcMain as unknown as {
        _invokeHandlers: Map<string, unknown>
      }
      return {
        // Electron itself has one handler for the textures that it shares.
        requests: [...handlers.keys()].filter(
          (name) => name !== 'IMPORT_SHARED_TEXTURE_RELEASE_RENDERER_TO_MAIN'
        ),
        messages: ipcMain.eventNames().filter((name) => String(name).includes(':'))
      }
    })
    const { appCommand, discoverProgress, ...requests } = IPC_CHANNELS
    const { leave, answerLeave, ...unified } = UNIFIED_CHANNELS
    expect([appCommand, discoverProgress, leave]).not.toContain(undefined)
    expect(registered.requests.sort()).toEqual(
      [requests, LIBRARY_CHANNELS, unified].flatMap((group) => Object.values<string>(group)).sort()
    )
    expect(registered.messages).toEqual([answerLeave])
  })
})

test('子帧没有预加载接口', async () => {
  await withTrial(async ({ page }) => {
    const child = await page.evaluate(() => {
      const frame = document.createElement('iframe')
      document.body.append(frame)
      return 'therss' in frame.contentWindow!
    })
    expect(child).toBe(false)
  })
})

test('统一界面的菜单是中文，并发送新的命令', async () => {
  await withTrial(async ({ application, page }) => {
    await page.evaluate(() => {
      const target = window as unknown as { commands: string[] }
      target.commands = []
      window.therss!.onAppCommand((command) => target.commands.push(command))
    })
    const labels = await application.evaluate(({ Menu }) => {
      const items = Menu.getApplicationMenu()!.items
      const all = items.flatMap((item) => item.submenu?.items ?? [])
      for (const accelerator of ['CommandOrControl+1', 'CommandOrControl+2', 'CommandOrControl+Z'])
        all.find((item) => String(item.accelerator) === accelerator)!.click()
      return items.map((item) => item.label)
    })
    expect(labels).toContain('编辑')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { commands: string[] }).commands))
      .toEqual(['show-today', 'show-weekly', 'undo'])
  })
})

/** Everything that the first opening of the library adds, with the automatic indexes. */
const LIBRARY_OBJECTS = [
  'index library_item_by_work',
  'index library_note_by_work',
  'index library_project_work_by_work',
  'index library_reader_by_work',
  'index library_report_paper_by_id',
  'index library_work_dismissed',
  'index library_work_saved',
  'index library_work_to_read',
  'index sqlite_autoindex_library_item_1',
  'index sqlite_autoindex_library_note_1',
  'index sqlite_autoindex_library_project_1',
  'index sqlite_autoindex_library_project_2',
  'index sqlite_autoindex_library_project_work_1',
  'index sqlite_autoindex_library_reader_1',
  'index sqlite_autoindex_library_report_edition_1',
  'index sqlite_autoindex_library_report_paper_1',
  'index sqlite_autoindex_library_work_1',
  'index sqlite_autoindex_library_work_2',
  'table library_item',
  'table library_meta',
  'table library_note',
  'table library_project',
  'table library_project_work',
  'table library_reader',
  'table library_report_edition',
  'table library_report_paper',
  'table library_work'
]

const schemaOf = (profile: string) =>
  readDatabase(profile, (database) => ({
    version: database.pragma('user_version'),
    objects: database.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all() as {
      type: string
      name: string
      sql: string | null
    }[]
  }))

test('检索和三个接口不改变数据库结构，第一次打开资料库只增加它的表和索引', async () => {
  await withHeldLibrary(async ({ page, trial, releaseLibrary }) => {
    const before = schemaOf(trial.profile)
    const names = before.objects.map(({ name }) => name)
    expect(names.filter((name) => name.includes('library_'))).toEqual([])
    // The trial marks its own data as complete before the window opens.
    expect(names).toContain('trial_seed')
    const seeds = () =>
      readDatabase(trial.profile, (database) => database.prepare('SELECT * FROM trial_seed').all())
    const seeded = seeds()
    expect(seeded).toHaveLength(1)

    const [session, item] = await page.evaluate(async (paper) => {
      const api = window.therss!
      const { id, items } = await api.searchDiscover(
        { intent: 'edge intelligence', sources: ['arxiv'], runner: 'model-provider' },
        '6f1c1b5e-7a35-4e0e-9f1d-000000000013'
      )
      await api.getRecentDiscover!()
      await api.findLocalPaper!(paper)
      return [id, items[0]!.id] as const
    }, PAPER)
    expect(schemaOf(trial.profile)).toEqual(before)

    await releaseLibrary()
    const reply = await page.evaluate(() => window.therss!.library!.open(false))
    expect(reply.status).toEqual({ phase: 'ready', outside: 0, skipped: 0 })
    const after = schemaOf(trial.profile)
    const known = new Set(names)
    expect({ ...after, objects: after.objects.filter(({ name }) => known.has(name)) }).toEqual(
      before
    )
    expect(
      after.objects
        .filter(({ name }) => !known.has(name))
        .map(({ type, name }) => `${type} ${name}`)
        .sort()
    ).toEqual(LIBRARY_OBJECTS)

    // An analysis and a saved paper both write.
    await page.evaluate(
      ([id, itemId]) => window.therss!.analyzeDiscoverResult(id, itemId, 'claude'),
      [session, item] as const
    )
    expect(schemaOf(trial.profile)).toEqual(after)
    await saveResult(page, session, item)
    const key = arxivKey(PAPER)
    await changeLibrary(page, {
      ...{ kind: 'mark', key, origin: { kind: 'work' }, mark: 'queued', value: true, by: 'user' }
    })
    expect(libraryMarks(trial.profile, key)).toMatchObject({ saved: true, queued: true })
    expect(schemaOf(trial.profile)).toEqual(after)
    expect(seeds()).toEqual(seeded)
  })
})
