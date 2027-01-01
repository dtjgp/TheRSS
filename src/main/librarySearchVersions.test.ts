import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { makeRoot } from '../core/integrations/reportReader.fixtures'
import { Lab, day, work } from '../core/storage/library/lab.testSupport'
import {
  workKeySchema,
  workOriginSchema,
  type ChangeResult,
  type LibraryPage,
  type SearchHit
} from '../shared/library'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { LibraryPaperInfo } from './libraryPaperInfo'
import { P, dateOf, serviceOf, start, writeDay } from './libraryReportIndex.testSupport'

/** What a search result shows is what a write from it stores. */
const Q = '2612.00002'
type WorkHit = Extract<SearchHit, { kind: 'work' }>

async function open(lab: Lab, root?: string) {
  if (root) lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
  const app = await start({ lab, open: false, ...(root ? { root } : {}) })
  const service = await serviceOf(app)
  await service.library.call('open', [false])
  await app.index.settled()
  return { app, ...service }
}
type Opened = Awaited<ReturnType<typeof open>>
async function first({ search }: Opened, ...query: Parameters<Opened['search']>) {
  const hit = (await search(...query)).groups[0]?.hits[0]
  if (hit?.kind !== 'work') throw new Error('Expected a work')
  return hit
}
const save = async ({ library }: Opened, { entry, origin }: WorkHit) =>
  (
    await library.call('change', [
      { kind: 'mark', key: entry.state.key, origin, mark: 'saved', value: true, by: 'user' }
    ])
  ).value
const savedItems = (lab: Lab) =>
  lab.rows("SELECT id, title FROM discovery_item WHERE triage_state = 'saved' ORDER BY id")

describe('R07: the version of a search result', () => {
  it('is the newest one for a paper that only its report has found', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Routing')
    const lab = new Lab().item('v1', { externalId: `${P}v1` }).item('v2', { externalId: `${P}v2` })
    const opened = await open(lab, root)
    const hit = await first(opened, 'Routing')
    expect(hit).toMatchObject({
      entry: { title: { text: 'Title of v2' } },
      origin: { kind: 'item', itemId: 'v2' }
    })
    // The list and the details show the same version.
    expect((await opened.library.call('work', [work(P)])).value).toMatchObject({
      entry: { title: { text: 'Title of v2' } },
      versions: [{ itemId: 'v2' }, { itemId: 'v1' }]
    })
    expect(await save(opened, hit)).toMatchObject({ result: 'done' })
    expect(savedItems(lab)).toEqual([{ id: 'v2', title: 'Title of v2' }])
  })

  it('is the one of the stored search in the group of the results', async () => {
    const lab = new Lab()
      .item('v2', { externalId: `${P}v2`, title: 'V2 display' })
      .session('s', day(3), [{ id: 'v1', externalId: `${P}v1`, title: 'V1 match' }])
    const opened = await open(lab)
    const hit = await first(opened, 'match', 'results')
    expect(hit).toMatchObject({
      entry: { title: { text: 'V1 match' } },
      origin: { kind: 'session', itemId: 'v1' }
    })
    expect(await save(opened, hit)).toMatchObject({ result: 'done' })
    expect(savedItems(lab)).toEqual([{ id: 'v1', title: 'V1 match' }])
  })

  it('shows the stored content when the stored search has an older one of the same version', async () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, title: 'Stored now' })
      .session('s', day(3), [{ id: 'v1', externalId: `${P}v1`, title: 'Found before' }])
    const opened = await open(lab)
    const hit = await first(opened, 'before', 'results')
    expect(hit.entry.title?.text).toBe('Stored now')
    await save(opened, hit)
    expect(savedItems(lab)).toEqual([{ id: 'v1', title: 'Stored now' }])
  })

  it('is the version that matched when the usual one does not', async () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, title: 'Earlier name' })
      .item('v2', { externalId: `${P}v2`, title: 'Later name' })
      .reader('elsewhere', P, { read: true })
    const opened = await open(lab)
    const hit = await first(opened, 'earlier')
    expect(hit).toMatchObject({
      entry: { title: { text: 'Earlier name' } },
      origin: { kind: 'item', itemId: 'v1' }
    })
    expect(await save(opened, hit)).toMatchObject({ result: 'done' })
    expect(savedItems(lab)).toEqual([{ id: 'v1', title: 'Earlier name' }])
    // The identifier belongs to every version, so the usual one stays.
    expect((await first(opened, P)).entry.title?.text).toBe('Later name')
  })
})

describe('the versions that a write can change', () => {
  it('T3: stores the version that was shown when a newer one came since', async () => {
    const lab = new Lab()
      .reader('scope', P, { read: true })
      .item('v1', { externalId: `${P}v1`, title: 'Alpha' })
    const opened = await open(lab)
    const hit = await first(opened, 'Alpha')
    expect(hit.origin).toEqual({ kind: 'item', itemId: 'v1' })
    lab.item('v2', { externalId: `${P}v2`, title: 'Beta' })
    expect(await save(opened, hit)).toMatchObject({ result: 'done' })
    expect(savedItems(lab)).toEqual([{ id: 'v1', title: 'Alpha' }])
  })

  it('refuses a write from a version that cannot be written since, and changes no other', async () => {
    for (const change of [
      "UPDATE discovery_item SET triage_state = 'saved', triage_updated_at = 'bad' WHERE id = 'v1'",
      `UPDATE discovery_item SET external_id = '${Q}' WHERE id = 'v1'`
    ]) {
      const lab = new Lab()
        .reader('scope', P, { read: true })
        .item('v1', { externalId: `${P}v1`, title: 'Alpha' })
      const opened = await open(lab)
      const hit = await first(opened, 'Alpha')
      lab.item('v2', { externalId: `${P}v2`, title: 'Beta' })
      lab.sql(change)
      const before = lab.rows('SELECT id, triage_state FROM discovery_item ORDER BY id')
      expect(await save(opened, hit)).toMatchObject({ result: 'refused', reason: 'missing' })
      expect(lab.rows('SELECT id, triage_state FROM discovery_item ORDER BY id')).toEqual(before)
      expect(lab.state(P).marks.saved).toBe(false)
    }
  })

  it('T14: stores the usual version when the number matched', async () => {
    const lab = new Lab()
      .reader('scope', P, { read: true })
      .item('v1', { externalId: `${P}v1`, title: 'Version one' })
      .item('v2', { externalId: `${P}v2`, title: 'Version two' })
    const opened = await open(lab)
    const hit = await first(opened, P)
    expect(hit).toMatchObject({
      entry: { title: { text: 'Version two' } },
      origin: { kind: 'item', itemId: 'v2' }
    })
    await save(opened, hit)
    expect(savedItems(lab)).toEqual([{ id: 'v2', title: 'Version two' }])
  })

  const DAMAGE =
    "UPDATE discovery_item SET triage_state = 'saved', triage_updated_at = 'bad' WHERE id = ?"

  it.each([
    ['T6: an ID that no request can name', 'bad\tid'],
    ['T10: a damaged time', 'v1']
  ])('finds nothing by a row with %s', async (_name, id) => {
    const lab = new Lab()
      .reader('scope', P, { read: true })
      .item(id, { externalId: `${P}v1`, title: 'UniqueOne' })
      .item('v2', { externalId: `${P}v2`, title: 'Another' })
      .analysis('of the bad row', id)
    const opened = await open(lab)
    if (id === 'v1') lab.sql(DAMAGE, id)
    for (const scope of ['all', 'saved', 'results', 'analyses'] as const)
      expect((await opened.search('UniqueOne', scope)).groups, scope).toEqual([])
    // The number and the other version still find the paper, and show what they store.
    for (const query of [P, 'Another'])
      expect(await first(opened, query)).toMatchObject({
        entry: { title: { text: 'Another' } },
        origin: { kind: 'item', itemId: 'v2' }
      })
  })

  it('finds a work by its number and old title without a version, and shows no damaged one', async () => {
    const lab = new Lab()
      .reader('scope', P, { read: true })
      .item('v3', { externalId: `${P}v3`, title: 'UniqueOne' })
    const opened = await open(lab)
    lab.sql(DAMAGE, 'v3')
    lab.sql(
      `UPDATE library_work SET fallback_title = 'Of a week', fallback_kind = 'weekly',
              fallback_date = '2026-12-21'`
    )
    for (const query of [P, 'a week'])
      expect(await first(opened, query)).toMatchObject({
        entry: { title: { text: 'Of a week' } },
        origin: { kind: 'work' }
      })
    lab.item('v1', { externalId: `${P}v1`, title: 'Usable' })
    expect((await first(opened, P)).origin).toEqual({ kind: 'item', itemId: 'v1' })
    // The details and a write to the work itself use the same version.
    expect((await opened.library.call('work', [work(P)])).value).toMatchObject({
      entry: { title: { text: 'Usable' } }
    })
    const change = { kind: 'mark', key: work(P), origin: { kind: 'work' }, mark: 'saved' }
    await opened.library.call('change', [{ ...change, value: true, by: 'user' }])
    lab.sql("UPDATE discovery_item SET triage_state = 'new' WHERE id = 'v3'")
    expect(savedItems(lab)).toEqual([{ id: 'v1', title: 'Usable' }])
  })

  it('uses the next search when a stored row is damaged', async () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, title: 'Stored' })
      .session('new', day(4), [{ id: 'v1', externalId: `${P}v1`, title: 'Findme new' }])
      .session('old', day(3), [{ id: 'v0', externalId: P, title: 'Findme old' }])
    const opened = await open(lab)
    lab.sql(DAMAGE, 'v1')
    const hit = await first(opened, 'Findme', 'results')
    expect(hit).toMatchObject({
      entry: { title: { text: 'Findme old' } },
      origin: { kind: 'session', sessionId: 'old', itemId: 'v0' }
    })
  })

  it('T9: finds no saved repository whose ID no request can name', async () => {
    const lab = new Lab().item('bad\tid', {
      ...{ source: 'github', kind: 'repository', triage: 'saved', title: 'BadSaved' }
    })
    lab.reader('scope', P, { read: true })
    const { search } = await open(lab)
    expect((await search('BadSaved')).groups).toEqual([])
  })
})

describe('a write to a work or from a stored search', () => {
  const change = async ({ library }: Opened, values: object) => {
    const base = { kind: 'mark', key: work(P), origin: { kind: 'work' }, by: 'user' }
    const reply = await library.call('change', [{ ...base, value: true, ...values }])
    return reply.value as ChangeResult
  }
  const listed = async ({ library }: Opened, view: string) => {
    const request = { type: 'all', view, wiki: 'all', cursor: null }
    return ((await library.call('list', [request])).value as LibraryPage).entries
  }

  it('C3: a save of the work stores the version that it shows then', async () => {
    const lab = new Lab()
      .reader('scope', P, { read: true })
      .item('v1', { externalId: `${P}v1`, title: 'Alpha' })
    const opened = await open(lab)
    await change(opened, { mark: 'queued' })
    expect(await listed(opened, 'queued')).toMatchObject([{ title: { text: 'Alpha' } }])
    lab.item('v2', { externalId: `${P}v2`, title: 'Beta' })
    const answer = await change(opened, { mark: 'saved' })
    expect(answer).toMatchObject({ result: 'done', works: [{ marks: { saved: true } }] })
    expect(savedItems(lab)).toEqual([{ id: 'v2', title: 'Beta' }])
    expect(await listed(opened, 'saved')).toMatchObject([{ title: { text: 'Beta' } }])
    expect((await opened.library.call('work', [work(P)])).value).toMatchObject({
      entry: { title: { text: 'Beta' } },
      versions: [
        { itemId: 'v2', saved: true },
        { itemId: 'v1', saved: false }
      ]
    })
  })

  it.each([
    ['damaged', P, 'bad'],
    ['another paper', Q, day(3)]
  ])('C4: refuses a stored search whose row is %s since', async (_name, externalId, at) => {
    const lab = new Lab().session('s', day(3), [{ id: 'v', externalId: P, title: 'Alpha' }])
    const opened = await open(lab)
    const hit = await first(opened, 'Alpha')
    expect(hit.origin).toMatchObject({ kind: 'session' })
    lab.item('v', { externalId, title: 'Beta', triage: 'dismissed', at })
    const stored = () => lab.rows('SELECT id, title, triage_state FROM discovery_item')
    const before = stored()
    for (const mark of ['saved', 'queued', 'read', 'dismissed'])
      expect(await change(opened, { mark, origin: hit.origin })).toMatchObject({
        result: 'refused',
        reason: 'missing'
      })
    expect(stored()).toEqual(before)
    expect(lab.rows('SELECT saved_at FROM library_work WHERE saved_at IS NOT NULL')).toEqual([])
  })

  it.each([
    [
      'damaged',
      'v2',
      "UPDATE discovery_item SET triage_state = 'dismissed', triage_updated_at = 'bad'"
    ],
    ['another paper', 'v2', `UPDATE discovery_item SET external_id = '${Q}'`],
    ['one that no request can name', 'bad\tid', null]
  ])('C6: a save of the work leaves a row that is %s', async (_name, id, damage) => {
    const lab = new Lab()
      .reader('scope', P, { read: true })
      .item(id, { externalId: `${P}v2`, title: 'Bad' })
    const opened = await open(lab)
    if (damage) lab.sql(damage)
    const before = lab.rows('SELECT * FROM discovery_item')
    expect(await change(opened, { mark: 'saved' })).toMatchObject({ result: 'done' })
    expect(lab.rows('SELECT * FROM discovery_item')).toEqual(before)
    expect(lab.repository.listSavedItems()).toEqual([])
    expect(await listed(opened, 'saved')).toHaveLength(1)
    // A usable version takes the mark, although the other one is higher.
    await change(opened, { mark: 'saved', value: false })
    lab.item('v1', { externalId: `${P}v1`, title: 'Good' })
    await change(opened, { mark: 'saved' })
    expect(lab.repository.listSavedItems().map((item) => item.id)).toEqual(['v1'])
  })

  it('C6: the open report source takes the mark when no version can', async () => {
    const root = await makeRoot()
    await writeDay(root, dateOf(0), 'Routing')
    const lab = new Lab().item('bad\tid', { externalId: P, title: 'Bad' })
    const opened = await open(lab, root)
    const hit = await first(opened, 'Routing')
    await change(opened, { mark: 'read', origin: hit.origin })
    await change(opened, { mark: 'saved' })
    expect(lab.rows('SELECT arxiv_id, bookmarked FROM reader_paper_state')).toEqual([
      { arxiv_id: P, bookmarked: 1 }
    ])
    expect(savedItems(lab)).toEqual([])
  })

  it('clears and dismisses also a row that no request can name', async () => {
    const lab = new Lab()
      .item('bad\tid', { externalId: P, title: 'Bad', triage: 'saved' })
      .item('v2', { externalId: `${P}v2`, triage: 'saved' })
    const opened = await open(lab)
    const states = () => lab.rows('SELECT triage_state FROM discovery_item').flatMap(Object.values)
    await change(opened, { mark: 'dismissed' })
    expect(states()).toEqual(['dismissed', 'dismissed'])
    await change(opened, { mark: 'dismissed', value: false })
    expect(states()).toEqual(['saved', 'saved'])
    await change(opened, { mark: 'saved', value: false })
    expect(states()).toEqual(['viewed', 'viewed'])
  })

  it('C5: a note shows the usable version of its work, and nothing of a damaged one', async () => {
    const lab = new Lab()
      .reader('scope', P, { notes: ['Needle'] })
      .item('v1', { externalId: `${P}v1`, title: 'Usable' })
      .item('v2', { externalId: `${P}v2`, title: 'Damaged' })
    const opened = await open(lab)
    const title = async () => {
      const hit = (await opened.search('Needle', 'notes')).groups[0]?.hits[0]
      return hit?.kind === 'note' ? (hit.entry.title?.text ?? null) : undefined
    }
    expect(await title()).toBe('Damaged')
    lab.sql(
      "UPDATE discovery_item SET triage_state = 'saved', triage_updated_at = 'bad' WHERE id = 'v2'"
    )
    expect(await title()).toBe('Usable')
    lab.sql("UPDATE discovery_item SET triage_state = 'saved', triage_updated_at = 'bad'")
    expect(await title()).toBeNull()
  })
})

describe('the rows that no reply can name', () => {
  it('R11: leaves out a result that the next request would refuse, and uses the next one', async () => {
    const bad = 'bad\tid'
    const lab = new Lab()
      .session('new', day(4), [
        { id: bad, source: 'github', kind: 'repository', title: 'Findme' },
        { id: 'x\ty', externalId: P, title: 'Findme bad' }
      ])
      .session('old', day(3), [{ id: 'good', externalId: P, title: 'Findme good' }])
    const { search } = await open(lab)
    const hits = (await search('Findme')).groups.flatMap((group) => group.hits) as WorkHit[]
    expect(hits.map(({ entry, origin }) => [entry.state.key, origin])).toEqual([
      [work(P), { kind: 'session', sessionId: 'old', itemId: 'good' }]
    ])
    for (const { entry, origin } of hits) {
      expect(workKeySchema.safeParse(entry.state.key).success).toBe(true)
      expect(workOriginSchema.safeParse(origin).success).toBe(true)
    }
  })

  it('R12: finds nothing for a query with a zero character', async () => {
    const lab = new Lab().item('item', { triage: 'saved', title: '100% \\ _ 稀疏' })
    const { search } = await open(lab)
    for (const query of ['\0x', 'It\0', '1\0', ' \0\0 '])
      expect((await search(query)).groups, JSON.stringify(query)).toEqual([])
    for (const query of ['0%', '\\ _', '稀疏'])
      expect((await search(query)).groups, query).toHaveLength(1)
  })

  it('S01: leaves out the analysis of a row that belongs to no work', async () => {
    const id = 'x'.repeat(301)
    const lab = new Lab()
    const { search } = await open(lab)
    lab.item(id, { externalId: P }).analysis('alpha', id)
    expect((await search('Synthetic', 'analyses')).groups).toEqual([])
  })
})

describe('X01: a row that another program gave to another paper', () => {
  it('is no hit, no analysis and no summary of the first paper', async () => {
    const lab = new Lab()
      .item('v', { externalId: P, title: 'First', triage: 'saved' })
      .analysis('alpha', 'v')
    const { search } = await open(lab)
    const other = new Database(lab.path)
    other
      .prepare("UPDATE discovery_item SET external_id = ?, title = 'Second', summary = 'Text'")
      .run(Q)
    other.close()
    for (const scope of ['all', 'saved', 'analyses', 'results'] as const)
      expect((await search('Second', scope)).groups, scope).toEqual([])
    expect((await search('Synthetic', 'analyses')).groups).toEqual([])
    const fetch = vi.fn(async () => ({ status: 'failed' as const }))
    expect(await new LibraryPaperInfo(fetch).find(lab.library, work(P))).toBe('failed')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('does not offer a stored search whose item now is another paper', async () => {
    const lab = new Lab()
      .item('v', { externalId: Q, title: 'Second' })
      .session('s', day(3), [{ id: 'v', externalId: P, title: 'First' }])
    const { search } = await open(lab)
    expect((await search('First')).groups).toEqual([])
  })
})

describe('S02: the names of what was found', () => {
  it('keeps the source of a result and the work of a note', async () => {
    const lab = new Lab()
      .reader('scope', P, { bookmarked: true })
      .reader('scope', Q, { read: true })
      .session('s', day(3), [
        { id: 'hf', source: 'folo:64', externalId: P, title: 'Needle' },
        { id: 'other', source: 'github', kind: 'repository', externalId: P, title: 'Needle' },
        { id: 'old', externalId: 'math.GT/0309136v2', title: 'Needle' }
      ])
    const [a, b] = [lab.addNote(P, 'Needle A'), lab.addNote(Q, 'Needle B')]
    lab.mark(P, 'dismissed', true)
    const { groups } = await (await open(lab)).search('Needle')
    expect(groups.map(({ group }) => group)).toEqual(['results', 'notes'])
    expect(
      groups[0]?.hits.map((hit) =>
        hit.kind === 'work' ? [hit.entry.state.key, hit.entry.source, hit.origin] : null
      )
    ).toEqual([
      ['item:other', 'github', { kind: 'session', sessionId: 's', itemId: 'other' }],
      ['arxiv:math/0309136', 'arxiv', { kind: 'session', sessionId: 's', itemId: 'old' }],
      [work(P), 'folo:64', { kind: 'session', sessionId: 's', itemId: 'hf' }]
    ])
    expect(
      groups[1]?.hits.map((hit) => (hit.kind === 'note' ? [hit.entry.state.key, hit.noteId] : null))
    ).toEqual([
      [work(Q), b],
      [work(P), a]
    ])
  })
})
