import { afterEach, describe, expect, it } from 'vitest'
import type { ReaderState } from '../../../../../shared/readerState'
import { detailCopy } from '../../copy/detail'
import { setLanguage } from '../../copy/language'
import { edition, FIRST, note, paper, SECOND } from '../../today/today.testSupport'
import { relationsOf } from './relations'

const { detail, kinds } = detailCopy.relations
const state = (projects: Readonly<Record<string, string[]>> = {}): ReaderState => ({
  papers: Object.entries(projects).map(([arxivId, names]) => ({
    arxivId,
    bookmarked: false,
    read: false,
    projects: names,
    notes: []
  }))
})
const LONG = 'A very long name that no card can show as a whole '.repeat(2).trim()

afterEach(() => setLanguage('zh'))

describe('relations', () => {
  it('has the edition of a daily paper and does not mention a weekly', () => {
    const { relations } = relationsOf({
      result: edition({ note: note(FIRST, { tags: ['kv'] }) }),
      paper: paper(FIRST),
      state: state()
    })
    expect(relations).toMatchObject([
      { kind: 'daily', label: detailCopy.relations.day('2026-12-20'), detail: detail.dailyEdition },
      { kind: 'tag', label: 'kv', detail: detail.tag, side: 'right', open: null }
    ])
    expect(relations.map(({ kind }) => kinds[kind])).not.toContain(kinds.weekly)
  })

  it('has the period and the source daily of a weekly paper', () => {
    const listed = paper(FIRST, { sourceDate: '2026-12-17' })
    const period = { coverageStart: '2026-12-14', coverageEnd: '2026-12-20' }
    const { relations } = relationsOf({
      result: edition({ kind: 'weekly', papers: [listed], ...period }),
      paper: listed,
      state: state()
    })
    expect(relations).toMatchObject([
      {
        kind: 'weekly',
        label: detailCopy.relations.period('2026-12-14', '2026-12-20'),
        detail: detail.weeklyEdition,
        open: null
      },
      { kind: 'daily', detail: detail.source, open: { kind: 'daily', date: '2026-12-17' } }
    ])
  })

  // The report can state the day, or it is the only daily report that holds the paper. Nobody can
  // tell which, so no text may call it a citation.
  it.each(['zh', 'en'] as const)('never calls the source daily a citation: %s', (language) => {
    setLanguage(language)
    const listed = paper(FIRST, { sourceDate: '2026-12-17' })
    const shown = relationsOf({
      result: edition({ kind: 'weekly', papers: [listed] }),
      paper: listed,
      state: state()
    }).relations.find(({ kind }) => kind === 'daily')!
    expect(shown.detail).toBe(language === 'zh' ? '来源日报' : 'Source daily report')
    expect(`${shown.label} ${shown.detail}`).not.toMatch(
      /引用|明确指向|显式指向|周报元数据|周报来源日期|\bcit(?:ed|es|ation)/iu
    )
  })

  it('has no daily and no invented day for a weekly paper without one', () => {
    const listed = paper(FIRST)
    const { relations, isEmpty } = relationsOf({
      result: edition({ kind: 'weekly', papers: [listed] }),
      paper: listed,
      state: state()
    })
    expect(isEmpty).toBe(true)
    expect(relations).toMatchObject([{ kind: 'weekly', open: null }])
  })

  it('tells recorded papers from papers of the same project, with complete names', () => {
    const third = paper('2601.00003', { title: LONG })
    const { relations } = relationsOf({
      result: edition({
        papers: [paper(FIRST, { related: ['2512.00009', SECOND] }), paper(SECOND), third],
        note: note(FIRST, { links: [LONG] })
      }),
      paper: paper(FIRST, { related: ['2512.00009', SECOND] }),
      state: state({ [FIRST]: [LONG], '2601.00003': [LONG], '2512.00001': [LONG] })
    })
    expect(relations.filter(({ side }) => side === 'left')).toMatchObject([
      { kind: 'project', label: LONG, detail: detail.project, open: null },
      {
        kind: 'paper',
        label: 'arXiv 2512.00009',
        detail: detail.recorded,
        open: { kind: 'original', arxivId: '2512.00009' }
      },
      {
        kind: 'paper',
        label: `Paper ${SECOND}`,
        detail: detail.recorded,
        open: { kind: 'paper', arxivId: SECOND }
      },
      { kind: 'paper', label: LONG, detail: detail.sameProject(LONG) }
    ])
    expect(relations.at(-1)).toMatchObject({ kind: 'note-link', label: LONG, side: 'right' })
  })

  it('has nothing when only the edition itself is known', () => {
    const { relations, isEmpty } = relationsOf({
      result: edition({ date: null }),
      paper: paper(FIRST),
      state: state()
    })
    expect(isEmpty).toBe(true)
    expect(relations).toHaveLength(1)
  })

  it('knows when the list may be cut', () => {
    const tagged = (count: number) =>
      relationsOf({
        result: edition({
          note: note(FIRST, { tags: Array.from({ length: count }, (_, index) => `tag ${index}`) })
        }),
        paper: paper(FIRST),
        state: state()
      })
    expect(tagged(15)).toMatchObject({ isCut: false })
    expect(tagged(16)).toMatchObject({ isCut: true })
    expect(tagged(17)).toMatchObject({ isCut: true })
    expect(tagged(17).relations).toHaveLength(17)
  })
})
