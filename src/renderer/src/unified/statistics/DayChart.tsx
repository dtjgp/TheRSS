import { useRef, useState, type KeyboardEvent } from 'react'
import type { StatisticsDay } from '../../../../shared/unifiedSettings'
import { groupMove } from '../components/keyboard'
import { countText, dayText, statisticsCopy as copy } from '../copy/statistics'
import { shortDate } from '../copy/common'

const MOST_STEPS = 4
const MOST_DATES = 7

/** Round numbers from zero to the first one that is not below `most`. */
function ticksFor(most: number): readonly number[] {
  let step = 1
  for (let power = 1; step * MOST_STEPS < most; power *= 10)
    step =
      [1, 2, 5, 10].map((part) => part * power).find((size) => size * MOST_STEPS >= most) ?? step
  return Array.from({ length: Math.max(1, Math.ceil(most / step)) + 1 }, (_, index) => index * step)
}

/** The results of each day as bars. It is one tab stop; the arrow keys, Home and End move in it. */
export function DayChart({ days }: { readonly days: readonly StatisticsDay[] }) {
  const plotRef = useRef<HTMLDivElement>(null)
  /** The day that the tab key reaches. */
  const [current, setCurrent] = useState(days.length - 1)
  const [shown, setShown] = useState<number | null>(null)
  const most = Math.max(...days.map(({ results }) => results))
  const ticks = ticksFor(most)
  const highest = most > 0 ? days.findIndex(({ results }) => results === most) : null
  const heightOf = (results: number) => `${(results / ticks.at(-1)!) * 100}%`
  /** The middle of a day. Text of twice `half` stays inside the chart. */
  const placeOf = (index: number, half: number) =>
    `clamp(${half}px, ${((index + 0.5) / days.length) * 100}%, calc(100% - ${half}px))`
  const everyDate = Math.ceil(days.length / MOST_DATES)

  const onKeyDown = (event: KeyboardEvent) => {
    const next = groupMove(event.key, current, days.length, ['ArrowLeft', 'ArrowRight'])
    if (next === null) return
    event.preventDefault()
    plotRef.current?.querySelectorAll<HTMLElement>('[role=img]')[next]?.focus()
  }
  return (
    <div className="tr-chart">
      <div className="tr-chart-ticks" aria-hidden>
        {ticks.map((tick) => (
          <span key={tick}>{countText(tick)}</span>
        ))}
      </div>
      <div className="tr-chart-plot" ref={plotRef}>
        <div className="tr-chart-lines" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick} />
          ))}
        </div>
        <div
          className="tr-chart-days"
          role="group"
          aria-label={copy.daily}
          onKeyDown={onKeyDown}
          onMouseLeave={() => setShown(null)}
          onBlur={() => setShown(null)}
        >
          {days.map((day, index) => (
            <div
              key={day.date}
              role="img"
              aria-label={dayText(day)}
              tabIndex={index === current ? 0 : -1}
              onFocus={() => {
                setCurrent(index)
                setShown(index)
              }}
              onMouseEnter={() => setShown(index)}
            >
              {day.results > 0 && <span style={{ height: heightOf(day.results) }} />}
            </div>
          ))}
        </div>
        {highest !== null && (
          <span
            className="tr-chart-most"
            aria-hidden
            style={{ left: placeOf(highest, 24), bottom: heightOf(most) }}
          >
            {countText(most)}
          </span>
        )}
        {shown !== null && (
          <span className="tr-chart-tip" aria-hidden style={{ left: placeOf(shown, 120) }}>
            {dayText(days[shown]!)}
          </span>
        )}
      </div>
      <div className="tr-chart-dates" aria-hidden>
        {days.map(({ date }, index) =>
          (days.length - 1 - index) % everyDate === 0 ? (
            <span key={date} style={{ left: placeOf(index, 28) }}>
              {shortDate(date)}
            </span>
          ) : null
        )}
      </div>
    </div>
  )
}
