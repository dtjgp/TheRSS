import { describe, expect, it, vi } from 'vitest'
import type { DiscoveryItem } from '../shared/discovery'
import { Lab, day, work } from '../core/storage/library/lab.testSupport'
import { fetchArxivPaper, type ArxivPaperLookup } from '../core/sources/arxiv/arxivClient'
import { readStatistics } from '../core/storage/statisticsRepository'
import type { LibraryEditions } from './libraryEditions'
import { LibraryService } from './libraryService'
import { LibraryPaperInfo, type PaperLookup } from './libraryPaperInfo'

const P = '2612.00001'
const PRIVATE_TEXT = 'Private-marker-text'
const paper = (more: Partial<DiscoveryItem> = {}): DiscoveryItem => ({
  id: `arxiv:${P}v2`,
  source: 'arxiv',
  kind: 'paper',
  externalId: `${P}v2`,
  title: 'Found title',
  summary: 'Found summary',
  url: `https://arxiv.org/abs/${P}v2`,
  publishedAt: day(1),
  updatedAt: day(2),
  authors: ['A. Author'],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: null,
  metrics: {},
  ...more
})
const found = (more?: Partial<DiscoveryItem>): ArxivPaperLookup => ({
  status: 'found',
  item: paper(more)
})

function start(lab: Lab, answer: PaperLookup = async () => found()) {
  const fetchPaper = vi.fn(answer)
  const service = new LibraryService({
    database: lab.database,
    userData: lab.userData,
    repository: lab.repository,
    editions: { generation: 0 } as LibraryEditions,
    recordedIds: async () => null,
    fetchPaper,
    check: () => undefined
  })
  const ask = async (id = P) => (await service.call('fetchPaperInfo', [work(id)])).value
  return { lab, service, fetchPaper, ask }
}

describe('the information of one paper', () => {
  it('stores what arXiv has, without any mark', async () => {
    const { lab, service, fetchPaper, ask } = start(
      new Lab().reader('scope', P, { bookmarked: true })
    )
    expect(await ask()).toBe('done')
    expect(fetchPaper.mock.calls).toEqual([[P]])
    expect((await service.call('work', [work(P)])).value).toMatchObject({
      entry: {
        title: { text: 'Found title', from: 'item' },
        state: { marks: { saved: true, queued: false, read: false }, analysisCount: 0 }
      },
      versions: [{ externalId: `${P}v2`, summary: 'Found summary', about: false, saved: false }]
    })
    expect(lab.rows('SELECT excluded, in_daily_inbox, triage_state FROM discovery_item')).toEqual([
      { excluded: 1, in_daily_inbox: 0, triage_state: 'new' }
    ])
    // The summary is here now, so nothing is asked again.
    expect(await ask()).toBe('done')
    expect(fetchPaper).toHaveBeenCalledOnce()
  })

  it('D23: changes nothing that an older version and the tools show', async () => {
    const lab = new Lab().item('other', { externalId: '2612.00009', triage: 'saved', at: day(3) })
    const { ask } = start(lab)
    const now = new Date(day(28))
    const old = () => [
      lab.repository.getDashboardSnapshot(now),
      lab.repository.listDashboardItems(),
      lab.repository.listSavedItems(),
      lab.repository.getSourceContentSnapshot('arxiv', now),
      lab.rows('SELECT * FROM discovery_item WHERE excluded = 0 ORDER BY id'),
      readStatistics(lab.database, now, 7)
    ]
    const before = old()
    expect(await ask()).toBe('done')
    expect(old()).toEqual(before)
  })

  it('asks nothing when any version has a summary', async () => {
    const { fetchPaper, ask } = start(
      new Lab()
        .item('v1', { externalId: `${P}v1` })
        .item('v3', { externalId: `${P}v3`, summary: ' ' })
    )
    expect(await ask()).toBe('done')
    expect(fetchPaper).not.toHaveBeenCalled()
  })

  it('leaves a record of the same version without a summary as it is', async () => {
    const lab = new Lab().item(`arxiv:${P}v2`, { externalId: `${P}v2`, summary: '' })
    const { ask } = start(lab)
    const old = lab.oldRows()
    expect(await ask()).toBe('kept')
    expect(lab.oldRows()).toBe(old)
    expect(lab.rows('SELECT * FROM library_work')).toEqual([])
    // Another version is another record.
    const other = start(new Lab().item('v1', { externalId: `${P}v1`, summary: '' }))
    expect(await other.ask()).toBe('done')
    expect(other.lab.rows('SELECT count(*) AS n FROM discovery_item')).toEqual([{ n: 2 }])
  })

  it('R09: says kept when another program stored that record just before the write', async () => {
    const lab = new Lab().reader('scope', P, { bookmarked: true })
    const { library } = lab
    const addPaper = library.addPaper.bind(library)
    vi.spyOn(library, 'addPaper').mockImplementationOnce((...values) => {
      lab.item(`arxiv:${P}v2`, { externalId: `${P}v2`, title: 'Local', summary: '' })
      return addPaper(...values)
    })
    expect(await new LibraryPaperInfo(async () => found()).find(library, work(P))).toBe('kept')
    expect(lab.rows('SELECT title, summary FROM discovery_item')).toEqual([
      { title: 'Local', summary: '' }
    ])
  })

  it.each(['missing', 'limited', 'failed'] as const)('stores nothing for "%s"', async (status) => {
    const { lab, fetchPaper, ask } = start(new Lab(), async () => ({ status }))
    expect(await ask()).toBe(status)
    expect(fetchPaper).toHaveBeenCalledOnce()
    expect(lab.rows('SELECT * FROM discovery_item')).toEqual([])
    expect(await ask()).toBe(status)
    expect(fetchPaper).toHaveBeenCalledTimes(2)
  })

  it('has one request for each paper, also after two presses', async () => {
    const answers: ((answer: ArxivPaperLookup) => void)[] = []
    const { fetchPaper, ask } = start(
      new Lab(),
      () => new Promise<ArxivPaperLookup>((done) => answers.push(done))
    )
    const presses = [ask(), ask(), ask('2612.00002')]
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[0]?.(found())
    answers[1]?.({ status: 'missing' })
    expect(await Promise.all(presses)).toEqual(['done', 'done', 'missing'])
    expect(fetchPaper).toHaveBeenCalledTimes(2)
  })

  it('asks nothing for another work, and nothing when the library cannot open', async () => {
    const { lab, service, fetchPaper, ask } = start(new Lab().item('repo', { source: 'github' }))
    expect(await ask('repo')).toBe('failed')
    lab.sql('UPDATE library_meta SET version = 2')
    const newer = start(lab)
    expect(await newer.service.call('fetchPaperInfo', [work(P)])).toMatchObject({
      status: { problem: 'newer' },
      value: null
    })
    expect(newer.fetchPaper).not.toHaveBeenCalled()
    expect(fetchPaper).not.toHaveBeenCalled()
    await expect(service.call('fetchPaperInfo', ['arxiv:2613.00001'])).rejects.toThrow('Invalid')
  })

  it('D28: keeps the text of an answer out of every reply, error and log', async () => {
    const logs = (['log', 'warn', 'error', 'info'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined)
    )
    const entry = (id: string, text: string) =>
      `<feed><entry><id>${id}</id><title>${text}</title><summary>${text}</summary></entry></feed>`
    const answers = [
      () => new Response(PRIVATE_TEXT, { status: 500, statusText: PRIVATE_TEXT }),
      () => new Response(PRIVATE_TEXT, { status: 429 }),
      () => new Response(`<${PRIVATE_TEXT}`),
      () => new Response(entry(`http://arxiv.org/api/errors#${PRIVATE_TEXT}`, PRIVATE_TEXT)),
      () => new Response(entry(`http://arxiv.org/abs/${P}v1`, PRIVATE_TEXT)),
      () => Promise.reject(new Error(PRIVATE_TEXT))
    ]
    for (const answer of answers) {
      const { service } = start(new Lab(), (id) =>
        fetchArxivPaper(id, { fetcher: async () => answer() })
      )
      const reply = await service.call('fetchPaperInfo', [work(P)])
      expect(['failed', 'limited']).toContain(reply.value)
      expect(JSON.stringify(reply)).not.toContain(PRIVATE_TEXT)
    }
    // The answer is right, but the database refuses it.
    const { lab, service } = start(new Lab())
    await service.call('open', [false])
    lab.database.exec(
      `CREATE TEMP TRIGGER fail_add BEFORE INSERT ON main.discovery_item
       BEGIN SELECT RAISE(ABORT, '${PRIVATE_TEXT}'); END`
    )
    expect(JSON.stringify(await service.call('fetchPaperInfo', [work(P)]))).toContain('"failed"')
    for (const log of logs) {
      expect(JSON.stringify(log.mock.calls)).not.toContain(PRIVATE_TEXT)
      log.mockRestore()
    }
  })
})
