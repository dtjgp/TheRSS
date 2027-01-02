import { describe, expect, it } from 'vitest'
import {
  DEFAULT_READER_SETTINGS,
  READER_NOTE_MAX_LENGTH,
  READER_NOTES_MAX,
  READER_PROJECT_MAX_LENGTH,
  READER_PROJECTS_MAX,
  READER_STATE_MAX_PAPERS,
  readerChangeSchema,
  readerScopeSchema,
  readerSettingsSchema,
  readerStateSchema
} from './readerState'

const PAPER = { arxivId: '2612.01234', bookmarked: false, read: false, projects: [], notes: [] }

describe('reader change schema', () => {
  it('normalizes the paper version, project names and note line endings', () => {
    expect(
      readerChangeSchema.parse({
        arxivId: '2612.01234v3',
        projects: [' Edge pruning ', 'Edge pruning', '能耗'],
        expectedProjects: [' Edge pruning ', 'Edge pruning'],
        notes: ['First line\r\n\tsecond line 👩‍🔬'],
        expectedNotes: ['First line\r\n']
      })
    ).toEqual({
      arxivId: '2612.01234',
      projects: ['Edge pruning', '能耗'],
      expectedProjects: ['Edge pruning'],
      notes: ['First line\n\tsecond line 👩‍🔬'],
      expectedNotes: ['First line\n']
    })
  })

  it('accepts false and empty lists as real changes', () => {
    for (const patch of [
      { read: false },
      { bookmarked: false },
      { projects: [], expectedProjects: ['Edge'] },
      { notes: [], expectedNotes: ['Mine'] }
    ])
      expect(readerChangeSchema.parse({ arxivId: '2612.01234', ...patch })).toEqual({
        arxivId: '2612.01234',
        ...patch
      })
  })

  it.each([
    ['no patch key', {}],
    ['only an undefined patch key', { read: undefined }],
    ['an unknown key', { read: true, scope: 'other' }],
    ['a path as identity', { arxivId: '../2612.01234', read: true }],
    ['a non-boolean flag', { read: 1 }],
    ['a blank project', { projects: [' '] }],
    ['a project control character', { projects: ['a\nb'] }],
    ['a project bidi override', { projects: ['a\u202eb'] }],
    ['an overlong project', { projects: ['a'.repeat(READER_PROJECT_MAX_LENGTH + 1)] }],
    [
      'too many projects',
      { projects: Array.from({ length: READER_PROJECTS_MAX + 1 }, (_, i) => `p${i}`) }
    ],
    ['a blank note', { notes: ['\n '] }],
    ['a NUL in a note', { notes: ['a\u0000b'] }],
    ['a lone surrogate in a note', { notes: ['a\ud800b'] }],
    ['an overlong note', { notes: ['a'.repeat(READER_NOTE_MAX_LENGTH + 1)] }],
    ['too many notes', { notes: Array.from({ length: READER_NOTES_MAX + 1 }, () => 'note') }]
  ])('rejects %s', (_label, patch) => {
    // Valid prior values keep the invalid new value as the only reason for the rejection.
    const paired = {
      ...('projects' in patch && { expectedProjects: [] }),
      ...('notes' in patch && { expectedNotes: [] })
    }
    const result = readerChangeSchema.safeParse({ arxivId: '2612.01234', ...paired, ...patch })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.path[0])).not.toContain('expectedProjects')
    expect(result.error?.issues.map((issue) => issue.path[0])).not.toContain('expectedNotes')
  })

  it.each([
    ['a blank project', 'projects', 'expectedProjects', [' ']],
    ['a project control character', 'projects', 'expectedProjects', ['a\nb']],
    [
      'an overlong project',
      'projects',
      'expectedProjects',
      ['a'.repeat(READER_PROJECT_MAX_LENGTH + 1)]
    ],
    [
      'too many projects',
      'projects',
      'expectedProjects',
      Array.from({ length: READER_PROJECTS_MAX + 1 }, (_, i) => `p${i}`)
    ],
    ['a non-array', 'projects', 'expectedProjects', 'Edge'],
    ['a blank note', 'notes', 'expectedNotes', ['\n ']],
    ['a NUL in a note', 'notes', 'expectedNotes', ['a\u0000b']],
    ['an overlong note', 'notes', 'expectedNotes', ['a'.repeat(READER_NOTE_MAX_LENGTH + 1)]],
    [
      'too many notes',
      'notes',
      'expectedNotes',
      Array.from({ length: READER_NOTES_MAX + 1 }, () => 'note')
    ],
    ['null', 'notes', 'expectedNotes', null]
  ])('rejects %s as a prior value of %s', (_label, field, expected, value) => {
    const result = readerChangeSchema.safeParse({
      arxivId: '2612.01234',
      [field]: [],
      [expected]: value
    })
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([expected])
  })

  it.each([
    ['notes alone', { notes: ['New'] }, 'expectedNotes'],
    ['a note deletion alone', { notes: [] }, 'expectedNotes'],
    ['projects alone', { projects: ['New'] }, 'expectedProjects'],
    ['an undefined prior value', { notes: ['New'], expectedNotes: undefined }, 'expectedNotes'],
    ['prior notes without notes', { read: true, expectedNotes: [] }, 'expectedNotes'],
    ['prior projects without projects', { read: true, expectedProjects: [] }, 'expectedProjects'],
    [
      'one missing prior value of two',
      { notes: [], expectedNotes: [], projects: [] },
      'expectedProjects'
    ]
  ])('rejects %s', (_label, patch, field) => {
    const result = readerChangeSchema.safeParse({ arxivId: '2612.01234', ...patch })
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[field]])
  })
})

describe('reader state schema', () => {
  it('accepts a bounded unique paper list', () => {
    expect(readerStateSchema.parse({ papers: [PAPER] })).toEqual({ papers: [PAPER] })
  })

  it('rejects duplicate papers, extra fields and too many papers', () => {
    const many = Array.from({ length: READER_STATE_MAX_PAPERS + 1 }, (_, index) => ({
      ...PAPER,
      arxivId: `2612.${String(index).padStart(5, '0')}`
    }))
    for (const papers of [[PAPER, PAPER], [{ ...PAPER, path: '/tmp' }], many])
      expect(readerStateSchema.safeParse({ papers }).success).toBe(false)
  })
})

describe('reader scope schema', () => {
  it('accepts an opaque key and rejects paths, blanks and overlong values', () => {
    expect(readerScopeSchema.parse('a'.repeat(64))).toBe('a'.repeat(64))
    for (const scope of ['', ' ', '/Users/example/vault', 'a b', 'a\n', 'a'.repeat(129), 42])
      expect(readerScopeSchema.safeParse(scope).success).toBe(false)
  })
})

describe('reader settings schema', () => {
  it('defaults to a disabled reader without any root or mapping', () => {
    expect(DEFAULT_READER_SETTINGS).toEqual({
      root: null,
      daily: true,
      weekly: true,
      linkNotes: true,
      obsidian: false,
      format: 'auto',
      dailyDir: null,
      weeklyDir: null,
      notesDir: null,
      enabled: false
    })
    expect(readerSettingsSchema.parse(DEFAULT_READER_SETTINGS)).toEqual(DEFAULT_READER_SETTINGS)
  })

  it.each([
    ['relative root', { root: 'vault' }],
    ['root traversal', { root: '/tmp/../etc' }],
    ['absolute mapping', { dailyDir: '/tmp/daily' }],
    ['mapping traversal', { weeklyDir: 'a/../../b' }],
    ['mapping backslash', { notesDir: 'a\\b' }],
    ['mapping format character', { notesDir: 'notes\u202e' }],
    ['empty mapping', { dailyDir: '' }],
    ['unknown format', { format: 'html' }],
    ['non-boolean flag', { enabled: 'true' }],
    ['unknown key', { extra: true }]
  ])('rejects %s', (_label, patch) => {
    expect(readerSettingsSchema.safeParse({ ...DEFAULT_READER_SETTINGS, ...patch }).success).toBe(
      false
    )
  })

  it('requires every key', () => {
    expect(readerSettingsSchema.safeParse({ enabled: true }).success).toBe(false)
  })
})
