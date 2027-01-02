import { describe, expect, it } from 'vitest'
import type { WorkKey, WorkState } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { LastConfirmed } from './lastConfirmed'
import { areMarksKnown } from './paperMarks'

const ONE = { arxivId: '2601.00001' }
const TWO = { arxivId: '2601.00002' }
const KEY = arxivKey(ONE.arxivId)
const ITEMS = [ONE, TWO]

const stateOf = (key: WorkKey, dismissed: boolean): WorkState => ({
  key,
  marks: { saved: false, queued: false, read: false, dismissed },
  projectIds: [],
  noteCount: 0,
  analysisCount: 0,
  isStored: true
})
/** What the library says: whether each paper is dismissed; null is unknown. */
const library = (one: boolean | null, two: boolean | null, writing: readonly WorkKey[] = []) => ({
  works: new Map(
    [one, two].flatMap((dismissed, index) => {
      const key = arxivKey(ITEMS[index]!.arxivId)
      return dismissed === null ? [] : [[key, stateOf(key, dismissed)] as const]
    })
  ),
  writing: new Set(writing)
})

describe('the last confirmed dismissals', () => {
  const follow = (
    last: LastConfirmed,
    now: ReturnType<typeof library>,
    scope: string | null = 'a'
  ) => {
    const shown = last.follow(now, scope, ITEMS)
    return { isKnown: areMarksKnown(shown, ITEMS), one: shown.get(KEY)?.marks.dismissed }
  }

  it('are the works of the library themselves while everything is known', () => {
    const last = new LastConfirmed()
    const now = library(true, false)
    expect(last.follow(now, 'a', ITEMS)).toBe(now.works)
    const unknown = library(null, false)
    expect(new LastConfirmed().follow(unknown, 'a', ITEMS)).toBe(unknown.works)
  })

  it('stay when a mark becomes unknown, however often, until there is a new answer', () => {
    const last = new LastConfirmed()
    follow(last, library(true, false))
    for (let time = 0; time < 3; time++)
      expect(follow(last, library(null, null))).toEqual({ isKnown: true, one: true })
    // Only some of them have an answer again.
    expect(follow(last, library(null, false))).toEqual({ isKnown: true, one: true })
    expect(follow(last, library(false, false)).one).toBe(false)
    expect(follow(last, library(null, null)).one).toBe(false)
  })

  it('leave out what was never known', () => {
    const last = new LastConfirmed()
    follow(last, library(true, null))
    expect(follow(last, library(null, null))).toEqual({ isKnown: false, one: true })
  })

  it.each(['b', null])('end with their scope, also when it comes back after %j', (other) => {
    const last = new LastConfirmed()
    follow(last, library(true, false))
    expect(follow(last, library(null, null), other).isKnown).toBe(false)
    expect(follow(last, library(null, null))).toEqual({ isKnown: false, one: undefined })
  })

  it('do not take over a choice that is not confirmed', () => {
    const last = new LastConfirmed()
    follow(last, library(false, false))
    expect(follow(last, library(true, false, [KEY])).one).toBe(true)
    // Nobody knows whether it was stored, so the old answer does not count any more either.
    for (let time = 0; time < 2; time++)
      expect(follow(last, library(null, false))).toEqual({ isKnown: false, one: undefined })
    expect(follow(last, library(true, false))).toEqual({ isKnown: true, one: true })
  })

  it('forget only the work whose write had no answer', () => {
    const last = new LastConfirmed()
    follow(last, library(true, false))
    last.follow(library(true, true, [arxivKey(TWO.arxivId)]), 'a', ITEMS)
    expect(follow(last, library(null, null))).toEqual({ isKnown: false, one: true })
  })

  it('take over a choice as soon as it is confirmed', () => {
    const last = new LastConfirmed()
    follow(last, library(true, false, [KEY]))
    follow(last, library(true, false))
    expect(follow(last, library(null, false)).one).toBe(true)
  })

  it('do not hide a work after an undo that nobody could confirm', () => {
    const last = new LastConfirmed()
    follow(last, library(true, false))
    // While the undo is on its way, nothing has changed.
    expect(follow(last, library(null, false, [KEY])).one).toBe(true)
    expect(follow(last, library(null, false))).toEqual({ isKnown: false, one: undefined })
  })
})
