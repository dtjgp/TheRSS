import { expect, it, vi } from 'vitest'
import { createFailedReadings } from './failedReadings'
import { arxivKey } from './fakeLibrary.testSupport'

const [ONE, TWO] = [arxivKey('2612.00001'), arxivKey('2612.00002')]

it('knows a work of one page until its last reading is good or closed', () => {
  const readings = createFailedReadings()
  const heard = vi.fn()
  readings.subscribe(heard)
  const reader = readings.add('library', ONE)
  const menu = readings.add('library', ONE)
  expect(readings.has('library', ONE)).toBe(true)
  expect(readings.has('library', TWO)).toBe(false)
  expect(readings.has('discover', ONE)).toBe(false)
  expect(readings.has(null, ONE)).toBe(false)
  menu()
  expect(readings.has('library', ONE)).toBe(true)
  reader()
  expect(readings.has('library', ONE)).toBe(false)
  expect(readings.getSnapshot().size).toBe(0)
  expect(heard).toHaveBeenCalledTimes(4)
})
