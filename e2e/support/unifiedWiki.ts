import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, type Locator, type Page } from '@playwright/test'
import { IPC_CHANNELS, LIBRARY_CHANNELS } from '../../src/shared/ipc'
import { unified } from './unifiedReading'
import type { OpenTrial } from './unifiedTrial'

/** What the tests of writing to the wiki share. Everything runs in a trial with invented data. */

export const PAPER = { id: 'arxiv:2601.00001v2', title: '【模拟】Sparse Memory Routing' }
export const REPOSITORY = {
  id: 'github:trial-example/edge-routing',
  source: 'github',
  kind: 'repository',
  externalId: 'trial-example/edge-routing',
  title: '【模拟】trial-example/edge-routing',
  summary: 'Reference code about edge intelligence.',
  url: 'https://github.com/trial-example/edge-routing',
  publishedAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  authors: [],
  categories: [],
  topics: ['edge-intelligence'],
  language: 'Python',
  stars: 128,
  metrics: {}
}
export const CANCELED = '已取消，没有写入知识库。'
export const WRITES = {
  promotion: {
    item: PAPER,
    entry: '提升到知识库…',
    title: '提升到知识库',
    table: 'llm_wiki_promotion_receipt',
    systemTitle: '确认写入知识库'
  },
  inbox: {
    item: REPOSITORY,
    entry: '采集到知识库 Inbox…',
    title: '采集到知识库 Inbox',
    table: 'llm_wiki_inbox_receipt',
    systemTitle: '确认写入知识库的 Inbox'
  }
} as const
export type Kind = keyof typeof WRITES

/** Every folder and file below the root, with the checksum of its content. */
export async function listing(root: string): Promise<ReadonlyMap<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const lines = entries.map(async (entry) => {
    const path = join(entry.parentPath, entry.name)
    const digest = entry.isFile()
      ? createHash('sha256')
          .update(await readFile(path))
          .digest('hex')
      : 'folder'
    return [path.slice(root.length + 1), digest] as const
  })
  return new Map((await Promise.all(lines)).sort(([one], [other]) => (one < other ? -1 : 1)))
}

interface StoredReceipt {
  readonly status: string
  readonly created: readonly string[]
  readonly updated: readonly string[]
}

const PATHS = {
  promotion: 'created_paths_json AS created, updated_paths_json AS updated',
  inbox: "payload_json ->> 'createdPaths' AS created, payload_json ->> 'updatedPaths' AS updated"
}

/** Changes the database of this trial only, as an update of the application would. */
export function changeDatabase({ trial }: OpenTrial, sql: string): void {
  const database = new Database(join(trial.profile, 'therss.sqlite'))
  try {
    database.exec(sql)
  } finally {
    database.close()
  }
}

/** The final receipts in the database file, oldest first. A started write also has a `running` one. */
export function receipts({ trial }: OpenTrial, kind: Kind): readonly StoredReceipt[] {
  const database = new Database(join(trial.profile, 'therss.sqlite'), { readonly: true })
  try {
    const rows = database
      .prepare(
        `SELECT status, ${PATHS[kind]} FROM ${WRITES[kind].table}
         WHERE status <> 'running' ORDER BY sequence`
      )
      .all() as { status: string; created: string; updated: string }[]
    return rows.map(({ status, created, updated }) => ({
      status,
      created: JSON.parse(created) as string[],
      updated: JSON.parse(updated) as string[]
    }))
  } finally {
    database.close()
  }
}

export const DISCOVER_ID = '6f1c1b5e-7a35-4e0e-9f1d-000000000031'

/** Runs one search and shows its results on the page “发现”. */
export async function search(
  { page, control }: OpenTrial,
  papers?: readonly { readonly title: string }[]
): Promise<void> {
  await control('answer', 'source:github', { value: [REPOSITORY] })
  if (papers) await control('answer', 'source:arxiv', { value: papers })
  await page.evaluate(
    (id) =>
      window.therss!.searchDiscover(
        { intent: 'edge intelligence', sources: ['arxiv', 'github'], runner: 'model-provider' },
        id
      ),
    DISCOVER_ID
  )
  await openPage(page, '发现')
}

export const openPage = (page: Page, name: string) =>
  unified(page)
    .navigation.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click()

export const dialogOf = (page: Page) => page.getByRole('dialog')
export const button = (box: Page | Locator, name: string) =>
  box.getByRole('button', { name, exact: true })
export const heading = (page: Page, name: string) =>
  dialogOf(page).getByRole('heading', { level: 3, name, exact: true })

export async function openItem(page: Page, title: string): Promise<void> {
  await page.getByRole('main').getByRole('button', { name: title }).first().click()
  await expect(unified(page).reader.getByRole('heading', { level: 1 })).toHaveText(title)
}

/** The menu “更多” of the reader. */
export async function openMore(page: Page): Promise<Locator> {
  await button(unified(page).reader, '更多').click()
  return page.getByRole('menu')
}
export const entryOf = (menu: Locator, label: string) => menu.getByRole('menuitem', { name: label })

export async function openWrite(page: Page, kind: Kind): Promise<Locator> {
  const { item, entry, title } = WRITES[kind]
  await openItem(page, item.title)
  await entryOf(await openMore(page), entry).click()
  const dialog = page.getByRole('dialog', { name: title })
  await expect(dialog).toBeVisible()
  return dialog
}

/** Opens the write and waits for a preview that can be confirmed. */
export async function openPreview(page: Page, kind: Kind): Promise<Locator> {
  const dialog = await openWrite(page, kind)
  if (kind === 'promotion') await button(dialog, '准备预览').click()
  await expect(heading(page, '将写入知识库的内容')).toBeVisible()
  return dialog
}

/** The lines of one fact, or null when the dialog does not show it. */
export const factOf = (dialog: Locator, name: string): Promise<readonly string[] | null> =>
  dialog.evaluate((element, wanted) => {
    const term = [...element.querySelectorAll('dt')].find((one) => one.textContent === wanted)
    const value = term?.parentElement?.querySelector('dd')
    if (!value) return null
    const lines = [...value.querySelectorAll('li')]
    return (lines.length ? lines : [value]).map((line) => line.textContent.trim())
  }, name)

export const snackbar = (page: Page, text: string) => page.getByText(text, { exact: true })

/** Chooses an entry of the real application menu, as its keyboard shortcut does. */
export const menuCommands = ({ application }: OpenTrial, accelerators: readonly string[]) =>
  application.evaluate(({ Menu }, wanted) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? [])
    const found = items.filter((item) => wanted.includes(String(item.accelerator)))
    for (const item of found) item.click()
    return found.length
  }, accelerators)

type GatedCall = keyof typeof IPC_CHANNELS | `library.${keyof typeof LIBRARY_CHANNELS}`

const channelOf = (name: GatedCall): string =>
  name.startsWith('library.')
    ? LIBRARY_CHANNELS[name.slice(8) as keyof typeof LIBRARY_CHANNELS]
    : IPC_CHANNELS[name as keyof typeof IPC_CHANNELS]

interface GateState {
  readonly calls: string[]
  mode: 'open' | 'refuse' | 'hold' | 'lose'
  waiting: (() => void)[]
}
interface Gates {
  therssGates?: Record<string, GateState>
}

/**
 * Stands before one request of the page in the main process: counts it, refuses it, holds it, or
 * lets it do its work and loses the answer.
 * Behind the gate the application answers as always. With `text` only requests that have it are meant.
 */
export async function gateOf(
  { application }: Pick<OpenTrial, 'application'>,
  name: GatedCall,
  text = ''
) {
  const channel = channelOf(name)
  await application.evaluate(
    ({ ipcMain }, { key, text }) => {
      type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
        ._invokeHandlers
      const real = handlers.get(key)!
      const state: GateState = { calls: [], mode: 'open', waiting: [] }
      const scope = globalThis as Gates
      scope.therssGates = { ...scope.therssGates, [key]: state }
      ipcMain.removeHandler(key)
      ipcMain.handle(key, async (event, ...args: unknown[]) => {
        const request = JSON.stringify(args)
        if (!request.includes(text)) return real(event, ...args)
        state.calls.push(request)
        // A held request can also be refused at the end.
        if (state.mode === 'hold') await new Promise<void>((done) => state.waiting.push(done))
        if (state.mode === 'refuse') throw new Error('Refused by the test')
        const answer = await real(event, ...args)
        if (state.mode === 'lose') throw new Error('The answer was lost by the test')
        return answer
      })
    },
    { key: channel, text }
  )
  return {
    set: (mode: GateState['mode']) =>
      application.evaluate(
        (_electron, next) => {
          const state = (globalThis as Gates).therssGates![next.channel]!
          state.mode = next.mode
          for (const done of state.waiting.splice(0)) done()
        },
        { channel, mode }
      ),
    calls: async () =>
      (
        await application.evaluate(
          (_electron, key) => (globalThis as Gates).therssGates![key]!.calls,
          channel
        )
      ).map((args) => JSON.parse(args) as unknown[])
  }
}

/** Moves the clock of the main process of this trial only. The clock of the system is not changed. */
export const shiftClock = ({ application }: OpenTrial, milliseconds: number) =>
  application.evaluate((_electron, shift) => {
    const scope = globalThis as { Date: DateConstructor; therssDate?: DateConstructor }
    const real = (scope.therssDate ??= scope.Date)
    const now = () => real.now() + shift
    scope.Date = new Proxy(real, {
      construct: (target, args: unknown[]) =>
        Reflect.construct(target, args.length ? args : [now()]) as Date,
      get: (target, key) => (key === 'now' ? now : (Reflect.get(target, key) as unknown))
    })
  }, milliseconds)

/** No real network, process, share menu or external address was used. */
export async function expectNothingBlocked({ control }: OpenTrial): Promise<void> {
  const counts = Object.values(await control('blocked'))
  expect(counts.length).toBeGreaterThan(0)
  expect(counts.every((count) => count === 0)).toBe(true)
}
