import { rmSync, writeFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiscoveryService } from '../core/discovery/discoveryService'
import { getConfiguredSourceDefinition } from '../core/sources/catalog/configuredSources'
import { Lab, day } from '../core/storage/library/lab.testSupport'
import { createTheRssMcpServer } from '../mcp/server'
import type { DiscoveryItem } from '../shared/discovery'
import { createProtectedRefresh } from './protectedRefresh'

/** U1: what the refresh of one source changes in the order and in the old inbox, and what not. */
const SAVED = '2612.00001'
const DISMISSED_SAVED = '2612.00002'
const ANALYSED = '2612.00003'
const EARLIER = '2612.00004'
const LATER = '2612.00005'
const LATER_TOO = '2612.00006'
const EXCLUDED = '2612.00007'
const DISMISSED = '2612.00008'
const SAVED_EXCLUDED = '2612.00009'
const NEW = '2612.00010'
const KEPT = [SAVED, DISMISSED_SAVED, ANALYSED, SAVED_EXCLUDED]

const found = (id: string, more: Partial<DiscoveryItem> = {}): DiscoveryItem => ({
  ...{ id, externalId: id, source: 'arxiv', kind: 'paper', title: `Pruning in ${id}` },
  ...{ summary: `Refreshed summary of ${id}`, url: `https://example.test/new/${id}` },
  ...{ publishedAt: day(21), updatedAt: day(21), authors: ['N. New'], categories: ['cs.LG'] },
  ...{ topics: [], language: null, stars: null, metrics: {}, ...more }
})
const ANSWER: readonly DiscoveryItem[] = [
  ...KEPT.map((id) => found(id)),
  found(EARLIER, { publishedAt: day(20) }),
  found(LATER),
  found(LATER_TOO),
  found(EXCLUDED, { metrics: { likes: 99 } }),
  found(DISMISSED, { metrics: { likes: 99 } }),
  found(NEW, { metrics: { likes: 999 } })
]

/** Everything is in the old inbox, with scores that came from the old interests. */
function oldDatabase(): Lab {
  const lab = new Lab()
  const published = day(20)
  lab.item(SAVED, { published, score: 59 }).item(DISMISSED_SAVED, { published, score: 58 })
  lab.item(ANALYSED, { published, score: 57 }).analysis('analysis', ANALYSED)
  lab.item(EARLIER, { published, score: 50 }).item(LATER_TOO, { published, score: 45 })
  lab.item(LATER, { published, score: 40 })
  lab.item(EXCLUDED, { published, score: 0, excluded: 1 })
  lab.item(DISMISSED, { published, score: 30, triage: 'dismissed' })
  lab.item(SAVED_EXCLUDED, { published, score: 0, excluded: 1, triage: 'saved' })
  lab.open()
  lab.mark(SAVED, 'saved', true)
  lab.mark(DISMISSED_SAVED, 'saved', true)
  lab.mark(DISMISSED_SAVED, 'dismissed', true)
  return lab
}

/** Another database with the same bytes. */
function copyOf(bytes: Buffer): Lab {
  const lab = new Lab()
  lab.database.close()
  for (const end of ['-wal', '-shm']) rmSync(`${lab.path}${end}`, { force: true })
  writeFileSync(lab.path, bytes)
  return lab.restart()
}

function refreshOf(lab: Lab, items: readonly DiscoveryItem[] = ANSWER) {
  lab.repository.guardOldWrites(lab.library.oldWrite)
  const discovery = new DiscoveryService(lab.repository, {
    fetchArxivRecent: async () => [...items],
    fetchConfiguredSource: async () => ({ items: [...items], rejectedCount: 0 }),
    configuredDefinitions: [getConfiguredSourceDefinition('folo:302')]
  })
  const { refresh } = createProtectedRefresh(discovery)
  return (source: 'arxiv' | 'folo:302') => refresh(source, {}, () => true)
}
const row = (lab: Lab, id: string) => lab.rows('SELECT * FROM discovery_item WHERE id = ?', id)[0]

async function listedByMcp(lab: Lab): Promise<[string, number][]> {
  const server = createTheRssMcpServer(lab.repository)
  const client = new Client({ name: 'Synthetic client', version: '0.1.0' })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverSide), client.connect(clientSide)])
  const answer = await client.callTool({ name: 'list_today_items', arguments: { limit: 100 } })
  await client.close()
  await server.close()
  const { items } = answer.structuredContent as { items: { id: string; score: number }[] }
  return items.map(({ id, score }) => [id, score])
}

describe('the refresh of one source and the old data', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(day(22)), toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('has the same result for copies of one database, whatever the old profile is', async () => {
    const bytes = oldDatabase().database.serialize()
    // Spaces, the order of the keys and capitals would change if the profile was stored again.
    const normal = `{ "github": {"topics":[],"keywords":["Pruning"],"languages":["Python"]},
      "arxiv": {"excludeKeywords":["refreshed"],"keywords":["Pruning"],"categories":["cs.LG"]},
      "name": "Old interests" }`
    const results: unknown[][] = []
    for (const profile of [null, normal, '{"name": "Old interests", ']) {
      const lab = copyOf(bytes)
      if (profile !== null)
        lab.sql('INSERT INTO interest_profile VALUES (1, ?, ?)', profile, 'then')
      const stored = () =>
        lab.rows(
          `SELECT singleton_id, typeof(profile_json) AS type, hex(profile_json) AS bytes, updated_at
           FROM interest_profile`
        )
      const before = stored()
      const snapshot = await refreshOf(lab)('arxiv')
      expect(stored()).toEqual(before)
      expect(before).toHaveLength(profile === null ? 0 : 1)
      lab.sql('DELETE FROM interest_profile')
      results.push([snapshot, lab.oldRows(), lab.newRows(), await listedByMcp(lab)])
    }
    expect(results[0]![0]).toMatchObject({ status: 'fetched', returnedCount: ANSWER.length })
    expect(results[1]).toEqual(results[0])
    expect(results[2]).toEqual(results[0])
  })

  it('gives plain records their new score and keeps their place in the old inbox', async () => {
    const lab = oldDatabase()
    lab.sql('UPDATE discovery_item SET in_daily_inbox = 0 WHERE id = ?', LATER_TOO)
    const kept = KEPT.map((id) => row(lab, id))
    await refreshOf(lab)('arxiv')
    expect(KEPT.map((id) => row(lab, id))).toEqual(kept)
    const reasons_json = '["Published 1 day ago"]'
    expect([LATER, LATER_TOO].map((id) => row(lab, id))).toMatchObject([
      { title: `Pruning in ${LATER}`, score: 14, reasons_json, in_daily_inbox: 1 },
      { title: `Pruning in ${LATER_TOO}`, score: 14, reasons_json, in_daily_inbox: 0 }
    ])
    expect(row(lab, NEW)).toMatchObject({ score: 26, triage_state: 'new', in_daily_inbox: 0 })
  })

  it('shows a record of the old inbox in MCP when it is not excluded any more', async () => {
    const lab = oldDatabase()
    expect(await listedByMcp(lab)).toEqual([
      [SAVED, 59],
      [ANALYSED, 57],
      [EARLIER, 50],
      [LATER_TOO, 45],
      [LATER, 40]
    ])
    await refreshOf(lab)('arxiv')
    // The score, then the date of publication, then the ID. The new record is not in the old inbox.
    expect(await listedByMcp(lab)).toEqual([
      [SAVED, 59],
      [ANALYSED, 57],
      [EXCLUDED, 22],
      [LATER, 14],
      [LATER_TOO, 14],
      [EARLIER, 14]
    ])
    const hidden = [DISMISSED, SAVED_EXCLUDED].map((id) => row(lab, id))
    expect(hidden).toMatchObject([
      { excluded: 0, triage_state: 'dismissed' },
      { excluded: 1, triage_state: 'saved' }
    ])
  })

  it('cuts the list of a source after 200 records by the date, the score and the ID', async () => {
    const lab = oldDatabase()
    const article = (name: string, more: Partial<DiscoveryItem> = {}) =>
      found(`folo:302:article:${name}`, { source: 'folo:302', kind: 'article', ...more })
    const likes = (count: number) => ({ metrics: { likes: count } })
    const popular = Array.from({ length: 198 }, (_, index) =>
      article(`p${String(index).padStart(3, '0')}`, likes(9))
    )
    // The later one of the two dates counts, and it counts before the score.
    const newest = article('newest', { publishedAt: day(10), updatedAt: day(22) })
    const earlier = article('earlier', {
      ...likes(99_999),
      publishedAt: day(20),
      updatedAt: day(20)
    })
    const list = async (last: readonly DiscoveryItem[]) => {
      const answer = await refreshOf(lab, [...last, earlier, ...popular, newest])('folo:302')
      expect(answer.returnedCount).toBe(203)
      return answer.items.map(({ id }) => id)
    }
    const ids = (items: readonly DiscoveryItem[]) => items.map(({ id }) => id)

    // `a` is number 200 and `b` is number 201: only their IDs are different.
    const [a, b, c] = [article('a'), article('b'), article('c')]
    expect(await list([c, b, a])).toEqual(ids([newest, ...popular, a]))
    // With a higher score on the same day, `c` is in the list and `a` is number 201.
    const higher = article('c', likes(9))
    expect(await list([higher, b, a])).toEqual(ids([newest, higher, ...popular]))
  })
})
