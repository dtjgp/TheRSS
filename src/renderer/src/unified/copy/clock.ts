import * as en from './en/clock'
import { live } from './language'
import * as zh from './zh/clock'

export const { halfDayTime } = live(zh, en)

/** The clock, 12 or 24 hours, follows the system in both languages. */
let is12Hours = false

/** `locale` is the region of the system, with its own choice of the clock when it has one. */
export function setClock(locale: string): void {
  is12Hours = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 === true
}

const two = (value: number): string => String(value).padStart(2, '0')

/** The time of day in the time zone of this computer. */
export function clockTime(date: Date): string {
  const [hours, minutes] = [date.getHours(), two(date.getMinutes())]
  if (!is12Hours) return `${two(hours)}:${minutes}`
  return halfDayTime(hours < 12, `${hours % 12 || 12}:${minutes}`)
}
