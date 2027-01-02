import { beforeEach, describe, expect, it } from 'vitest'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { adopts, OTHER, PAPER, setupLibrary, type LibrarySetup } from './library.testSupport'
import { createWorkRecords, type WorkRecords } from './workRecords'

const titled = (text: string) => ({ entry: { title: { text, from: 'item' } } }) as const
let app: LibrarySetup
let records: WorkRecords
const detail = (key = PAPER) => records.getSnapshot().get(key)

beforeEach(async () => {
  app = setupLibrary()
  app.library.put(PAPER, titled('First title'))
  records = createWorkRecords(app.library.api, app.store)
  app.store.request([PAPER])
  await flush()
})

describe('the record of an open work', () => {
  it('is read once for every reader that opens it, and tells its phase', async () => {
    const stops = [records.follow(PAPER), records.follow(PAPER)]
    expect(detail()).toEqual({ phase: 'loading', record: null, hasFailed: false })
    await flush()
    expect(app.library.work.count).toBe(1)
    expect(detail()).toMatchObject({ phase: 'ready', record: titled('First title') })
    for (const stop of stops) stop()
  })

  it('is null for a work that the library does not have', async () => {
    records.follow(OTHER)
    await flush()
    expect(detail(OTHER)).toEqual({ phase: 'ready', record: null, hasFailed: false })
  })

  it('is read again after a change elsewhere, until nobody shows it', async () => {
    const stops = [records.follow(PAPER), records.follow(PAPER)]
    await flush()
    const change = async (title: string) => {
      app.library.changeOutside(() => app.library.put(PAPER, titled(title)))
      app.store.focused()
      await flush()
    }
    stops[0]!()
    await change('Second title')
    expect(detail()?.record?.entry.title?.text).toBe('Second title')
    stops[1]!()
    const { count } = app.library.work
    await change('Third title')
    expect(app.library.work.count).toBe(count)
  })

  it('keeps the old record when a later read fails', async () => {
    records.follow(PAPER)
    await flush()
    const { auto } = app.library.work
    app.library.work.auto = refuse
    records.read(PAPER)
    await flush()
    const old = { record: titled('First title'), hasFailed: true }
    expect(detail()).toMatchObject({ phase: 'failed', ...old })
    // Only an answer ends the failure, not another try.
    app.library.work.auto = auto
    records.read(PAPER)
    expect(detail()).toMatchObject({ phase: 'loading', ...old })
    await flush()
    expect(detail()).toMatchObject({ phase: 'ready', hasFailed: false })
  })

  it('has failed while the library is not ready, and without the interface', async () => {
    app.library.fail()
    records.read(PAPER)
    await flush()
    expect(detail()?.phase).toBe('failed')
    const without = createWorkRecords(undefined, app.store)
    without.read(PAPER)
    expect(without.getSnapshot().get(PAPER)?.phase).toBe('failed')
  })

  it('ignores the answer of an earlier request', async () => {
    app.library.work.auto = null
    records.read(PAPER)
    records.read(PAPER)
    const [first, second] = app.library.work.calls
    const old = app.library.recordReply(PAPER)
    app.library.put(PAPER, titled('Second title'))
    second!.reply(app.library.recordReply(PAPER))
    first!.reply(old)
    await flush()
    expect(detail()?.record?.entry.title?.text).toBe('Second title')
  })

  it('is read once more when its answer is from before a write', async () => {
    app.library.work.auto = null
    records.read(PAPER)
    const old = app.library.recordReply(PAPER)
    // A newer answer about the same work arrives first.
    await adopts(app.store, `work:${PAPER}`, app.library.recordReply(PAPER))
    app.library.work.calls[0]!.reply(old)
    await flush()
    expect(app.library.work.count).toBe(2)
    expect(detail()?.phase).toBe('loading')
    app.library.work.last.fail()
    await flush()
    expect(detail()?.phase).toBe('failed')
  })
})
