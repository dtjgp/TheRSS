import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchArxivItems, fetchArxivPaper } from './arxivClient'
import { buildArxivIdUrl } from './arxivQuery'

/** Every answer comes from this file or from a server on this computer. */
const ID = '2608.00001'
const PRIVATE_TEXT = 'Private-marker-text'
const feed = (...entries: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries.join('')}</feed>`
const entry = (id: string, { title = 'A title', summary = 'A summary', published = '' } = {}) =>
  `<entry><id>http://arxiv.org/abs/${id}</id><updated>2026-08-02T00:00:00Z</updated>` +
  `<published>${published || '2026-08-01T00:00:00Z'}</published><title>${title}</title>` +
  `<summary>${summary}</summary><author><name>A. Author</name></author></entry>`
const ok = (...entries: string[]) => new Response(feed(...entries))

type Answer = () => Response | Promise<Response>
const transport = (answer: Answer) =>
  vi.fn<typeof fetch>(async (_url, init) => {
    init?.signal?.throwIfAborted()
    return answer()
  })

afterEach(() => vi.restoreAllMocks())

describe('one paper by its identifier', () => {
  it('asks for the identifier and nothing else', () => {
    expect(buildArxivIdUrl(ID)).toBe(
      `https://export.arxiv.org/api/query?id_list=${ID}&max_results=1`
    )
    expect(new URL(buildArxivIdUrl('cs/0112017')).searchParams.get('id_list')).toBe('cs/0112017')
    for (const id of [`${ID}v1`, `${ID},2608.00002`, '2613.00001', '', 'x&search_query=all:x'])
      expect(() => buildArxivIdUrl(id)).toThrow('not valid')
  })

  it.each([
    ['2608.00001', '2608.00001v3'],
    ['cs/0112017', 'cs/0112017v1'],
    ['math/0309136', 'math.GT/0309136v2']
  ])('finds %s', async (id, version) => {
    const fetcher = transport(() => ok(entry(version)))
    const answer = await fetchArxivPaper(id, { fetcher })
    expect(answer).toMatchObject({
      status: 'found',
      item: { externalId: version, title: 'A title', summary: 'A summary' }
    })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' })
  })

  const status = (code: number, headers = {}) =>
    new Response(PRIVATE_TEXT, { status: code, headers })
  it.each<[string, string, Answer]>([
    ['no entry', 'missing', () => ok()],
    ['too many requests', 'limited', () => status(429, { 'retry-after': '1' })],
    ['an unavailable service', 'failed', () => status(503)],
    ['an error of the service', 'failed', () => status(500)],
    ['a redirect', 'failed', () => status(302, { location: 'https://example.test/' })],
    ['no network', 'failed', () => Promise.reject(new TypeError(PRIVATE_TEXT))],
    ['no XML', 'failed', () => new Response(`<html>${PRIVATE_TEXT}`)],
    ['another paper', 'failed', () => ok(entry('2608.00002v1'))],
    ['two entries', 'failed', () => ok(entry(`${ID}v1`), entry(`${ID}v2`))],
    ['no title', 'failed', () => ok(entry(ID, { title: ' ' }))],
    ['no summary', 'failed', () => ok(entry(ID, { summary: ' \n ' }))],
    ['no date', 'failed', () => ok(entry(ID, { published: 'never' }))],
    [
      'an error entry',
      'failed',
      () =>
        ok(
          `<entry><id>http://arxiv.org/api/errors#incorrect_id</id><title>Error</title>` +
            `<summary>${PRIVATE_TEXT}</summary></entry>`
        )
    ]
  ])('answers %s with "%s", after one request', async (_name, expected, answer) => {
    const fetcher = transport(answer)
    expect(await fetchArxivPaper(ID, { fetcher })).toEqual({ status: expected })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('ends after the time and the size limit, and when it is cancelled', async () => {
    const waiting = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_done, failed) =>
          init?.signal?.addEventListener('abort', () => failed(init.signal?.reason))
        )
    )
    expect(await fetchArxivPaper(ID, { fetcher: waiting, timeoutMs: 20 })).toEqual({
      status: 'failed'
    })
    expect(waiting).toHaveBeenCalledOnce()
    const large = transport(() => ok(entry(ID, { summary: 'x'.repeat(500) })))
    expect(await fetchArxivPaper(ID, { fetcher: large, maxResponseBytes: 400 })).toEqual({
      status: 'failed'
    })
    const never = transport(() => ok(entry(ID)))
    expect(await fetchArxivPaper(ID, { fetcher: never, signal: AbortSignal.abort() })).toEqual({
      status: 'failed'
    })
    expect(never).not.toHaveBeenCalled()
    expect(await fetchArxivPaper('not an identifier', { fetcher: never })).toEqual({
      status: 'failed'
    })
  })

  it('does not follow a real redirect', async () => {
    const paths: string[] = []
    const listener: RequestListener = (request, response) => {
      paths.push(String(request.url))
      if (request.url === '/moved') response.end(feed(entry(ID)))
      else response.writeHead(302, { location: '/moved' }).end()
    }
    const server = createServer(listener)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const local: typeof fetch = (url, init) =>
      fetch(`${base}${new URL(String(url)).pathname}`, init)
    try {
      expect(await fetchArxivPaper(ID, { fetcher: local })).toEqual({ status: 'failed' })
      expect(paths).toEqual(['/api/query'])
    } finally {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    }
  })

  it('shares the pause after a refusal with the ordinary queries, which stay as they were', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const at: number[] = []
    const answers = [
      () => status(429, { 'retry-after': '20' }),
      () => ok(entry(`${ID}v1`)),
      () => ok(entry(`${ID}v1`))
    ]
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      at.push(performance.now())
      return (answers[at.length - 1] as () => Response)()
    })
    try {
      const interest = { categories: ['cs.LG'], keywords: [], excludeKeywords: [] }
      const all = Promise.all([fetchArxivPaper(ID), fetchArxivItems(interest), fetchArxivPaper(ID)])
      await vi.advanceTimersByTimeAsync(60_000)
      const [first, items, last] = await all
      expect(first).toEqual({ status: 'limited' })
      expect(items).toHaveLength(1)
      expect(last).toMatchObject({ status: 'found' })
      expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(20_000)
      expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(3_000)
      expect(network.mock.calls[1]?.[1]).not.toHaveProperty('redirect')
    } finally {
      vi.useRealTimers()
    }
    const busy = vi.fn(async () => status(503))
    const interest = { categories: ['cs.LG'], keywords: [], excludeKeywords: [] }
    await expect(
      fetchArxivItems(interest, { fetcher: busy, sleep: async () => undefined })
    ).rejects.toThrow('arXiv request failed with status 503')
    expect(busy).toHaveBeenCalledTimes(3)
  })
})
