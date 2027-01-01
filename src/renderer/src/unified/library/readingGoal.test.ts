import { describe, expect, it } from 'vitest'
import { goalAfter, isGivenUp, MOST_STARTS, startAgain } from './readingGoal'

describe('the goal of a reading', () => {
  it('is given up after too many starts, whoever made them necessary', () => {
    let goal = goalAfter(null, 'a', 1)
    expect(goal.starts).toBe(1)
    for (let generation = 2; generation <= MOST_STARTS; generation += 1)
      goal = goalAfter(goal, 'a', generation)
    expect(isGivenUp(goal)).toBe(false)
    expect(isGivenUp(startAgain(goal))).toBe(true)
    expect(isGivenUp(goalAfter(goal, 'a', 9))).toBe(true)
    // It stays so with every further change.
    expect(isGivenUp(goalAfter(goalAfter(goal, 'a', 9), 'a', 10))).toBe(true)
  })

  it('does not count a reading that no change by somebody else began', () => {
    const goal = goalAfter(null, 'a', 1)
    expect(goalAfter(goal, 'a', 1)).toBe(goal)
  })

  it('counts from the start for another goal and after an end', () => {
    const goal = startAgain(startAgain(goalAfter(null, 'a', 1)))
    expect(goalAfter(goal, 'b', 2).starts).toBe(1)
    expect(goalAfter(null, 'a', 2).starts).toBe(1)
  })
})
