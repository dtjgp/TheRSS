import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import {
  createSyntheticReaderSources,
  type SyntheticReportOptions
} from '../../scripts/synthetic-reader-reports.mjs'
import { launchDesktop, loadedWindow } from './unifiedApp'

export interface ReadingFixture {
  readonly application: ElectronApplication
  readonly page: Page
  readonly rootA: string
  readonly rootB: string
  readonly profile: string
}

/** Locators of the unified interface by what the user sees. */
export function unified(page: Page) {
  const list = page.getByRole('region', { name: '论文列表' })
  return {
    list,
    title: list.getByRole('heading', { level: 1 }),
    rows: list.getByRole('listitem'),
    row: (title: string) => list.getByRole('button', { name: new RegExp(`^${title}`, 'u') }),
    day: (fullDate: string) => list.getByRole('button', { name: fullDate, exact: true }),
    filter: (name: string) => list.getByRole('button', { name: new RegExp(`^${name}`, 'u') }),
    scroller: list.locator('.tr-scroll'),
    reader: page.getByRole('region', { name: '论文详情' }),
    report: page.getByRole('region', { name: '完整报告' }),
    navigation: page.getByRole('navigation', { name: '主导航' })
  }
}

/** Opens the unified interface on synthetic reports, by default already past the first question. */
export async function withReading(
  run: (fixture: ReadingFixture) => Promise<void>,
  options: SyntheticReportOptions & { readonly confirm?: boolean } = {}
): Promise<void> {
  const { confirm = true, ...reports } = options
  const { baseDir, rootA, rootB } = await createSyntheticReaderSources(reports)
  const profile = join(baseDir, 'profile')
  try {
    const application = await launchDesktop(profile, 'unified', {
      THERSS_E2E_READER_ENV_PATH: rootA
    })
    try {
      const page = await loadedWindow(application)
      expect(new URL(page.url()).pathname).toMatch(/\/out\/renderer\/unified\.html$/u)
      if (confirm) {
        await page.getByRole('button', { name: '使用这个文件夹' }).click()
        await expect(unified(page).title).toHaveText('12月20日')
      }
      await run({ application, page, rootA, rootB, profile })
    } finally {
      await application.close()
    }
  } finally {
    await rm(baseDir, { recursive: true, force: true })
  }
}

/**
 * Sets the window size in points and waits until the page has the matching width. A zoomed width can
 * have a fraction, and the scale of the screen decides whether the page rounds it up or down.
 */
export async function resizeTo(
  application: ElectronApplication,
  page: Page,
  width: number,
  height: number,
  zoom = 1
): Promise<void> {
  await application.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0]!
      window.webContents.setZoomFactor(size.zoom)
      window.setSize(size.width, size.height)
    },
    { width, height, zoom }
  )
  await expect
    .poll(() => page.evaluate((wanted) => Math.abs(innerWidth - wanted), width / zoom))
    .toBeLessThan(1)
  const real = await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!
    return { width: window.getSize()[0]!, zoom: window.webContents.getZoomFactor() }
  })
  expect(real.width).toBe(width)
  expect(real.zoom).toBeCloseTo(zoom, 3)
}

interface StoredMarks {
  readonly arxivId: string
  readonly read: number
  readonly saved: number
}
const queryMarks = <T>(application: ElectronApplication, query: string): Promise<readonly T[]> =>
  application.evaluate(({ app }, sql) => {
    const { createRequire } = process.getBuiltinModule('node:module')
    const load = createRequire(`${app.getAppPath()}/package.json`)
    const Database = load('better-sqlite3') as new (
      path: string,
      options: { readonly: boolean }
    ) => { prepare: (sql: string) => { all: () => unknown[] }; close: () => void }
    const database = new Database(`${app.getPath('userData')}/therss.sqlite`, { readonly: true })
    try {
      return database.prepare(sql).all() as T[]
    } finally {
      database.close()
    }
  }, query)

/** Paper rows that the main process really stored, read from the database file. */
export const storedMarks = (application: ElectronApplication): Promise<readonly StoredMarks[]> =>
  queryMarks(
    application,
    'SELECT arxiv_id AS arxivId, is_read AS read, bookmarked AS saved FROM reader_paper_state ORDER BY arxiv_id'
  )

/** The same, after a check that the library has the same marks as the old place of each paper. */
export async function marksInBothPlaces(
  application: ElectronApplication
): Promise<readonly StoredMarks[]> {
  const rows = await queryMarks<StoredMarks & { inLibrary: string | null }>(
    application,
    `SELECT arxiv_id AS arxivId, is_read AS read, bookmarked AS saved,
       (SELECT (read_at IS NOT NULL) || ' ' || (saved_at IS NOT NULL) FROM library_work
        WHERE work_key = 'arxiv:' || reader_paper_state.arxiv_id) AS inLibrary
     FROM reader_paper_state ORDER BY arxiv_id`
  )
  return rows.map(({ inLibrary, ...marks }) => {
    expect(inLibrary, marks.arxivId).toBe(`${marks.read} ${marks.saved}`)
    return marks
  })
}

export const widthOf = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => element.getBoundingClientRect().width)

/**
 * Saves the window as Electron draws it; a page screenshot is cropped when the page is zoomed. The
 * window can still hand out an earlier frame, so two equal pictures in a row are needed, and they
 * must differ from `previous`, the picture of the state before this one.
 */
export async function capture(
  application: ElectronApplication,
  page: Page,
  path: string,
  previous?: Buffer
): Promise<Buffer> {
  let last: Buffer | undefined
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.evaluate(async () => {
      await document.fonts.ready
      const frame = () => new Promise((done) => requestAnimationFrame(done))
      for (let count = 0; count < 3; count++) await frame()
    })
    const image = await application.evaluate(async ({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]!
      return (await webContents.capturePage()).toPNG().toString('base64')
    })
    const picture = Buffer.from(image, 'base64')
    if (last?.equals(picture) && !previous?.equals(picture)) {
      await writeFile(path, picture)
      return picture
    }
    last = picture
  }
  throw new Error(`The window kept showing the previous state or never settled: ${path}`)
}
