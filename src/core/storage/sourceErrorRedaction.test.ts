import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import type { DiscoverProgress } from '../../shared/discover'
import type { DiscoveryItem } from '../../shared/discovery'
import { DiscoverService } from '../discover/discoverService'
import { ResearchRepository } from './researchRepository'

const HIDDEN = '[redacted credential]'
const secret = 'q9'.repeat(12)
const paper: DiscoveryItem = {
  id: 'arxiv:2612.00001v1',
  source: 'arxiv',
  kind: 'paper',
  externalId: '2612.00001v1',
  title: 'Structured pruning for edge deployment',
  summary: 'A method.',
  url: 'https://arxiv.org/abs/2612.00001v1',
  publishedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  authors: ['A. Researcher'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
}
const plan = {
  version: 'discover-plan-v1' as const,
  intentSummary: 'Pruning.',
  arxiv: { categories: ['cs.LG'], keywords: ['structured pruning'], excludeKeywords: [] },
  github: { keywords: ['pruning'], topics: [], languages: [] },
  rationale: 'Test.'
}

function setup() {
  const database = new Database(':memory:')
  const repository = new ResearchRepository(database)
  let session = 0
  const fetchArxiv = vi.fn(async () => [paper])
  const fetchGitHub = vi.fn(async (): Promise<DiscoveryItem[]> => [])
  const service = new DiscoverService({
    planner: {
      plan: async () => ({
        plan,
        provenance: {
          providerId: 'test',
          providerName: 'Test',
          model: 'test',
          promptVersion: 'semantic-discover-v1',
          personalizationApplied: false,
          inputHash: 'a'.repeat(64),
          createdAt: '2026-12-20T00:00:00.000Z'
        }
      })
    } as never,
    repository,
    fetchArxiv,
    fetchGitHub,
    createSessionId: () => `session-${(session += 1)}`
  })
  const rows = () =>
    database
      .prepare(
        "SELECT session_id, error_message FROM discover_source_run WHERE source = 'github' ORDER BY session_id"
      )
      .all()
  return { database, repository, service, fetchArxiv, fetchGitHub, rows }
}

const request = {
  intent: 'pruning',
  sources: ['arxiv', 'github'] as const,
  runner: 'codex' as const
}

describe('credentials in source errors', () => {
  it('never reach the progress event, the session or the database', async () => {
    const f = setup()
    const message = `GET https://ada:${secret}@api.example/v1?key=${secret} ${'x'.repeat(420)} token=${secret}`
    f.fetchGitHub.mockRejectedValue(new Error(message))
    const progress: DiscoverProgress[] = []
    const result = await f.service.search(request as never, {
      onProgress: (value) => progress.push(value)
    })
    const expected =
      `GET https://${HIDDEN}@api.example/v1?${HIDDEN} ${'x'.repeat(420)} token=${HIDDEN}`.slice(
        0,
        500
      )
    expect(result.sourceOutcomes.github.error).toBe(expected)
    expect(progress.find((value) => value.source === 'github')?.outcome?.error).toBe(expected)
    expect(f.rows()).toEqual([{ session_id: 'session-1', error_message: expected }])
    expect(JSON.stringify([progress, result])).not.toContain(secret.slice(0, 6))
  })

  it('are hidden when an old record is read, and the old row stays as it was', async () => {
    const f = setup()
    f.fetchGitHub.mockRejectedValue(new Error('failed'))
    await f.service.search(request as never, { now: new Date('2026-12-20T00:00:00.000Z') })
    f.fetchArxiv.mockRejectedValueOnce(new Error('timeout'))
    await f.service.search(request as never, { now: new Date('2026-12-21T00:00:00.000Z') })
    const old = `GET https://api.example/?key=${secret} failed for /Users/ada/file`
    f.database
      .prepare("UPDATE discover_source_run SET error_message = ? WHERE source = 'github'")
      .run(old)

    const shown = `GET https://api.example/?${HIDDEN} failed for [local path]`
    const latest = f.repository.getLatestDiscoverSnapshot()!
    expect(latest.sourceOutcomes.github.error).toBe(shown)
    expect(f.repository.getDiscoverSnapshot('session-1')!.sourceOutcomes.github.error).toBe(shown)

    // Another source is retried; the old error of GitHub moves into the new session.
    const retried = await f.service.retry(latest, ['arxiv'], {
      now: new Date('2026-12-22T00:00:00.000Z')
    })
    expect(retried.sourceOutcomes.github.error).toBe(shown)
    expect(f.rows()).toEqual([
      { session_id: 'session-1', error_message: old },
      { session_id: 'session-2', error_message: old },
      { session_id: 'session-3', error_message: shown }
    ])

    f.repository.saveDiscoverResult('session-3', paper.id)
    expect(f.repository.getDashboardSnapshot().sourceHealthDetails.github?.errorMessage).toBe(shown)
  })

  // Old records hold these texts as they were; new errors pass the same function.
  it.each([
    ['quoted Bearer', `Authorization: Bearer "${secret}"`],
    ['Digest', `Authorization: Digest username="${secret}", response="${secret}"`],
    ['query with an at sign', `https://user:pass@api.example/path?email=abc@${secret}`],
    ['password with an apostrophe', `https://user:it's${secret}@api.example/path`],
    ['file URL', `file:///tmp/test?x=${secret}`],
    ['quoted path', `ENOENT "/Users/first last/${secret}/file"`],
    ['path with spaces', `ENOENT /Users/ada/Library/Application Support/${secret}/x y.json`],
    ['file URL with spaces', `open file:///Users/ada/Application Support/${secret}/x.json`],
    ['encoded file URL', `open file:///Users/ada/Application%20Support/${secret}/x.json`],
    ['credential after a path', `ENOENT /Users/ada/x.txt Authorization: Basic ${secret}`],
    ['path with an apostrophe', `scandir '/Users/ada/Parents' ${secret}'`],
    ['cut Bearer', `Authorization: Bearer "${secret}`.padStart(500, '-')],
    ['cut escape', `${'pass' + 'word'}="${secret}\\`.padStart(500, '-')]
  ])('stay hidden in every place, new and old: %s', async (_name, message) => {
    const f = setup()
    f.fetchArxiv.mockRejectedValueOnce(new Error('timeout'))
    f.fetchGitHub.mockRejectedValue(new Error(message))
    const progress: DiscoverProgress[] = []
    const result = await f.service.search(request as never, {
      onProgress: (value) => progress.push(value),
      now: new Date('2026-12-20T00:00:00.000Z')
    })
    const part = secret.slice(0, 6)
    expect(JSON.stringify([progress, result, f.rows()])).not.toContain(part)

    f.database
      .prepare("UPDATE discover_source_run SET error_message = ? WHERE source = 'github'")
      .run(message)
    // The old record is still the latest one, so the dashboard reads exactly this row.
    const dashboard = f.repository.getDashboardSnapshot()
    expect(dashboard.sourceHealthDetails.github?.errorMessage).toBeTruthy()
    const latest = f.repository.getLatestDiscoverSnapshot()!
    expect(latest.sourceOutcomes.github.error).toMatch(/\[redacted credential\]|\[local path\]/u)
    const retried = await f.service.retry(latest, ['arxiv'], {
      now: new Date('2026-12-21T00:00:00.000Z')
    })
    const saved = f.repository.saveDiscoverResult(retried.id, paper.id)
    expect(JSON.stringify([dashboard, latest, retried, saved, f.rows()[1]])).not.toContain(part)
    expect(f.rows()[0]).toEqual({ session_id: 'session-1', error_message: message })
  })

  it('are hidden in the old record of a source refresh', () => {
    const f = setup()
    f.database
      .prepare(
        "INSERT INTO source_run (source, status, completed_at, error_message) VALUES ('github', 'failed', ?, ?)"
      )
      .run('2026-12-20T00:00:01.000Z', `Bearer "${secret}" refused`)
    expect(f.repository.getDashboardSnapshot().sourceHealthDetails.github).toMatchObject({
      context: 'source',
      errorMessage: `Bearer "${HIDDEN}" refused`
    })
  })

  it('keeps ordinary text and an absent error', async () => {
    const f = setup()
    f.fetchGitHub.mockRejectedValueOnce(new Error('Unexpected token < near sk-learn'))
    const failed = await f.service.search(request as never)
    expect(failed.sourceOutcomes.github.error).toBe('Unexpected token < near sk-learn')
    expect(failed.sourceOutcomes.arxiv.error).toBeNull()
    f.fetchGitHub.mockRejectedValueOnce('not an error')
    const unknown = await f.service.search(request as never)
    expect(unknown.sourceOutcomes.github.error).toBe('Unknown source error')
  })

  it('hides an uncertain end of an old record that was cut at 500 characters', async () => {
    const f = setup()
    f.fetchGitHub.mockRejectedValue(new Error('failed'))
    await f.service.search(request as never)
    const end = `https://ada:${secret.slice(0, 7)}`
    const old = `${'y'.repeat(499 - end.length)} ${end}`
    f.database
      .prepare("UPDATE discover_source_run SET error_message = ? WHERE source = 'github'")
      .run(old)
    expect(f.repository.getLatestDiscoverSnapshot()!.sourceOutcomes.github.error).toBe(
      `${'y'.repeat(499 - end.length)} https://${HIDDEN}`
    )
  })
})
