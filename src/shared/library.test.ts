import { describe, expect, it } from 'vitest'
import type { DiscoverySource } from './discovery'
import {
  LIBRARY_TEXT_INPUT_MAX,
  arxivWorkId,
  isLibraryNoteText,
  isLibraryProjectName,
  libraryArguments,
  libraryChangeSchema,
  workKeyOf,
  workKeySchema,
  type WorkKey
} from './library'

const UUID = '6f9d2f5e-6a0b-4d0a-9a3e-0d9a1f2b3c4d'
const ticket = `3.${'a'.repeat(64)}`
const item = (
  externalId: string,
  source: DiscoverySource = 'arxiv',
  kind: 'paper' | 'article' = 'paper',
  id = `${source}:${externalId}`
) => ({ id, source, kind, externalId })

describe('D10 work keys', () => {
  it.each([
    ['2612.24109', '2612.24109'],
    ['2612.24109v12', '2612.24109'],
    ['0704.0001v1', '0704.0001'],
    ['1412.9999', '1412.9999'],
    ['1501.00001', '1501.00001'],
    ['math.GT/0309136', 'math/0309136'],
    ['math/0309136v2', 'math/0309136'],
    ['hep-th/9901001', 'hep-th/9901001'],
    ['cond-mat.mtrl-sci/0703001v3', 'cond-mat/0703001']
  ])('keeps %s as %s', (id, expected) => {
    expect(arxivWorkId(id)).toBe(expected)
    expect(workKeyOf({ arxivId: id })).toBe(`arxiv:${expected}`)
  })

  it.each([
    '2613.24109',
    '2600.24109',
    '0703.0001',
    '1412.00001',
    '1501.0001',
    '2612.00000',
    '2612.24109v0',
    '2612.24109 ',
    'math/0313136',
    'math/0704001',
    'hep-th/9106001',
    'hep-th/9901000',
    '10.1000/2612.24109',
    ''
  ])('does not accept %s as an arXiv identifier', (id) => {
    expect(arxivWorkId(id)).toBeNull()
    expect(workKeyOf({ arxivId: id })).toBeNull()
  })

  it('joins arXiv versions and Hugging Face papers, and nothing else', () => {
    expect(workKeyOf(item('2612.24109v1'))).toBe('arxiv:2612.24109')
    expect(workKeyOf(item('2612.24109', 'folo:64'))).toBe('arxiv:2612.24109')
    expect(workKeyOf(item('2612.24109', 'folo:64', 'article'))).toBe('item:folo:64:2612.24109')
    expect(workKeyOf(item('some-paper', 'folo:64'))).toBe('item:folo:64:some-paper')
    expect(workKeyOf(item('2612.24109', 'folo:12'))).toBe('item:folo:12:2612.24109')
    expect(workKeyOf(item('2613.24109'))).toBe('item:arxiv:2613.24109')
  })

  it.each([
    [0, false],
    [1, true],
    [295, true],
    [296, true],
    [300, true],
    [301, false]
  ])('accepts an item ID of %i characters: %s', (length, accepted) => {
    const id = 'x'.repeat(length)
    const key = workKeyOf(item('external', 'github', 'article', id))
    expect(key).toBe(accepted ? `item:${id}` : null)
    expect(workKeySchema.safeParse(`item:${id}`).success).toBe(accepted)
  })

  it('accepts only complete keys at the boundary', () => {
    for (const key of ['arxiv:2612.24109', 'arxiv:math/0309136', 'item:github:1'])
      expect(workKeySchema.safeParse(key).success).toBe(true)
    for (const key of [
      'arxiv:2612.24109v1',
      'arxiv:math.GT/0309136',
      'arxiv:2613.24109',
      'item:a\nb',
      '2612.24109',
      7
    ])
      expect(workKeySchema.safeParse(key).success).toBe(false)
  })
})

describe('library requests', () => {
  const key = 'arxiv:2612.24109' as WorkKey
  const origin = { kind: 'work' as const }
  const report = {
    kind: 'report' as const,
    ticket,
    arxivId: '2612.24109',
    report: 'daily' as const,
    date: '2026-12-21'
  }

  it('accepts every change', () => {
    const changes = [
      { kind: 'mark', key, origin: report, mark: 'saved', value: true, by: 'user' },
      { kind: 'mark', key, origin, mark: 'read', value: true, by: 'opening' },
      { kind: 'member', key, origin: { kind: 'item', itemId: 'a' }, projectId: UUID, value: true },
      { kind: 'create-project', projectId: UUID, name: 'Edge', first: null },
      { kind: 'create-project', projectId: UUID, name: 'Edge', first: { key, origin } },
      { kind: 'rename-project', projectId: UUID, name: 'Edge 2' },
      { kind: 'delete-project', projectId: UUID },
      {
        kind: 'add-note',
        key,
        origin: { kind: 'session', sessionId: 's', itemId: 'a' },
        noteId: UUID,
        text: 'x'
      },
      { kind: 'edit-note', key, noteId: UUID, expected: 'x', text: 'y' },
      { kind: 'delete-note', key, noteId: UUID, expected: 'x' }
    ]
    for (const change of changes) expect(libraryChangeSchema.parse(change)).toEqual(change)
  })

  it('refuses unknown fields, other identifiers and automatic changes of the user marks', () => {
    const mark = { kind: 'mark', key, origin, mark: 'read', value: true, by: 'user' }
    for (const change of [
      { ...mark, title: 'From the page' },
      { ...mark, origin: { ...origin, extra: 1 } },
      { ...mark, origin: { ...report, ticket: 'x' } },
      { ...mark, origin: { ...report, date: '2026-13-01' } },
      { ...mark, value: false, by: 'opening' },
      { ...mark, mark: 'saved', by: 'opening' },
      { kind: 'delete-project', projectId: 'Edge' },
      { kind: 'create-project', projectId: UUID, name: ' ', first: null },
      { kind: 'create-project', projectId: UUID, name: 'a\u200bb', first: null },
      { kind: 'edit-note', key, noteId: UUID, expected: 'x', text: ' \n' },
      { kind: 'edit-note', key, noteId: UUID, expected: 'x', text: 'a\u0000' }
    ])
      expect(libraryChangeSchema.safeParse(change).success).toBe(false)
  })

  it('normalizes text as the old Reader does and leaves the limits to the store', () => {
    const note = (text: string) => {
      const change = libraryChangeSchema.parse({
        kind: 'edit-note',
        key,
        noteId: UUID,
        expected: 'x',
        text
      })
      return change.kind === 'edit-note' ? change.text : ''
    }
    expect(note('a\r\nb\rc')).toBe('a\nb\nc')
    expect(isLibraryNoteText(note('x'.repeat(4_000)))).toBe(true)
    expect(isLibraryNoteText(note('x'.repeat(4_001)))).toBe(false)
    expect(isLibraryNoteText(note('\r\n'.repeat(1_999) + 'abc'))).toBe(false)
    expect(isLibraryNoteText(note('e\u0301'.repeat(2_000)))).toBe(true)
    expect(isLibraryNoteText(note('e\u0301'.repeat(2_000) + 'x'))).toBe(false)
    expect(() => note('x'.repeat(LIBRARY_TEXT_INPUT_MAX + 1))).toThrow()
    expect(isLibraryProjectName('x'.repeat(120))).toBe(true)
    expect(isLibraryProjectName('x'.repeat(121))).toBe(false)
    expect(
      libraryChangeSchema.parse({ kind: 'rename-project', projectId: UUID, name: '  Edge ' })
    ).toMatchObject({ name: 'Edge' })
  })

  it('checks the complete argument list', () => {
    const request = { view: 'saved', type: 'all', wiki: 'all', cursor: null }
    expect(libraryArguments.list.safeParse([request]).success).toBe(true)
    expect(
      libraryArguments.list.safeParse([{ ...request, view: { projectId: UUID } }]).success
    ).toBe(true)
    for (const invalid of [[], [request, 1], [{ ...request, view: 'all' }], [{ ...request, q: 1 }]])
      expect(libraryArguments.list.safeParse(invalid).success).toBe(false)
    expect(libraryArguments.states.safeParse([Array(200).fill(key)]).success).toBe(true)
    expect(libraryArguments.states.safeParse([Array(201).fill(key)]).success).toBe(false)
    expect(libraryArguments.projects.safeParse([]).success).toBe(true)
    expect(libraryArguments.projects.safeParse([undefined]).success).toBe(false)
    expect(libraryArguments.search.safeParse(['100%', 'all']).success).toBe(true)
    expect(libraryArguments.undo.safeParse(['x']).success).toBe(false)
  })
})
