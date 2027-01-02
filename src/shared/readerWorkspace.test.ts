import { describe, expect, it } from 'vitest'
import { DEFAULT_READER_SETTINGS } from './readerState'
import {
  parseStrictReaderSettings,
  readerPaperArxivUrl,
  readerConfigSnapshotSchema,
  readerObsidianOpenRequestSchema,
  readerReportRequestSchema,
  readerStateUpdateRequestSchema
} from './readerWorkspace'

describe('readerWorkspace schemas and helpers', () => {
  it('validates settings against both readerState and reportReader relative directory rules', () => {
    expect(
      parseStrictReaderSettings({
        ...DEFAULT_READER_SETTINGS,
        enabled: true,
        dailyDir: 'Literatures/Digests/ArXiv_Daily',
        weeklyDir: 'Literatures/Digests/ArXiv_Weekly',
        notesDir: 'Literatures/Notes'
      })
    ).toMatchObject({ enabled: true, dailyDir: 'Literatures/Digests/ArXiv_Daily' })

    // Hidden segment rejected by reportRelativeDirSchema even if plain relative path.
    expect(() =>
      parseStrictReaderSettings({
        ...DEFAULT_READER_SETTINGS,
        dailyDir: '.hidden/daily'
      })
    ).toThrow()

    expect(() =>
      parseStrictReaderSettings({
        ...DEFAULT_READER_SETTINGS,
        weeklyDir: '../escape'
      })
    ).toThrow()

    expect(() =>
      parseStrictReaderSettings({
        ...DEFAULT_READER_SETTINGS,
        notesDir: 'a/b/c/d/e/f/g/h/i'
      })
    ).toThrow()
  })

  it('rejects unknown fields on report, state update, config, and obsidian requests', () => {
    expect(readerReportRequestSchema.parse({ kind: 'daily', date: '2026-12-20' })).toEqual({
      kind: 'daily',
      date: '2026-12-20'
    })
    expect(() =>
      readerReportRequestSchema.parse({ kind: 'daily', root: '/tmp/evil' } as never)
    ).toThrow()
    expect(() =>
      readerStateUpdateRequestSchema.parse({
        expectedScope: 'src_abc123',
        change: { arxivId: '2601.00001' }
      })
    ).toThrow()
    const validToken = 'a'.repeat(64)
    expect(
      readerObsidianOpenRequestSchema.parse({
        kind: 'weekly',
        date: '2026-12-20',
        expectedScope: 'src_abc123',
        expectedTarget: validToken,
        format: 'json',
        arxivId: '2601.00001v2'
      })
    ).toEqual({
      kind: 'weekly',
      date: '2026-12-20',
      expectedScope: 'src_abc123',
      expectedTarget: validToken,
      format: 'json',
      arxivId: '2601.00001'
    })
    expect(() =>
      readerObsidianOpenRequestSchema.parse({
        kind: 'weekly',
        date: '2026-12-20',
        expectedScope: 'src_abc123',
        expectedTarget: validToken,
        format: 'auto'
      } as never)
    ).toThrow()
    expect(() =>
      readerObsidianOpenRequestSchema.parse({
        kind: 'weekly',
        date: '2026-12-20',
        expectedScope: 'src_abc123',
        format: 'json'
      } as never)
    ).toThrow()
    expect(() =>
      readerObsidianOpenRequestSchema.parse({
        kind: 'weekly',
        date: '2026-12-20',
        expectedScope: 'src_abc123',
        expectedTarget: '/tmp/not-a-token',
        format: 'json'
      } as never)
    ).toThrow()
    expect(() =>
      readerObsidianOpenRequestSchema.parse({ kind: 'weekly', date: '2026-12-20' } as never)
    ).toThrow()
    expect(
      readerConfigSnapshotSchema.parse({
        settings: DEFAULT_READER_SETTINGS,
        effectiveRoot: null,
        origin: 'disabled',
        envOverridePath: null,
        status: 'disabled',
        detail: 'Reader is disabled.',
        sourceScope: null
      }).status
    ).toBe('disabled')
  })

  it('only accepts a confirmation receipt on an enabled, resolved, ready source', () => {
    const ready = {
      settings: { ...DEFAULT_READER_SETTINGS, enabled: true, root: '/tmp/reader' },
      effectiveRoot: '/tmp/reader',
      origin: 'reader-custom',
      status: 'ready',
      envOverridePath: null,
      detail: 'Ready.',
      sourceScope: 'src_abc123',
      rootConfirmationAccepted: true
    }
    expect(readerConfigSnapshotSchema.parse(ready)).toEqual(ready)
    for (const patch of [
      { settings: DEFAULT_READER_SETTINGS },
      { effectiveRoot: null },
      { sourceScope: null },
      { status: 'unavailable' },
      { origin: 'disabled' },
      { origin: 'unconfigured' },
      { rootConfirmationAccepted: false },
      { rootConfirmationToken: 'ab'.repeat(32) }
    ]) {
      expect(readerConfigSnapshotSchema.safeParse({ ...ready, ...patch }).success).toBe(false)
    }
    expect(() =>
      parseStrictReaderSettings({ ...ready.settings, rootConfirmationAccepted: true })
    ).toThrow()
  })

  it('restricts a replacement challenge to unavailable roots and rejects it in ordinary saves', () => {
    const rootConfirmationToken = 'a0'.repeat(32)
    const snapshot = {
      settings: { ...DEFAULT_READER_SETTINGS, enabled: true, root: '/tmp/reader' },
      effectiveRoot: '/tmp/reader',
      origin: 'reader-custom',
      envOverridePath: null,
      status: 'unavailable',
      detail: 'Folder changed.',
      sourceScope: null,
      rootConfirmationToken
    }
    expect(readerConfigSnapshotSchema.parse(snapshot)).toEqual(snapshot)
    for (const change of [
      { rootConfirmationToken: 'A'.repeat(64) },
      { rootConfirmationToken: 'a'.repeat(63) },
      { status: 'ready' },
      { origin: 'disabled' },
      { effectiveRoot: null },
      { sourceScope: 'valid-scope' },
      { settings: { ...snapshot.settings, enabled: false } }
    ]) {
      expect(readerConfigSnapshotSchema.safeParse({ ...snapshot, ...change }).success).toBe(false)
    }
    expect(() =>
      parseStrictReaderSettings({ ...snapshot.settings, rootConfirmationToken })
    ).toThrow()
  })

  it('formats arXiv URLs', () => {
    expect(readerPaperArxivUrl('2601.00001')).toBe('https://arxiv.org/abs/2601.00001')
  })
})
