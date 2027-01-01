import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** Disposable, synthetic report-reader fixtures. None of this content comes from a real vault. */

export const CURRENT_DAILY = 'Literatures/Digests/ArXiv_Daily'
export const CURRENT_WEEKLY = 'Literatures/Digests/ArXiv_Weekly'
export const CURRENT_NOTES = 'Literatures/Notes'
export const LEGACY_DAILY = 'Literature/Digests/ArXiv_Daily'
export const LEGACY_NOTES = 'Literature/Paper_Notes'

/** Holds every root of this test file, so that a renamed or moved one is removed with the others. */
let parent: Promise<string> | null = null

export async function makeRoot(): Promise<string> {
  parent ??= mkdtemp(join(tmpdir(), 'therss-report-reader-')).then((path) => realpath(path))
  return mkdtemp(join(await parent, 'root-'))
}

export async function cleanupRoots(): Promise<void> {
  const path = await parent
  parent = null
  if (path) await rm(path, { recursive: true, force: true })
}

export async function put(root: string, path: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), content)
}

export const dailyFile = (date: string, ext = 'md', dir = CURRENT_DAILY) =>
  `${dir}/ArXiv_Daily_${date}.${ext}`
export const weeklyFile = (date: string, ext = 'md', dir = CURRENT_WEEKLY) =>
  `${dir}/ArXiv_Weekly_${date}.${ext}`

export function paperBlock(
  id: string,
  title = `Synthetic paper ${id}`,
  extra = '',
  heading = `${title} — 8/10 direct`
): string {
  return (
    `### 1. ${heading}\n\n` +
    `| 项目 | 内容 |\n|---|---|\n` +
    `| arXiv / categories | [${id}](https://arxiv.org/abs/${id}v1) · cs.LG |\n` +
    `- Example angle: Synthetic reason for ${id}.\n${extra}\n`
  )
}

export function dailyMarkdown(
  date: string,
  blocks: string[],
  options: { status?: string; selected?: number; scanned?: number | null; extra?: string } = {}
): string {
  const selected = options.selected ?? blocks.length
  const scanned = options.scanned === null ? '' : `scanned: ${options.scanned ?? 42}\n`
  return (
    `---\ntype: feed\nsource: arxiv\ndate: '${date}'\nrun_status: ${options.status ?? 'completed'}\n` +
    `${scanned}selected: ${selected}\n${options.extra ?? ''}---\n` +
    `# Synthetic daily ${date}\n\n## Selected papers\n\n${blocks.join('\n')}\n## Ledger\n\nLedger prose.\n`
  )
}

export function dailyJson(
  date: string,
  papers: Array<Record<string, unknown>>,
  extra = {}
): string {
  return JSON.stringify({
    schemaVersion: 1,
    source: 'arxiv',
    date,
    runStatus: 'completed',
    scanned: 9,
    selected: papers.length,
    papers,
    ...extra
  })
}

export function jsonPaper(id: string, extra: Record<string, unknown> = {}) {
  return {
    arxivId: id,
    title: `JSON paper ${id}`,
    priority: 'adjacent',
    score: 6,
    reason: 'Synthetic JSON reason',
    notePath: null,
    ...extra
  }
}

export function l1Note(id: string, extraFrontmatter = '', body = ''): string {
  return (
    `---\ntitle: "Synthetic L1 ${id}"\narxiv_id: '${id}'\nlevel: L1\n` +
    `tags: [kv-cache, quantization]\nprojects:\n  - PILOT\n  - DemoBench\n${extraFrontmatter}---\n` +
    `# Synthetic L1 ${id}\n\n## Method\n\n| Bits | Memory |\n|---|---|\n| 4 | 0.5x |\n\n` +
    `$$ M = 2 N H D b / 8 $$\n\n## Evidence status\n\n- Provenance: synthetic fixture, not a measurement.\n` +
    `- Related: [Other](https://arxiv.org/abs/2601.00002) and [[Neighbour_Note|neighbour]].\n${body}`
  )
}

const RESEARCH_LOG_FIELDS: Record<string, string | null> = {
  type: 'research-log',
  digest_kind: 'weekly',
  source: 'arxiv',
  digest_date: '2026-12-20',
  date: '2026-12-21',
  review_window: '2026-12-14--2026-12-20',
  run_status: 'completed'
}

/** A synthetic research-log weekly; `null` removes a default header field. */
export function researchLog(body: string, fields: Record<string, string | null> = {}): string {
  const header = Object.entries({ ...RESEARCH_LOG_FIELDS, ...fields })
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}: ${value}\n`)
    .join('')
  return `---\n${header}---\n# Synthetic week\n\n${body}\n`
}

export const supplementTable = (...rows: string[]) =>
  `## 补录\n\n| arXiv | 笔记 | 补录理由 |\n|---|---|---|\n${rows.join('\n')}\n`
export const arxivLink = (id: string) => `[${id}](https://arxiv.org/abs/${id})`
