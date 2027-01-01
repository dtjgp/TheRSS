/** A time of the 12 hour clock, for example 下午3:05. */
export const halfDayTime = (isMorning: boolean, time: string): string =>
  `${isMorning ? '上午' : '下午'}${time}`
