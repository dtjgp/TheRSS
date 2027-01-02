import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashAnalysisSource } from '../core/analysis/sourceSnapshot'
import { DiscoveryService } from '../core/discovery/discoveryService'
import { day, work } from '../core/storage/library/lab.testSupport'
import { P, paperOf, twoWindows } from './twoWindows.testSupport'

/**
 * Review A of the merged result, round 3: the saved content is at least as new as every time that
 * is known for it, and an update that cannot be compared is not offered. All rows come from the
 * real services. SQL only damages one field, or removes what an earlier version did not store.
 */
const ID = `arxiv:${P}`
const [A, B, C] = ['A', 'B', 'C'].map((name) => `Structured pruning ${name}`) as [
  string,
  string,
  string
]
afterEach(() => void vi.useRealTimers())

async function start(published = day(1)) {
  const paper = (summary: string, id = P) => ({
    ...{ ...paperOf(id), publishedAt: published, updatedAt: day(1) },
    summary
  })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(day(1)) })
  let app = await twoWindows()
  const { lab } = app
  const at = (number: number) => vi.setSystemTime(new Date(day(number)))
  const search = async (number: number, text: string) => {
    at(number)
    app.steps.foundPapers = async () => [paper(text)]
    const request = { intent: 'pruning', runner: 'codex' as const, sources: ['arxiv' as const] }
    return (await app.old.api.searchDiscover(request, crypto.randomUUID())).id
  }
  const mark = async (name: 'queued' | 'saved', sessionId: string) => {
    const origin = { kind: 'session' as const, sessionId, itemId: ID }
    const reply = await app.old.api.library.change({
      ...{ kind: 'mark', by: 'user', key: work(P), mark: name, value: true, origin }
    })
    expect(reply.value?.result).toBe('done')
  }
  /** The app is started again. The interface without the library opens nothing of it. */
  const restart = async (hasLibrary: boolean) => {
    await app.old.application.shutdown()
    lab.reconnect()
    if (hasLibrary) app = await twoWindows({ given: lab })
  }
  const oldRefresh = async (number: number, text: string, id = P) => {
    at(number)
    const fetchArxivRecent = async () => [paper(text, id)]
    const service = new DiscoveryService(lab.repository, { fetchArxivRecent })
    expect((await service.refreshSourceContent('arxiv')).returnedCount).toBe(1)
    expect(row(id)).toMatchObject({ summary: text, last_seen_at: day(number) })
  }
  const newRefresh = async (number: number, text: string) => {
    at(number)
    app.steps.recentPapers = async () => [paper(text)]
    expect((await app.old.api.refreshSourceContent('arxiv')).returnedCount).toBe(1)
  }
  const lookUp = async (number: number, text: string) => {
    at(number)
    app.steps.fetchPaper = async () => ({ status: 'found', item: paper(text) })
    await app.old.api.library.fetchPaperInfo(work(P))
  }
  const row = (id = P) =>
    lab.rows(
      `SELECT d.*, l.obtained_at, l.obtained_hash
       FROM discovery_item d LEFT JOIN library_item l ON l.item_id = d.id WHERE d.id = ?`,
      `arxiv:${id}`
    )[0]
  /** The same questions to the window, and to the storage as the default interface asks it. */
  const route = (isWindow: boolean) => {
    /** As a page that saw this result, with the present content of the record. */
    const request = (sessionId: string) => {
      const found = lab.repository.getDiscoverSnapshot(sessionId)?.items.find(({ id }) => id === ID)
      return {
        ...{ itemId: ID, sessionId },
        sourceHash: hashAnalysisSource({ ...found!, triageState: 'saved' }),
        expectedSourceHash: hashAnalysisSource(lab.repository.getDiscoveryItem(ID)!)
      }
    }
    const send = async (asked: ReturnType<typeof request>) =>
      isWindow
        ? (await app.old.api.applySavedSourceUpdate(asked)).status
        : lab.repository.applySavedSourceUpdate(asked)
    return {
      offer: async () =>
        isWindow ? app.old.api.getSavedSourceUpdate(ID) : lab.repository.getSavedSourceUpdate(ID),
      ...{ request, send },
      confirm: async (sessionId: string) => send(request(sessionId))
    }
  }
  const forget = (sessionId: string) =>
    lab.sql(
      `UPDATE discover_session SET provenance_json = json_remove(provenance_json, '$.obtainedAt')
       WHERE id = ?`,
      sessionId
    )
  return { lab, at, search, mark, restart, oldRefresh, newRefresh, lookUp, row, route, forget }
}

describe.each([
  ['the default interface', false],
  ['the unified window', true]
])('a text that came back in a refresh of the old interface, in %s', (_, isWindow) => {
  /** 2: A. 3: B. The old interface gets C on 4 and A on 5, and the record is saved on 6. */
  const make = async (published?: string) => {
    const app = await start(published)
    await app.mark('queued', await app.search(2, A))
    const known = await app.search(3, B)
    await app.restart(false)
    await app.oldRefresh(4, C)
    await app.oldRefresh(5, A)
    app.at(6)
    app.lab.repository.setTriageState(ID, 'saved')
    // The exact time is that of the first search, and is valid again.
    expect(app.row()).toMatchObject({ obtained_at: day(2), last_seen_at: day(5) })
    return { ...app, known }
  }

  it.each([
    ['', day(1)],
    [', also when it will be published later', day(20)]
  ])('is not replaced by a text that was found before it%s', async (_name, published) => {
    const app = await make(published)
    if (isWindow) await app.restart(true)
    const [before, { offer, confirm }] = [app.row(), app.route(isWindow)]
    expect(await offer()).toBeNull()
    expect(await confirm(app.known)).toBe('unchanged')
    expect(app.row()).toEqual(before)
  })

  it('is replaced by that text when a later search finds it again', async () => {
    const app = await make()
    await app.restart(true)
    const before = app.row()
    const sessionId = await app.search(7, B)
    // The search does not say that the saved text was seen again.
    expect(app.row()).toEqual(before)
    if (!isWindow) await app.restart(false)
    const { offer, confirm } = app.route(isWindow)
    expect(await offer()).toMatchObject({ sessionId, retrievedAt: day(7) })
    expect(await confirm(sessionId)).toBe('updated')
    expect(app.row()).toMatchObject({ summary: B })
    expect(await offer()).toBeNull()
  })
})

describe('the times of a saved record', () => {
  it('do not move with a search or a refresh of the unified interface', async () => {
    const app = await start()
    await app.mark('saved', await app.search(2, A))
    const before = app.row()
    await app.search(3, B)
    await app.newRefresh(4, C)
    await app.search(4, C)
    expect(app.row()).toEqual(before)
    expect(await app.route(true).offer()).toMatchObject({ retrievedAt: day(4) })
  })
})

describe('the time from which a result is newer', () => {
  it('is later than the moment at which the saved text was seen', async () => {
    const app = await start()
    await app.mark('saved', await app.search(2, A))
    const same = await app.search(4, B)
    await app.restart(false)
    await app.oldRefresh(4, A)
    const { offer, confirm } = app.route(false)
    expect(await offer()).toBeNull()
    expect(await confirm(same)).toBe('unchanged')
    expect(app.row()).toMatchObject({ summary: A })
  })

  it('is the exact one of a paper that was looked up, whose last time is only estimated', async () => {
    const app = await start()
    const known = await app.search(3, B)
    await app.lookUp(4, A)
    await app.mark('saved', known)
    expect(app.row()).toMatchObject({ summary: A, obtained_at: day(4), last_seen_at: day(1) })
    const { offer, confirm } = app.route(true)
    expect(await offer()).toBeNull()
    expect(await confirm(known)).toBe('unchanged')
    const sessionId = await app.search(5, B)
    expect(await offer()).toMatchObject({ sessionId, retrievedAt: day(5) })
  })
})

/** The date of an article can be that of its issue, which comes later. */
describe('the last time of a record that the library adds', () => {
  const replaced = async (app: Awaited<ReturnType<typeof start>>, number = 3) => {
    const sessionId = await app.search(number, B)
    const { offer, confirm } = app.route(true)
    expect(await offer()).toMatchObject({ sessionId, retrievedAt: day(number) })
    expect(await confirm(sessionId)).toBe('updated')
    expect(app.row()).toMatchObject({ summary: B, obtained_at: day(number) })
  }

  it('is not that of a later publication, so that a new text is an update', async () => {
    const app = await start(day(20))
    await app.mark('saved', await app.search(2, A))
    expect(app.row()).toMatchObject({ first_seen_at: day(2), last_seen_at: day(2) })
    await replaced(app)
  })

  it('is not a later one of its source, which stays as it is', async () => {
    const other = '2612.00002'
    const app = await start()
    await app.restart(false)
    // The clock of the system was wrong during this refresh.
    await app.oldRefresh(30, A, other)
    await app.restart(true)
    const latest = () => app.lab.repository.getSourceContentSnapshot('arxiv').lastIndexedAt
    const before = app.row(other)
    expect(latest()).toBe(day(30))
    await app.mark('saved', await app.search(2, A))
    expect(app.row()).toMatchObject({ last_seen_at: day(2) })
    expect([app.row(other), latest()]).toEqual([before, day(30)])
    await replaced(app)
  })

  it.each([
    ['the publication', false, day(1)],
    ['the last refresh of the source', true, day(2)]
  ])('is still that of %s when it is earlier', async (_name, hasOther, expected) => {
    const app = await start()
    if (hasOther) {
      await app.restart(false)
      await app.oldRefresh(2, B, '2612.00002')
      await app.restart(true)
    }
    await app.mark('saved', await app.search(3, A))
    expect(app.row()).toMatchObject({ first_seen_at: expected, last_seen_at: expected })
    await replaced(app, 4)
  })
})

/** 2: A is saved. 3: B. 4: A again, in a session that does not say when its source was asked. */
describe('a later result with the saved text', () => {
  const make = async () => {
    const app = await start()
    await app.mark('saved', await app.search(2, A))
    const known = await app.search(3, B)
    const { offer, confirm } = app.route(true)
    expect(await offer()).toMatchObject({ sessionId: known, retrievedAt: day(3) })
    const last = await app.search(4, A)
    app.forget(last)
    const damage = (column: string, value: string) =>
      app.lab.sql(`UPDATE discover_result SET ${column} = ? WHERE session_id = ?`, value, last)
    return { ...app, known, last, damage, offer, confirm }
  }
  const replaced = async (app: Awaited<ReturnType<typeof make>>) => {
    const sessionId = await app.search(5, C)
    expect(await app.offer()).toMatchObject({ sessionId, retrievedAt: day(5) })
    expect(await app.confirm(sessionId)).toBe('updated')
    expect(app.row()).toMatchObject({ summary: C, obtained_at: day(5) })
  }

  it('counts when its reasons are damaged, and a later search still replaces', async () => {
    const app = await make()
    app.damage('reasons_json', '{}')
    const before = app.row()
    expect(await app.offer()).toBeNull()
    expect(await app.confirm(app.known)).toBe('unchanged')
    expect(app.row()).toEqual(before)
    await replaced(app)
  })

  it('stops the update when its content cannot be read, until a later search', async () => {
    const app = await make()
    app.damage('authors_json', '{')
    const before = app.row()
    expect(await app.offer()).toBeNull()
    expect(await app.confirm(app.known)).toBe('unavailable')
    expect(app.row()).toEqual(before)
    await replaced(app)
  })

  it.each([
    [
      'when its source gave it',
      `provenance_json = json_set(provenance_json, '$.obtainedAt', json('{"arxiv":""}'))`
    ],
    ['when its session was', "created_at = ''"]
  ])('stops the update when nobody can read %s', async (_, change) => {
    const app = await make()
    app.lab.sql(`UPDATE discover_session SET ${change} WHERE id = ?`, app.last)
    const before = app.row()
    expect(await app.offer()).toBeNull()
    expect(await app.confirm(app.known)).toBe('unavailable')
    expect(app.row()).toEqual(before)
  })
})

describe('a saved record that cannot be compared', () => {
  it.each([
    ['last time', "UPDATE discovery_item SET last_seen_at = ''"],
    ['exact time', "UPDATE library_item SET obtained_at = ''"],
    ['version of the source', "UPDATE discovery_item SET updated_at = ''"],
    ['library', 'DELETE FROM library_meta']
  ])('is not replaced when its %s is damaged', async (name, sql) => {
    const app = await start()
    await app.mark('saved', await app.search(2, A))
    const known = await app.search(3, B)
    await app.restart(false)
    const { offer, confirm } = app.route(false)
    expect(await offer()).toMatchObject({ sessionId: known })
    app.lab.sql(sql)
    const before = app.row()
    expect(await offer(), name).toBeNull()
    expect(await confirm(known)).toBe('unavailable')
    expect(app.row()).toEqual(before)
  })
})

/** Round 4: what the library or a result says cannot be verified. */
describe.each([
  ['the default interface', false],
  ['the unified window', true]
])('evidence that cannot be verified, in %s', (_, isWindow) => {
  const change = (app: Awaited<ReturnType<typeof start>>, sql: string, ...values: string[]) => {
    // The library checks its columns, and a damaged file does not.
    app.lab.database.pragma('ignore_check_constraints = ON')
    app.lab.sql(sql, ...values)
    app.lab.database.pragma('ignore_check_constraints = OFF')
  }

  /** 3: B. 4: A is looked up and saved. Only its exact time says that it is newer. */
  const lookedUp = async () => {
    const app = await start()
    const known = await app.search(3, B)
    await app.lookUp(4, A)
    await app.mark('saved', known)
    expect(app.row()).toMatchObject({ summary: A, obtained_at: day(4), last_seen_at: day(1) })
    if (!isWindow) await app.restart(false)
    const route = app.route(isWindow)
    expect(await route.offer()).toBeNull()
    return { ...app, ...route, known }
  }

  it.each([
    ['a hash of another form', "UPDATE library_item SET obtained_hash = 'broken'"],
    ['a hash in capitals', 'UPDATE library_item SET obtained_hash = upper(obtained_hash)'],
    [
      'a hash of another type',
      'UPDATE library_item SET obtained_hash = CAST(obtained_hash AS BLOB)'
    ],
    ['a time without its hash', 'UPDATE library_item SET obtained_hash = NULL'],
    ['a hash without its time', 'UPDATE library_item SET obtained_at = NULL'],
    ['a version that is not known', 'UPDATE library_meta SET version = 2'],
    ['no table of the version', 'DROP TABLE library_meta']
  ])('does not replace a record with %s', async (_name, sql) => {
    const app = await lookedUp()
    const asked = app.request(app.known)
    change(app, sql)
    const before = app.row()
    expect(await app.offer()).toBeNull()
    expect(await app.send(asked)).toBe('unavailable')
    expect(app.row()).toEqual(before)
  })

  it.each([
    ['has no exact time', 'UPDATE library_item SET obtained_at = NULL, obtained_hash = NULL'],
    ['is not in the library', 'DELETE FROM library_item'],
    ['got another text since', "UPDATE library_item SET obtained_hash = printf('%064d', 0)"]
  ])('still offers a later result for a record that %s', async (_name, sql) => {
    const app = await lookedUp()
    change(app, sql)
    await app.restart(true)
    const sessionId = await app.search(5, C)
    if (!isWindow) await app.restart(false)
    const { offer, confirm } = app.route(isWindow)
    expect(await offer()).toMatchObject({ sessionId, retrievedAt: day(5) })
    expect(await confirm(sessionId)).toBe('updated')
    expect(app.row()).toMatchObject({ summary: C })
  })

  /** 2: A is saved. 3: B. 4: A again, in a session without the time of its source. */
  const found = async (hasLast: boolean) => {
    const app = await start()
    await app.mark('saved', await app.search(2, A))
    const known = await app.search(3, B)
    const last = hasLast ? await app.search(4, A) : known
    if (hasLast) app.forget(last)
    if (!isWindow) await app.restart(false)
    const route = app.route(isWindow)
    if (hasLast) expect(await route.offer()).toBeNull()
    else expect(await route.offer()).toMatchObject({ sessionId: known })
    return { ...app, ...route, known, last }
  }
  const CONTENT = ['title', 'summary', 'url', 'published_at', 'authors_json']

  it.each(CONTENT)('does not pass over a result whose %s is no text', async (column) => {
    const app = await found(true)
    const asked = app.request(app.known)
    change(
      app,
      `UPDATE discover_result SET ${column} = CAST(${column} AS BLOB) WHERE session_id = ?`,
      app.last
    )
    const before = app.row()
    expect(await app.offer()).toBeNull()
    expect(await app.send(asked)).toBe('unavailable')
    expect(app.row()).toEqual(before)
    await app.restart(true)
    const sessionId = await app.search(5, C)
    if (!isWindow) await app.restart(false)
    const { offer, confirm } = app.route(isWindow)
    expect(await offer()).toMatchObject({ sessionId, retrievedAt: day(5) })
    expect(await confirm(sessionId)).toBe('updated')
    expect(app.row()).toMatchObject({ summary: C })
  })

  const TYPES = CONTENT.map((column) => [column, `${column} = CAST(${column} AS BLOB)`])
  const DATES = ['2026-02-31T12:00:00Z', '2026-12-01', 'never'].map((date) => [
    `date ${date}`,
    `updated_at = '${date}'`
  ])
  it.each(
    [...TYPES, ...DATES].flatMap(([name, set]) => [
      ['the saved record', name, `UPDATE discovery_item SET ${set}`],
      ['the result', name, `UPDATE discover_result SET ${set} WHERE summary = '${B}'`]
    ])
  )('is no update when %s has a damaged %s', async (_place, _name, sql) => {
    const app = await found(false)
    const asked = app.request(app.known)
    change(app, sql!)
    const before = app.row()
    expect(await app.offer()).toBeNull()
    expect(await app.send(asked)).toBe('unavailable')
    expect(app.row()).toEqual(before)
  })
})
