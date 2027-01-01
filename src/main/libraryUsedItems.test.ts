import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { LocalAgentService } from '../core/agents/localAgentService'
import { AnalysisService } from '../core/analysis/analysisService'
import { LlmWikiInboxService } from '../core/integrations/llmWikiInboxService'
import { LlmWikiPromotionService } from '../core/integrations/llmWikiPromotionService'
import { Lab, day, work } from '../core/storage/library/lab.testSupport'
import type { WorkRecord } from '../shared/library'
import type { LibraryEditions } from './libraryEditions'
import { LibraryService } from './libraryService'

/**
 * R4-2: nothing uses the content of a stored item whose row is damaged or is another paper now.
 * The real services and storage with a synthetic model and synthetic files.
 */
const P = '2612.00001'
const Q = '2612.00002'
const REPOSITORY = 'tool'

function start(withLibrary = true, triage: 'saved' | 'new' = 'saved') {
  const lab = new Lab()
    .item('v', { externalId: P, title: 'Paper P', triage })
    .item(REPOSITORY, { source: 'github', kind: 'repository', title: 'Tool' })
    .session('s', day(3), [{ id: 'v', externalId: P, title: 'Paper P' }])
  const { repository } = lab
  const library = withLibrary
    ? new LibraryService({
        database: lab.database,
        userData: lab.userData,
        repository,
        editions: {
          generation: 0,
          findScope: async () => undefined,
          isCurrent: () => true,
          openScope: null
        } as unknown as LibraryEditions,
        recordedIds: async () => null,
        check: () => undefined
      })
    : null
  library?.takeOver()
  const model = vi.fn(async (item: { title: string }) => ({
    content: `About ${item.title}`,
    inputTokens: null,
    outputTokens: null
  }))
  const providers = {
    getExecutionProfile: async () => ({ id: 'local', name: 'Local', model: 'fixture' })
  }
  const analysis = new AnalysisService(repository, providers as never, model as never)
  const prepare = vi.fn(async (): Promise<never> => {
    throw new Error('Prepared')
  })
  const adapter = { prepare, confirm: vi.fn(), dispose: vi.fn() }
  const promotion = new LlmWikiPromotionService(repository, adapter as never)
  const capture = new LlmWikiInboxService(
    {
      readRecordForUse: (id) => repository.readRecordForUse(id),
      recheckForUse: (id) => repository.recheckForUse(id),
      saveReceipt: vi.fn(),
      getLatestReceipt: () => null
    },
    adapter as never
  )
  /** Another program changes the row. */
  const elsewhere = (id: string, externalId: string, title: string, state = 'saved') => {
    const other = new Database(lab.path)
    other
      .prepare(
        `UPDATE discovery_item SET external_id = ?, title = ?, triage_state = ?,
                triage_updated_at = ? WHERE id = ?`
      )
      .run(externalId, title, state === 'damaged' ? 'saved' : state, day(4), id)
    if (state === 'damaged')
      other.prepare("UPDATE discovery_item SET triage_updated_at = 'never' WHERE id = ?").run(id)
    other.close()
  }
  const analyses = async () =>
    ((await library?.call('work', [work(P)]))?.value as WorkRecord).analyses.map(
      ({ artifact }) => artifact.content
    )
  const agent = vi.fn(async () => 'About the paper')
  const localAgent = new LocalAgentService({
    resolveExecutable: async () => {
      find()
      return '/synthetic/codex'
    },
    execute: agent,
    environment: {}
  })
  /** Runs while the local agent is looked for. */
  let find = (): void => undefined
  const withAgent = new AnalysisService(
    repository,
    providers as never,
    model as never,
    localAgent.analyze.bind(localAgent)
  )
  return {
    ...{ lab, library, model, providers, analysis, promotion, capture, adapter, prepare },
    ...{ elsewhere, analyses, agent, withAgent },
    whileFinding: (work: () => void) => void (find = work)
  }
}

describe('R4-2: a stored item that something uses', () => {
  it.each([
    ['is another paper', Q, 'Paper Q', 'saved'],
    ['is damaged', P, 'Paper P', 'damaged']
  ])('is refused before the model when it %s', async (_name, externalId, title, state) => {
    const app = start()
    await app.analysis.analyzeItem('v')
    app.elsewhere('v', externalId, title, state)
    app.model.mockClear()
    await expect(app.analysis.analyzeItem('v')).rejects.toThrow('Nothing was saved')
    expect(app.model).not.toHaveBeenCalled()
    await expect(app.promotion.preview('v')).rejects.toThrow('Nothing was saved')
    expect(app.prepare).not.toHaveBeenCalled()
    // Also when the row is right again, nothing of the other paper is in the work.
    app.elsewhere('v', P, 'Paper P')
    expect(await app.analyses()).toEqual(['About Paper P'])
    await app.analysis.analyzeItem('v')
    expect(await app.analyses()).toHaveLength(2)
  })

  it('is refused before a capture', async () => {
    const app = start()
    await expect(app.capture.preview(REPOSITORY)).rejects.toThrow('Prepared')
    app.elsewhere(REPOSITORY, REPOSITORY, 'Tool', 'damaged')
    await expect(app.capture.preview(REPOSITORY)).rejects.toThrow('Nothing was saved')
    expect(app.prepare).toHaveBeenCalledOnce()
  })

  it('is judged again when the result is stored', async () => {
    const app = start()
    app.model.mockImplementationOnce(async (item) => {
      app.elsewhere('v', Q, 'Paper Q')
      return { content: `About ${item.title}`, inputTokens: null, outputTokens: null }
    })
    await expect(app.analysis.analyzeItem('v')).rejects.toThrow('Nothing was saved')
    expect(app.lab.rows('SELECT * FROM analysis_artifact')).toEqual([])
  })

  it('says as before that an item is unknown', async () => {
    const app = start()
    await expect(app.analysis.analyzeItem('none')).rejects.toThrow('Unknown discovery item')
  })

  it('is used as before in a start without a library', async () => {
    const app = start(false)
    app.elsewhere('v', Q, 'Paper Q', 'damaged')
    expect(await app.analysis.analyzeItem('v')).toMatchObject({ content: 'About Paper Q' })
    expect(app.lab.hasLibrary()).toBe(false)
  })
})

/** A preview that a promotion or a capture can confirm. */
const previewOf = (use: 'promotion' | 'capture') => ({
  preview: {
    ready: true,
    vaultLabel: 'llm-wiki',
    blockers: [],
    contractHash: 'c'.repeat(64),
    evidenceBoundary: 'Metadata only.',
    ...(use === 'capture'
      ? {
          version: 'llm-wiki-inbox-preview-v1',
          destination: 'Inbox',
          intendedPaths: [
            'Inbox/TheRSS_2026-11-27_edge.md',
            'log.md',
            'Automation_Conversations/a.json'
          ]
        }
      : {
          version: 'llm-wiki-promotion-preview-v1',
          level: 'L2',
          routingRationale: 'Important reference',
          intendedPaths: [
            'raw/papers/Researcher_2026.pdf',
            'raw/paper_records/Researcher_2026.md',
            'Literature/Paper_Notes/L2_Structured/Model_Compression/Researcher_2026.md',
            'Literature/Paper_Notes/Paper_Notes_Index.md',
            'index.md',
            'log.md'
          ],
          pdf: { pageCount: 12, byteSize: 120_000, sha256: 'c'.repeat(64) }
        })
  }
})
const ADDRESS = `https://arxiv.org/abs/${P}`

describe('a stored item that changes during a wait', () => {
  it.each(['capture', 'promotion'] as const)(
    'U1: a %s judges it again at the confirmation and drops the preview',
    async (use) => {
      const app = start()
      const id = use === 'capture' ? REPOSITORY : 'v'
      app.lab.sql("UPDATE discovery_item SET url = ? WHERE id = 'v'", ADDRESS)
      app.prepare.mockResolvedValueOnce(previewOf(use) as never)
      const { previewId } = await app[use].preview(id)
      if (use === 'capture') app.elsewhere(id, REPOSITORY, 'Tool', 'damaged')
      else app.elsewhere(id, Q, 'Paper Q')
      await expect(app[use].confirm(String(previewId))).rejects.toThrow('Nothing was saved')
      expect(app.adapter.confirm).not.toHaveBeenCalled()
      expect(app.adapter.dispose).toHaveBeenCalledOnce()
    }
  )

  it.each(['capture', 'promotion'] as const)(
    'a %s judges it again after it dropped an earlier preview',
    async (use) => {
      const app = start()
      const id = use === 'capture' ? REPOSITORY : 'v'
      app.lab.sql("UPDATE discovery_item SET url = ? WHERE id = 'v'", ADDRESS)
      app.prepare.mockResolvedValueOnce(previewOf(use) as never)
      await app[use].preview(id)
      app.adapter.dispose.mockImplementationOnce(async () =>
        app.elsewhere(id, use === 'capture' ? REPOSITORY : P, 'Other', 'damaged')
      )
      await expect(app[use].preview(id)).rejects.toThrow('Nothing was saved')
      expect(app.prepare).toHaveBeenCalledOnce()
      // The refusal leaves the item free for another preview.
      app.elsewhere(id, use === 'capture' ? REPOSITORY : P, 'Repaired')
      await expect(app[use].preview(id)).rejects.toThrow('Prepared')
    }
  )

  it.each([
    ['a search result', true],
    ['a stored item', false]
  ])('U2: an analysis of %s asks no model after the provider answered', async (_name, isFound) => {
    const app = start()
    if (isFound) app.library!.useSessionItem('analysis', 's', 'v')
    app.providers.getExecutionProfile = async () => {
      app.elsewhere('v', Q, 'Other')
      return { id: 'local', name: 'Local', model: 'fixture' }
    }
    await expect(app.analysis.analyzeItem('v')).rejects.toThrow('Nothing was saved')
    expect(app.model).not.toHaveBeenCalled()
    expect(app.lab.rows('SELECT * FROM analysis_artifact')).toEqual([])
  })

  it('U2: an analysis asks no model for an item that is gone', async () => {
    const app = start()
    app.providers.getExecutionProfile = async () => {
      app.lab.sql("DELETE FROM discovery_item WHERE id = 'v'")
      return { id: 'local', name: 'Local', model: 'fixture' }
    }
    await expect(app.analysis.analyzeItem('v')).rejects.toThrow('Nothing was saved')
    expect(app.model).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'U2: a local agent gets it only while it is right, with a library: %s',
    async (hasLibrary) => {
      const app = start(hasLibrary)
      app.whileFinding(() => app.elsewhere('v', Q, 'Other'))
      const analysis = app.withAgent.analyzeItem('v', { runner: 'codex' })
      if (hasLibrary) await expect(analysis).rejects.toThrow('Nothing was saved')
      else await expect(analysis).resolves.toMatchObject({ content: 'About the paper' })
      expect(app.agent).toHaveBeenCalledTimes(hasLibrary ? 0 : 1)
    }
  )

  it.each(['damaged', 'saved'])('U3: no search result replaces a row (%s)', async (state) => {
    const app = start()
    app.elsewhere('v', state === 'damaged' ? P : Q, 'Other', state)
    await expect(
      (async () => {
        app.library!.useSessionItem('analysis', 's', 'v')
        await app.analysis.analyzeItem('v')
      })()
    ).rejects.toThrow()
    expect(app.model).not.toHaveBeenCalled()
  })

  it.each(['analysis', 'promotion', 'capture'] as const)(
    'U4: a dismissed one that was never saved stays dismissed (%s)',
    async (use) => {
      const app = start(true, 'new')
      const id = use === 'capture' ? REPOSITORY : 'v'
      const key = use === 'capture' ? `item:${REPOSITORY}` : work(P)
      const found =
        use === 'capture'
          ? { id, source: 'github', kind: 'repository', title: 'Updated' }
          : { id, externalId: P, title: 'Updated' }
      app.lab.session('s2', day(5), [found])
      app.lab.sql("UPDATE discover_result SET url = ? WHERE item_id = 'v'", ADDRESS)
      const mark = async (value: boolean) => {
        const change = { kind: 'mark', mark: 'dismissed', key, value, by: 'user' }
        const origin = { kind: 'item', itemId: id }
        const reply = await app.library!.call('change', [{ ...change, origin }])
        expect(reply.value).toMatchObject({ result: 'done' })
      }
      const row = () =>
        app.lab.rows(
          `SELECT d.triage_state, l.before_dismiss, d.title, w.saved_at
           FROM discovery_item d JOIN library_item l ON l.item_id = d.id
           JOIN library_work w ON w.work_key = l.work_key WHERE d.id = ?`,
          id
        )[0]
      app.library!.takeOver()
      await mark(true)
      app.library!.useSessionItem(use, 's2', id)
      if (use === 'analysis') await app.analysis.analyzeItem(id)
      else await expect(app[use].preview(id)).rejects.toThrow('Prepared')
      app.library!.takeOver()
      const kept = { title: 'Updated', saved_at: null }
      expect(row()).toEqual({ ...kept, triage_state: 'dismissed', before_dismiss: 'new' })
      await mark(false)
      expect(row()).toEqual({ ...kept, triage_state: 'new', before_dismiss: null })
    }
  )
})
