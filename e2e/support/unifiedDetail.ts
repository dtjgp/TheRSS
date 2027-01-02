import { expect, type Locator, type Page } from '@playwright/test'
import { readDatabase, saveResult } from './unifiedLibrary'
import { unified } from './unifiedReading'
import type { OpenTrial } from './unifiedTrial'
import { entryOf, openMore } from './unifiedWiki'

/** One paper of simulated searches, its stored row, and the update of that row. */

export const ITEM = {
  id: 'arxiv:2601.00001v2',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2601.00001v2',
  title: 'A paper of two searches',
  summary: 'First text about edge intelligence.',
  url: 'https://arxiv.org/abs/2601.00001v2',
  publishedAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  authors: ['Ada Example'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
}

/** Runs one simulated search that finds this paper with the given text. */
export async function search(
  { page, control }: OpenTrial,
  run: number,
  summary: string,
  item: typeof ITEM = ITEM
): Promise<void> {
  await control('answer', 'source:arxiv', { value: [{ ...item, summary }] })
  await page.evaluate(
    (id) =>
      window.therss!.searchDiscover(
        { intent: 'edge intelligence', sources: ['arxiv'], runner: 'model-provider' },
        id
      ),
    `6f1c1b5e-7a35-4e0e-9f1d-00000000003${run}`
  )
}

/** The lines of the history only: the text of an open analysis can have a list too. */
export const analysesOf = (page: Page) =>
  unified(page).reader.getByRole('list', { name: '分析记录' }).locator('> li')
export const callsOf = async ({ control }: OpenTrial, name: string) =>
  (await control('calls'))[name] ?? 0

interface StoredItem {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly authors: string
}
/** The stored versions of a paper and the hashes of their analyses, as the file has them. */
export const storedVersions = (profile: string, arxivId: string) =>
  readDatabase(profile, (database) => ({
    items: database
      .prepare(
        `SELECT id, title, summary, authors_json AS authors FROM discovery_item
         WHERE id LIKE ? ORDER BY id`
      )
      .all(`arxiv:${arxivId}v%`) as StoredItem[],
    analyses: database
      .prepare(
        `SELECT item_id AS itemId, source_hash AS hash FROM analysis_artifact
         WHERE item_id LIKE ? ORDER BY created_at`
      )
      .all(`arxiv:${arxivId}v%`) as { itemId: string; hash: string }[]
  }))

/** Saves the paper of the latest search. The library does not know it before. */
export async function saveFound(page: Page, itemId = ITEM.id): Promise<void> {
  const sessionId = await page.evaluate(async () => (await window.therss!.getLatestDiscover())!.id)
  await saveResult(page, sessionId, itemId)
}

export const UPDATE = '用较新的检索结果更新收藏'
export const FOUND = /^有较新的检索结果（\d+月\d+日）$/u

/** Starts the update from the menu and gives its dialog. */
export async function openUpdate(page: Page): Promise<Locator> {
  await entryOf(await openMore(page), UPDATE).click()
  const dialog = page.getByRole('dialog', { name: '更新收藏' })
  await expect(dialog).toBeVisible()
  return dialog
}
export const answerUpdate = (dialog: Locator, name: string) =>
  dialog.getByRole('button', { name, exact: true }).click()

/** What the tab “notes” shows. */
export function notesOf(page: Page) {
  const { reader } = unified(page)
  const rows = reader.getByRole('list', { name: '已保存的摘记' }).getByRole('listitem')
  const button = (name: string, scope: Locator = reader) =>
    scope.getByRole('button', { name, exact: true })
  return {
    rows,
    button,
    draft: reader.getByRole('textbox', { name: '摘记', exact: true }),
    edit: reader.getByRole('textbox', { name: '编辑摘记' }),
    conflict: reader.getByText('原摘记已改变，修改尚未保存。')
  }
}

/**
 * The main process does its work at once. Its answers to the requests with this text wait until
 * the test releases them.
 */
export async function answersOf({ application }: OpenTrial, channel: string, text = '') {
  await application.evaluate(
    ({ ipcMain }, { key, text }) => {
      type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
      const real = (
        ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
      )._invokeHandlers.get(key)!
      const state = { isHeld: false, waiting: [] as (() => void)[] }
      ;(globalThis as unknown as Record<string, typeof state>)[`answers:${key}`] = state
      ipcMain.removeHandler(key)
      ipcMain.handle(key, async (event, ...args: unknown[]) => {
        const answer = await real(event, ...args)
        const isMeant = JSON.stringify(args).includes(text)
        if (state.isHeld && isMeant) await new Promise<void>((done) => state.waiting.push(done))
        return answer
      })
    },
    { key: channel, text }
  )
  const change = (isHeld: boolean | null) =>
    application.evaluate(
      (_electron, { key, next }) => {
        const state = (
          globalThis as unknown as Record<string, { isHeld: boolean; waiting: (() => void)[] }>
        )[`answers:${key}`]!
        const count = state.waiting.length
        if (next !== null) state.isHeld = next
        if (next === false) for (const done of state.waiting.splice(0)) done()
        return count
      },
      { key: channel, next: isHeld }
    )
  return {
    hold: () => change(true),
    release: () => change(false),
    waiting: () => change(null)
  }
}
