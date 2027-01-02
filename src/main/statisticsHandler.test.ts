import { expect, it } from 'vitest'
import { Lab, day } from '../core/storage/library/lab.testSupport'
import { createStatisticsHandler } from './statisticsHandler'

/** `unifiedHandlers.test.ts` checks that no other number of days gets here (T2). */
it('T2: reads the time for each request, and only says that a read failed', async () => {
  const lab = new Lab().session('one', day(30), [{ id: 'a' }])
  let now = new Date('2026-12-30T12:00:00.000Z')
  const read = createStatisticsHandler(lab.database, () => now)
  expect(await read({ days: 7 })).toMatchObject({
    ...{ status: 'ready', statistics: { inRange: { searches: 1, results: 1, analyses: 0 } } }
  })
  now = new Date('2027-01-30T12:00:00.000Z')
  expect(await read({ days: 7 })).toMatchObject({
    statistics: { inRange: { searches: 0 }, allTime: { searches: 1 } }
  })
  lab.sql('DROP TABLE source_search_event')
  expect(await read({ days: 7 })).toEqual({ status: 'failed' })
})
