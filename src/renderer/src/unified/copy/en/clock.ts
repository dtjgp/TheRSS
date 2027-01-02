import type { Words } from '../language'
import type * as zh from '../zh/clock'

/** A time of the 12 hour clock, for example 3:05 PM. */
export const halfDayTime = ((isMorning, time) =>
  `${time} ${isMorning ? 'AM' : 'PM'}`) satisfies Words<typeof zh.halfDayTime>
