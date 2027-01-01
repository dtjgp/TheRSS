import { symlink, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResearchRepository } from '../core/storage/researchRepository'
import {
  cleanupRoots,
  CURRENT_NOTES,
  dailyFile,
  dailyJson,
  jsonPaper,
  l1Note,
  makeRoot,
  put,
  weeklyFile
} from '../core/integrations/reportReader.fixtures'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createReaderService } from './readerService'

const databases: Database.Database[] = []

function makeRepository(): ResearchRepository {
  const db = new Database(':memory:')
  databases.push(db)
  return new ResearchRepository(db)
}

afterEach(async () => {
  await cleanupRoots()
  for (const db of databases.splice(0)) db.close()
})

describe('ReaderService main-process integration', () => {
  it('defaults to disabled with no implicit home scan and stops all reads when disabled', async () => {
    const repository = makeRepository()
    const openExternal = vi.fn()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal
    })

    const config = await service.getConfig()
    expect(config.status).toBe('disabled')
    expect(config.origin).toBe('disabled')
    expect(config.effectiveRoot).toBeNull()
    expect(config.sourceScope).toBeNull()

    const report = await service.readReport({ kind: 'daily' })
    expect(report.readerEnabled).toBe(false)
    expect(report.result).toBeNull()

    const state = await service.getState()
    expect(state).toEqual({ sourceScope: null, state: { papers: [] } })

    await expect(
      service.updateState({
        expectedScope: 'src_00000000000000000000000000000000',
        change: { arxivId: '2601.00001', bookmarked: true }
      })
    ).rejects.toThrow('No active reader source')
  })

  it('applies env > reader-custom > wiki-custom > unconfigured precedence without hidden scans', async () => {
    const repository = makeRepository()
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    const rootEnv = await makeRoot()
    const envOverride: { path: string | undefined } = { path: undefined }

    const service = createReaderService({
      repository,
      getEnvPath: () => envOverride.path,
      openExternal: vi.fn()
    })

    // Enabled with no root and no wiki custom path -> unconfigured (never scans ~/Obsidian).
    let config = await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true })
    expect(config.status).toBe('unconfigured')
    expect(config.origin).toBe('unconfigured')
    expect(config.effectiveRoot).toBeNull()

    // Reuse existing wiki custom folder when reader.root is null.
    repository.saveLlmWikiVaultPath(rootA)
    config = await service.getConfig()
    expect(config.status).toBe('ready')
    expect(config.origin).toBe('wiki-custom')
    expect(config.effectiveRoot).toBe(rootA)

    // Explicit reader root overrides wiki custom folder.
    config = await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: rootB })
    expect(config.origin).toBe('reader-custom')
    expect(config.effectiveRoot).toBe(rootB)

    // Environment override takes highest precedence and reports override path.
    envOverride.path = rootEnv
    config = await service.getConfig()
    expect(config.origin).toBe('env')
    expect(config.effectiveRoot).toBe(rootEnv)
    expect(config.envOverridePath).toBe(rootEnv)
  })

  it('reads daily/weekly editions, enforces module toggles, and validates relative mappings strictly', async () => {
    const repository = makeRepository()
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    await put(root, `${CURRENT_NOTES}/Note_2601.00001.md`, l1Note('2601.00001'))
    await put(
      root,
      weeklyFile('2026-12-20', 'json'),
      JSON.stringify({
        schemaVersion: 1,
        kind: 'weekly',
        source: 'arxiv',
        date: '2026-12-20',
        coverageStart: '2026-12-14',
        coverageEnd: '2026-12-20',
        executedAt: '2026-12-21T08:00:00Z',
        runStatus: 'completed',
        selected: 1,
        scanned: 50,
        papers: [
          {
            arxivId: '2601.00001',
            title: 'Weekly Pick',
            priority: 'direct',
            score: 9,
            reason: 'Top weekly pick',
            sourceDate: '2026-12-01'
          }
        ]
      })
    )

    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal: vi.fn()
    })

    // Hidden relative folder rejected by reportRelativeDirSchema.
    await expect(
      service.saveSettings({
        ...DEFAULT_READER_SETTINGS,
        enabled: true,
        root,
        dailyDir: '.hidden/daily'
      })
    ).rejects.toThrow()

    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      daily: true,
      weekly: false,
      linkNotes: true
    })

    const daily = await service.readReport({ kind: 'daily', arxivId: '2601.00001' })
    expect(daily.moduleEnabled).toBe(true)
    expect(daily.result?.status).toBe('completed')
    expect(daily.result?.note?.status).toBe('available')
    expect(daily.result?.note?.level).toBe('L1')

    // Weekly disabled -> no read performed.
    const weeklyOff = await service.readReport({ kind: 'weekly' })
    expect(weeklyOff.moduleEnabled).toBe(false)
    expect(weeklyOff.result).toBeNull()

    // Turn weekly on and linkNotes off -> note reports disabled.
    await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      daily: true,
      weekly: true,
      linkNotes: false
    })
    const weeklyOn = await service.readReport({ kind: 'weekly', arxivId: '2601.00001' })
    expect(weeklyOn.result?.coverageStart).toBe('2026-12-14')
    expect(weeklyOn.result?.executedAt).toBe('2026-12-21T08:00:00Z')
    expect(weeklyOn.result?.note?.status).toBe('disabled')
  })

  it('prevents cross-source state writes and preserves state across disconnect and reconnect', async () => {
    const repository = makeRepository()
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal: vi.fn()
    })

    const configA = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootA
    })
    const scopeA = configA.sourceScope!
    expect(scopeA).toMatch(/^src_[a-f0-9]{32}$/u)

    const updated = await service.updateState({
      expectedScope: scopeA,
      change: {
        arxivId: '2601.00001',
        bookmarked: true,
        read: true,
        expectedProjects: [],
        projects: ['PILOT'],
        expectedNotes: [],
        notes: ['Saved note']
      }
    })
    expect(updated.state.papers).toHaveLength(1)

    // Stale expectedNotes conflict is rejected before mutating SQLite.
    await expect(
      service.updateState({
        expectedScope: scopeA,
        change: {
          arxivId: '2601.00001',
          expectedNotes: [],
          notes: ['Stale overwrite']
        }
      })
    ).rejects.toThrow('Reader state changed')

    // Switch to rootB: stale writes referencing scopeA are rejected!
    const configB = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootB
    })
    const scopeB = configB.sourceScope!
    expect(scopeB).not.toBe(scopeA)
    await expect(
      service.updateState({
        expectedScope: scopeA,
        change: { arxivId: '2601.00001', bookmarked: false }
      })
    ).rejects.toThrow('active reader source changed')
    expect((await service.getState(scopeB)).state.papers).toEqual([])

    // Disconnect then reconnect rootA -> saved SQLite state is preserved intact!
    await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: false, root: null })
    expect((await service.getConfig()).status).toBe('disabled')
    await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root: rootA })
    const restored = await service.getState(scopeA)
    expect(restored.state.papers[0]).toMatchObject({
      arxivId: '2601.00001',
      bookmarked: true,
      read: true,
      projects: ['PILOT'],
      notes: ['Saved note']
    })
  })

  it('gates Obsidian handoff by settings.obsidian and verifies returned tokens before opening', async () => {
    const repository = makeRepository()
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    await put(root, `${CURRENT_NOTES}/Verified_Note.md`, l1Note('2601.00001'))
    const openExternal = vi.fn()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal
    })

    const offConfig = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      obsidian: false
    })
    const scope = offConfig.sourceScope!
    const readEnv = await service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const editionTok = readEnv.result?.editionToken
    const noteTok = readEnv.result?.noteToken
    expect(editionTok).toMatch(/^[0-9a-f]{64}$/u)
    expect(noteTok).toMatch(/^[0-9a-f]{64}$/u)
    expect(noteTok).not.toBe(editionTok)

    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok!,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('Obsidian handoff is turned off')

    await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root, obsidian: true })
    // Swapped tokens (editionToken used for note, noteToken used for edition) MUST fail closed.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: editionTok!,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok!,
        format: 'json'
      })
    ).rejects.toThrow('target changed or could not be verified')

    // Valid returned noteToken opens the exact verified note.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok!,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).resolves.toEqual({ opened: true })
    expect(openExternal).toHaveBeenCalledWith(expect.stringContaining('obsidian://open?path='))
    expect(openExternal).toHaveBeenCalledWith(expect.stringContaining('Verified_Note.md'))

    // Mutating the note content or deleting it invalidates the old noteToken immediately.
    openExternal.mockClear()
    await put(root, `${CURRENT_NOTES}/Verified_Note.md`, `${l1Note('2601.00001')}\nEdited.\n`)
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok!,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')
    await unlink(join(root, `${CURRENT_NOTES}/Verified_Note.md`))
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok!,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('blocks concurrent readReport, updateState, and openInObsidian when saveSettings disables or switches the source', async () => {
    const repository = makeRepository()
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    await put(root, `${CURRENT_NOTES}/Note_2601.00001.md`, l1Note('2601.00001'))
    const openExternal = vi.fn()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal
    })

    const cfg = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      obsidian: true
    })
    const scope = cfg.sourceScope!
    const initial = await service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const noteTok = initial.result!.noteToken!

    // Launch all three operations concurrently and immediately disable the reader before they settle.
    const readPromise = service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const writeOutcome = service
      .updateState({
        expectedScope: scope,
        change: { arxivId: '2601.00001', bookmarked: true }
      })
      .then(
        () => null,
        (err: unknown) => (err instanceof Error ? err : new Error(String(err)))
      )
    const openOutcome = service
      .openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok,
        format: 'json',
        arxivId: '2601.00001'
      })
      .then(
        () => null,
        (err: unknown) => (err instanceof Error ? err : new Error(String(err)))
      )
    await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: false, root: null })

    const readResult = await readPromise
    expect(readResult.result).toBeNull()
    expect(readResult.readerEnabled).toBe(false)
    const writeErr = await writeOutcome
    const openErr = await openOutcome
    expect(writeErr).toBeInstanceOf(Error)
    expect(writeErr?.message).toMatch(/No active reader source|source changed/iu)
    expect(openErr).toBeInstanceOf(Error)
    expect(openErr?.message).toMatch(/turned off|changed|superseded/iu)
    expect(openExternal).not.toHaveBeenCalled()
    expect(repository.getReaderState(scope).papers).toEqual([])

    // Missing or malformed expectedTarget is rejected strictly at schema validation.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        format: 'json'
      })
    ).rejects.toThrow()
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: 'not-a-64-hex-token',
        format: 'json'
      })
    ).rejects.toThrow()

    // Token from Source A cannot open an identically structured edition in Source B after switching sources.
    const rootB = await makeRoot()
    await put(
      rootB,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    await put(rootB, `${CURRENT_NOTES}/Note_2601.00001.md`, l1Note('2601.00001'))
    const cfgB = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: rootB,
      obsidian: true
    })
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: cfgB.sourceScope!,
        expectedTarget: noteTok,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('hands off only verified format/date targets and refuses mismatched companion Markdown, duplicate notes, or incomplete scans', async () => {
    const repository = makeRepository()
    const root = await makeRoot()
    await put(
      root,
      dailyFile('2026-12-20', 'json'),
      dailyJson('2026-12-20', [jsonPaper('2601.00001', { priority: 'direct', score: 9 })])
    )
    // Companion Markdown with mismatched frontmatter date 2026-12-19
    await put(
      root,
      dailyFile('2026-12-20', 'md'),
      `---\ntype: feed\nsource: arxiv\ndate: '2026-12-19'\nrun_status: completed\nselected: 1\n---\n# Wrong date\n`
    )
    await put(root, `${CURRENT_NOTES}/Verified.md`, l1Note('2601.00001'))
    const openExternal = vi.fn()
    const service = createReaderService({
      repository,
      getEnvPath: () => undefined,
      openExternal
    })

    const cfg = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      obsidian: true
    })
    const scope = cfg.sourceScope!
    const initial = await service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const editionTok = initial.result!.editionToken!
    const noteTok = initial.result!.noteToken!

    // JSON digest opens the exact verified JSON file, never the mismatched Markdown file.
    await service.openInObsidian({
      kind: 'daily',
      date: '2026-12-20',
      expectedScope: scope,
      expectedTarget: editionTok,
      format: 'json'
    })
    expect(openExternal).toHaveBeenLastCalledWith(
      expect.stringContaining('ArXiv_Daily_2026-12-20.json')
    )

    // Requesting Markdown format fails closed because the Markdown frontmatter date is mismatched.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: editionTok,
        format: 'markdown'
      })
    ).rejects.toThrow('target changed or could not be verified')

    // Adding a duplicate same-ID note makes resolution ambiguous -> refuse note handoff fail-closed.
    await put(root, `${CURRENT_NOTES}/Duplicate.md`, l1Note('2601.00001'))
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')
    await unlink(join(root, `${CURRENT_NOTES}/Duplicate.md`))

    // Adding a symlink inside the notes folder makes the note scan incomplete -> refuse note handoff fail-closed.
    await symlink(
      join(root, `${CURRENT_NOTES}/Verified.md`),
      join(root, `${CURRENT_NOTES}/Symlink_Note.md`)
    )
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: noteTok,
        format: 'json',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')
  })

  it('rejects unsafe/missing roots, scope mismatches, unverified Obsidian notes, and supports custom dirs & verified Markdown handoff', async () => {
    const repository = makeRepository()
    const openExternal = vi.fn(async () => undefined)
    const root = await makeRoot()
    const linkedRoot = join(root, 'linked-root')
    await symlink(root, linkedRoot)
    const envOverride: { path: string | undefined } = { path: 'relative/invalid/path' }

    const service = createReaderService({
      repository,
      getEnvPath: () => envOverride.path,
      openExternal
    })

    // Relative / invalid env override fails closed cleanly.
    let cfg = await service.saveSettings({ ...DEFAULT_READER_SETTINGS, enabled: true })
    expect(cfg.status).toBe('unavailable')
    expect(cfg.origin).toBe('env')
    const envFailRead = await service.readReport({ kind: 'daily' })
    expect(envFailRead.result).toBeNull()

    // Missing root and symlinked root fail closed.
    envOverride.path = undefined
    cfg = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: join(root, 'does-not-exist')
    })
    expect(cfg.status).toBe('unavailable')
    const missingRead = await service.readReport({ kind: 'daily' })
    expect(missingRead.result).toBeNull()
    expect(await service.getState()).toEqual({ sourceScope: null, state: { papers: [] } })

    cfg = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root: linkedRoot
    })
    expect(cfg.status).toBe('unavailable')

    // Custom relative directories + Markdown digest + nested verified note + corrupt frontmatter sibling check.
    await put(
      root,
      'Custom/Daily/ArXiv_Daily_2026-12-20.md',
      [
        '---',
        'type: feed',
        'source: arxiv',
        "date: '2026-12-20'",
        'run_status: completed',
        'scanned: 10',
        'selected: 2',
        '---',
        '# Custom Daily',
        '',
        '## Selected papers',
        '',
        '### 1. Alpha Paper — 9/10 direct',
        '| arXiv / categories | [2601.00001](https://arxiv.org/abs/2601.00001) |',
        '',
        '### 2. Beta Paper — 7/10 adjacent',
        '| arXiv / categories | [2601.00002](https://arxiv.org/abs/2601.00002) |'
      ].join('\n')
    )
    await put(root, 'Custom/Notes/sub/Note_2601.00001.md', l1Note('2601.00001'))
    await put(root, 'Custom/Notes/bad_frontmatter.md', '---\narxiv_id: not-a-valid-id\n---\nBody\n')

    cfg = await service.saveSettings({
      ...DEFAULT_READER_SETTINGS,
      enabled: true,
      root,
      daily: true,
      weekly: false,
      linkNotes: true,
      obsidian: false,
      dailyDir: 'Custom/Daily',
      notesDir: 'Custom/Notes'
    })
    expect(cfg.status).toBe('ready')
    const scope = cfg.sourceScope!

    // Weekly disabled returns moduleEnabled: false.
    const weeklyOff = await service.readReport({ kind: 'weekly' })
    expect(weeklyOff.moduleEnabled).toBe(false)
    expect(weeklyOff.result).toBeNull()

    // getState & updateState reject mismatched scope.
    const wrongScope = 'src_ffffffffffffffffffffffffffffffff'
    await expect(service.getState(wrongScope)).rejects.toThrow('source changed')
    await expect(
      service.updateState({
        expectedScope: wrongScope,
        change: { arxivId: '2601.00001', read: true }
      })
    ).rejects.toThrow('source changed')

    // Read custom Markdown edition first to obtain the real editionToken.
    const mdRead = await service.readReport({
      kind: 'daily',
      date: '2026-12-20',
      arxivId: '2601.00001'
    })
    const mdEditionTok = mdRead.result!.editionToken!
    expect(mdEditionTok).toMatch(/^[0-9a-f]{64}$/u)
    // Sibling with unparseable arxiv_id frontmatter makes note scan incomplete -> no noteToken issued.
    expect(mdRead.result?.noteToken).toBeUndefined()
    const dummyToken = '0'.repeat(64)

    // openInObsidian rejected while obsidian toggle is off.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: mdEditionTok,
        format: 'markdown'
      })
    ).rejects.toThrow('turned off')

    // Enable Obsidian handoff.
    cfg = await service.saveSettings({
      ...cfg.settings,
      obsidian: true
    })
    expect(cfg.status).toBe('ready')

    // Wrong scope rejected.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: wrongScope,
        expectedTarget: mdEditionTok,
        format: 'markdown'
      })
    ).rejects.toThrow('source changed')

    // Unverified edition date/format rejected.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: mdEditionTok,
        format: 'json'
      })
    ).rejects.toThrow('target changed or could not be verified')

    // Missing note rejected.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: dummyToken,
        format: 'markdown',
        arxivId: '2601.00002'
      })
    ).rejects.toThrow('target changed or could not be verified')

    // Incomplete note scan (corrupt sibling) -> fail-closed rejection even with a syntactically valid token.
    await expect(
      service.openInObsidian({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: scope,
        expectedTarget: dummyToken,
        format: 'markdown',
        arxivId: '2601.00001'
      })
    ).rejects.toThrow('target changed or could not be verified')

    // Verified Markdown digest opens cleanly in Obsidian using its real returned editionToken.
    const openedMd = await service.openInObsidian({
      kind: 'daily',
      date: '2026-12-20',
      expectedScope: scope,
      expectedTarget: mdEditionTok,
      format: 'markdown'
    })
    expect(openedMd).toEqual({ opened: true })
    expect(openExternal).toHaveBeenCalledWith(expect.stringContaining('obsidian://open?path='))
    expect(openExternal).toHaveBeenCalledWith(
      expect.stringContaining(encodeURIComponent('ArXiv_Daily_2026-12-20.md'))
    )
  })
})
