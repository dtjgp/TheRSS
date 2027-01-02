import { describe, expect, it } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import {
  itemExternalId,
  itemKind,
  itemTarget,
  subjectWork,
  type ItemSubject,
  type ResearchItem
} from './subject'

const item = (changes: object): ResearchItem =>
  ({
    id: 'arxiv:one',
    source: 'arxiv',
    kind: 'paper',
    title: 'A title with 2601.00001',
    url: 'https://arxiv.org/abs/2612.24109v2',
    ...changes
  }) as unknown as ResearchItem

describe('the identifier of an item', () => {
  it('keeps the version of the record, and takes it from the address when there is none', () => {
    expect(itemExternalId(item({ externalId: '2612.24109v10' }))).toBe('2612.24109v10')
    expect(itemExternalId(item({}))).toBe('2612.24109v2')
    expect(itemExternalId(item({ externalId: 'oai:arXiv.org:2612.24109' }))).toBe('2612.24109v2')
  })

  it('never comes from a title or from another source', () => {
    expect(itemExternalId(item({ source: 'github', externalId: '2612.24109' }))).toBeNull()
    expect(itemExternalId(item({ kind: 'repository', externalId: '2612.24109' }))).toBeNull()
    expect(itemExternalId(item({ url: 'https://example.org/abs/2612.24109' }))).toBeNull()
  })
})

it.each([
  ['arxiv', 'paper'],
  ['github', 'repository'],
  ['hacker-news', 'article']
])('takes an old item of %s without a kind for a %s', (source, kind) => {
  expect(itemKind(item({ source, kind: undefined }))).toBe(kind)
  expect(itemKind(item({ source, kind: 'dataset' }))).toBe('dataset')
})

it('names the item, its kind, its version and its search for a mark', () => {
  const found = item({ externalId: '2612.24109v2' })
  expect(itemTarget({ kind: 'item', item: found, sessionId: null })).toEqual({
    itemId: 'arxiv:one',
    itemKind: 'paper',
    title: 'A title with 2601.00001',
    externalId: '2612.24109v2',
    sessionId: null,
    workKey: 'arxiv:2612.24109'
  })
})

describe('the work of an item', () => {
  const subjectOf = (changes: object): ItemSubject => ({
    kind: 'item',
    item: item(changes),
    sessionId: null
  })

  it('is not guessed for a saved record, which has no number of its own', () => {
    // The main process has the number of this one: `arxiv:2612.24109`.
    const old = { id: 'folo:64', source: 'folo', triageState: 'saved' }
    for (const saved of [old, { ...old, source: 'arxiv' }, { source: 'github' }]) {
      expect(itemTarget(subjectOf(saved)).workKey).toBeNull()
      expect(subjectWork(subjectOf(saved))).toBeNull()
    }
  })

  it('is the one that the main process returned with the record', () => {
    const workKey = arxivKey('2612.24109')
    const subject = { ...subjectOf({ id: 'folo:64' }), workKey }
    expect(itemTarget(subject).workKey).toBe(workKey)
    expect(subjectWork(subject)).toEqual({
      key: workKey,
      origin: { kind: 'item', itemId: 'folo:64' },
      label: 'A title with 2601.00001'
    })
  })
})
