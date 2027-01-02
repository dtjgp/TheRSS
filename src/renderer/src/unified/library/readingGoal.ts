/** What a list is read for, and how often it was begun for that without an end. */
export interface ReadingGoal {
  /** The view, the filters and what the user waits for. */
  readonly id: string
  /** The library as it was at the last start. */
  readonly generation: number
  readonly starts: number
}

/** A list can change or expire while it is read. After this many times it is a failure. */
export const MOST_STARTS = 3

export const startAgain = (goal: ReadingGoal, generation = goal.generation): ReadingGoal => ({
  ...goal,
  generation,
  starts: goal.starts + 1
})

/**
 * The goal of a new reading. `last` is the goal of the reading before when that has not come to its
 * end. A change by somebody else that began the list anew is one more start for the same goal; an
 * undo by the user is none.
 */
export function goalAfter(last: ReadingGoal | null, id: string, generation: number): ReadingGoal {
  if (last?.id !== id) return { id, generation, starts: 1 }
  return last.generation === generation ? last : startAgain(last, generation)
}

/** Only the user begins again then, or a new goal. */
export const isGivenUp = ({ starts }: ReadingGoal): boolean => starts > MOST_STARTS
