import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { LibrarySearch, SearchHit, SearchScope } from '../../../shared/library'
import { A, Lab, day, done, work } from './lab.testSupport'
import { findInLibrary } from './search'

const P = (number: number): string => `2612.${String(number).padStart(5, '0')}`

function report(lab: Lab, date: string, papers: readonly [id: string, title: string][]): Lab {
  lab.library.tables.openReports = () => 's'
  lab.sql("INSERT INTO library_report_edition VALUES ('s', ?, 'completed', ?)", date, day(20))
  for (const [id, title] of papers)
    lab.sql(
      "INSERT INTO library_report_paper VALUES ('s', ?, ?, ?, 'A reason', 'direct', 8)",
      date,
      id,
      title
    )
  return lab
}
const search = (
  lab: Lab,
  query: string,
  scope: SearchScope | 'all' = 'all'
): LibrarySearch['groups'] =>
  lab.library.read(
    () =>
      findInLibrary(lab.library.tables, query, scope, ({ edition_date }) =>
        edition_date === '2026-12-18' ? null : 'ticket'
      ).groups
  ).value as LibrarySearch['groups']

const nameOf = (hit: SearchHit): string => {
  if (hit.kind === 'project') return hit.project.name
  if (hit.kind === 'note') return `${hit.entry.state.key}: ${hit.excerpt}`
  if (hit.kind === 'analysis') return `${hit.entry?.state.key}: ${hit.analysisId}`
  const places = hit.found.map(
    ({ group, date, weekly }) => `${group}${weekly ? ' weekly' : ''}${date ? ` ${date}` : ''}`
  )
  return `${hit.entry.state.key}: ${places.join(', ')}`
}
const shown = (groups: LibrarySearch['groups']) =>
  Object.fromEntries(groups.map(({ group, hits }) => [group, hits.map(nameOf)]))

describe('the search of the library', () => {
  it('shows each work once, in its first group, with every place', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P(1)}v1`, title: 'Routing one', triage: 'saved', at: day(3) })
      .item('repo', { source: 'github', kind: 'repository', title: 'Routing', triage: 'saved' })
      .item('v3', { externalId: `${P(3)}v1`, title: 'Routing three' })
      .item('inbox', { externalId: `${P(9)}v1`, title: 'Routing in the inbox' })
      .session('s1', day(10), [
        { id: 'v2', externalId: `${P(1)}v2`, title: 'Routing one' },
        { id: 'only', externalId: P(4), title: 'Routing four', published: day(2) }
      ])
      .session('s2', day(12), [{ id: 'only', externalId: P(4), title: 'Routing four' }])
      .analysis('a1', 'v1')
      .analysis('a2', 'v3')
      .analysis('a3', 'v3')
    report(lab, '2026-12-20', [
      [P(1), 'Routing one'],
      [P(2), 'Routing two']
    ])
    report(lab, '2026-12-19', [[P(1), 'Routing one']])
    done(lab.mark('v3'.replace('v3', P(3)), 'queued', true))
    lab.addNote(P(3), 'A note about routing')
    done(
      lab.change({
        kind: 'create-project',
        projectId: randomUUID(),
        name: 'ROUTING project',
        first: null
      })
    )
    const groups = search(lab, ' routing ')
    expect(groups.map(({ group }) => group)).toEqual([
      'daily',
      'saved',
      'other',
      'results',
      'notes',
      'projects'
    ])
    expect(shown(groups)).toEqual({
      daily: [
        `arxiv:${P(1)}: daily 2026-12-20, daily 2026-12-19, saved, results 2026-12-10, analyses`,
        `arxiv:${P(2)}: daily 2026-12-20`
      ],
      saved: ['item:repo: saved'],
      other: [`arxiv:${P(3)}: other, notes, analyses`],
      results: [`arxiv:${P(4)}: results 2026-12-12`],
      notes: [`arxiv:${P(3)}: A note about routing`],
      projects: ['ROUTING project']
    })
    expect(shown(search(lab, 'routing', 'saved'))).toEqual({
      saved: [
        `arxiv:${P(1)}: daily 2026-12-20, daily 2026-12-19, saved, results 2026-12-10, analyses`,
        'item:repo: saved'
      ]
    })
    expect(shown(search(lab, 'routing', 'analyses'))).toEqual({
      analyses: [`arxiv:${P(3)}: a3`, `arxiv:${P(1)}: a1`]
    })
    expect(shown(search(lab, 'synthetic', 'all'))).toEqual({
      results: [`arxiv:${P(4)}: results 2026-12-12`, `arxiv:${P(1)}: results 2026-12-10, analyses`],
      analyses: [`arxiv:${P(3)}: a3`]
    })
  })

  it('says where a write from each hit starts', () => {
    const lab = new Lab()
      .item('v3', { externalId: P(3), title: 'Routing three' })
      .session('s1', day(10), [
        { id: 'only', source: 'github', kind: 'repository', title: 'Routing four' }
      ])
    report(lab, '2026-12-20', [
      [P(1), 'Routing one'],
      [P(3), 'Routing three']
    ])
    report(lab, '2026-12-18', [[P(2), 'Routing two']])
    const origins = search(lab, 'routing').flatMap(({ hits }) =>
      hits.map((hit) => (hit.kind === 'work' ? hit.origin : null))
    )
    expect(origins).toEqual([
      { kind: 'report', ticket: 'ticket', arxivId: P(1), report: 'daily', date: '2026-12-20' },
      { kind: 'item', itemId: 'v3' },
      // The other report cannot be read, so no write from it would be accepted.
      { kind: 'session', sessionId: 's1', itemId: 'only' }
    ])
    const { ticketsNeeded } = findInLibrary(lab.library.tables, 'routing', 'all', () => undefined)
    expect(ticketsNeeded).toEqual(['2026-12-20', '2026-12-18'])
    const [result] = search(lab, 'four')[0]?.hits ?? []
    expect(result).toMatchObject({
      entry: {
        itemKind: 'repository',
        source: 'github',
        title: { text: 'Routing four', from: 'item' }
      }
    })
  })

  it('finds a paper that only a weekly report has, and never calls it saved', () => {
    const lab = new Lab().reader(A, P(1), { read: true }).reader(A, P(2), { bookmarked: true })
    void lab.library
    const title = (id: string, kind: string) =>
      lab.sql(
        `UPDATE library_work SET fallback_title = 'Weekly routing', fallback_kind = ?,
                fallback_date = '2026-12-21' WHERE arxiv_id = ?`,
        kind,
        id
      )
    title(P(1), 'weekly')
    title(P(2), 'daily')
    expect(shown(search(lab, 'routing'))).toEqual({
      saved: [`arxiv:${P(2)}: saved 2026-12-21`],
      other: [`arxiv:${P(1)}: other weekly 2026-12-21`]
    })
    // The same report is not named twice.
    report(lab, '2026-12-21', [[P(2), 'Weekly routing']])
    expect(shown(search(lab, 'routing', 'daily'))).toEqual({
      daily: [`arxiv:${P(2)}: daily 2026-12-21, saved`]
    })
    // A work without any mark, project or note is not a part of the library.
    done(lab.mark(P(1), 'read', false))
    expect(shown(search(lab, 'routing'))).toEqual({
      daily: [`arxiv:${P(2)}: daily 2026-12-21, saved`]
    })
  })

  it('shows dismissed works and their notes last', () => {
    const lab = new Lab()
      .item('old', { title: 'Routing', externalId: P(1), triage: 'saved', at: day(3) })
      .item('new', { title: 'Routing', externalId: P(2), triage: 'saved', at: day(4) })
      .item('never', { title: 'Routing', externalId: P(3) })
    lab.addNote(P(2), 'About routing')
    lab.addNote(P(1), 'About routing')
    lab.addNote(P(2), 'More about routing')
    for (const id of [P(2), P(3)]) done(lab.mark(id, 'dismissed', true))
    const groups = search(lab, 'routing')
    expect(shown(groups)).toEqual({
      saved: [`arxiv:${P(1)}: saved, notes`, `arxiv:${P(2)}: saved, notes`],
      other: [`arxiv:${P(3)}: other`],
      notes: [
        `arxiv:${P(1)}: About routing`,
        `arxiv:${P(2)}: More about routing`,
        `arxiv:${P(2)}: About routing`
      ]
    })
    expect(groups[0]?.hits[1]).toMatchObject({ entry: { state: { marks: { dismissed: true } } } })
  })

  it('merges the works before it cuts, and says that there are more', () => {
    const lab = new Lab()
    const ids = Array.from({ length: 60 }, (_, index) => P(index + 1))
    for (const [index, id] of ids.entries())
      lab.item(`v${index}`, {
        externalId: id,
        title: 'Routing',
        triage: 'saved',
        at: `2026-12-05T00:00:${String(index).padStart(2, '0')}.000Z`
      })
    report(
      lab,
      '2026-12-20',
      ids.slice(54).map((id) => [id, 'Routing'])
    )
    const all = search(lab, 'routing')
    expect(all.map(({ group, hits, more }) => [group, hits.length, more])).toEqual([
      ['daily', 5, true],
      ['saved', 5, true]
    ])
    // The six papers of the daily group take no place in the group of saved works.
    expect(all[1]?.hits.map(nameOf)[0]).toBe(`arxiv:${P(54)}: saved`)
    expect(search(lab, 'routing', 'saved')).toMatchObject([{ more: true }])
    expect(search(lab, 'routing', 'saved')[0]?.hits).toHaveLength(50)
    expect(search(lab, 'routing', 'daily')).toMatchObject([{ more: false }])
  })

  it('takes %, _ and \\ as ordinary characters, and needs two characters', () => {
    const lab = new Lab()
      .item('percent', { title: '100% sparse', externalId: P(1), triage: 'saved' })
      .item('under', { title: 'a_b path\\name', externalId: P(2), triage: 'saved' })
      .item('plain', { title: '100 axb 稀疏 pathname', externalId: P(3), triage: 'saved' })
    const keys = (query: string) =>
      search(lab, query).flatMap(({ hits }) =>
        hits.map((hit) => (hit.kind === 'work' ? hit.entry.state.key : ''))
      )
    expect(keys('0%')).toEqual([work(P(1))])
    expect(keys('a_b')).toEqual([work(P(2))])
    expect(keys('h\\n')).toEqual([work(P(2))])
    expect(keys('稀疏')).toEqual([work(P(3))])
    expect(keys(P(3))).toEqual([work(P(3))])
    expect(keys('"; DROP TABLE library_work; --')).toEqual([])
    expect(search(lab, ' 稀 ')).toEqual([])
    expect(search(lab, '%')).toEqual([])
  })

  it('shows the part of a long note that matches, on one line', () => {
    const lab = new Lab().item('v1', { externalId: P(1) })
    lab.addNote(P(1), `${'😀'.repeat(200)}\nThe NEEDLE\tis here. ${'end '.repeat(100)}`)
    const excerpt = () => {
      const hit = search(lab, 'needle', 'notes')[0]?.hits[0]
      return hit?.kind === 'note' ? hit.excerpt : ''
    }
    expect(excerpt()).toContain('The NEEDLE is here.')
    expect(excerpt()).toMatch(/^….*…$/u)
    expect(excerpt().length).toBeLessThanOrEqual(162)
    expect(excerpt()).not.toMatch(/\p{Cs}/u)
  })

  it('leaves the reports out while the index can have those of another source', () => {
    const lab = report(new Lab(), '2026-12-20', [[P(1), 'Routing one']])
    lab.library.tables.openReports = () => 'another source'
    expect(search(lab, 'routing')).toEqual([])
    lab.library.tables.openReports = () => null
    expect(search(lab, 'routing')).toEqual([])
    expect(search(lab, 'routing', 'daily')).toEqual([])
  })
})

describe('the day of a search', () => {
  const zone = process.env.TZ
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  const daysIn = (timeZone: string, ...times: string[]): (string | null)[] => {
    process.env.TZ = timeZone
    const lab = new Lab()
    times.forEach((at, index) => {
      const id = P(index + 1)
      lab.session(`s${index}`, at, [{ id: `r${index}`, externalId: id, title: `Routing ${id}` }])
    })
    return search(lab, 'Routing', 'results').flatMap(({ hits }) =>
      hits.flatMap((hit) => (hit.kind === 'work' ? hit.found.map(({ date }) => date) : []))
    )
  }

  it.each([
    ['in winter', 'Europe/Rome', '2026-12-28T23:30:00.000Z', '2026-12-29'],
    ['in winter, just before midnight', 'Europe/Rome', '2026-12-28T22:59:59.999Z', '2026-12-28'],
    ['in summer', 'Europe/Rome', '2026-07-14T22:30:00.000Z', '2026-07-15'],
    ['in summer, just before midnight', 'Europe/Rome', '2026-07-14T21:59:59.999Z', '2026-07-14'],
    ['in a new year', 'Europe/Rome', '2026-12-31T23:30:00.000Z', '2027-01-01'],
    ['west of Greenwich', 'America/New_York', '2026-12-29T03:30:00.000Z', '2026-12-28'],
    [
      'west of Greenwich in the old year',
      'America/New_York',
      '2027-01-01T04:59:00.000Z',
      '2026-12-31'
    ],
    ['in Greenwich', 'UTC', '2026-12-28T23:30:00.000Z', '2026-12-28']
  ])('is the one of the user: %s', (_name, timeZone, at, date) => {
    expect(daysIn(timeZone, at)).toEqual([date])
  })

  it('does not change the order, which follows the exact time', () => {
    const times = [
      '2026-12-28T23:10:00.000Z',
      '2026-12-28T22:50:00.000Z',
      '2026-12-28T23:40:00.000Z'
    ]
    expect(daysIn('Europe/Rome', ...times)).toEqual(['2026-12-29', '2026-12-29', '2026-12-28'])
  })

  it('leaves the date of a report as it is written in the report', () => {
    process.env.TZ = 'America/New_York'
    const lab = report(new Lab(), '2026-12-20', [[P(1), 'Routing']])
    expect(shown(search(lab, 'Routing'))).toEqual({ daily: [`arxiv:${P(1)}: daily 2026-12-20`] })
  })

  it('stays as it is stored when it is no time', () => {
    expect(daysIn('Europe/Rome', 'not a time at all')).toEqual(['not a time'])
  })
})
